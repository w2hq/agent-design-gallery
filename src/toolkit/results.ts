import { CliError, classifyError, type ErrorCode } from '../cli-output.ts';

export function commandFailure<T extends { complete: boolean }>(
  error: unknown,
  data: T,
  warnings: unknown[],
  fallback: ErrorCode = 'INTERNAL_ERROR',
) {
  const classified = classifyError(error);
  const failure =
    error instanceof CliError
      ? error
      : new CliError(
          classified.error.code === 'INTERNAL_ERROR' ? fallback : classified.error.code,
          classified.error.message,
          { cause: error },
        );
  if (!['CHECK_FAILED', 'COMPARE_FAILED', 'DIFF_FAILED'].includes(failure.code)) data.complete = false;
  failure.data = data;
  failure.warnings = [...new Set([...warnings, ...failure.warnings])];
  return failure;
}

export async function cleanup(close: () => unknown, primary?: unknown) {
  try {
    await close();
  } catch (error) {
    const failure = new CliError('SHUTDOWN_FAILED', error instanceof Error ? error.message : String(error), {
      cause: error,
    });
    if (primary instanceof CliError) primary.warnings.push(classifyError(failure).error);
    else if (!primary) throw failure;
  }
}

export function emptySelection(warnings: unknown[]) {
  warnings.push({ code: 'EMPTY_SELECTION', message: 'No sources or fixture frames were selected.', next: [] });
}
