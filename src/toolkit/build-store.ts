import { moduleURL } from '../module-url.ts';
import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { createHash, randomUUID, type BinaryLike } from 'node:crypto';
import { createRequire } from 'node:module';
import { availableParallelism, totalmem } from 'node:os';
import { mkdir, readFile, writeFile, rename, readdir, stat, unlink, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createIndexStore } from './index-store.ts';
import { perfSpan } from '../perf.ts';
import { CliError, errorCatalog, type ErrorCode } from '../cli-output.ts';
import { kitFingerprintFiles } from './kit/index.ts';
import './kit/vendor.ts';
import type { WorkerRequest, WorkerBuild, WorkerResponse } from './build-worker.ts';
import type { GitRevision } from './arch-git.ts';
import type { ProjectConfig } from './config.ts';

const digest = (value: BinaryLike) => createHash('sha256').update(value).digest('hex');
const aborted = () => Object.assign(new Error('Build superseded'), { name: 'AbortError' });
const memoryLimit = 32 * 1024 * 1024,
  diskLimit = 256 * 1024 * 1024;
const workerLimit = Math.max(2, Math.min(6, availableParallelism() - 2, Math.floor(totalmem() / 2 ** 32)));
const workerHeapMb = 1024,
  recycleAfter = 128;
const recycleHeapBytes = (workerHeapMb * 1024 * 1024) / 2;

type Job = {
  id: number;
  payload: Omit<WorkerRequest, 'id' | 'type'>;
  signal: AbortSignal;
  resolve: (value: WorkerBuild) => void;
  reject: (error: unknown) => void;
  abort?: () => void;
  done?: boolean;
  retried?: boolean;
  perfEnd?: ReturnType<typeof perfSpan>;
};
type Slot = {
  worker: Worker;
  attempts: number;
  retainedAttempts: number;
  job: Job | null;
  retired?: boolean;
  exited?: boolean;
  heapBytes?: number;
};
type DependencyHashes = Record<string, string>;
type HashCache = Map<string, Promise<string>>;
type CachedPayload = Pick<
  WorkerBuild,
  'frames' | 'parts' | 'css' | 'tokenCss' | 'cssWithoutTokens' | 'cssBeforeTokens' | 'cssAfterTokens'
>;
type CachedEntry = Omit<
  Pick<WorkerBuild, 'imports' | 'dependencies' | 'dependencyHashes' | 'parts' | 'baseBlob'>,
  'parts'
