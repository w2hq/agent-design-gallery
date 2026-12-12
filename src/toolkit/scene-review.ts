import type { Browser, BrowserContext, Page } from 'playwright';
import type { ProjectConfig } from './config.ts';
import type { Scene } from './scene-provider.ts';
import type { Theme } from './theme.ts';
import type { ControlChecks } from './control-checks.ts';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CliError } from '../cli-output.ts';
import { hubReviewLocation } from '../hub/project-link.ts';
import { pixelComparator, imageDifference } from './pixel-diff.ts';
import { resolveThemes } from './theme.ts';
import { openWorkingScene, openSceneRevision, sceneDeadline, sceneError } from './scene-revision.ts';
import { sceneReport } from './scene-report.ts';

const statuses = [
  'added',
  'removed',
  'changed',
  'unchanged',
  'viewport-changed',
  'not-comparable',
  'failed',
  'selected',
] as const;
export type SceneStatus = (typeof statuses)[number];
export type SceneSide = 'before' | 'after' | 'difference';
export interface SceneSize {
  width: number;
  height: number;
}
interface Classification {
  before: { layer: string; board: string } | null;
  after: { layer: string; board: string } | null;
}
interface SceneSummary {
  id: string;
  title: string;
  classification: Classification;
  status?: SceneStatus | null;
  themes: { theme: Theme; status: SceneStatus }[];
}
export interface SceneComparison {
  controlChecks?: ControlChecks;
  id: string;
  title: string;
  classification: Classification;
  theme: Theme;
  status: SceneStatus | null;
  beforeSize: SceneSize | null;
  afterSize: SceneSize | null;
  images: Record<SceneSide, string | null>;
  pixels: Awaited<ReturnType<typeof imageDifference>>['pixels'] | null;
  reason?: string;
}
export interface SceneReportData {
  schemaVersion: number;
  kind: string;
  project: string;
  projectName: string;
  path: string;
  reportPath: string;
  format: string;
  mode: string;
  complete: boolean;
  base: { rev: string; sha: string | null } | null;
  current: { kind: string; rev?: string; sha?: string | null; head?: string | null };
  selection: string[];
  themes: Theme[];
  theme: string;
  generatedAt: string;
  counts: Record<string, number>;
  scenes: SceneSummary[];
  comparisons: SceneComparison[];
  failures: { side: string; stage: string; error: ReturnType<typeof sceneError>; id?: string; theme?: Theme }[];
  bytes?: number;
  generationMs?: number;
}
interface SceneReviewOptions {
  theme?: string;
  exact?: boolean;
  format?: string;
  layer?: string | string[];
  base?: string;
  head?: string;
  timeout?: number;
  installTimeout?: number;
  out?: string;
  'out-dir'?: string;
  title?: string;
}
const encoded = (png: Buffer) => (png ? 'data:image/png;base64,' + png.toString('base64') : null);
const size = (scene?: Scene) => (scene ? { width: scene.width, height: scene.height } : null);

export function pixelComparison(timeout: number, signal: AbortSignal) {
  let browser: Browser | undefined,
    context: BrowserContext | undefined,
    page: Page | undefined,
    closed = false;
  async function imagePage() {
    if (!browser) {
      const { chromium } = await import('playwright');
      browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    }
    if (closed) {
      await browser.close();
      throw new Error('Pixel comparison is closed');
    }
    context ??= await browser.newContext();
    if (closed) {
      await context.close();
      throw new Error('Pixel comparison is closed');
    }
    page ??= await context.newPage();
    return page;
  }
  return {
    async thumbnail(source: string) {
      return sceneDeadline(
        async () =>
          (await imagePage()).evaluate(async uri => {
            const image = new Image();
            image.src = uri;
            await image.decode();
            const scale = Math.min(1, 560 / image.width, 350 / image.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            const ctx = canvas.getContext('2d')!;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            const full = canvas.toDataURL('image/webp', 0.84);
            return full.length <= 32768 ? full : canvas.toDataURL('image/webp', 0.58);
          }, source),
        timeout,
        'Create task cover',
        signal,
      );
    },
    async compare(before: string | null, after: string | null, intensity = false) {
      return sceneDeadline(
        async () => {
          const page = await imagePage();
          const compare = await page.evaluateHandle(pixelComparator);
          try {
            return await page.evaluate(imageDifference, { before, after, compare, intensity });
          } finally {
            await compare.dispose();
          }
        },
        timeout,
        'Compare scene pixels',
        signal,
      );
    },
    async close() {
      closed = true;
      const errors = [];
      try {
        await sceneDeadline(() => context?.close(), timeout, 'Close pixel comparison context');
      } catch (error) {
        errors.push(error);
      }
      try {
        await sceneDeadline(() => browser?.close(), timeout, 'Close pixel comparison browser');
      } catch (error) {
        errors.push(error);
      }
      if (errors.length) throw new AggregateError(errors, 'Pixel comparison cleanup failed');
    },
  };
}

async function writeReport(data: SceneReportData, images: Map<string, string | null>, viewer: string | null) {
  const html = await sceneReport(data, images, viewer);
  data.bytes = Buffer.byteLength(html);
  await mkdir(path.dirname(data.path), { recursive: true });
  const temporary = data.path + '.' + randomUUID() + '.tmp';
  const jsonTemporary = data.reportPath + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, html);
    await writeFile(jsonTemporary, JSON.stringify(data, null, 2) + '\n');
    await rename(jsonTemporary, data.reportPath);
    await rename(temporary, data.path);
  } finally {
    await Promise.all([rm(temporary, { force: true }), rm(jsonTemporary, { force: true })]);
  }
}

