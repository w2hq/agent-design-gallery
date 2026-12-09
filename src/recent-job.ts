import { moduleURL } from './module-url.ts';
import { fork, execFile } from 'node:child_process';
import { mkdtemp, mkdir, realpath, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

interface RecentJobOptions {
  directory: string;
  root: string;
  [field: string]: unknown;
}

interface RecentJobResult {
  stale?: boolean;
  failures?: unknown[];
  [field: string]: unknown;
}

export async function runRecentJob(
  options: RecentJobOptions,
  signal: AbortSignal,
  onProgress: ((event: Record<string, unknown>) => void) | null,
): Promise<RecentJobResult> {
  await mkdir(options.directory, { recursive: true });
  const temporaryDirectory = await realpath(await mkdtemp(path.join(options.directory, 'job-')));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    signal.throwIfAborted();
    const child = fork(moduleURL('./recent-worker', import.meta.url), [], {
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: [],
      env: {
        ...process.env,
        TMPDIR: temporaryDirectory,
        TMP: temporaryDirectory,
        TEMP: temporaryDirectory,
        GIT_OPTIONAL_LOCKS: '0',
      },
    });
    const kill = (force: boolean) => {
      if (!child.pid || child.exitCode !== null || child.signalCode) return;
      if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
      else {
        try {
          process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
        }
      }
    };
    const abort = () => {
      kill(false);
      timer = setTimeout(() => kill(true), 1200);
      timer.unref();
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      const code = await new Promise((resolve, reject) => {
        if (onProgress)
          child.on('message', ({ progress }: { progress?: Record<string, unknown> }) => {
            if (progress && !signal.aborted) onProgress(progress);
          });
        child.once('error', reject);
        child.once('exit', resolve);
        child.send({ ...options, temporaryDirectory });
      });
      signal.throwIfAborted();
      if (code !== 0) throw Error('The history comparison worker stopped before completing.');
      const reply = JSON.parse(await readFile(path.join(temporaryDirectory, 'result.json'), 'utf8')) as {
        error?: string;
        result: RecentJobResult;
      };
      if (reply.error) throw Error(reply.error);
      return reply.result;
    } finally {
      signal.removeEventListener('abort', abort);
      clearTimeout(timer);
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 3 });
  }
}