> & {
  path: string;
  hash: string;
  inputHash: string;
  parts: string[];
  frames: Omit<WorkerBuild['frames'][number], 'html'>[];
  stale?: boolean;
};
type CachedBuild = Omit<CachedEntry, 'frames'> & CachedPayload;
type BuildStoreConfig = WorkerRequest['config'] & {
  overlay?: GitRevision;
  sourceFiles?: unknown;
  check?: ProjectConfig['check'];
};
type BuildCandidate = { key: string; dependencies: string[] };
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class BuildPool {
  slots = new Set<Slot>();
  retiring = new Set<Promise<void>>();
  queue: Job[] = [];
  nextId = 0;
  closed = false;
  counters = { attempts: 0, spawned: 0, recycled: 0, cancelled: 0, retried: 0 };
  run(payload: Job['payload'], signal: AbortSignal) {
    return new Promise<WorkerBuild>((resolve, reject) => {
      if (this.closed || signal.aborted) return reject(aborted());
      const job: Job = { id: ++this.nextId, payload, signal, resolve, reject };
      job.abort = () => {
        if (job.done) return;
        this.counters.cancelled++;
        const slot = [...this.slots].find(slot => slot.job === job);
        this.finish(job, aborted());
        this.queue = this.queue.filter(item => item !== job);
        if (slot) this.retire(slot);
        this.drain();
      };
      signal.addEventListener('abort', job.abort, { once: true });
      this.queue.push(job);
      this.drain();
    });
  }
  finish(job: Job, error?: Error | null, result?: WorkerBuild) {
    if (job.done) return;
    job.done = true;
    job.signal.removeEventListener('abort', job.abort!);
    job.perfEnd?.({ error: error?.message, frames: result?.frames?.length });
    if (error) job.reject(error);
    else job.resolve(result!);
  }
  retire(slot: Slot) {
    if (slot.retired) return;
    slot.retired = true;
    slot.worker.ref();
    const done = (async () => {
      if (!slot.exited)
        await new Promise<void>(resolve => {
          const onMessage = (message: { type?: string }) => {
            if (message.type === 'closed') finish();
          };
          const finish = () => {
            clearTimeout(timeout);
            slot.worker.off('message', onMessage);
            slot.worker.off('exit', finish);
            resolve();
          };
          const timeout = setTimeout(finish, 5000);
          timeout.unref();
          slot.worker.on('message', onMessage);
          slot.worker.once('exit', finish);
          try {
            slot.worker.postMessage({ type: 'shutdown' });
          } catch {
            finish();
          }
        });
      await slot.worker.terminate();
    })().finally(() => {
      this.slots.delete(slot);
      this.retiring.delete(done);
      this.drain();
    });
    this.retiring.add(done);
  }
  create() {
    const slot: Slot = {
      worker: new Worker(moduleURL('./build-worker', import.meta.url), {
        resourceLimits: { maxOldGenerationSizeMb: workerHeapMb },
        stdout: true,
        stderr: true,
      }),
      attempts: 0,
      retainedAttempts: 0,
      job: null,
    };
    for (const stream of [slot.worker.stdout, slot.worker.stderr]) {
      stream!.on('data', chunk => {
        stream!.pause();
        process.stderr.write(chunk, () => stream!.resume());
      });
    }
    this.slots.add(slot);
    this.counters.spawned++;
    slot.worker.on('message', (message: WorkerResponse) => {
      if (slot.retired || message.id !== slot.job?.id) return;
      const job = slot.job!;
      slot.job = null;
      slot.heapBytes = message.heapBytes;
      if (message.esm || job.payload.name.endsWith('.mmd')) slot.retainedAttempts++;
      const failure =
        message.error &&
        Object.assign(
          Object.hasOwn(errorCatalog, message.error.code!)
            ? new CliError(message.error.code as ErrorCode, message.error.message, { context: message.error.context })
            : new Error(message.error.message),
          message.error,
        );
      this.finish(job, failure || null, message.result);
      if (slot.retainedAttempts >= 32 || slot.attempts >= recycleAfter || slot.heapBytes > recycleHeapBytes) {
        this.counters.recycled++;
        const end = perfSpan('build-worker-recycle', job.payload.name);
        end?.({ attempts: slot.attempts, heapBytes: slot.heapBytes });
        this.retire(slot);
      } else slot.worker.unref();
      this.drain();
    });
    const failed = (error: NodeJS.ErrnoException) => {
      if (slot.retired) return;
      const job = slot.job;
      slot.job = null;
      if (job && !job.done && error?.code === 'ERR_WORKER_OUT_OF_MEMORY' && !job.retried) {
        job.retried = true;
        this.counters.retried++;
        this.queue.unshift(job);
      } else if (job) this.finish(job, new CliError('INTERNAL_ERROR', error.message, { cause: error }));
      this.retire(slot);
      this.drain();
    };
    slot.worker.on('error', failed);
    slot.worker.on('exit', code => {
      slot.exited = true;
      if (!slot.retired) failed(new Error(`Build worker exited ${code}`));
    });
    slot.worker.unref();
    return slot;
  }
  drain() {
    if (this.closed) return;
    while (this.queue.length) {
      let slot = [...this.slots].find(slot => !slot.retired && !slot.job);
      if (!slot && this.slots.size < workerLimit) slot = this.create();
      if (!slot) return;
      const job = this.queue.shift()!;
      if (job.done) continue;
      job.perfEnd = perfSpan('build-worker', job.payload.name);
      slot.job = job;
      slot.attempts++;
      this.counters.attempts++;
      slot.worker.ref();
      slot.worker.postMessage({ id: job.id, ...job.payload });
    }
  }
  async close() {
    this.closed = true;
    for (const job of this.queue) this.finish(job, aborted());
    this.queue = [];
    for (const slot of this.slots) {
      if (slot.job) this.finish(slot.job, aborted());
      this.retire(slot);
    }
    await Promise.all(this.retiring);
  }
  stats() {
    return {
      ...this.counters,
      workers: this.slots.size,
      retiring: this.retiring.size,
      active: [...this.slots].filter(s => !s.retired && s.job).length,
      queued: this.queue.length,
      workerHeapBytes: [...this.slots].map(s => s.heapBytes ?? 0),
    };
  }
}