export async function sceneReview(config: ProjectConfig, ids: string[] = [], options: SceneReviewOptions = {}) {
  const themes = resolveThemes(options.theme ?? 'system');
  if (options.exact) throw new CliError('USAGE_INVALID', 'Scene review does not support --exact.');
  if (options.format !== undefined && options.format !== 'html')
    throw new CliError('USAGE_INVALID', 'Scene review supports offline HTML (--format=html).');
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim()))
    throw new CliError('USAGE_INVALID', 'Provide a valid list of scene IDs.');
  if (
    options.layer !== undefined &&
    (!Array.isArray(options.layer) ||
      options.layer.some((layer: string) => typeof layer !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(layer)))
  )
    throw new CliError('USAGE_INVALID', 'Provide a valid list of scene categories.');
  for (const field of ['base', 'head'] as const)
    if (options[field] !== undefined && (typeof options[field] !== 'string' || !options[field]!.trim()))
      throw new CliError('USAGE_INVALID', '--' + field + ' must be a Git revision.');
  const timeout = options.timeout ?? 30_000,
    installTimeout = options.installTimeout ?? 120_000;
  if (![timeout, installTimeout].every(value => Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647))
    throw new CliError('USAGE_INVALID', 'Set timeout and installTimeout to positive integers in milliseconds.');
  const destination = path.resolve(
    config.root,
    options.out ?? options['out-dir'] ?? path.join(config.output, 'scene-review'),
  );
  const htmlPath = /\.html?$/i.test(destination) ? destination : path.join(destination, 'index.html');
  const {
    viewer,
    data: linkData,
    warnings,
  }: {
    viewer: string | null;
    data: object;
    warnings: { code: string; message: string; next: { argv: string[]; reason: string }[] }[];
  } = await hubReviewLocation(config, htmlPath, { scenes: true });
  const started = performance.now();
  const controller = new AbortController();
  const abort = (signal: string) => controller.abort(new Error('Scene review cancelled by ' + signal));
  const onInterrupt = () => abort('SIGINT'),
    onTerminate = () => abort('SIGTERM');
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  const images = new Map<string, string | null>(),
    assetDirectory = 'scene-review-images-' + randomUUID();
  async function saveImage(id: string, theme: string, side: SceneSide, png: Buffer) {
    const relative = assetDirectory + '/' + id + '-' + theme + '-' + side + '.png';
    const file = path.join(path.dirname(htmlPath), relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, png);
    images.set(relative, encoded(png));
    return relative;
  }
  const data: SceneReportData = {
    schemaVersion: 1,
    kind: 'scene-review',
    project: config.root,
    projectName: options.title ?? config.name,
    path: htmlPath,
    ...linkData,
    reportPath: path.join(path.dirname(htmlPath), 'report.json'),
    format: 'html',
    mode: options.base === undefined ? 'selection' : 'comparison',
    complete: true,
    base: options.base === undefined ? null : { rev: options.base, sha: null },
    current:
      options.head === undefined
        ? { kind: 'working_tree', head: null }
        : { kind: 'revision', rev: options.head, sha: null },
    selection: [...new Set(ids)],
    themes,
    theme: options.theme ?? 'system',
    generatedAt: new Date().toISOString(),
    counts: Object.fromEntries(statuses.map(status => [status, 0])),
    scenes: [],
    comparisons: [],
    failures: [],
  };
  const resources = [],
    comparison = pixelComparison(timeout, controller.signal);
  resources.push({ side: 'pixels', close: () => comparison.close() });
  function failure(side: string, stage: string, error: unknown, extra: { id?: string; theme?: Theme } = {}) {
    data.complete = false;
    const detail = { side, stage, ...extra, error: sceneError(error) };
    data.failures.push(detail);
    return detail;
  }
  async function open(side: string, rev?: string) {
    try {
      let view;
      if (rev !== undefined) {
        view = await openSceneRevision(config, rev, { timeout, installTimeout, signal: controller.signal });
        Object.assign((side === 'before' ? data.base : data.current)!, {
          sha: view.sha,
          dependencies: view.dependencies,
        });
        if (side === 'after') data.current.head = view.sha;
      } else {
        if (!config.sceneProvider) throw new Error('The working project has no sceneProvider.');
        view = await openWorkingScene(config, { timeout, signal: controller.signal });
      }
      resources.push({ side, close: () => view.close() });
      return view;
    } catch (error) {
      failure(side, 'prepare', error);
      return null;
    }
  }
  try {
    const before = options.base === undefined ? null : await open('before', options.base);
    const after = await open('after', options.head);
    const oldScenes = new Map((before?.scenes ?? []).map(scene => [scene.id, scene]));
    const newScenes = new Map((after?.scenes ?? []).map(scene => [scene.id, scene]));
    const candidates = ids.length ? [...new Set(ids)] : [...new Set([...oldScenes.keys(), ...newScenes.keys()])];
    const selected = candidates.filter(
      id =>
        (!oldScenes.has(id) && !newScenes.has(id)) ||
        !options.layer?.length ||
        [oldScenes.get(id), newScenes.get(id)].some(scene => scene && options.layer!.includes(scene.layer)),
    );
    data.selection = selected;
    if (!selected.length && !data.failures.length)
      warnings.push({ code: 'SCENE_SELECTION_EMPTY', message: 'The selection is empty.', next: [] });
    for (const id of selected) {
      controller.signal.throwIfAborted();
      const old = oldScenes.get(id),
        current = newScenes.get(id);
      const classification = {
        before: old ? { layer: old.layer, board: old.board } : null,
        after: current ? { layer: current.layer, board: current.board } : null,
      };
      const summary: SceneSummary = {
        id,
        title: current?.title ?? old?.title ?? id,
        classification,
        status: null,
        themes: [],
      };
      data.scenes.push(summary);
      if (!old && !current && after && (options.base === undefined || before))
        failure('selection', 'select', new Error('Unknown scene: ' + id), { id });
      for (const theme of themes) {
        const row: SceneComparison = {
          id,
          title: summary.title,
          classification,
          theme,
          status: null,
          beforeSize: size(old),
          afterSize: size(current),
          images: { before: null, after: null, difference: null },
          pixels: null,
        };
        data.comparisons.push(row);
        let captureFailed = false;
        for (const [side, view, scene] of [
          ['before', before, old],
          ['after', after, current],
        ] as const) {
          if (!scene || !view) continue;
          try {
            if ('render' in view) {
              const frame = await view.render(scene, theme, undefined, true);
              row.controlChecks = frame.controlChecks;
              row.images[side] = await saveImage(id, theme, side, frame.png);
            } else row.images[side] = await saveImage(id, theme, side, await view.capture(scene, theme));
          } catch (error) {
            captureFailed = true;
            failure(side, 'capture', error, { id, theme });
          }
        }
        if (captureFailed) row.status = 'failed';
        else if (!after || (options.base !== undefined && !before) || (!old && !current)) {
          row.status = 'not-comparable';
          row.reason = 'A scene catalogue or selection is unavailable. Addition and removal status is unknown.';
          data.complete = false;
        } else if (options.base === undefined) row.status = 'selected';
        else if (!old) row.status = 'added';
        else if (!current) row.status = 'removed';
        else {
          try {
            const result = await comparison.compare(images.get(row.images.before!)!, images.get(row.images.after!)!);
            row.pixels = result.pixels;
            row.images.difference = result.png
              ? await saveImage(id, theme, 'difference', Buffer.from(result.png, 'base64'))
              : null;
            row.status =
              old.width !== current.width || old.height !== current.height
                ? 'viewport-changed'
                : result.pixels.differentPixels
                  ? 'changed'
                  : 'unchanged';
          } catch (error) {
            row.status = 'failed';
            failure('pixels', 'compare', error, { id, theme });
          }
        }
        summary.themes.push({ theme, status: row.status });
      }
      summary.status = (
        [
          'failed',
          'not-comparable',
          'viewport-changed',
          'changed',
          'added',
          'removed',
          'selected',
          'unchanged',
        ] as const
      ).find(status => summary.themes.some(row => row.status === status));
      data.counts[summary.status!]++;
    }
  } catch (error) {
    failure('review', 'run', error);
  } finally {
    for (const resource of resources.reverse()) {
      try {
        await resource.close();
      } catch (error) {
        failure(resource.side, 'cleanup', error);
      }
    }
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
  }
  data.generationMs = performance.now() - started;
  try {
    await writeReport(data, images, viewer);
  } catch (error) {
    failure('report', 'write', error);
  }
  if (!data.complete)
    throw new CliError('RENDER_FAILED', 'Scene review is incomplete. See the report for errors.', { data, warnings });
  return { data, warnings };
}
