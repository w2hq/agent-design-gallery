import { build, type Plugin } from 'esbuild';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isMainThread, threadId } from 'node:worker_threads';
import { defaultStateDirectory } from '../../state-directory.ts';
import { openCachedDirectory } from '../directory-cache.ts';
import { dynamicDefines, observeBuildReads } from '../dynamic-reads.ts';
import { installedBuildInputs } from '../build-inputs.ts';

export const VENDOR_GLOBAL = '__adgKitVendor';
export const VENDOR_GENERATION_TOKEN = '__ADG_KIT_VENDOR_GENERATION__';

const vendorRoot = path.join(tmpdir(), 'adg-kit-vendor');
const processDirectory = path.join(vendorRoot, String(process.pid));
type VendorOptions = {
  plugin: Plugin;
  resolveDir: string;
  stateDirectory?: string;
  dynamic: (source: string) => unknown;
  seed?: () => string[];
};
type Vendor = {
  specifiers: Set<string>;
  generation: string | null;
  failed: Set<string>;
  seeded: boolean;
  pending: Promise<void>;
  initialized?: Set<string>;
  dynamic?: Set<string>;
};
type Manifest = { list: string[]; outputs: Record<string, string[]> };
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const vendors = new Map<string, Vendor>();
const generations = new Map<string, Map<string, unknown>>(),
  leases = new Map<string, () => Promise<void>>();
let nextGeneration = 0,
  prepared = false;

(globalThis as typeof globalThis & { [VENDOR_GLOBAL]?: (generation: string, specifier: string) => unknown })[
  VENDOR_GLOBAL
] ??= (generation, specifier) => {
  const modules = generations.get(generation);
  if (!modules?.has(specifier))
    throw Error(`Kit package ${specifier} is not loaded for vendor generation ${generation}`);
  return modules.get(specifier);
};

function removeProcessVendors() {
  for (const file of leases.keys()) rmSync(file, { force: true });
  rmSync(processDirectory, { recursive: true, force: true });
}

export async function releaseVendorLeases() {
  await Promise.all([...leases.values()].map(close => close()));
  leases.clear();
}
if (isMainThread) process.once('exit', removeProcessVendors);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code! === 'EPERM';
  }
};

function prepare() {
  if (prepared) return;
  prepared = true;
  let entries: string[] = [];
  try {
    entries = readdirSync(vendorRoot);
  } catch {}
  for (const name of entries) {
    const pid = Number(name);
    if (Number.isInteger(pid) && pid !== process.pid && !alive(pid))
      rmSync(path.join(vendorRoot, name), { recursive: true, force: true });
  }
}

export class VendorUnavailable extends Error {}

async function buildVendor(
  list: string[],
  {
    plugin,
    resolveDir,
    key,
    stateDirectory,
  }: Pick<VendorOptions, 'plugin' | 'resolveDir' | 'stateDirectory'> & { key: string },
) {
  const packages = installedBuildInputs(resolveDir, list);
  const hash = createHash('sha256')
    .update(JSON.stringify([key, list, packages]))
    .digest('hex');
  const buildInto = async (staging: string) => {
    const result = await build({
      entryPoints: list.map((specifier, index) => ({ in: `adg-vendor-entry:${specifier}`, out: `entry-${index}` })),
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'node',
      outdir: staging,
      define: { ...dynamicDefines, 'process.env.NODE_ENV': '"production"' },
      outExtension: { '.js': '.mjs' },
      write: true,
      metafile: true,
      logLevel: 'silent',
      plugins: [
        {
          name: 'adg-kit-vendor-entry',
          setup(api) {
            api.onResolve({ filter: /^adg-vendor-entry:/ }, args => ({
              path: args.path.slice('adg-vendor-entry:'.length),
              namespace: 'adg-vendor-entry',
            }));
            api.onLoad({ filter: /.*/, namespace: 'adg-vendor-entry' }, args => ({
              contents: `import * as m from ${JSON.stringify(args.path)};\nexport default m;\n`,
              loader: 'js',
              resolveDir,
            }));
          },
        },
        plugin,
      ],
    });
    const outputs = Object.fromEntries(
      Object.entries(result.metafile.outputs).map(([file, output]) => [
        path.basename(file),
        output.imports.filter(item => !item.external).map(item => path.basename(item.path)),
      ]),
    );
    writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify({ list, outputs }));
  };
  const root = path.join(stateDirectory ?? defaultStateDirectory, 'cache', 'kit-vendor-v1');
  let lease;
  try {
    lease = await openCachedDirectory(root, hash, 24, buildInto);
  } catch (error) {
    if (
      !['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'ENOTDIR', 'EEXIST', 'CACHE_EVICTED'].includes(
        (error as NodeJS.ErrnoException).code!,
      )
    )
      throw error;
    prepare();
    lease = await openCachedDirectory(processDirectory, hash, 24, buildInto);
  }
  leases.set(lease.file, lease.close);
  return { ...lease, ...(JSON.parse(readFileSync(path.join(lease.directory, 'manifest.json'), 'utf8')) as Manifest) };
}

