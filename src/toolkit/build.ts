import { compileFunction } from 'node:vm';
import { moduleURL } from '../module-url.ts';
import { build, transform, type BuildFailure, type BuildOptions, type OnLoadResult, type Plugin } from 'esbuild';
import { compile } from 'tailwindcss';
import { existsSync, statSync, readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  loadTokens,
  refreshTypes,
  rejectLegacy,
  relative,
  isSourcePath,
  sourceDirectories,
  isFeatureInternal,
  isStudySource,
} from './project.ts';
import { themeCss, parseTokens } from './tokens.ts';
import { motionPrimitives, motionTokenCss } from './motion-primitives.ts';
import { componentOwner, transferFrameOrigin, withDesignScope } from './runtime.ts';
import { decodeHTML } from 'entities';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { CliError, classifyError } from '../cli-output.ts';
import type { Browser } from 'playwright';
import type { ProjectConfig } from './config.ts';
import type { IndexedFrame } from './project-index.ts';
import { frameDocument } from './frame-document.ts';
import { getKitAdapter } from './kit/index.ts';
import { kitStylesheetPath } from './kit/config.ts';
import { VendorUnavailable } from './kit/vendor.ts';
import { sourceDynamicDefines, observeBuildReads } from './dynamic-reads.ts';
import { observationDynamicCode } from './observation-dynamic.ts';
export type BuildConfig = Pick<ProjectConfig, 'root' | 'design' | 'output' | 'sources' | 'kit'> & {
  vendorEnvironment?: string;
  vendorStateDirectory?: string;
};
export type AuthoredFrame = Omit<IndexedFrame, 'document' | 'owners' | 'declaration'> & {
  frame: boolean;
  html: string;
  kitResources?: string;
};
export type BuiltFrame = AuthoredFrame & { document: (theme: string) => string };
export interface BuiltSource {
  frames: BuiltFrame[];
  parts?: string[];
  css: string;
  tokenCss?: string;
  cssWithoutTokens?: string;
  cssBeforeTokens?: string;
  cssAfterTokens: string;
  dependencies: string[];
  imports: string[];
  observationDynamic?: boolean;
  impactDynamic?: boolean;
  esm?: boolean;
  baseBlob?: string | null;
}
export interface BuildRead {
  (file: string, encoding: 'utf8'): string | Promise<string>;
  (file: string, encoding?: undefined): Buffer | Promise<Buffer>;
  (file: string, encoding?: 'utf8'): string | Buffer | Promise<string | Buffer>;
}
export interface BuildFiles {
  has(file: string): boolean;
  read: BuildRead;
}
interface BuildOptionsInput {
  write?: boolean;
  allowLegacy?: boolean;
  snapshot?: Map<string, Buffer | null | undefined>;
  browser?: Browser | null;
  files?: BuildFiles;
  framesOnly?: boolean;
  bundlePackages?: boolean;
  allowEmpty?: boolean;
}
type FramesOnly = { frames: AuthoredFrame[] };
type EmptyBuild = { frames: [] };
type TransformEntry = { original: string; sourcePath: string; bytes: number; result: Promise<OnLoadResult> | null };
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const require = createRequire(import.meta.url);
const runtime = fileURLToPath(moduleURL('./runtime', import.meta.url));
const tailwind = path.dirname(require.resolve('tailwindcss/package.json'));
const tailwindThemeCss = readFileSync(path.join(tailwind, 'theme.css'), 'utf8');
const tailwindPreflightCss = readFileSync(path.join(tailwind, 'preflight.css'), 'utf8');
const sourceTransforms = new Map<string, TransformEntry>();
let transformBytes = 0;
const transformLimit = 8 * 1024 * 1024;
let evaluation = 0;
function forgetTransform(file: string) {
  const entry = sourceTransforms.get(file);
  if (entry) {
    transformBytes -= entry.bytes;
    sourceTransforms.delete(file);
  }
}
async function registeredSource(file: string, sourcePath: string, original: string) {
  let entry = sourceTransforms.get(file);
  if (entry?.original === original && entry.sourcePath === sourcePath) {
    sourceTransforms.delete(file);
    sourceTransforms.set(file, entry);
    return entry.result!;
  }
  forgetTransform(file);
  entry = { original, sourcePath, bytes: Buffer.byteLength(original) * 2, result: null };
  entry.result = (async () => {
    // Why: esbuild's normalized ESM export list reveals aliased public names, and static namespace accesses let it tree-shake unused exports.
    const compiled = await transform(original, { loader: 'tsx', format: 'esm', jsx: 'preserve' });
    const names = [...compiled.code.matchAll(/\nexport\s*\{([^}]+)\}\s*;\s*$/g)].flatMap(match =>
      match[1]
        .split(',')
        .map(item =>
          item
            .trim()
            .split(/\s+as\s+/)
            .at(-1),
        )
        .filter(name => name && name !== 'default'),
    );
    const registrations = names
      .map(
        name =>
          `__adgRegister(__adgExports[${JSON.stringify(name)}],${JSON.stringify(sourcePath)},${JSON.stringify(name)});`,
      )
      .join('\n');
    const contents = `${original}
import * as __adgExports from 'adg:self';
import {registerComponent as __adgRegister} from 'adg';
${registrations}
`;
    if (sourceTransforms.get(file) === entry) {
      transformBytes += Buffer.byteLength(contents) - Buffer.byteLength(original);
      entry.bytes = Buffer.byteLength(original) + Buffer.byteLength(contents);
      trimTransforms();
    }
    return { contents, loader: 'tsx' };
  })();
  sourceTransforms.set(file, entry);
  transformBytes += entry.bytes;
  trimTransforms();
  try {
    return await entry.result;
  } catch (error) {
    if (sourceTransforms.get(file) === entry) forgetTransform(file);
    throw error;
  }
}
function trimTransforms() {
  while (sourceTransforms.size > 256 || transformBytes > transformLimit)
    forgetTransform(sourceTransforms.keys().next().value!);
}
// Project only the declared axes. Slice the source so SVG, owner locators
// and unrelated state groups keep their original markup.
function expandSamples(frame: AuthoredFrame): AuthoredFrame[] {
  const samples = frame?.samples;
  if (samples === undefined) return [frame];
  if (!Array.isArray(samples) || frame.stateOf || (frame.kind && frame.kind !== 'screen'))
    throw Error('Declare samples on a primary screen Frame');
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [
    ...parseFragment(frame.html, { sourceCodeLocationInfo: true }).childNodes,
  ];
  const slots = new Map<string, DefaultTreeAdapterTypes.Element[]>();
  while (nodes.length) {
    const node = nodes.pop()!;
    if (!('tagName' in node)) continue;
    nodes.push(...node.childNodes);
    const state = node.attrs.find(attr => attr.name === 'data-adg-state')?.value;
    if (!state) continue;
    const list = slots.get(state) ?? [];
    list.push(node);
    slots.set(state, list);
  }
  const generated = samples.map(sample => {
    if (!sample || typeof sample.fixture !== 'string' || !sample.fixture.trim() || typeof sample.state !== 'string')
      throw Error('Each sample needs a name, fixture and state');
    const choices = new Map<string, string>();
    for (const pair of sample.state.split('&')) {
      const [key, value] = pair.split('=');
      if (!/^[\w.-]+=[\w.-]+$/.test(pair) || ['locate', 'trail'].includes(key) || choices.has(key) || !slots.has(pair))
        throw Error('Invalid or missing local state for ' + sample.name + ': ' + pair);
      choices.set(key, value);
    }
    const remove: { startOffset: number; endOffset: number }[] = [];
    for (const [pair, elements] of slots) {
      const [key, value] = pair.split('=');
      if (!choices.has(key)) continue;
      for (const element of elements) {
        const location = element.sourceCodeLocation;
        if (!location?.startTag) throw Error('Expected an explicit element for ' + pair);
        if (choices.get(key) !== value) remove.push(location);
        else if (location.attrs?.hidden) remove.push(location.attrs.hidden);
      }
    }
    let html = '',
      offset = 0;
    for (const range of remove.sort((a, b) => a.startOffset - b.startOffset)) {
      if (range.startOffset < offset) continue;
      html += frame.html.slice(offset, range.startOffset);
      offset = range.endOffset;
    }
    html += frame.html.slice(offset);
    const result: AuthoredFrame = {
      frame: true,
      name: sample.name,
      title: sample.title,
      stateOf: frame.name,
      preset: sample.state,
      fixture: sample.fixture,
      capture: sample.capture ?? frame.capture,
      width: frame.width,
      height: frame.height,
      locale: frame.locale,
      expressive: frame.expressive,
      kitResources: frame.kitResources,
      html,
    };
    transferFrameOrigin(frame, result);
    return result;
  });
  const primary = { ...frame };
  delete primary.samples;
  transferFrameOrigin(frame, primary);
  return [primary, ...generated];
}

