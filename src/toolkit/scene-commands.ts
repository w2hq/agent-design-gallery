import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { openWorkingScene, sceneError } from './scene-revision.ts';
import { resolveThemes } from './theme.ts';
import type { Theme } from './theme.ts';
import type { ControlChecks } from './control-checks.ts';
import type { TaskCapture } from './scene-timing.ts';
import type { ProjectConfig } from './config.ts';

export interface SceneSelectionOptions {
  file?: string;
  layer?: string;
}
interface SceneCaptureOptions extends SceneSelectionOptions {
  theme?: string;
  'out-dir'?: string;
  signal?: AbortSignal;
  render?: boolean;
  record?: boolean;
}
type CaptureResult = { id: string; layer: string; board: string; theme: Theme } & (
  | {
      status: 'passed';
      width: number;
      height: number;
      path?: string;
      videoPath?: string;
      capture?: TaskCapture;
      controlChecks?: ControlChecks;
    }
  | { status: 'failed'; error: string; failure: ReturnType<typeof sceneError> }
);

export function selectScenes(
  config: Pick<ProjectConfig, 'sceneProvider'>,
  ids: string[] = [],
  { file, layer }: SceneSelectionOptions = {},
) {
  const provider = config.sceneProvider;
  if (!provider) throw new CliError('CONFIG_INVALID', 'Register sceneProvider in adg.config.mjs.');
  const requested = new Set(ids);
  const unknown = [...requested].filter(id => !provider.scenes.some(scene => scene.id === id));
  if (unknown.length) throw new CliError('FRAME_NOT_FOUND', 'Unknown scenes: ' + unknown.join(', '));
  return provider.scenes.filter(
    scene =>
      (!requested.size || requested.has(scene.id)) &&
      (!file || scene.sources.includes(file)) &&
      (!layer || scene.layer === layer),
  );
}

export async function captureScenes(config: ProjectConfig, ids: string[], options: SceneCaptureOptions = {}) {
  if (options.record && !options.render) throw new CliError('USAGE_INVALID', 'Use --record with scene render.');
  const scenes = selectScenes(config, ids, options);
  const themes = resolveThemes(options.theme ?? 'both');
  const output = path.resolve(config.root, options['out-dir'] ?? path.join(config.output, 'scenes'));
  const jobs = scenes.flatMap(scene => themes.map(theme => ({ scene, theme })));
  const results: CaptureResult[] = [],
    cleanupErrors: string[] = [],
    failures = [];
  const controller = new AbortController();
  let next = 0,
    recordings: string | undefined,
    capture: Awaited<ReturnType<typeof openWorkingScene>> | undefined,
    closing: Promise<void> | undefined,
    cancelledBy: string | undefined;
  const timeout = 30_000;
  const close = () => (closing ??= Promise.resolve().then(() => capture?.close()));
  function abort(signal: string, reason?: unknown) {
    if (controller.signal.aborted) return;
    cancelledBy = signal;
    controller.abort(reason ?? new Error('Scene command cancelled by ' + signal));
    if (capture) void close().catch(() => {});
  }
  const onInterrupt = () => abort('SIGINT'),
    onTerminate = () => abort('SIGTERM');
  const onAbort = () => abort('AbortSignal', options.signal!.reason);
  const failed = (index: number, error: unknown) => {
    const { scene, theme } = jobs[index],
      detail = sceneError(error);
    results[index] = {
      id: scene.id,
      layer: scene.layer,
      board: scene.board,
      theme,
      status: 'failed',
      error: detail.message,
      failure: detail,
    };
  };
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  options.signal?.addEventListener('abort', onAbort, { once: true });
  if (options.signal?.aborted) onAbort();
  try {
    controller.signal.throwIfAborted();
    if (options.render) await mkdir(output, { recursive: true });
    if (options.record && jobs.length) recordings = await mkdtemp(path.join(output, '.record-'));
    if (jobs.length) capture = await openWorkingScene(config, { timeout, signal: controller.signal });
    await Promise.all(
      Array.from({ length: Math.min(2, jobs.length) }, async () => {
        while (!controller.signal.aborted && next < jobs.length) {
          const index = next++,
            { scene, theme } = jobs[index];
          try {
            const name = scene.id + '-' + theme;
            const recording = recordings && path.join(recordings, name + '.webm');
            const {
              png,
              capture: metadata,
              controlChecks,
            } = await capture!.render(scene, theme, recording, !!options.render);
            controller.signal.throwIfAborted();
            const file = options.render ? path.join(output, name + '.png') : undefined;
            const videoPath = path.join(output, name + '.webm');
            if (recording && (!metadata || !(await stat(recording)).size))
              throw new Error('Incomplete scene recording for ' + scene.id);
            if (file) await writeFile(file, png);
            if (recording) await rename(recording, videoPath);
            results[index] = {
              id: scene.id,
              layer: scene.layer,
              board: scene.board,
              theme,
              status: 'passed',
              width: scene.width,
              height: scene.height,
              controlChecks,
              ...(file ? { path: file } : {}),
              ...(recording ? { videoPath, capture: metadata } : {}),
            };
          } catch (error) {
            failed(index, error);
          }
        }
      }),
    );
  } catch (error) {
    failures.push({ stage: 'prepare', error: sceneError(error) });
    for (let index = 0; index < jobs.length; index++) if (!results[index]) failed(index, error);
  } finally {
    const cleanupFailed = (error: unknown) => {
      const detail = sceneError(error);
      cleanupErrors.push(detail.message);
      failures.push({ stage: 'cleanup', error: detail });
    };
    await close().catch(cleanupFailed);
    if (recordings) await rm(recordings, { recursive: true, force: true }).catch(cleanupFailed);
    if (controller.signal.aborted) {
      failures.push({ stage: 'cancel', error: sceneError(controller.signal.reason) });
      for (let index = 0; index < jobs.length; index++) if (!results[index]) failed(index, controller.signal.reason);
    }
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
    options.signal?.removeEventListener('abort', onAbort);
  }
  return {
    complete:
      !controller.signal.aborted &&
      !failures.length &&
      !cleanupErrors.length &&
      results.every(row => row.status === 'passed'),
    cancelled: controller.signal.aborted,
    ...(cancelledBy ? { cancelledBy } : {}),
    themes,
    results,
    cleanupErrors,
    failures,
    total: jobs.length,
    passed: results.filter(row => row.status === 'passed').length,
    failed: results.filter(row => row.status === 'failed').length,
  };
}

export async function sceneCommand(config: ProjectConfig, action: string, ids: string[], options: SceneCaptureOptions) {
  if (action === 'list')
    return {
      data: {
        scenes: selectScenes(config, ids, options),
        legacyFrames: config.sceneProvider!.legacyFrames,
        legacyChapters: config.sceneProvider!.legacyChapters,
      },
    };
  const data = await captureScenes(config, ids, {
    ...options,
    theme: options.theme ?? (action === 'render' ? 'system' : 'both'),
    render: action === 'render',
  });
  if (!data.complete) throw new CliError('RENDER_FAILED', 'Some scenes could not be captured.', { data });
  return { data };
}
