import { moduleURL } from '../../module-url.ts';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { CliError } from '../../cli-output.ts';
import { isSourcePath, rejectLegacy } from '../project.ts';
import {
  isInNodeModules,
  isKitAllowedFile,
  isKitUiFile,
  isWithinDirectory,
  matchesAllowedPackage,
  resolveKitAlias,
} from './config.ts';
import { renderReactFrames } from './react-runtime.ts';
import { loadVendor, VENDOR_GENERATION_TOKEN, VENDOR_GLOBAL } from './vendor.ts';
import {
  buildDigest,
  buildEnvironmentRoot,
  buildEnvironmentFiles,
  optionalBuildBytes,
  installedBuildInputs,
} from '../build-inputs.ts';
import {
  version as esbuildVersion,
  type BuildOptions,
  type Metafile,
  type OnLoadArgs,
  type OnLoadResult,
  type OnResolveArgs,
  type OnResolveResult,
  type Plugin,
  type PluginBuild,
} from 'esbuild';
import type { KitConfig } from './config.ts';
import type { BuildConfig, BuildFiles, BuildRead } from '../build.ts';
import { observationDynamicCode } from '../observation-dynamic.ts';

const reactRuntimeFile = fileURLToPath(moduleURL('./react-runtime', import.meta.url));
const vendorFingerprint = buildDigest(
  Buffer.concat(
    ['./react', './react-runtime', './vendor', './html-markers', '../dynamic-reads', '../build-inputs'].map(file =>
      readFileSync(moduleURL(file, import.meta.url)),
    ),
  ),
);
const REACT_PACKAGE_SPECIFIERS = new Set([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  'react-dom/server',
]);

const RESOLVE_EXTENSIONS = [
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '/index.tsx',
  '/index.ts',
  '/index.jsx',
  '/index.js',
  '/index.mjs',
];

type ReactConfig = BuildConfig & { kit: KitConfig };
type ReactUrls = ReturnType<typeof resolveReactUrls>;

interface ReactBuildOptions {
  config: ReactConfig;
  file: string;
  base: string;
  physicalRoot: string;
  files?: BuildFiles;
  snapshot?: Map<string, Buffer | null | undefined>;
  read: BuildRead;
  dependencies: Set<string>;
  imports: Set<string>;
  sources: string[];
  allowLegacy: boolean;
  extraCss: Map<string, string>;
  registeredSource: (file: string, sourcePath: string, original: string) => Promise<OnLoadResult>;
  externalPackages?: boolean;
}

function resolveLocalFile(requested: string, files?: BuildFiles) {
  const candidates = [requested, ...RESOLVE_EXTENSIONS.map(ext => requested + ext)];
  if (/\.m?js$/.test(requested)) {
    const stem = requested.replace(/\.m?js$/, '');
    candidates.push(`${stem}.tsx`, `${stem}.ts`, `${stem}.mts`);
  }
  return candidates.find(candidate =>
    files ? files.has(candidate) : statSync(candidate, { throwIfNoEntry: false })?.isFile(),
  );
}

function resolveReactUrls(physicalRoot: string) {
  const anchor = path.join(physicalRoot, 'package.json');
  const req = createRequire(existsSync(anchor) ? pathToFileURL(anchor).href : path.join(physicalRoot, '_adg_.js'));
  function resolvePkg(spec: string): string;
  function resolvePkg(spec: string, required: false): string | null;
  function resolvePkg(spec: string, required = true) {
    try {
      return pathToFileURL(req.resolve(spec)).href;
    } catch (error) {
      if (!required) return null;
      throw new CliError(
        'SOURCE_BUILD_FAILED',
        `Kit engine "react" requires "${spec}" installed in the project root node_modules`,
        { cause: error },
      );
    }
  }
  return {
    react: resolvePkg('react'),
    'react/jsx-runtime': resolvePkg('react/jsx-runtime'),
    'react/jsx-dev-runtime': resolvePkg('react/jsx-dev-runtime'),
    'react-dom/server': resolvePkg('react-dom/server'),
    'react-dom': resolvePkg('react-dom', false),
    'react-dom/client': resolvePkg('react-dom/client', false),
    runtimeHelper: pathToFileURL(reactRuntimeFile).href,
  };
}