const fingerprints = new Map<boolean, Promise<string>>();
function buildFingerprint(overlay: boolean) {
  if (!fingerprints.has(overlay)) {
    const require = createRequire(import.meta.url);
    const files = [
      new URL('../../package.json', import.meta.url),
      ...[
        './build',
        './frame-document',
        './html',
        './runtime',
        './tokens',
        './text',
        './project',
        './build-worker',
        './build-store',
        './build-inputs',
        './observation-dynamic',
        './dynamic-reads',
        './token-reachability',
        './impact-eligibility',
        './source-facts',
        './arch',
        './arch-browser',
        './browser',
        ...(overlay ? ['./arch-overlay', './arch-git'] : []),
      ].map(file => moduleURL(file, import.meta.url)),
      ...kitFingerprintFiles(),
      require.resolve('esbuild/package.json'),
      require.resolve('tailwindcss/package.json'),
    ];
    fingerprints.set(
      overlay,
      Promise.all(files.map(file => readFile(file))).then(files => digest(Buffer.concat(files))),
    );
  }
  return fingerprints.get(overlay)!;
}

export async function createContentBuildStore({
  config,
  cacheDirectory,
  context,
  hashesFor,
  persist = true,
}: {
  config: WorkerRequest['config'];
  cacheDirectory: string;
  context: unknown;
  hashesFor: (dependencies: string[]) => Promise<DependencyHashes | null> | DependencyHashes | null;
  persist?: boolean;
}) {
  const shards = await createIndexStore({
    directory: cacheDirectory,
    persist,
    memoryLimit: 0,
    compress: true,
    persistAccess: true,
  });
  const pool = new BuildPool();
  const namespace = digest(JSON.stringify([await buildFingerprint(false), context]));
  const get = async (name: string, { cache = true } = {}) => {
    const sourceHashes = await hashesFor([name]);
    const lookup = sourceHashes && JSON.stringify(['source', namespace, name, sourceHashes[name]]);
    const candidates = (lookup ? await shards.get(lookup) : null) as BuildCandidate[] | null;
    const usable = Array.isArray(candidates)
      ? candidates.filter(item => typeof item?.key === 'string' && Array.isArray(item.dependencies))
      : [];
    const keyFor = (hashes: DependencyHashes) =>
      JSON.stringify(['build', namespace, name, Object.entries(hashes).sort((a, b) => lexical(String(a), String(b)))]);
    if (cache)
      for (const candidate of usable) {
        const hashes = await hashesFor(candidate.dependencies);
        if (hashes && keyFor(hashes) === candidate.key) {
          const built = (await shards.get(candidate.key)) as WorkerBuild | null;
          if (
            built?.inputHash === digest(candidate.key) &&
            built.impactDynamic === false &&
            Array.isArray(built.proofInputs)
          )
            return built;
        }
      }
    const built = await pool.run({ config, name }, new AbortController().signal);
    const key = keyFor(built.dependencyHashes);
    built.inputHash = digest(key);
    if (lookup && built.impactDynamic === false && sourceHashes![name] === built.dependencyHashes[name]) {
      await shards.put(key, built);
      await shards.put(
        lookup,
        [{ key, dependencies: Object.keys(built.dependencyHashes) }, ...usable.filter(item => item.key !== key)].slice(
          0,
          8,
        ),
      );
    }
    return built;
  };
  return {
    get,
    releaseWorkers: () => pool.close(),
    stats: () => ({ ...pool.stats(), ...shards.stats(), builds: pool.stats().attempts }),
    async close() {
      try {
        await pool.close();
      } finally {
        await shards.close();
      }
    },
  };
}

