import { normalizeSceneProvider } from './scene-provider.ts';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { pathToFileURL } from 'node:url';
import { isBuiltin } from 'node:module';
import type { Page } from 'playwright';
import { parse } from '@babel/parser';
import type { Node } from '@babel/types';
import { build, transform } from 'esbuild';
import { sourceDirectories, archFiles } from './project.ts';
import { resolveDiffPolicy } from './diff-policy.ts';
import { normalizeKitConfig } from './kit/config.ts';

const metadata = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};
export const VERSION = metadata.version;
export const UPDATE = 'npm install -g @whzxc/agent-design-gallery';
export const CONFIG_NAMES = ['adg.config.mjs', 'adg.config.js', 'adg.config.ts'];
export const configFile = (directory: string) =>
  CONFIG_NAMES.map(name => path.join(directory, name)).find(file =>
    statSync(file, { throwIfNoEntry: false })?.isFile(),
  );

export const LEGACY_CONFIG_NAMES = ['sdg.config.mjs', 'sdg.config.js', 'sdg.config.ts'];
export function legacyConfigFile(directory: string) {
  return LEGACY_CONFIG_NAMES.map(name => path.join(directory, name)).find(existsSync);
}
export function requireMigration(directory: string) {
  const old = legacyConfigFile(directory);
  if (old && !CONFIG_NAMES.some(name => existsSync(path.join(directory, name)))) {
    throw new CliError(
      'MIGRATION_REQUIRED',
      `Found ${old}; run adg migrate ${JSON.stringify(directory)} before using this project.`,
      { context: { project: directory } },
    );
  }
}

export function discoverRoot(cwd = process.cwd()) {
  let directory = path.resolve(cwd),
    packageRoot;
  while (true) {
    requireMigration(directory);
    if (configFile(directory)) return directory;
    if (!packageRoot && existsSync(path.join(directory, 'package.json'))) packageRoot = directory;
    const parent = path.dirname(directory);
    if (parent === directory) return packageRoot ?? path.resolve(cwd);
    directory = parent;
  }
}

type VersionParts = [number, number, number, string?];

function versionParts(value: string): VersionParts {
  const match = value.match(/^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/);
  if (!match) throw new CliError('CONFIG_INVALID', `Invalid version ${value}; use major.minor.patch in requires`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4]];
}
function order(a: VersionParts, b: VersionParts) {
  for (const i of [0, 1, 2] as const) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  if (a[3] === b[3]) return 0;
  if (!a[3]) return 1;
  if (!b[3]) return -1;
  const x = a[3].split('.'),
    y = b[3].split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const nx = /^\d+$/.test(x[i]),
      ny = /^\d+$/.test(y[i]);
    return nx && ny ? Math.sign(Number(x[i]) - Number(y[i])) : nx !== ny ? (nx ? -1 : 1) : x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

function satisfies(version: string, range: unknown) {
  const actual = versionParts(version);
  if (typeof range !== 'string' || !range.trim())
    throw new CliError('CONFIG_INVALID', 'Invalid requires; use a range such as >=0.3.0');
  const alternatives = range.split('||').map(branch => {
    const terms = branch
      .trim()
      .replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1')
      .split(/\s+/);
    return terms
      .map(term => {
        if (term === '*') return !actual[3];
        const match = term.match(/^(>=|<=|>|<|=|\^|~)?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/);
        if (!match)
          throw new CliError(
            'CONFIG_INVALID',
            `Unsupported requires ${range}; use comparisons with full versions, such as >=0.3.0`,
          );
        const target = versionParts(match[2]),
          delta = order(actual, target),
          op = match[1] ?? '=';
        if (actual[3] && (!target[3] || actual.slice(0, 3).some((v, i) => v !== target[i]))) return false;
        if (op === '^' || op === '~') {
          const upper: VersionParts = [...target];
          upper[3] = undefined;
          const index = op === '~' ? 1 : target[0] ? 0 : target[1] ? 1 : 2;
          upper[index]++;
          for (let i = index + 1; i < 3; i++) upper[i] = 0;
          return delta >= 0 && order(actual, upper) < 0;
        }
        const comparisons: Record<string, boolean> = {
          '=': delta === 0,
          '>=': delta >= 0,
          '<=': delta <= 0,
          '>': delta > 0,
          '<': delta < 0,
        };
        return comparisons[op];
      })
      .every(Boolean);
  });
  return alternatives.some(Boolean);
}

export function viewport(value: unknown) {
  const match = typeof value === 'string' && value.match(/^([1-9]\d*)x([1-9]\d*)$/);
  if (!match)
    throw new CliError(
      'CONFIG_INVALID',
      `Invalid viewport ${String(value)}; use <width>x<height>, for example 1280x800`,
    );
  return { width: Number(match[1]), height: Number(match[2]) };
}
let configEvaluation = 0;
const dynamicImport = /\bimport\s*(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)\s*)*\(/;

function rebaseDynamicImports(code: string, moduleUrl: string) {
  const edits: { offset: number; text: string }[] = [];
  const begin = `((specifier) => typeof specifier === 'string' && /^\\.\\.?\\//.test(specifier) ? new URL(specifier, ${moduleUrl}).href : specifier)((`;
  function visit(value: unknown) {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== 'object' || !('type' in value)) return;
    const node = value as Node;
    if (node.type === 'ImportExpression' && node.source.type !== 'StringLiteral') {
      edits.push({ offset: node.source.start!, text: begin }, { offset: node.source.end!, text: '))' });
    }
    Object.values(node).forEach(visit);
  }
  visit(parse(code, { sourceType: 'unambiguous', plugins: ['jsx'], createImportExpressions: true }));
  for (const { offset, text } of edits.sort((a, b) => b.offset - a.offset))
    code = code.slice(0, offset) + text + code.slice(offset);
  return code;
}