function validateFrame(frame: AuthoredFrame, study: boolean) {
  if (!frame?.frame || typeof frame.name !== 'string' || !frame.name.trim())
    throw Error('Default export must return named Frames');
  for (const key of ['width', 'height'] as const)
    if (frame[key] !== undefined && !(Number.isFinite(frame[key]) && frame[key]! > 0))
      throw Error(`Invalid Frame ${key}; use positive CSS pixels`);
  if (frame.locale !== undefined) {
    try {
      if (typeof frame.locale !== 'string' || !frame.locale.trim()) throw Error();
      frame.locale = Intl.getCanonicalLocales(frame.locale)[0];
    } catch {
      throw Error('Invalid Frame locale; use a BCP 47 language tag.');
    }
  }
  for (const key of ['group', 'variant', 'title', 'entry', 'stateOf', 'subjects'] as const) {
    const value = frame[key];
    if (value !== undefined && (typeof value !== 'string' || !value || value !== value.trim()))
      throw Error(`Invalid Frame ${key}; use a nonempty trimmed string`);
  }
  if (frame.links !== undefined) {
    if (Object.prototype.toString.call(frame.links) !== '[object Object]')
      throw Error('Invalid Frame links; map CSS selectors to destinations');
    const nonempty = (value: unknown) => typeof value === 'string' && !!value.trim();
    for (const [selector, link] of Object.entries(frame.links)) {
      if (!selector.trim()) throw Error('Invalid Frame links; use a nonempty CSS selector');
      if (
        !nonempty(link) &&
        (!link ||
          typeof link !== 'object' ||
          Array.isArray(link) ||
          Object.keys(link).some(key => key !== 'to' && key !== 'title') ||
          !nonempty(link.to) ||
          (link.title !== undefined && !nonempty(link.title)))
      )
        throw Error(`Invalid Frame link for ${selector}; use a destination string or { to, title? }`);
    }
  }
  if (frame.proposed !== undefined && (typeof frame.proposed !== 'string' || !frame.proposed.trim()))
    throw Error('Invalid Frame proposed; use a nonempty review scope string');
  if (frame.kind !== undefined) {
    if (study || !['screen', 'specimen', 'host'].includes(frame.kind))
      throw Error('Invalid Frame kind; use "screen", "specimen", or "host" on a production Frame');
    if (frame.kind !== 'screen') {
      if (frame.fixture !== undefined || frame.capture !== undefined)
        throw Error(
          `Frame kind "${frame.kind}" cannot declare fixture or capture; omit kind for comparable screen frames`,
        );
      if (typeof frame.note !== 'string' || !frame.note.trim())
        throw Error(`Frame kind "${frame.kind}" requires a nonempty note explaining its scope`);
    }
  }
  if (frame.expressive !== undefined) {
    if (study || typeof frame.expressive !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(frame.expressive))
      throw Error('Invalid Frame expressive; use a short kebab-case moment name on a production Frame');
  }
  if (!study && !frame.expressive && /<style[\s/>]/i.test(frame.html)) {
    const nodes: (DefaultTreeAdapterTypes.DocumentFragment | DefaultTreeAdapterTypes.ChildNode)[] = [
      parseFragment(frame.html),
    ];
    while (nodes.length) {
      const node = nodes.pop()! as {
        tagName?: string;
        childNodes?: DefaultTreeAdapterTypes.ChildNode[];
        content?: DefaultTreeAdapterTypes.DocumentFragment;
      };
      if (node.tagName === 'style') throw Error('Forbidden <style>; use tokens and utility classes');
      nodes.push(...(node.childNodes ?? []));
      if (node.content) nodes.push(node.content);
    }
  }
  const parent = frame.parent;
  if (parent !== undefined) {
    if (
      !parent ||
      typeof parent !== 'object' ||
      Array.isArray(parent) ||
      Object.keys(parent).some(key => !['source', 'frame', 'selector'].includes(key)) ||
      (['source', 'frame', 'selector'] as const).some(key => typeof parent[key] !== 'string' || !parent[key].trim()) ||
      !/\.(tsx|mmd)$/.test(parent.source) ||
      /[\\:]|^\//.test(parent.source) ||
      parent.source.split('/').some((part: string) => ['', '.', '..'].includes(part))
    ) {
      throw Error('Invalid Frame parent; use project-relative source, frame and selector strings');
    }
  }
  const c = frame.capture;
  if (c !== undefined) {
    if (
      !c ||
      typeof c !== 'object' ||
      (['region', 'selector', 'page'] as const).filter(k => c[k] !== undefined).length !== 1 ||
      (c.page !== undefined && c.page !== true) ||
      (['region', 'selector'] as const).some(k => c[k] !== undefined && (typeof c[k] !== 'string' || !c[k]!.trim())) ||
      (c.viewport !== undefined && !/^[1-9]\d*x[1-9]\d*$/.test(c.viewport)) ||
      (c.origin !== undefined && (!c.page || !/^\d+(?:\.\d+)? \d+(?:\.\d+)?$/.test(c.origin))) ||
      (c.clicks !== undefined && (!Array.isArray(c.clicks) || c.clicks.some(v => typeof v !== 'string' || !v)))
    )
      throw Error('Invalid capture; use region, selector or page with viewport, origin and clicks');
  }
}
export function buildSource(
  config: BuildConfig,
  file: string,
  options?: BuildOptionsInput & { framesOnly?: false; allowEmpty?: false },
): Promise<BuiltSource>;
export function buildSource(
  config: BuildConfig,
  file: string,
  options: BuildOptionsInput & { framesOnly: true },
): Promise<FramesOnly>;
export function buildSource(
  config: BuildConfig,
  file: string,
  options: BuildOptionsInput & { framesOnly?: false },
): Promise<BuiltSource | EmptyBuild>;
export function buildSource(
  config: BuildConfig,
  file: string,
  options: BuildOptionsInput,
): Promise<BuiltSource | FramesOnly>;
export async function buildSource(config: BuildConfig, file: string, options: BuildOptionsInput = {}) {
  const study = isStudySource(relative({ root: config.design }, file));
  try {
    return await withDesignScope(study, () => buildDesignSource(config, file, options));
  } catch (error) {
    if (error instanceof CliError) throw error;
    const code = classifyError(error).error.code;
    throw new CliError(code === 'INTERNAL_ERROR' ? 'SOURCE_BUILD_FAILED' : code, (error as Error).message, {
      cause: error,
    });
  }
}
async function buildDesignSource(
  config: BuildConfig,
  file: string,
  {
    write = true,
    allowLegacy = true,
    snapshot,
    browser,
    files,
    framesOnly = false,
    bundlePackages = false,
    allowEmpty = false,
  }: BuildOptionsInput = {},
): Promise<BuiltSource | FramesOnly> {
  if (file.endsWith('.mmd')) return (await import('./arch.ts')).buildArch(config, file, { snapshot, browser });
  function read(name: string, encoding: 'utf8'): string | Promise<string>;
  function read(name: string, encoding?: undefined): Buffer | Promise<Buffer>;
  function read(name: string, encoding?: 'utf8'): string | Buffer | Promise<string | Buffer>;
  function read(name: string, encoding?: 'utf8') {
    if (files) return files.read(name, encoding);
    if (!snapshot) return readFileSync(name, encoding as 'utf8');
    if (!snapshot.has(name)) snapshot.set(name, readFileSync(name));
    const value = snapshot.get(name)!;
    return encoding ? value.toString(encoding) : value;
  }
  file = files ? path.resolve(file) : realpathSync(file);
  const base = files ? path.resolve(config.design) : realpathSync(config.design),
    dependencies = new Set<string>();
  if (write && existsSync(config.design)) refreshTypes(config);
  const imports = new Set<string>(),
    sources = sourceDirectories(config);
  const adapter = getKitAdapter(config);
  const extraCss = new Map<string, string>();
  const physicalRoot = files ? path.resolve(config.root) : realpathSync(config.root);
  let kitContext: Awaited<ReturnType<NonNullable<typeof adapter>['createBuildContext']>> | null = null;
  let buildPlugins: Plugin[];
  let esbuildJsxOptions: Pick<BuildOptions, 'jsx' | 'jsxImportSource' | 'jsxDev' | 'define'> = {
    jsx: 'automatic',
    jsxImportSource: 'adg',
    jsxDev: true,
  };
  if (adapter) {
    for (const cssRel of config.kit!.css ?? []) {
      const resolvedCss = kitStylesheetPath(cssRel, physicalRoot, physicalRoot, files ? name => name : realpathSync);
      dependencies.add(resolvedCss);
      extraCss.set(resolvedCss, await read(resolvedCss, 'utf8'));
    }
    kitContext = await adapter.createBuildContext({
      config: config as BuildConfig & { kit: NonNullable<BuildConfig['kit']> },
      file,
      base,
      physicalRoot,
      files,
      snapshot,
      read,
      dependencies,
      imports,
      sources,
      allowLegacy,
      extraCss,
      registeredSource,
      externalPackages: !bundlePackages,
    });
    buildPlugins = [kitContext.plugin];
    esbuildJsxOptions = adapter.esbuildOptions();
  } else {
    buildPlugins = [
      {
        name: 'adg-sources',
        setup(api) {
          api.onResolve({ filter: /.*/ }, args => {
            if (args.path === 'adg:self') return { path: args.importer };
            if (args.path.startsWith('adg:art-bytes:'))
              return { path: args.path.slice('adg:art-bytes:'.length), namespace: 'art-bytes' };
            if (['adg', 'adg/jsx-runtime', 'adg/jsx-dev-runtime'].includes(args.path))
              return { path: pathToFileURL(runtime).href, external: true };
            if (args.kind !== 'entry-point' && !args.path.startsWith('.'))
              return {
                errors: [
                  { text: `Bare import ${args.path} is unavailable; import adg or a relative file inside design/` },
                ],
              };
            const url = args.path.endsWith('?url');
            const requested = url ? args.path.slice(0, -4) : args.path;
            const candidate =
              args.kind === 'entry-point' ? path.resolve(requested) : path.resolve(args.resolveDir, requested);
            let resolved = [
              candidate,
              ...['.tsx', '.ts', '.js', '/index.tsx', '/index.ts', '/index.js'].map(ext => candidate + ext),
            ].find(candidate =>
              files ? files.has(candidate) : statSync(candidate, { throwIfNoEntry: false })?.isFile(),
            );
            if (!resolved) return { errors: [{ text: `Cannot resolve ${args.path}` }] };
            if (!files) resolved = realpathSync(resolved);
            if (!resolved.startsWith(base + path.sep))
              return { errors: [{ text: `Import ${args.path} leaves design/; move it inside design/` }] };
            if (!allowLegacy) rejectLegacy(config, [path.join(config.design, path.relative(base, resolved))]);
            dependencies.add(resolved);
            const sourcePath = path.relative(base, resolved).split(path.sep).join('/');
            if (args.importer === file && isSourcePath(sourcePath, sources)) imports.add(sourcePath);
            if (url && !resolved.startsWith(path.join(base, 'art') + path.sep))
              return { errors: [{ text: '?url imports must be under design/art/' }] };
            return { path: resolved, ...(url ? { namespace: 'art-url' } : {}) };
          });
          api.onLoad({ filter: /.*/, namespace: 'art-bytes' }, async args => ({
            contents: await read(args.path),
            loader: 'dataurl',
          }));
          const artModule = (file: string): OnLoadResult => {
            const source = path.relative(base, file).split(path.sep).join('/');
            return {
              contents: `import data from ${JSON.stringify('adg:art-bytes:' + file)};import {registerArtwork} from 'adg';export default registerArtwork(data,${JSON.stringify(source)});`,
              loader: 'js',
            };
          };
          api.onLoad({ filter: /.*/, namespace: 'art-url' }, args => artModule(args.path));
          api.onLoad({ filter: /\.tsx$/ }, async args => {
            const sourcePath = path.relative(base, args.path).split(path.sep).join('/');
            if (!isSourcePath(sourcePath, sources))
              return files || snapshot ? { contents: await read(args.path, 'utf8'), loader: 'tsx' } : undefined;
            const original = await read(args.path, 'utf8');
            return registeredSource(args.path, sourcePath, original);
          });
          if (snapshot || files)
            api.onLoad({ filter: /\.(?:[cm]?js|jsx|ts|json)$/ }, async args => ({
              contents: await read(args.path, 'utf8'),
              loader: args.path.endsWith('.ts')
                ? 'ts'
                : args.path.endsWith('.jsx')
                  ? 'jsx'
                  : args.path.endsWith('.json')
                    ? 'json'
                    : 'js',
            }));
          api.onLoad({ filter: /\.(png|jpe?g|webp)$/i }, args => artModule(args.path));
          api.onLoad({ filter: /\.svg$/i }, async args => {
            const source = await read(args.path, 'utf8');
            const forbidden = /<(?:style|script)\b|\s(?:on[\w-]+|className)\s*=/i.exec(source);
            if (forbidden) {
              const before = source.slice(0, forbidden.index);
              return {
                errors: [
                  {
                    text: 'Forbidden SVG markup; remove styles, scripts and event attributes',
                    location: {
                      file: args.path,
                      line: before.split('\n').length,
                      column: before.length - before.lastIndexOf('\n') - 1,
                    },
                  },
                ],
              };
            }
            return {
              contents: `import { artwork } from 'adg'; export default props => artwork(${JSON.stringify(source)}, props, ${JSON.stringify(path.relative(base, args.path).split(path.sep).join('/'))});`,
              loader: 'js',
            };
          });
        },
      },
    ];
  }
  const options = {
    entryPoints: [file],
    bundle: true,
    write: false,
    platform: 'node',
    ...esbuildJsxOptions,
    metafile: true,
    logLevel: 'silent',
    plugins: buildPlugins,
    define: { ...sourceDynamicDefines, ...esbuildJsxOptions.define },
  } satisfies BuildOptions;
  let esm = !process.features.require_module;
  const bundle = esm
    ? build<typeof options & { format: 'cjs' | 'esm' }>({ ...options, format: 'esm' })
    : build<typeof options & { format: 'cjs' | 'esm' }>({ ...options, format: 'cjs' }).then(
        result => {
          // Why: esbuild CJS output cannot represent import.meta (empty-import-meta) or top-level await, so fall back to ESM.
          if (
            result.warnings.some(warning => warning.id === 'empty-import-meta') ||
            result.metafile.inputs[path.relative(process.cwd(), file)]?.format === 'cjs'
          ) {
            esm = true;
            return build<typeof options & { format: 'cjs' | 'esm' }>({ ...options, format: 'esm' });
          }
          return result;
        },
        error => {
          if (!(error as BuildFailure).errors?.some(item => item.text.includes('Top-level await'))) throw error;
          esm = true;
          return build<typeof options & { format: 'cjs' | 'esm' }>({ ...options, format: 'esm' });
        },
      );
  const result = await bundle.catch(error => {
    const typed = (error as BuildFailure).errors?.find(item => item.detail instanceof CliError)?.detail;
    if (!typed) throw error;
    throw Object.assign(new CliError(typed.code, (error as Error).message, { cause: error, context: typed.context }), {
      errors: (error as BuildFailure).errors,
    });
  });
  let executable = result.outputFiles[0].text,
    vendorDynamic = false,
    vendorInitialized = false;
  kitContext?.collectCss?.(result.metafile);
  if (kitContext?.link) {
    try {
      ({ executable, dynamic: vendorDynamic, initialized: vendorInitialized } = await kitContext.link(executable));
    } catch (error) {
      if (error instanceof VendorUnavailable)
        return buildDesignSource(config, file, {
          write,
          allowLegacy,
          snapshot,
          browser,
          files,
          framesOnly,
          bundlePackages: true,
          allowEmpty,
        });
      throw error;
    }
  }
  const sourceDynamic = observationDynamicCode(executable);
  const observationDynamic = vendorDynamic || sourceDynamic;
  const opaqueExecution = /\b(?:eval|Function|import)\s*\(/.test(
    executable.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '""'),
  );
  const evaluate = () => {
    if (esm) return import(`data:text/javascript;base64,${Buffer.from(executable).toString('base64')}#${++evaluation}`);
    const module = { exports: {} };
    const localRequire = createRequire(file);
    const external = new Set(
      Object.values(result.metafile.outputs).flatMap(output =>
        output.imports.filter(item => item.external && item.kind === 'require-call').map(item => item.path),
      ),
    );
    const load = (name: string) => {
      if (!external.has(name)) throw Error(`Cannot require ${name} from a design bundle`);
      return name.startsWith('file:') ? require(fileURLToPath(name)) : localRequire(name);
    };
    compileFunction('"use strict";\n' + executable, ['module', 'exports', 'require'])(module, module.exports, load);
    return module.exports;
  };
  const { value, dynamic: moduleDynamic } = await observeBuildReads(evaluate);
  const mod = value as Record<string, unknown> & { default?: () => unknown };
  const sourceName = path.relative(base, file).split(path.sep).join('/');
  const parts = Object.keys(mod)
    .filter(name => {
      const owner = typeof mod[name] === 'function' && componentOwner(mod[name]);
      return owner && owner.source === sourceName && owner.export === name;
    })
    .sort(lexical);
  const internal = isFeatureInternal(sourceName, sources);
  if (internal) {
    const original = await read(file, 'utf8');
    if (/export\s+default[\s\S]*<Frame\b/.test(original))
      throw Error(
        `${relative(config, file)}: feature-internal source must not export Frame defaults; move frames to index.tsx`,
      );
    return {
      observationDynamic,
      esm,
      impactDynamic: moduleDynamic || vendorInitialized || opaqueExecution || esm,
      frames: [],
      parts,
      dependencies: [...dependencies],
      imports: [...imports].sort(lexical),
      css: '',
      tokenCss: '',
      cssWithoutTokens: '',
      cssBeforeTokens: '',
      cssAfterTokens: '',
    };
  }
  if (typeof mod.default !== 'function' && !(allowEmpty && mod.default === undefined))
    throw Error(`${relative(config, file)}: export a default function returning Frames`);
  const { value: authored, dynamic: renderDynamic } = await observeBuildReads(() =>
    mod.default === undefined
      ? []
      : adapter
        ? adapter.renderFrames(mod as { default: () => unknown }, kitContext!, {
            relativeFile: relative(config, file),
            framesOnly,
            allowEmpty,
          })
        : (() => {
            const value = mod.default!();
            const items = (Array.isArray(value) ? value.flat(Infinity) : [value]).filter(v => v != null && v !== false);
            if (!items.length && !allowEmpty)
              throw Error(`${relative(config, file)}: default export must return at least one Frame`);
            return items as AuthoredFrame[];
          })(),
  );
  const frames = authored.flatMap(frame => {
    try {
      return expandSamples(frame);
    } catch (error) {
      throw Error(`${relative(config, file)}: ${frame?.name ?? '-'}: ${(error as Error).message}`);
    }
  });
  const names = new Set();
  const study = isStudySource(sourceName);
  for (const frame of frames) {
    try {
      validateFrame(frame, study);
      if (names.has(frame.name)) throw Error(`Duplicate frame name ${frame.name}`);
      names.add(frame.name);
    } catch (error) {
      throw Error(`${relative(config, file)}: ${frame?.name ?? '-'}: ${(error as Error).message}`);
    }
  }
  if (framesOnly || (allowEmpty && !frames.length)) return { frames };
  const tokenFile = path.join(base, 'tokens.css');
  dependencies.add(tokenFile);
  const tokenSource = await read(tokenFile, 'utf8'),
    tokens = snapshot ? parseTokens(tokenSource) : loadTokens(config);
  const cssImports = [...extraCss.keys()]
    .map(file => `@import ${JSON.stringify('./' + relative({ root: physicalRoot }, file))};`)
    .join('\n');
  const compiler = await compile(
    `${tailwindThemeCss}\n${themeCss(tokens, { mode: config.kit ? config.kit.tokens : 'strict' })}\n${tailwindPreflightCss}\n@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));\n${cssImports}\n@tailwind utilities;`,
    {
      base: physicalRoot,
      async loadStylesheet(id, importerBase) {
        if (id === 'tailwindcss') return { path: id, base: importerBase, content: '' };
        const file = kitStylesheetPath(id, importerBase, physicalRoot, files ? name => name : realpathSync);
        dependencies.add(file);
        return { path: file, base: path.dirname(file), content: extraCss.get(file) ?? (await read(file, 'utf8')) };
      },
    },
  );
  const classes = [
    ...new Set(
      frames.flatMap(f =>
        [...f.html.matchAll(/\bclass="([^"]*)"/g)].flatMap(m => decodeHTML(m[1]).split(/\s+/).filter(Boolean)),
      ),
    ),
  ];
  const utilities = compiler.build(classes);
  const defaults =
    'html,body{margin:0;font-family:var(--font-ui);color:var(--text);background:var(--canvas)}[data-adg-frame]{display:flex;align-items:flex-start;position:relative;background:var(--canvas)}[data-adg-frame]>*,svg{flex-shrink:0} @media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}';
  const hasSprings = [...tokens.light.keys()].some(name => /^--motion-spring-.+-(?:duration|bounce)$/.test(name));
  const generated = hasSprings ? motionTokenCss(motionPrimitives(tokens).generated) : '';
  const cssAfterTokens = `\n${generated}${defaults}`;
  const css = `${utilities}\n${tokenSource}${cssAfterTokens}`;
  for (const frame of frames as BuiltFrame[]) {
    frame.document = theme => frameDocument(frame, theme, css);
    if (write) {
      const destination = path.join(
        config.output,
        path.relative(base, file).replace(/\.tsx$/, ''),
        `${encodeURIComponent(frame.name)}.html`,
      );
      mkdirSync(path.dirname(destination), { recursive: true });
      writeFileSync(destination, frame.document('light'));
    }
  }
  return {
    ...(observationDynamic || moduleDynamic || renderDynamic || vendorInitialized ? { observationDynamic: true } : {}),
    esm,
    impactDynamic: moduleDynamic || renderDynamic || vendorInitialized || opaqueExecution || esm,
    frames: frames as BuiltFrame[],
    parts,
    dependencies: [...dependencies],
    imports: [...imports].sort(lexical),
    css,
    tokenCss: tokenSource,
    cssWithoutTokens: `${utilities}${cssAfterTokens}`,
    cssBeforeTokens: `${utilities}\n`,
    cssAfterTokens,
  };
}
