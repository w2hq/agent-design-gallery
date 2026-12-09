import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CliError } from '../cli-output.mjs';
import { hubReviewLocation } from '../hub/project-link.mjs';
import { pixelComparator, imageDifference } from './pixel-diff.mjs';
import { resolveThemes } from './theme.mjs';
import { openWorkingScene, openSceneRevision, sceneDeadline, sceneError } from './scene-revision.mjs';
import { sceneReport } from './scene-report.mjs';

const statuses = [
  'added',
  'removed',
  'changed',
  'unchanged',
  'viewport-changed',
  'not-comparable',
  'failed',
  'selected',
];
const encoded = png => (png ? 'data:image/png;base64,' + png.toString('base64') : null);
const size = scene => (scene ? { width: scene.width, height: scene.height } : null);

function pixelComparison(timeout, signal) {
  let browser,
    context,
    page,
    closed = false;
  return {
    async compare(before, after) {
      return sceneDeadline(
        async () => {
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
          const compare = await page.evaluateHandle(pixelComparator);
          try {
            return await page.evaluate(imageDifference, { before, after, compare });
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

async function writeReport(data, images, viewer) {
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

export async function sceneReview(config, ids = [], options = {}) {
  const themes = resolveThemes(options.theme ?? 'system');
  if (options.exact) throw new CliError('USAGE_INVALID', 'Scene review does not support --exact.');
  if (options.format !== undefined && options.format !== 'html')
    throw new CliError('USAGE_INVALID', 'Scene review supports offline HTML (--format=html).');
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim()))
    throw new CliError('USAGE_INVALID', 'Provide a valid list of scene IDs.');
  if (
    options.layer !== undefined &&
    (!Array.isArray(options.layer) ||
      options.layer.some(layer => typeof layer !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(layer)))
  )
    throw new CliError('USAGE_INVALID', 'Provide a valid list of scene categories.');
  for (const field of ['base', 'head'])
    if (options[field] !== undefined && (typeof options[field] !== 'string' || !options[field].trim()))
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
  const { viewer, data: linkData, warnings } = await hubReviewLocation(config, htmlPath, { scenes: true });
  const started = performance.now();
  const controller = new AbortController();
  const abort = signal => controller.abort(new Error('Scene review cancelled by ' + signal));
  const onInterrupt = () => abort('SIGINT'),
    onTerminate = () => abort('SIGTERM');
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  const images = new Map(),
    assetDirectory = 'scene-review-images-' + randomUUID();
  async function saveImage(id, theme, side, png) {
    const relative = assetDirectory + '/' + id + '-' + theme + '-' + side + '.png';
    const file = path.join(path.dirname(htmlPath), relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, png);
    images.set(relative, encoded(png));
    return relative;
  }
  const data = {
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
  function failure(side, stage, error, extra = {}) {
    data.complete = false;
    const detail = { side, stage, ...extra, error: sceneError(error) };
    data.failures.push(detail);
    return detail;
  }
  async function open(side, rev) {
    try {
      let view;
      if (rev !== undefined) {
        view = await openSceneRevision(config, rev, { timeout, installTimeout, signal: controller.signal });
        Object.assign(side === 'before' ? data.base : data.current, { sha: view.sha, dependencies: view.dependencies });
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
        [oldScenes.get(id), newScenes.get(id)].some(scene => scene && options.layer.includes(scene.layer)),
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
      const summary = { id, title: current?.title ?? old?.title ?? id, classification, status: null, themes: [] };
      data.scenes.push(summary);
      if (!old && !current && after && (options.base === undefined || before))
        failure('selection', 'select', new Error('Unknown scene: ' + id), { id });
      for (const theme of themes) {
        const row = {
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
        ]) {
          if (!scene || !view) continue;
          try {
            row.images[side] = await saveImage(id, theme, side, await view.capture(scene, theme));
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
            const result = await comparison.compare(images.get(row.images.before), images.get(row.images.after));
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
      summary.status = [
        'failed',
        'not-comparable',
        'viewport-changed',
        'changed',
        'added',
        'removed',
        'selected',
        'unchanged',
      ].find(status => summary.themes.some(row => row.status === status));
      data.counts[summary.status]++;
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
