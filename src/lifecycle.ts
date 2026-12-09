import { asCliError, CliError, classifyError, type createOutput, type ErrorContext } from './cli-output.ts';

interface ForegroundHandle {
  url: string;
  port: number;
  directory?: string;
  stateDirectory: string;
  id: string;
  close(): unknown;
  openBrowser?(): void;
}

interface ForegroundCallbacks {
  onDiagnostic(error: unknown, location?: unknown): void;
  onFatal(error: unknown, location?: unknown): void;
}

interface ForegroundOptions {
  output: ReturnType<typeof createOutput>;
  json: boolean;
  context?: ErrorContext;
  signals?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
  stdoutEvents?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
}

export async function runForeground(
  command: string,
  start: (callbacks: ForegroundCallbacks) => Promise<ForegroundHandle>,
  { output, json, context = {}, signals = process, stdoutEvents = process.stdout }: ForegroundOptions,
) {
  let handle: ForegroundHandle | undefined;
  let startupFailure: CliError | null = null;
  let pendingSignal: string | null | undefined = null;
  let ready = false,
    finishing = false,
    brokenOutput = false;
  const pendingWarnings: { code: string; message: string; next: unknown[] }[] = [];
  const { promise: done, resolve: resolveDone } = Promise.withResolvers<number>();

  const finish = (cause: unknown, signal: string | null = null, location: unknown = null) => {
    if (finishing) return done;
    finishing = true;
    const stop = async () => {
      let failure = cause === undefined ? null : asCliError(cause);
      try {
        await handle?.close();
      } catch (error) {
        const cleanup =
          error instanceof CliError && error.code === 'SHUTDOWN_FAILED'
            ? error
            : new CliError('SHUTDOWN_FAILED', error instanceof Error ? error.message : String(error), { cause: error });
        if (failure) failure.warnings.push(classifyError(cleanup).error);
        else failure = cleanup;
      }
      try {
        if (failure) {
          failure.data = ready ? { event: 'diagnostic', location } : null;
          failure.warnings.push(...pendingWarnings);
          if (!brokenOutput) {
            if (json || !ready) output.failure(failure, context);
            else output.progress(failure.message);
          }
          return 2;
        }
        if (!brokenOutput && json) output.success({ event: 'stopped', signal });
        return brokenOutput ? 2 : 0;
      } catch {
        return 2;
      } finally {
        signals.off('SIGINT', interrupt);
        signals.off('SIGTERM', terminate);
        stdoutEvents.off('error', outputError);
      }
    };
    void stop().then(resolveDone, () => {
      resolveDone(2);
    });
    return done;
  };
  const outputError = (error: unknown) => {
    brokenOutput = true;
    if (!handle) startupFailure ??= asCliError(error);
    else void finish(error);
  };
  const stopSignal = (signal: string | null | undefined) => {
    if (!handle) pendingSignal ??= signal;
    else void finish(undefined, signal);
  };
  const interrupt = () => stopSignal('SIGINT'),
    terminate = () => stopSignal('SIGTERM');
  signals.on('SIGINT', interrupt);
  signals.on('SIGTERM', terminate);
  stdoutEvents.on('error', outputError);
  const callbacks: ForegroundCallbacks = {
    onDiagnostic(error, location = null) {
      if (finishing || (error instanceof Error && error.name === 'AbortError')) return;
      const diagnostic =
        !(error instanceof Error) &&
        error &&
        typeof error === 'object' &&
        'code' in error &&
        typeof error.code === 'string' &&
        'message' in error &&
        typeof error.message === 'string' &&
        'next' in error &&
        Array.isArray(error.next)
          ? { code: error.code, message: error.message, next: error.next }
          : classifyError(asCliError(error), context).error;
      if (!ready) {
        pendingWarnings.push(diagnostic);
        return;
      }
      try {
        if (json) output.success({ event: 'diagnostic', location }, [diagnostic]);
        else output.progress(diagnostic.message);
      } catch (cause) {
        outputError(cause);
      }
    },
    onFatal(error, location = null) {
      if (finishing || (error instanceof Error && error.name === 'AbortError')) return;
      if (!handle) startupFailure ??= asCliError(error);
      else void finish(error, null, location);
    },
  };
  try {
    handle = await start(callbacks);
    if (startupFailure) return await finish(startupFailure);
    if (pendingSignal) return await finish(undefined, pendingSignal);
    const data = {
      event: 'ready',
      url: handle.url,
      port: handle.port,
      pid: process.pid,
      directory: command === 'open' ? (handle.directory ?? null) : null,
      stateDirectory: handle.stateDirectory,
      instanceId: handle.id,
    };
    if (json) output.success(data, pendingWarnings.splice(0));
    else {
      output.log(`ADG: ${handle.url}`);
      for (const warning of pendingWarnings.splice(0)) output.progress(warning.message);
    }
    ready = true;
    handle.openBrowser?.();
    return await done;
  } catch (cause) {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'EPIPE') brokenOutput = true;
    return await finish(startupFailure ?? cause);
  }
}
