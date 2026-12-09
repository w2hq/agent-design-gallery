import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, readlink, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitize } from '../cli-output.mjs';
import { stableNodePath } from '../service.mjs';

function diagnostic(value) {
  let text = sanitize(String(value));
  for (const [key, secret] of Object.entries(process.env)) {
    if (/token|secret|password|credential|authorization|api.?key|private.?key/i.test(key) && secret?.length >= 8)
      text = text.split(secret).join('[REDACTED]');
  }
  return text;
}

export function sceneError(error, seen = new Set()) {
  if (seen.has(error)) return { message: 'Circular error reference' };
  seen.add(error);
  return {
    name: error?.name ?? 'Error',
    message: diagnostic(error?.message ?? error),
    ...(error?.code ? { code: error.code } : {}),
    ...(error?.stack ? { stack: diagnostic(error.stack) } : {}),
    ...(error?.cause ? { cause: sceneError(error.cause, seen) } : {}),
    ...(error?.errors ? { errors: Array.from(error.errors, item => sceneError(item, seen)) } : {}),
  };
}

export async function sceneDeadline(work, milliseconds, label, signal) {
  signal?.throwIfAborted();
  let timer, abort;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ' timed out (' + milliseconds + 'ms)')), milliseconds);
        abort = () => reject(signal.reason);
        signal?.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

async function managedSceneCapture(provider, timeout, signal) {
  const { createSceneCapture } = await import('./scene-capture.mjs');
  const capture = createSceneCapture(),
    failures = [];
  const wrapped = {
    ...provider,
    async start(options) {
      const session = await provider.start({
        ...options,
        signal: signal ? AbortSignal.any([options.signal, signal]) : options.signal,
      });
      if (typeof session?.open !== 'function' || typeof session?.close !== 'function') return session;
      return {
        open: (...args) => session.open(...args),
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
  return {
    capture: (scene, theme) =>
      sceneDeadline(() => capture.capture(wrapped, scene, theme), timeout, 'Capture scene ' + scene.id, signal),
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

function terminate(child, signal = 'SIGKILL') {
  if (!child.pid) return;
  try {
    process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function command(program, args, cwd, milliseconds, signal) {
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
  const append = (text, chunk) => (text + chunk).slice(-limit);
  child.stdout.on('data', chunk => {
    stdout = append(stdout, chunk);
  });
  child.stderr.on('data', chunk => {
    stderr = append(stderr, chunk);
  });
  const finished = new Promise((resolve, reject) => {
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
    throw new Error(error.message + (stderr ? '\n' + diagnostic(stderr) : ''), { cause: error });
  }
}

async function validateArchive(root, directory = root) {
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

async function installDependencies(root, project, timeout, signal) {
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

function revisionWorker(root, timeout, signal) {
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  const child = spawn(stableNodePath(), [fileURLToPath(import.meta.url), '--scene-revision-worker'], {
    cwd: root,
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let sequence = 0,
    outputBytes = 0,
    closed = false,
    terminal;
  const pending = new Map();
  // Why: Provider logs can contain credentials that redaction cannot identify.
  child.stdout.on('data', chunk => {
    outputBytes += chunk.length;
  });
  child.stderr.on('data', chunk => {
    outputBytes += chunk.length;
  });
  const fail = error => {
    terminal = error;
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  };
  child.on('error', fail);
  const exited = new Promise(resolve =>
    child.once('close', (code, signal) => {
      fail(
        new Error(
          'The scene worker exited (' + (signal ?? code) + '); suppressed ' + outputBytes + ' bytes of raw logs',
        ),
      );
      resolve();
    }),
  );
  child.on('message', message => {
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    if (message.error) {
      const error = new Error(message.error.message);
      Object.assign(error, message.error);
      job.reject(error);
    } else job.resolve(message.value);
  });
  async function request(operation, fields = {}) {
    if (terminal) throw terminal;
    const id = ++sequence;
    try {
      return await sceneDeadline(
        () =>
          new Promise((resolve, reject) => {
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
      );
    } catch (cause) {
      let error = cause;
      if (pending.has(id)) {
        if (operation !== 'close') {
          try {
            await request('close');
          } catch (cleanup) {
            error = new AggregateError([error, cleanup], error.message + '. Scene worker cleanup failed');
          }
        }
        fail(error);
        terminate(child);
        await exited;
      }
      throw error;
    }
  }
  return {
    request,
    async close() {
      if (closed) return;
      closed = true;
      try {
        if (!terminal) await request('close');
      } finally {
        terminate(child);
        await exited;
      }
    },
  };
}

export async function openSceneRevision(config, rev, { timeout = 30_000, installTimeout = 120_000, signal } = {}) {
  let temporary, worker;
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
      capture: async (scene, theme) =>
        Buffer.from(await worker.request('capture', { scene: scene.id, theme }), 'base64'),
      async close() {
        try {
          await worker.close();
        } finally {
          await rm(temporary, { recursive: true, force: true });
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
      if (temporary) await rm(temporary, { recursive: true, force: true });
    } catch (failure) {
      failures.push(failure);
    }
    throw failures.length === 1 ? error : new AggregateError(failures, 'Scene snapshot preparation or cleanup failed');
  }
}

export async function openWorkingScene(config, { timeout = 30_000, signal } = {}) {
  const worker = revisionWorker(config.root, timeout, signal);
  try {
    const scenes = await worker.request('init', { root: config.root, timeout });
    if (JSON.stringify(scenes) !== JSON.stringify(config.sceneProvider.scenes))
      throw new Error('The working scene catalogue changed. Reload the project configuration and retry.');
    return {
      scenes,
      capture: async (scene, theme) =>
        Buffer.from(await worker.request('capture', { scene: scene.id, theme }), 'base64'),
      close: () => worker.close(),
    };
  } catch (error) {
    try {
      await worker.close();
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], 'Working scene preparation or cleanup failed');
    }
    throw error;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) &&
  process.argv[2] === '--scene-revision-worker'
) {
  let config, capture;
  process.on('message', async ({ id, operation, ...fields }) => {
    try {
      let value;
      if (operation === 'init') {
        const { loadConfig } = await import('./config.mjs');
        config = await loadConfig(fields.root, {
          discover: false,
          checkVersion: false,
          fresh: true,
          sceneRuntime: true,
        });
        if (!config.sceneProvider) throw new Error('The project snapshot has no sceneProvider');
        capture = await managedSceneCapture(config.sceneProvider, fields.timeout);
        value = config.sceneProvider.scenes;
      } else if (operation === 'capture') {
        const scene = config.sceneProvider.scenes.find(scene => scene.id === fields.scene);
        if (!scene) throw new Error('Scene missing from the project snapshot: ' + fields.scene);
        value = (await capture.capture(scene, fields.theme)).toString('base64');
      } else if (operation === 'close') await capture?.close();
      else throw new Error('Unknown scene worker operation: ' + operation);
      process.send({ id, value });
    } catch (error) {
      process.send({ id, error: sceneError(error) });
    }
  });
}