function kitModule(name: string, urls: ReactUrls): OnLoadResult | undefined {
  const helper = JSON.stringify(urls.runtimeHelper);
  const reactUrl = JSON.stringify(urls.react);
  const jsxUrl = JSON.stringify(urls['react/jsx-runtime']);
  if (name === 'adg:plain-jsx/jsx-dev-runtime') {
    return {
      loader: 'js',
      contents: `import { jsx, jsxs, Fragment } from ${jsxUrl};
export { Fragment };
export const jsxDEV = (type, props, key, isStatic) => (isStatic ? jsxs : jsx)(type, props, key);`,
    };
  }
  if (name === 'adg:react-adg') {
    return {
      loader: 'js',
      contents: `import * as __R from ${reactUrl};
import { createReactAdgModule } from ${helper};
const __mod = createReactAdgModule(__R);
export const Frame = __mod.Frame;
export const Icon = __mod.Icon;
export const registerComponent = __mod.registerComponent;
export const registerArtwork = __mod.registerArtwork;
export const artwork = __mod.artwork;
`,
    };
  }
  if (name === 'adg:design-jsx/jsx-runtime' || name === 'adg:design-jsx/jsx-dev-runtime' || name === 'adg:view-jsx') {
    return {
      loader: 'js',
      contents: `import * as __R from ${reactUrl};
import * as __J from ${jsxUrl};
import { createDesignJsxRuntime } from ${helper};
const __rt = createDesignJsxRuntime(__R, __J, ${name === 'adg:view-jsx'});
export const Fragment = __rt.Fragment;
export const jsx = __rt.jsx;
export const jsxs = __rt.jsxs;
export const jsxDEV = __rt.jsxDEV;
`,
    };
  }
  if (name === 'adg:kit-jsx/jsx-runtime' || name === 'adg:kit-jsx/jsx-dev-runtime') {
    return {
      loader: 'js',
      contents: `import * as __J from ${jsxUrl};
import { createKitJsxRuntime } from ${helper};
const __rt = createKitJsxRuntime(__J);
export const Fragment = __rt.Fragment;
export const jsx = __rt.jsx;
export const jsxs = __rt.jsxs;
export const jsxDEV = __rt.jsxDEV;
`,
    };
  }
  if (name === 'adg:kit-react') {
    return {
      loader: 'js',
      contents: `import * as __R from ${reactUrl};
import __D from ${reactUrl};
import { wrapKitCreateElement } from ${helper};
export * from ${reactUrl};
const __base = __D ?? __R;
export const createElement = wrapKitCreateElement(__R.createElement ?? __base.createElement);
export default Object.assign({}, __base, { createElement });
`,
    };
  }
  return undefined;
}

function projectPackageSpecifiers(config: ReactConfig, physicalRoot: string, base: string) {
  const found = new Set<string>();
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g;
  const visit = (directory: string) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(file);
        continue;
      }
      if (!/\.[cm]?[jt]sx?$/.test(entry.name) || /\.d\.[cm]?ts$/.test(entry.name)) continue;
      for (const [, specifier] of readFileSync(file, 'utf8').matchAll(pattern)) {
        if (specifier.startsWith('.') || !matchesAllowedPackage(specifier, config.kit.packages)) continue;
        if (/\.(?![cm]?js$)[a-z0-9]+$/i.test(specifier) || specifier.includes('?')) continue;
        found.add(specifier);
      }
    }
  };
  for (const directory of new Set([base, ...config.kit.roots.map((root: string) => path.resolve(physicalRoot, root))]))
    visit(directory);
  return [...found];
}

const environmentByConfig = new WeakMap<BuildConfig, { root: string; design: string; value: string }>();
function vendorEnvironment(config: BuildConfig, root: string, design: string, boundary = buildEnvironmentRoot(root)) {
  const prior = environmentByConfig.get(config);
  if (prior && prior.root === root && prior.design === design) return prior.value;
  const manifests = buildEnvironmentFiles(root, boundary).map(file => {
    const bytes = optionalBuildBytes(file);
    return [path.relative(root, file), bytes && buildDigest(bytes)];
  });
  const packages = [...REACT_PACKAGE_SPECIFIERS, ...config.kit!.packages];
  const value = JSON.stringify([manifests, installedBuildInputs(root, packages), config.kit]);
  environmentByConfig.set(config, { root, design, value });
  return value;
}