export async function createBuildStore({
  config,
  cacheDirectory,
  stateDirectory,
}: {
  config: BuildStoreConfig;
  cacheDirectory: string;
  stateDirectory?: string;
}) {
  const design = await realpath(config.design);
  const workerConfig: WorkerRequest['config'] = {
    root: await realpath(config.root),
    design,
    vendorStateDirectory: stateDirectory,
    output: config.output,
    sources: config.sources,
    arch: config.arch,
    check: config.check,
    ...(config.kit ? { kit: config.kit } : {}),
    ...(config.overlay ? { overlay: config.overlay } : {}),
  };
  const fingerprint = await buildFingerprint(!!config.overlay);
  const namespace = digest(
    JSON.stringify({
      fingerprint,
      design,
      ...(config.kit ? { kit: config.kit } : {}),
      ...(config.overlay ? { overlay: config.overlay } : {}),
      arch: config.arch,
      check: config.check,
      sources: config.sources,
      sourceFiles: config.sourceFiles,
    }),
  );
  const directory = cacheDirectory,
    indexPath = path.join(directory, 'index.json');
  await mkdir(directory, { recursive: true });
  const pool = new BuildPool(),
    entries = new Map<string, CachedEntry>(),
    reverse = new Map<string, Set<string>>(),
    pending = new Map<string, { controller: AbortController; promise: Promise<CachedBuild> }>(),
    generations = new Map<string, number>(),
    memory = new Map<string, { payload: CachedPayload; size: number }>();
  let memoryBytes = 0,
    writes = Promise.resolve(),
    closed = false;
  const access = new Map<string, number>();
  const touch = (hash: string) => {
    access.delete(hash);
    access.set(hash, Date.now());
    if (access.size > 4096) access.delete(access.keys().next().value!);
  };
  const counters = { cacheHits: 0, diskHits: 0, builds: 0 };
  const inputHash = (hashes: DependencyHashes, baseBlob?: string | null) =>
    digest(
      JSON.stringify({
        namespace,
        ...(config.overlay ? { baseBlob } : {}),
        dependencies: Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)),
      }),
    );
  const remember = (hash: string, payload: CachedPayload) => {
    const size = Buffer.byteLength(JSON.stringify(payload));
    if (memory.has(hash)) {
      memoryBytes -= memory.get(hash)!.size;
      memory.delete(hash);
    }
    if (size > memoryLimit) return;
    memory.set(hash, { payload, size });
    memoryBytes += size;
    while (memoryBytes > memoryLimit) {
      const [key, value] = memory.entries().next().value!;
      memory.delete(key);
      memoryBytes -= value.size;
    }
  };
  const link = (entry: CachedEntry) => {
    for (const name of entry.dependencies) {
      if (!reverse.has(name)) reverse.set(name, new Set());
      reverse.get(name)!.add(entry.path);
    }
  };
  const unlinkEntry = (entry: CachedEntry) => {
    for (const name of entry.dependencies) {
      const uses = reverse.get(name);
      uses?.delete(entry.path);
      if (!uses?.size) reverse.delete(name);
    }
  };
  async function hashesFor(dependencies: string[], cache: HashCache = new Map()): Promise<DependencyHashes | null> {
    try {
      return Object.fromEntries(
        await Promise.all(
          dependencies.map(async (name: string) => {
            if (!cache.has(name))
              cache.set(
                name,
                readFile(path.resolve(config.design, name))
                  .then(bytes => digest(Buffer.concat([Buffer.from('present\0'), bytes])))
                  .catch(error => {
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && name.endsWith('.md'))
                      return digest('missing\0');
                    throw error;
                  }),
              );
            return [name, await cache.get(name)!];
          }),
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR')
        return null;
      throw error;
    }
  }
  async function valid(entry: CachedEntry, cache: HashCache) {
    const hashes = await hashesFor(entry.dependencies, cache);
    return hashes && inputHash(hashes, entry.baseBlob) === entry.inputHash;
  }
  function persist(hash: string, payload: CachedPayload) {
    writes = writes
      .catch(() => {})
      .then(async () => {
        const file = path.join(directory, `${hash}.json`),
          temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
        await writeFile(temporary, JSON.stringify(payload));
        await rename(temporary, file);
        await trimDisk();
        const indexTemporary = `${indexPath}.${process.pid}.${randomUUID()}.tmp`;
        const saved = { namespace, entries: [...entries.values()].map(({ stale: _stale, ...entry }) => entry) };
        await writeFile(indexTemporary, JSON.stringify(saved));
        await rename(indexTemporary, indexPath);
      });
    return writes;
  }
  async function trimDisk() {
    const files = await readdir(directory);
    const blobs = (
      await Promise.all(
        files
          .filter(name => /^[a-f0-9]{64}\.json$/.test(name))
          .map(async name => {
            try {
              const { size, mtimeMs } = await stat(path.join(directory, name));
              return { name, size, mtimeMs };
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
              throw error;
            }
          }),
      )
    ).filter(file => file !== null);
    let bytes = blobs.reduce((sum, file) => sum + file.size, 0);
    for (const file of blobs.sort(
      (a, b) => (access.get(a.name.slice(0, -5)) ?? a.mtimeMs) - (access.get(b.name.slice(0, -5)) ?? b.mtimeMs),
    )) {
      if (bytes <= diskLimit) break;
      try {
        await unlink(path.join(directory, file.name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      bytes -= file.size;
      access.delete(file.name.slice(0, -5));
    }
  }
  try {
    const saved = JSON.parse(await readFile(indexPath, 'utf8')) as { namespace: string; entries: CachedEntry[] } | null;
    const startupHashes: HashCache = new Map();
    if (saved?.namespace === namespace && Array.isArray(saved.entries)) {
      for (let i = 0; i < saved.entries.length; i += 16) {
        const batch = saved.entries.slice(i, i + 16);
        const verified = await Promise.all(
          batch.map(entry =>
            Promise.resolve(
              Array.isArray(entry?.dependencies) &&
                entry.dependencies.every(name => typeof name === 'string') &&
                typeof entry.path === 'string' &&
                valid(entry, startupHashes),
            ),
          ),
        );
        batch.forEach((entry, index) => {
          if (verified[index]) {
            entries.set(entry.path, entry);
            link(entry);
          }
        });
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  await trimDisk();
  async function loadPayload(hash: string) {
    touch(hash);
    const cached = memory.get(hash);
    if (cached) {
      memory.delete(hash);
      memory.set(hash, cached);
      counters.cacheHits++;
      return cached.payload;
    }
    try {
      const payload = JSON.parse(await readFile(path.join(directory, `${hash}.json`), 'utf8')) as CachedPayload;
      remember(hash, payload);
      counters.diskHits++;
      return payload;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }
  function invalidate(paths: Iterable<string>) {
    const names = [...paths];
    const affected = new Set<string>();
    for (const name of names) {
      if (entries.has(name) || pending.has(name)) affected.add(name);
      for (const consumer of reverse.get(name) ?? []) affected.add(consumer);
    }
    if (names.length)
      for (const name of pending.keys()) if (!entries.has(name) || entries.get(name)!.stale) affected.add(name);
    for (const name of affected) {
      generations.set(name, (generations.get(name) ?? 0) + 1);
      pending.get(name)?.controller.abort();
      pending.delete(name);
      const entry = entries.get(name);
      if (entry && !existsSync(path.join(name.endsWith('.mmd') ? config.root : config.design, name))) {
        unlinkEntry(entry);
        entries.delete(name);
        generations.delete(name);
      } else if (entry) entry.stale = true;
    }
    return [...affected];
  }
  async function get(name: string, { signal }: { signal?: AbortSignal } = {}): Promise<CachedBuild> {
    if (closed || signal?.aborted) throw aborted();
    let promise = pending.get(name)?.promise;
    if (!promise) {
      const controller = new AbortController(),
        generation = generations.get(name) ?? 0;
      const task = { controller } as { controller: AbortController; promise: Promise<CachedBuild> };
      task.promise = (async () => {
        const old = entries.get(name);
        if (old && !old.stale) {
          const payload = await loadPayload(old.hash);
          if (controller.signal.aborted || generation !== (generations.get(name) ?? 0)) throw aborted();
          if (payload) return { ...old, ...payload };
        }
        const endQueue = perfSpan('build-request', name);
        const built = await pool.run({ config: workerConfig, name }, controller.signal);
        counters.builds++;
        endQueue?.({ frames: built.frames.length });
        if (controller.signal.aborted || generation !== (generations.get(name) ?? 0)) throw aborted();
        const payload = {
          frames: built.frames,
          parts: built.parts,
          css: built.css,
          ...(built.tokenCss !== undefined
            ? {
                tokenCss: built.tokenCss,
                cssWithoutTokens: built.cssWithoutTokens,
                cssBeforeTokens: built.cssBeforeTokens,
                cssAfterTokens: built.cssAfterTokens,
              }
            : {}),
        };
        const hash = digest(
          JSON.stringify({
            path: name,
            component: !name.startsWith('surfaces/'),
            ...payload,
            ...(config.overlay ? { base: config.overlay.sha, baseBlob: built.baseBlob } : {}),
            imports: built.imports,
          }),
        );
        const entry: CachedEntry = {
          path: name,
          hash,
          inputHash: inputHash(built.dependencyHashes, built.baseBlob),
          ...(config.overlay ? { baseBlob: built.baseBlob } : {}),
          imports: built.imports,
          dependencies: built.dependencies,
          dependencyHashes: built.dependencyHashes,
          parts: built.parts,
          frames: built.frames.map(({ html: _html, ...frame }) => frame),
        };
        if (old) unlinkEntry(old);
        entries.set(name, entry);
        link(entry);
        remember(hash, payload);
        touch(hash);
        await persist(hash, payload);
        if (controller.signal.aborted || generation !== (generations.get(name) ?? 0)) throw aborted();
        return { ...entry, ...payload };
      })().finally(() => {
        if (pending.get(name) === task) pending.delete(name);
      });
      pending.set(name, task);
      promise = task.promise;
    }
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
      const abort = () => reject(aborted());
      signal.addEventListener('abort', abort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }
  return {
    get,
    invalidate,
    metadata: async () => [...entries.values()].filter(entry => !entry.stale),
    getPayload: loadPayload,
    stats: () => ({ ...counters, ...pool.stats(), entries: entries.size, memoryBytes }),
    async close() {
      closed = true;
      for (const task of pending.values()) task.controller.abort();
      await pool.close();
      await Promise.allSettled([...pending.values()].map(task => task.promise));
      await writes;
    },
  };
}
