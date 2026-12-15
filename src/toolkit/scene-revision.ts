import type { ComparisonResult, ComparisonTarget } from './compare.ts';
import type { ProjectConfig } from './config.ts';
import type { ChildProcess } from 'node:child_process';
import type { Theme } from './theme.ts';
import type { ControlChecks } from './control-checks.ts';
import type { SpatialOptions, SpatialResult } from './spatial.ts';
import type { TaskCapture } from './scene-timing.ts';
import type { NormalizedSceneProvider, Scene, SceneProvider } from './scene-provider.ts';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, readlink, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError, errorCatalog, type ErrorCode, sanitize } from '../cli-output.ts';
import { moduleURL } from '../module-url.ts';
import { stableNodePath } from '../service.ts';

interface SceneDiagnostic {
  name?: string;
  message: string;
  code?: string;
  stack?: string;
  cause?: SceneDiagnostic;
  errors?: SceneDiagnostic[];
}
type ErrorDetails = Partial<Error> & { code?: string; errors?: Iterable<unknown> | ArrayLike<unknown> };
interface RevisionOptions {
  timeout?: number;
  installTimeout?: number;
  signal?: AbortSignal;
}
interface WorkerResults {
  init: Scene[];
  capture: string | { png: string; capture: TaskCapture; controlChecks?: ControlChecks };
  compare: Omit<ComparisonResult, 'png'> & { png?: string };
  measure: SpatialResult;
  close: void;
}
interface WorkerFields {
  init: { root: string; timeout: number };
  capture: { scene: string; theme: Theme; recording?: string; inspect?: boolean };
  compare: { scene: string; theme: Theme; options: ComparisonTarget };
  measure: { scene: string; theme: Theme; options: SpatialOptions };
  close: Record<string, never>;
}

function diagnostic(value: unknown) {
  let text = sanitize(String(value));
  for (const [key, secret] of Object.entries(process.env)) {
    if (/token|secret|password|credential|authorization|api.?key|private.?key/i.test(key) && (secret?.length ?? 0) >= 8)
      text = text.split(secret!).join('[REDACTED]');
  }
  return text;
}

export function sceneError(value: unknown, seen = new Set<unknown>()): SceneDiagnostic {
  const error = value as ErrorDetails | null | undefined;
  if (seen.has(error)) return { message: 'Circular error reference' };
  seen.add(error);
  return {
    name: error?.name ?? 'Error',
    message: diagnostic(error?.message ?? value),
    ...(error?.code ? { code: error.code } : {}),
    ...(error?.stack ? { stack: diagnostic(error.stack) } : {}),
    ...(error?.cause ? { cause: sceneError(error.cause, seen) } : {}),
    ...(error?.errors ? { errors: Array.from(error.errors, item => sceneError(item, seen)) } : {}),
  };
}

export async function sceneDeadline<T>(
  work: () => T | Promise<T>,
  milliseconds: number,
  label: string,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ' timed out (' + milliseconds + 'ms)')), milliseconds);
        abort = () => reject(signal?.reason);
        signal?.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

export async function managedSceneCapture(provider: NormalizedSceneProvider, timeout: number, signal?: AbortSignal) {
  const { start } = provider;
  if (!start) throw new Error('The project scene provider cannot start a capture session.');
  const { createSceneCapture } = await import('./scene-capture.ts');
  const capture = createSceneCapture(),
    failures: unknown[] = [];
  const wrapped = {
    ...provider,
    async start(options: Parameters<SceneProvider['start']>[0]) {
      const session = await start({
        ...options,
        signal: signal ? AbortSignal.any([options.signal, signal]) : options.signal,
      });
      if (typeof session?.open !== 'function' || typeof session?.close !== 'function') return session;
      return {
        open: (...args: Parameters<typeof session.open>) => session.open(...args),
        async close() {
          try {
            await sceneDeadline(() => session.close(), timeout, 'Close scene session');
          } catch (error) {
            failures.push(error);
            throw error;
          }
        },
      };
    },
  };
  const abort = () => {
    void capture.close().catch(error => failures.push(error));
  };
  signal?.addEventListener('abort', abort, { once: true });
  const render = (scene: Scene, theme: Theme, recording?: string, inspect = false) =>
    sceneDeadline(
      () => capture.render(wrapped, scene, theme, recording, inspect),
      timeout,
      'Capture scene ' + scene.id,
      signal,
    );
  return {
    compare: (scene: Scene, theme: Theme, options: ComparisonTarget) =>
      sceneDeadline(
        () => capture.compare(wrapped, scene, theme, options),
        timeout,
        'Compare scene ' + scene.id,
        signal,
      ),
    measure: (scene: Scene, theme: Theme, options: SpatialOptions) =>
      sceneDeadline(
        () => capture.measure(wrapped, scene, theme, options),
        timeout,
        'Measure scene ' + scene.id,
        signal,
      ),
    capture: async (...args: Parameters<typeof render>) => (await render(...args)).png,
    render,
    async close() {
      signal?.removeEventListener('abort', abort);
      try {
        await sceneDeadline(() => capture.close(), timeout, 'Close scene capture');
      } catch (error) {
        failures.push(error);
      }
      if (failures.length) throw new AggregateError(failures, 'Scene session cleanup failed');
    },
  };
}