export async function loadVendor(
  key: string,
  specifiers: string[],
  { plugin, resolveDir, dynamic, stateDirectory, seed = () => [] }: VendorOptions,
) {
  let vendor = vendors.get(key);
  if (!vendor)
    vendors.set(
      key,
      (vendor = {
        specifiers: new Set(),
        generation: null,
        failed: new Set(),
        seeded: false,
        pending: Promise.resolve(),
      }),
    );
  const run = vendor.pending.then(async () => {
    if (vendor.generation !== null && specifiers.every(specifier => vendor.specifiers.has(specifier))) return;
    if (specifiers.some(specifier => vendor.failed.has(specifier)))
      throw new VendorUnavailable('A kit package could not be added to the vendor build.');
    const options = { plugin, resolveDir, key, stateDirectory };
    const required = [...new Set([...vendor.specifiers, ...specifiers])].sort(lexical);
    let built;
    if (!vendor.seeded) {
      vendor.seeded = true;
      const seeded = [...new Set([...required, ...seed()])].sort(lexical);
      if (seeded.length > required.length) built = await buildVendor(seeded, options).catch(() => null);
    }
    try {
      built ??= await buildVendor(required, options);
    } catch (error) {
      for (const specifier of specifiers) if (!vendor.specifiers.has(specifier)) vendor.failed.add(specifier);
      throw new VendorUnavailable((error as Error).message, { cause: error });
    }
    const generation = `${threadId}:${++nextGeneration}`;
    const closure = (file: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(file)) return seen;
      seen.add(file);
      for (const item of built.outputs[file] ?? []) closure(item, seen);
      return seen;
    };
    const texts = new Map(),
      modules = new Map<string, unknown>(),
      dynamicSpecifiers = new Set<string>(),
      initialized = new Set<string>();
    const initializedChunks = new Set<string>(),
      closures = new Map<string, string[]>();
    const read = (file: string) => {
      if (!texts.has(file)) texts.set(file, dynamic(readFileSync(path.join(built.directory, file), 'utf8')));
      return texts.get(file);
    };
    for (const [index, specifier] of built.list.entries()) {
      const entry = `entry-${index}.mjs`;
      const { value, dynamic: evaluated } = await observeBuildReads(
        async () => (await import(pathToFileURL(path.join(built.directory, entry)).href)).default,
      );
      modules.set(specifier, Object.assign(Object.create(null), value, { __esModule: true }));
      const files = [...closure(entry)].filter(read);
      closures.set(specifier, files);
      if (files.length) dynamicSpecifiers.add(specifier);
      if (evaluated) {
        initialized.add(specifier);
        for (const file of files) initializedChunks.add(file);
      }
    }
    for (const [specifier, files] of closures)
      if (files.some(file => initializedChunks.has(file))) initialized.add(specifier);
    generations.set(generation, modules);
    vendor.specifiers = new Set(built.list);
    vendor.initialized = initialized;
    vendor.generation = generation;
    vendor.dynamic = dynamicSpecifiers;
  });
  vendor.pending = run.catch(() => {});
  await run;
  return {
    generation: vendor.generation,
    dynamic: specifiers.some(specifier => vendor.dynamic!.has(specifier)),
    initialized: specifiers.some(specifier => vendor.initialized!.has(specifier)),
  };
}