async function importConfig(file: string, fresh: boolean): Promise<unknown> {
  const typescript = file.endsWith('.ts');
  const evaluation = fresh ? ++configEvaluation : null;
  if (
    !typescript ||
    (Boolean(process.features?.typescript) &&
      !file.split(path.sep).includes('node_modules') &&
      !realpathSync(file).split(path.sep).includes('node_modules'))
  ) {
    try {
      const info = statSync(file),
        url = pathToFileURL(file);
      url.searchParams.set('revision', `${info.mtimeMs}-${info.size}${evaluation === null ? '' : `-${evaluation}`}`);
      return (await import(url.href)).default;
    } catch (error) {
      if (!typescript) throw error;
    }
  }
  const result = await build({
    entryPoints: [file],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
    plugins: [
      {
        name: 'config-imports',
        setup(api) {
          api.onResolve({ filter: /.*/ }, async args => {
            if (args.kind === 'entry-point' || args.pluginData === 'config-resolution') return;
            if (isBuiltin(args.path) || args.path.startsWith('file:')) return { path: args.path, external: true };
            const bare = !args.path.startsWith('.') && !path.isAbsolute(args.path);
            if (!bare && !/\.[cm]?js(?:[?#]|$)/.test(args.path)) return;
            const resolved = await api.resolve(args.path, {
              importer: args.importer,
              kind: args.kind,
              resolveDir: args.resolveDir,
              pluginData: 'config-resolution',
            });
            if (resolved.errors.length) return { errors: resolved.errors };
            return {
              path:
                (path.isAbsolute(resolved.path) ? pathToFileURL(resolved.path).href : resolved.path) + resolved.suffix,
              external: true,
            };
          });
          api.onLoad({ filter: /\.[cm]?tsx?$/ }, async ({ path: sourceFile }) => {
            const source = readFileSync(sourceFile, 'utf8');
            if (!source.includes('import.meta') && !dynamicImport.test(source)) return;
            const moduleUrl = JSON.stringify(pathToFileURL(sourceFile).href);
            const { code } = await transform(source, {
              loader: sourceFile.endsWith('.tsx') ? 'tsx' : 'ts',
              sourcefile: sourceFile,
              jsx: 'preserve',
              define: {
                'import.meta.url': moduleUrl,
                'import.meta.filename': JSON.stringify(sourceFile),
                'import.meta.dirname': JSON.stringify(path.dirname(sourceFile)),
              },
            });
            return {
              contents: dynamicImport.test(code) ? rebaseDynamicImports(code, moduleUrl) : code,
              loader: sourceFile.endsWith('.tsx') ? 'jsx' : 'js',
              resolveDir: path.dirname(sourceFile),
            };
          });
        },
      },
    ],
  });
  return (
    await import(
      `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}${evaluation === null ? '' : `#${evaluation}`}`
    )
  ).default;
}
interface CheckOptions {
  archMaxEdges?: number;
  compareFixtures?: false | 'warn' | 'error';
  expressiveBudget?: number;
  importDirection?: boolean;
  lifecycle?: boolean;
  singleConsumer?: boolean;
  sourceHygiene?: unknown;
  strictLayers?: boolean;
  strictMotion?: boolean;
}

export interface CompareFixture {
  url: string;
  theme: 'light' | 'dark';
  locale: string;
  clock: string;
  timezone?: string;
}

type Awaitable<T> = T | Promise<T>;
type StopComparison = () => Awaitable<void>;

export interface CompareOptions {
  port: number;
  viewport: string;
  block?: string[];
  start?: (options: { port: number; root: string }) => Awaitable<
    | StopComparison
    | {
        stop: StopComparison;
        port?: number;
        url?: string;
      }
  >;
  fixture?: (name: string) => Awaitable<CompareFixture | { scene: string; theme: 'light' | 'dark' }>;
  ready?: (page: Page, fixtureName: string) => Awaitable<void>;
  texts?: (page: Page) => Awaitable<{ text: string; x: number; y: number; width: number; height: number }[]>;
}

export interface RawConfig {
  name?: string;
  requires?: string;
  arch?: string | false;
  design?: string;
  output?: string;
  sources?: string[];
  check?: CheckOptions;
  compare?: Partial<CompareOptions>;
  diff?: Parameters<typeof resolveDiffPolicy>[0];
  sceneProvider?: Parameters<typeof normalizeSceneProvider>[0];
  kit?: unknown;
}

export async function loadConfig(
  cwd = process.cwd(),
  { checkVersion = true, discover = true, fresh = false, sceneRuntime = false } = {},
) {
  const root = discover ? discoverRoot(cwd) : path.resolve(cwd),
    file = configFile(root);
  if (!discover) requireMigration(root);
  let loaded: unknown = {};
  if (file) {
    try {
      loaded = await importConfig(file, fresh);
    } catch (error) {
      throw new CliError(
        'CONFIG_INVALID',
        `Cannot load ${file}: ${error instanceof Error ? error.message : String(error)}; fix ${path.basename(file)}`,
        {
          cause: error,
        },
      );
    }
  }
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded))
    throw new CliError('CONFIG_INVALID', 'Export a default object from the ADG config.');
  const config = loaded as RawConfig;
  if (config.name !== undefined && (typeof config.name !== 'string' || !config.name.trim()))
    throw new CliError('CONFIG_INVALID', 'Set name to a non-empty project name in the ADG config');
  const compatible = config.requires === undefined || satisfies(VERSION, config.requires);
  if (checkVersion && !compatible)
    throw new CliError(
      'VERSION_UNSATISFIED',
      `ADG ${VERSION} does not satisfy requires ${config.requires}; run ${UPDATE}`,
    );
  for (const key of ['design', 'output', 'arch'] as const)
    if (
      config[key] !== undefined &&
      !(key === 'arch' && config[key] === false) &&
      (typeof config[key] !== 'string' || !String(config[key]).trim())
    )
      throw new CliError('CONFIG_INVALID', `Set ${key} to a directory path in adg.config.mjs`);
  if (config.check !== undefined && (!config.check || typeof config.check !== 'object' || Array.isArray(config.check)))
    throw new CliError('CONFIG_INVALID', 'Set check to an object in adg.config.mjs');
  if (config.check?.importDirection !== undefined && typeof config.check.importDirection !== 'boolean')
    throw new CliError('CONFIG_INVALID', 'Set check.importDirection to true or false in adg.config.mjs');
  for (const key of ['strictLayers', 'strictMotion', 'lifecycle', 'singleConsumer'] as const)
    if (config.check?.[key] !== undefined && typeof config.check[key] !== 'boolean')
      throw new CliError('CONFIG_INVALID', `Set check.${key} to true or false in adg.config.mjs`);
  if (config.check?.compareFixtures !== undefined && ![false, 'warn', 'error'].includes(config.check.compareFixtures))
    throw new CliError('CONFIG_INVALID', 'Set check.compareFixtures to false, "warn" or "error" in adg.config.mjs');
  const compare: CompareOptions = { port: 5188, viewport: '1280x800', ...config.compare };
  viewport(compare.viewport);
  if (!Number.isInteger(compare.port) || compare.port < 0 || compare.port > 65535)
    throw new CliError('CONFIG_INVALID', 'Set compare.port to an integer from 0 to 65535 in adg.config.mjs');
  for (const key of ['start', 'fixture', 'ready', 'texts'] as const)
    if (compare[key] !== undefined && typeof compare[key] !== 'function')
      throw new CliError('CONFIG_INVALID', `Set compare.${key} to a function in adg.config.mjs`);
  if (
    compare.block !== undefined &&
    (!Array.isArray(compare.block) || compare.block.some(value => typeof value !== 'string'))
  )
    throw new CliError('CONFIG_INVALID', 'Set compare.block to an array of request patterns in adg.config.mjs');
  if (
    config.check?.archMaxEdges !== undefined &&
    (!Number.isInteger(config.check.archMaxEdges) || config.check.archMaxEdges < 0)
  )
    throw new CliError('CONFIG_INVALID', 'Set check.archMaxEdges to a non-negative integer in adg.config.mjs');
  if (
    config.check?.expressiveBudget !== undefined &&
    (!Number.isInteger(config.check.expressiveBudget) || config.check.expressiveBudget < 0)
  )
    throw new CliError('CONFIG_INVALID', 'Set check.expressiveBudget to a non-negative integer in adg.config.mjs');
  if (
    typeof config.arch === 'string' &&
    (path.isAbsolute(config.arch) || path.relative(root, path.resolve(root, config.arch)).startsWith('..'))
  )
    throw new CliError('CONFIG_INVALID', 'Set arch to a project-root-relative directory in adg.config.mjs');
  const arch = config.arch === false ? false : path.resolve(root, config.arch ?? 'arch');
  const design = path.resolve(root, config.design ?? 'design');
  const sceneProvider = normalizeSceneProvider(config.sceneProvider, { runtime: sceneRuntime });
  const kit = normalizeKitConfig(config.kit, root);
  const sourceHygiene =
    config.check?.sourceHygiene === undefined
      ? undefined
      : (await import('./source-hygiene.ts')).normalizeSourceHygiene(config.check.sourceHygiene);
  return {
    root,
    name: config.name ?? path.basename(root),
    requires: config.requires ?? null,
    compatible,
    archDirectory: arch,
    arch: arch && (config.arch !== undefined || archFiles(arch).length) ? arch : (false as const),
    sources: sourceDirectories({ ...config, design }),
    design,
    output: path.resolve(root, config.output ?? 'output/design'),
    check: {
      archMaxEdges: 30,
      importDirection: true,
      strictLayers: false,
      strictMotion: false,
      lifecycle: false,
      singleConsumer: true,
      ...config.check,
      ...(sourceHygiene ? { sourceHygiene } : {}),
    },
    compare,
    diff: resolveDiffPolicy(config.diff),
    sceneProvider,
    ...(kit ? { kit } : {}),
  };
}

export type ProjectConfig = Awaited<ReturnType<typeof loadConfig>>;