function terminate(child: ChildProcess, signal: NodeJS.Signals = 'SIGKILL') {
  if (!child.pid) return;
  try {
    process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

async function command(program: string, args: string[], cwd: string, milliseconds: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  const child = spawn(program, args, {
    cwd,
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '',
    stderr = '';
  const limit = 4 * 1024 * 1024;
  const append = (text: string, chunk: Buffer) => (text + chunk).slice(-limit);
  child.stdout!.on('data', chunk => {
    stdout = append(stdout, chunk);
  });
  child.stderr!.on('data', chunk => {
    stderr = append(stderr, chunk);
  });
  const finished = new Promise<string>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) =>
      code === 0
        ? resolve(stdout.trim())
        : reject(
            new Error(
              program + ' ' + args.join(' ') + ' failed (' + (signal ?? code) + ')\n' + diagnostic(stderr + stdout),
            ),
          ),
    );
  });
  try {
    return await sceneDeadline(() => finished, milliseconds, program + ' ' + args.join(' '), signal);
  } catch (error) {
    terminate(child);
    await finished.catch(() => {});
    throw new Error((error as Error).message + (stderr ? '\n' + diagnostic(stderr) : ''), { cause: error });
  }
}

async function validateArchive(root: string, directory = root) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.name === 'node_modules') throw new Error('The Git snapshot contains tracked node_modules: ' + file);
    if (entry.isSymbolicLink()) {
      const target = path.resolve(directory, await readlink(file));
      const relative = path.relative(root, target);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        throw new Error('The Git snapshot contains a symlink outside the isolated directory: ' + file);
    } else if (entry.isDirectory()) await validateArchive(root, file);
  }
}

async function installDependencies(root: string, project: string, timeout: number, signal?: AbortSignal) {
  const relative = path.relative(root, project);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('The project directory is outside the isolated Git snapshot');
  const directories = [];
  for (let directory = project; ; directory = path.dirname(directory)) {
    directories.push(directory);
    if (directory === root) break;
  }
  let installed = false;
  for (const directory of directories.reverse()) {
    if (
      (await stat(path.join(directory, 'npm-shrinkwrap.json')).catch(() => null)) ||
      (await stat(path.join(directory, 'package-lock.json')).catch(() => null))
    ) {
      await command(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'],
        directory,
        timeout,
        signal,
      );
      installed = true;
    }
  }
  if (!installed)
    for (const directory of directories) {
      const manifest = await readFile(path.join(directory, 'package.json'), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '{}';
      });
      const pkg = JSON.parse(manifest);
      if (
        [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies].some(
          value => Object.keys(value ?? {}).length,
        )
      )
        throw new Error('The snapshot needs an npm lockfile to install its dependencies: ' + directory);
    }
}