export const reactAdapter = {
  engine: 'react',
  runtimePackages: [...REACT_PACKAGE_SPECIFIERS],

  vendorEnvironment,

  esbuildOptions(): Pick<BuildOptions, 'jsx' | 'jsxImportSource' | 'jsxDev' | 'define'> {
    return {
      jsx: 'automatic',
      jsxImportSource: 'react',
      jsxDev: true,
      define: { 'process.env.NODE_ENV': '"production"' },
    };
  },

  runtimeDts() {
    return `export type Content = unknown;
export type Capture = ({ region: string; selector?: never; page?: never } | { selector: string; region?: never; page?: never } | { page: true; region?: never; selector?: never }) & { viewport?: string; origin?: string; clicks?: string[] };
export interface FrameParent { source: string; frame: string; selector: string }
export type FrameKind = 'screen' | 'specimen' | 'host';
export interface FrameProps { name: string; kind?: FrameKind; width?: number; height?: number; fixture?: string; capture?: Capture; parent?: FrameParent; note?: string; locale?: string; proposed?: string; expressive?: string; group?: string; variant?: string; title?: string; entry?: string; stateOf?: string; variants?: readonly (Pick<FrameProps, 'name' | 'title' | 'variant' | 'note' | 'links' | 'subjects'> & { children: Content })[]; samples?: readonly { name: string; title?: string; fixture: string; state: string; capture?: Capture }[]; subjects?: string; links?: Record<string, string | { to: string; title?: string }>; children?: Content }
export interface IconProps { "data-adg-id"?: string; name: string; size?: number; class?: string; className?: string }
export type FrameInput = Omit<FrameProps, 'name'> & ({ name: string } | { name?: never; variants: NonNullable<FrameProps['variants']> });
export function Frame(props: FrameInput): any;
export function Icon(props: IconProps): any;
`;
  },

  async createBuildContext({
    config,
    file,
    base,
    physicalRoot,
    files,
    read,
    dependencies,
    imports,
    sources,
    allowLegacy,
    extraCss,
    registeredSource,
    externalPackages = true,
  }: ReactBuildOptions) {
    const urls = resolveReactUrls(physicalRoot);
    // Why: React's CJS entrypoints select prod vs dev synchronously from process.env.NODE_ENV on first require.
    const requireReact = createRequire(urls.react);
    const nodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      for (const [specifier, url] of Object.entries(urls)) {
        if (!url || specifier === 'runtimeHelper') continue;
        try {
          requireReact(fileURLToPath(url));
        } catch (error) {
          if (!['ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE'].includes((error as NodeJS.ErrnoException).code!))
            throw error;
        }
      }
    } finally {
      if (nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = nodeEnv;
    }
    const packageJson = path.join(physicalRoot, 'package.json');
    if (files ? files.has(packageJson) : existsSync(packageJson)) {
      dependencies.add(packageJson);
      await read(packageJson, 'utf8');
    }

    const viewRoots = config.kit.owners.map(dir => path.resolve(physicalRoot, dir));
    const isView = (file: string) =>
      file.endsWith('.tsx') &&
      viewRoots.some(dir => isWithinDirectory(file, dir)) &&
      !isWithinDirectory(file, base) &&
      !isKitUiFile(file, config.kit, physicalRoot);
    const resolveReact = (args: OnResolveArgs): OnResolveResult | null => {
      if (args.namespace === 'adg-kit') {
        if (REACT_PACKAGE_SPECIFIERS.has(args.path) && urls[args.path as keyof ReactUrls]) {
          return { path: urls[args.path as keyof ReactUrls]!, external: true };
        }
        if (args.path === urls.runtimeHelper || args.path.startsWith('file://')) {
          return { path: args.path, external: true };
        }
      }
      if (!REACT_PACKAGE_SPECIFIERS.has(args.path)) return null;
      const url = urls[args.path as keyof ReactUrls];
      if (!url) {
        return { errors: [{ text: `React package ${args.path} is unavailable in project node_modules` }] };
      }
      if (args.importer && isWithinDirectory(args.importer, base)) {
        if (args.path === 'react/jsx-runtime') return { path: 'adg:design-jsx/jsx-runtime', namespace: 'adg-kit' };
        if (args.path === 'react/jsx-dev-runtime')
          return { path: 'adg:design-jsx/jsx-dev-runtime', namespace: 'adg-kit' };
        return { path: url, external: true };
      }
      if (args.importer && isKitUiFile(args.importer, config.kit, physicalRoot)) {
        if (args.path === 'react/jsx-runtime') return { path: 'adg:kit-jsx/jsx-runtime', namespace: 'adg-kit' };
        if (args.path === 'react/jsx-dev-runtime') return { path: 'adg:kit-jsx/jsx-dev-runtime', namespace: 'adg-kit' };
        if (args.path === 'react') return { path: 'adg:kit-react', namespace: 'adg-kit' };
        return { path: url, external: true };
      }
      if ((args.path === 'react/jsx-dev-runtime' || args.path === 'react/jsx-runtime') && isView(args.importer))
        return { path: 'adg:view-jsx', namespace: 'adg-kit' };
      if (args.path === 'react/jsx-dev-runtime') return { path: 'adg:plain-jsx/jsx-dev-runtime', namespace: 'adg-kit' };
      return { path: url, external: true };
    };
    const loadKitModule = (args: OnLoadArgs) => kitModule(args.path, urls);

    const vendorSpecifiers = new Set<string>();
    // Why: esbuild loads plugins concurrently, so replay CSS imports in metafile import-graph order for deterministic cascade.
    const cssImports = new Map<string, string>();
    const collectCss = (metafile: Metafile) => {
      const inputs = metafile.inputs,
        imported = new Set(Object.values(inputs).flatMap(input => input.imports.map(item => item.path)));
      const order: string[] = [],
        seen = new Set();
      const visit = (name: string) => {
        if (seen.has(name) || !inputs[name]) return;
        seen.add(name);
        for (const item of inputs[name].imports) visit(item.path);
        order.push(name);
      };
      for (const name of Object.keys(inputs)) if (!imported.has(name)) visit(name);
      const rank = (file: string) => {
        const index = order.indexOf(`kit-css:${file}`);
        return index < 0 ? order.length : index;
      };
      for (const file of [...cssImports.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)))
        if (!extraCss.has(file)) extraCss.set(file, cssImports.get(file)!);
    };
    const vendorPackage = async (api: PluginBuild, args: OnResolveArgs) => {
      const result = await api.resolve(args.path, {
        kind: args.kind,
        importer: args.importer,
        resolveDir: args.resolveDir,
        pluginData: { adgPackageProbe: true },
      });
      if (result.errors.length || result.external || !/\.[cm]?js$/.test(result.path)) return undefined;
      vendorSpecifiers.add(args.path);
      return { path: args.path, namespace: 'adg-vendor-ref' };
    };
    const vendorPlugin: Plugin = {
      name: 'adg-kit-vendor',
      setup(api) {
        api.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, args => resolveReact(args) ?? undefined);
        api.onResolve({ filter: /.*/, namespace: 'adg-kit' }, args => resolveReact(args) ?? undefined);
        api.onLoad({ filter: /.*/, namespace: 'adg-kit' }, loadKitModule);
      },
    };
    const link = async (executable: string) => {
      if (!vendorSpecifiers.size) return { executable, dynamic: false, initialized: false };
      const environment = config.vendorEnvironment ?? vendorEnvironment(config, physicalRoot, base);
      const key = JSON.stringify([vendorFingerprint, reactRuntimeFile, esbuildVersion, 'production', environment]);
      const { generation, dynamic, initialized } = await loadVendor(key, [...vendorSpecifiers], {
        plugin: vendorPlugin,
        resolveDir: physicalRoot,
        dynamic: observationDynamicCode,
        stateDirectory: config.vendorStateDirectory,
        seed: () => projectPackageSpecifiers(config, physicalRoot, base),
      });
      return { executable: executable.replaceAll(VENDOR_GENERATION_TOKEN, generation!), dynamic, initialized };
    };

    const plugin: Plugin = {
      name: 'adg-kit-react',
      setup(api) {
        api.onResolve({ filter: /.*/ }, args => {
          if (args.pluginData?.adgPackageProbe) return undefined;
          if (args.path === 'adg:self') return { path: args.importer };
          if (args.path.startsWith('adg:art-bytes:')) {
            return { path: args.path.slice('adg:art-bytes:'.length), namespace: 'art-bytes' };
          }
          if (args.path === 'adg') return { path: 'adg:react-adg', namespace: 'adg-kit' };

          const react = resolveReact(args);
          if (react) return react;

          if (args.importer && isInNodeModules(args.importer)) {
            return undefined;
          }

          if (args.path.startsWith('node:')) {
            return { errors: [{ text: `Node built-in ${args.path} is unavailable in design sources` }] };
          }

          const urlImport = args.path.endsWith('?url');
          const cleanSpecifier = urlImport ? args.path.slice(0, -4) : args.path;
          const aliasTarget = !cleanSpecifier.startsWith('.')
            ? resolveKitAlias(cleanSpecifier, config.kit, physicalRoot)
            : null;

          if (args.kind !== 'entry-point' && !cleanSpecifier.startsWith('.') && !aliasTarget) {
            if (matchesAllowedPackage(args.path, config.kit.packages)) {
              return externalPackages && !urlImport && args.kind !== 'require-call'
                ? vendorPackage(api, args)
                : undefined;
            }
            return {
              errors: [
                {
                  text: `Package ${args.path} is not allowed; add it to kit.packages or map an alias in kit.paths in adg.config.mjs`,
                },
              ],
            };
          }

          const requested =
            args.kind === 'entry-point'
              ? path.resolve(cleanSpecifier)
              : (aliasTarget ?? path.resolve(args.resolveDir, cleanSpecifier));

          let resolved = resolveLocalFile(requested, files);
          if (!resolved) return { errors: [{ text: `Cannot resolve ${args.path}` }] };
          if (!files) resolved = realpathSync(resolved);

          const inDesign = isWithinDirectory(resolved, base);
          const inKit =
            isWithinDirectory(resolved, physicalRoot) && isKitAllowedFile(resolved, config.kit, physicalRoot);
          if (!inDesign && !inKit) {
            return {
              errors: [
                {
                  text: `Import ${args.path} leaves design/ and configured kit roots; add its directory to kit.roots or kit.paths in adg.config.mjs`,
                },
              ],
            };
          }

          if (inDesign && !allowLegacy) {
            rejectLegacy(config, [path.join(config.design, path.relative(base, resolved))]);
          }

          dependencies.add(resolved);
          if (inDesign && args.importer === file) {
            const sourcePath = path.relative(base, resolved).split(path.sep).join('/');
            if (isSourcePath(sourcePath, sources)) imports.add(sourcePath);
          }

          if (urlImport) {
            if (!isWithinDirectory(resolved, path.join(base, 'art'))) {
              return { errors: [{ text: '?url imports must be under design/art/' }] };
            }
            return { path: resolved, namespace: 'art-url' };
          }

          if (resolved.endsWith('.css')) {
            if (inDesign) {
              return { errors: [{ text: `Stylesheet import ${args.path} is not allowed inside design/` }] };
            }
            return { path: resolved, namespace: 'kit-css' };
          }

          return { path: resolved };
        });

        api.onLoad({ filter: /.*/, namespace: 'adg-kit' }, loadKitModule);

        api.onLoad({ filter: /.*/, namespace: 'adg-vendor-ref' }, args => ({
          loader: 'js',
          contents: `module.exports = globalThis[${JSON.stringify(VENDOR_GLOBAL)}](${JSON.stringify(VENDOR_GENERATION_TOKEN)}, ${JSON.stringify(args.path)});\n`,
        }));

        api.onLoad({ filter: /.*/, namespace: 'kit-css' }, async args => {
          cssImports.set(args.path, await read(args.path, 'utf8'));
          return { contents: '', loader: 'js' };
        });

        api.onLoad({ filter: /.*/, namespace: 'art-bytes' }, async args => ({
          contents: await read(args.path),
          loader: 'dataurl',
        }));

        const artModule = (artFile: string): OnLoadResult => {
          const source = path.relative(base, artFile).split(path.sep).join('/');
          return {
            contents: `import data from ${JSON.stringify('adg:art-bytes:' + artFile)};import {registerArtwork} from 'adg';export default registerArtwork(data,${JSON.stringify(source)});`,
            loader: 'js',
          };
        };

        api.onLoad({ filter: /.*/, namespace: 'art-url' }, args => artModule(args.path));

        api.onLoad({ filter: /\.tsx$/ }, async args => {
          if (isInNodeModules(args.path)) return undefined;
          if (isWithinDirectory(args.path, base)) {
            const sourcePath = path.relative(base, args.path).split(path.sep).join('/');
            if (isSourcePath(sourcePath, sources)) {
              const original = await read(args.path, 'utf8');
              return registeredSource(args.path, sourcePath, original);
            }
          }
          const original = await read(args.path, 'utf8');
          if (isView(args.path))
            return registeredSource(args.path, path.relative(base, args.path).split(path.sep).join('/'), original);
          return { contents: original, loader: 'tsx' };
        });

        api.onLoad({ filter: /\.(?:[cm]?js|jsx|mts|cts|ts|json)$/ }, async args => {
          if (isInNodeModules(args.path)) return undefined;
          const ext = path.extname(args.path);
          const loader =
            ext === '.ts' || ext === '.mts' || ext === '.cts'
              ? 'ts'
              : ext === '.jsx'
                ? 'jsx'
                : ext === '.json'
                  ? 'json'
                  : 'js';
          return { contents: await read(args.path, 'utf8'), loader };
        });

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
    };

    return {
      plugin,
      urls,
      externalPackages,
      link,
      collectCss,
    };
  },

  async renderFrames(
    mod: Parameters<typeof renderReactFrames>[0],
    context: { urls: ReactUrls },
    { relativeFile, allowEmpty }: { relativeFile: string; framesOnly?: boolean; allowEmpty?: boolean },
  ) {
    const [React, ReactDOMServer] = await Promise.all([
      import(context.urls.react),
      import(context.urls['react-dom/server']),
    ]);
    return renderReactFrames(mod, { React, ReactDOMServer, relativeFile, allowEmpty });
  },
};
