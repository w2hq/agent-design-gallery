import { asCliError, CliError, classifyError } from './cli-output.mjs';

export async function runForeground(
  command,
  start,
  { output, json, context = {}, signals = process, stdoutEvents = process.stdout },
) {
  let handle;
  let startupFailure = null;
  let pendingSignal = null;
  let ready = false,
    finishing = false,
    brokenOutput = false;
  const pendingWarnings = [];
  let resolveDone = () => {};
  const done = new Promise(resolve => {
    resolveDone = resolve;
  });

  const finish = (cause, signal = null, location = null) => {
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
  const outputError = error => {
    brokenOutput = true;
    if (!handle) startupFailure ??= asCliError(error);
    else void finish(error);
  };
  const stopSignal = signal => {
    if (!handle) pendingSignal ??= signal;
    else void finish(undefined, signal);
  };
  const interrupt = () => stopSignal('SIGINT'),
    terminate = () => stopSignal('SIGTERM');
  signals.on('SIGINT', interrupt);
  signals.on('SIGTERM', terminate);
  stdoutEvents.on('error', outputError);
  const callbacks = {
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