function revisionWorker(root: string, timeout: number, signal?: AbortSignal) {
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  const child = spawn(stableNodePath(), [fileURLToPath(moduleURL('./scene-revision-worker', import.meta.url))], {
    cwd: root,
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let sequence = 0,
    outputBytes = 0,
    closing: Promise<void> | undefined,
    terminal: unknown;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>();
  // Why: Provider logs can contain credentials that redaction cannot identify.
  child.stdout!.on('data', chunk => {
    outputBytes += chunk.length;
  });
  child.stderr!.on('data', chunk => {
    outputBytes += chunk.length;
  });
  const fail = (error: unknown) => {
    terminal = error;
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  };
  child.on('error', fail);
  const exited = new Promise<void>(resolve =>
    child.once('close', (code, signal) => {
      fail(
        new Error(
          'The scene worker exited (' + (signal ?? code) + '); suppressed ' + outputBytes + ' bytes of raw logs',
        ),
      );
      resolve();
    }),
  );
  child.on('message', raw => {
    const message = raw as { id: number; error?: SceneDiagnostic; value?: unknown };
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    if (message.error) {
      const error = new Error(message.error.message);
      Object.assign(error, message.error);
      job.reject(error);
    } else job.resolve(message.value);
  });
  async function request<Operation extends keyof WorkerResults>(
    operation: Operation,
    fields: WorkerFields[Operation] | Record<string, never> = {},
  ): Promise<WorkerResults[Operation]> {
    if (terminal) throw terminal;
    const id = ++sequence;
    try {
      return (await sceneDeadline(
        () =>
          new Promise<unknown>((resolve, reject) => {
            pending.set(id, { resolve, reject });
            child.send({ id, operation, ...fields }, error => {
              if (error) {
                pending.delete(id);
                reject(error);
              }
            });
          }),
        operation === 'close' ? Math.min(timeout, 5_000) : timeout,
        'Scene worker: ' + operation,
        operation === 'close' ? undefined : signal,
      )) as WorkerResults[Operation];
    } catch (cause) {
      let error = cause;
      if (pending.delete(id) && operation !== 'close') {
        try {
          await close();
        } catch (cleanup) {
          error = new AggregateError([error, cleanup], (error as Error).message + '. Scene worker cleanup failed');
        }
      }
      if (operation === 'measure' && error instanceof Error && error.name === 'CliError') {
        const { code } = error as ErrorDetails;
        if (code && Object.hasOwn(errorCatalog, code))
          throw new CliError(code as ErrorCode, error.message, { cause: error });
      }
      throw error;
    }
  }
  async function shutdown() {
    try {
      if (!terminal) await request('close');
    } finally {
      terminate(child);
      await exited;
    }
  }
  // Cancellation reaches the command and all in-flight capture requests together.
  const close = () => (closing ??= shutdown());
  async function render(scene: Pick<Scene, 'id'>, theme: Theme, recording?: string, inspect = false) {
    const response = await request('capture', { scene: scene.id, theme, recording, inspect });
    return typeof response === 'string'
      ? { png: Buffer.from(response, 'base64') }
      : { png: Buffer.from(response.png, 'base64'), capture: response.capture, controlChecks: response.controlChecks };
  }
  return { request, close, render, capture: async (...args: Parameters<typeof render>) => (await render(...args)).png };
}

export async function openSceneRevision(
  config: Pick<ProjectConfig, 'root' | 'sceneProvider'>,
  rev: string,
  { timeout = 30_000, installTimeout = 120_000, signal }: RevisionOptions = {},
) {
  let temporary: string | undefined, worker: ReturnType<typeof revisionWorker> | undefined;
  try {
    const repository = await command('git', ['rev-parse', '--show-toplevel'], config.root, timeout, signal);
    const sha = await command(
      'git',
      ['rev-parse', '--verify', '--end-of-options', rev + '^{commit}'],
      repository,
      timeout,
      signal,
    );
    temporary = await mkdtemp(path.join(tmpdir(), 'adg-scene-revision-'));
    const root = path.join(temporary, 'repository');
    await mkdir(root);
    await command(
      'git',
      ['archive', '--format=tar', '--output=' + path.join(temporary, 'revision.tar'), sha],
      repository,
      timeout,
      signal,
    );
    await command('tar', ['-xf', path.join(temporary, 'revision.tar'), '-C', root], temporary, timeout, signal);
    await validateArchive(root);
    const project = path.join(root, path.relative(await realpath(repository), await realpath(config.root)));
    if (!(await stat(project).catch(() => null))?.isDirectory())
      throw new Error('The project directory is missing from the Git snapshot');
    await installDependencies(root, project, installTimeout, signal);
    if (config.sceneProvider?.buildSnapshot)
      await command(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        ['run', 'build'],
        project,
        installTimeout,
        signal,
      );
    worker = revisionWorker(project, timeout, signal);
    const scenes = await worker.request('init', { root: project, timeout });
    return {
      rev,
      sha,
      scenes,
      dependencies: 'isolated',
      capture: worker.capture,
      async close() {
        try {
          await worker!.close();
        } finally {
          await rm(temporary!, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    const failures = [error];
    try {
      await worker?.close();
    } catch (failure) {
      failures.push(failure);
    }
    try {
      if (temporary) await rm(temporary!, { recursive: true, force: true });
    } catch (failure) {
      failures.push(failure);
    }
    throw failures.length === 1 ? error : new AggregateError(failures, 'Scene snapshot preparation or cleanup failed');
  }
}

export async function openWorkingScene(
  config: Pick<ProjectConfig, 'root' | 'sceneProvider'>,
  { timeout = 30_000, signal }: RevisionOptions = {},
) {
  const worker = revisionWorker(config.root, timeout, signal);
  try {
    const scenes = await worker.request('init', { root: config.root, timeout });
    if (JSON.stringify(scenes) !== JSON.stringify(config.sceneProvider!.scenes))
      throw new Error('The working scene catalogue changed. Reload the project configuration and retry.');
    return {
      scenes,
      capture: worker.capture,
      render: worker.render,
      compare: (scene: Scene, theme: Theme, options: ComparisonTarget) =>
        worker.request('compare', { scene: scene.id, theme, options }),
      measure: (scene: Scene, theme: Theme, options: SpatialOptions) =>
        worker.request('measure', { scene: scene.id, theme, options }),
      close: () => worker.close(),
    };
  } catch (error) {
    try {
      await worker!.close();
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], 'Working scene preparation or cleanup failed');
    }
    throw error;
  }
}
