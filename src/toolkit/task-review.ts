import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { hubReviewLocation, localReviewDirectory } from '../hub/project-link.ts';
import type { ControlChecks } from './control-checks.ts';
import type { ProjectConfig } from './config.ts';
import { captureScenes } from './scene-commands.ts';
import { pixelComparison } from './scene-review.ts';
import { cacheTaskPreviews } from './task-player.ts';
import { taskReport } from './task-report.ts';
import { readTaskReport } from './task-evidence.ts';
import { withTaskImages, type TaskImageReader } from './task-raster.ts';
import { captureTaskPage, prototypeTask, type TaskCapture } from './task-capture.ts';
import { resolveThemes, type Theme } from './theme.ts';

import {
  roles,
  focusFor,
  taskFocus,
  taskLabels,
  recordedMarkers,
  standaloneUrls,
  type Media,
  type Task,
  type TaskItem,
} from './task-contract.ts';
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
function invalid(message: string): never {
  throw new CliError('USAGE_INVALID', 'Task review: ' + message);
}
function object(value: unknown, keys: readonly string[], label: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected an object at ' + label);
  for (const key of Object.keys(value)) if (!keys.includes(key)) invalid('Unexpected ' + label + '.' + key);
  return value as Record<string, unknown>;
}
function text(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) invalid('Expected a non-empty string at ' + field);
  return value;
}
const optional = (value: unknown, name: string) => (value === undefined ? undefined : text(value, name));

async function fileBytes(file: string) {
  try {
    return await readFile(file);
  } catch (error) {
    return invalid('Cannot read ' + file + ': ' + (error as Error).message);
  }
}
function parse(json: string, name: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return invalid('Invalid JSON in ' + name);
  }
}

// Read the exact proposal the reviewer saw, never rebuild it from the current worktree.
async function loadReference(dir: string, input: unknown) {
  const ref = object(input, ['review', 'sha256'], 'reference');
  const file = path.resolve(dir, text(ref.review, 'reference.review'));
  const { task, sha256 } = await readTaskReport(file, text(ref.sha256, 'reference.sha256'));
  return { sha256, file, items: task.items };
}

const dataURL = (mime: string, bytes: Buffer) => 'data:' + mime + ';base64,' + bytes.toString('base64');
async function localMedia(dir: string, input: Record<string, unknown>, field: string, readImage?: TaskImageReader) {
  const media: Media = {};
  for (const kind of ['image', 'video', 'prototype'] as const) {
    if (input[kind] === undefined) continue;
    const file = path.resolve(dir, text(input[kind], field + '.' + kind));
    if (kind === 'image' && readImage) {
      media.image = await readImage(file, field + '.image');
      continue;
    }
    const bytes = await fileBytes(file);
    if (kind === 'image' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
      media.image = dataURL('image/png', bytes);
    else if (kind === 'video' && bytes.toString('ascii', 4, 8) === 'ftyp') media.video = dataURL('video/mp4', bytes);
    else if (kind === 'video' && bytes.subarray(0, 4).toString('hex') === '1a45dfa3')
      media.video = dataURL('video/webm', bytes);
    else if (kind === 'prototype' && /\.html?$/i.test(file) && bytes.length)
      media.prototype = dataURL('text/html', bytes);
    else invalid('Expected PNG image, MP4/WebM video or standalone HTML at ' + field + '.' + kind);
  }
  return media;
}

type Job = { scene: string; record: boolean; media: Media };
type PageJob = { row: TaskItem; capture: unknown; record: boolean; media: Media; field: string };
async function loadTask(file: string, readImage: TaskImageReader) {
  const dir = path.dirname(file);
  const input = object(
    parse((await fileBytes(file)).toString(), file),
    ['title', 'summary', 'items', 'reference', 'files'],
    'task',
  );
  if (!Array.isArray(input.items) || !input.items.length) invalid('Provide at least one item.');
  const reference = input.reference === undefined ? undefined : await loadReference(dir, input.reference);
  const task: Task = {
    title: text(input.title, 'title'),
    summary: optional(input.summary, 'summary'),
    items: [],
    reference: reference?.sha256,
  };
  if (input.files !== undefined && !Array.isArray(input.files))
    invalid('Expected files to be an array of project paths.');
  const files = input.files?.map(value => text(value, 'files'));
  const jobs: Job[] = [];
  const pages: PageJob[] = [];
  const ids = new Set<string>();
  for (const entry of input.items) {
    const item = object(
      entry,
      ['id', 'title', 'group', 'note', 'issue', 'gap', 'labels', 'focus', 'markers', ...roles],
      'item',
    );
    const id = text(item.id, 'id');
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || ids.has(id)) invalid('Expected a unique lowercase item id: ' + id);
    ids.add(id);
    const row: TaskItem = {
      id,
      title: text(item.title, id + '.title'),
      group: optional(item.group, 'group'),
      note: optional(item.note, 'note'),
      issue: optional(item.issue, 'issue'),
      gap: optional(item.gap, 'gap'),
      sides: {},
    };
    if (item.markers !== undefined) {
      if (!Array.isArray(item.markers)) invalid('Expected an array of markers for ' + id);
      let last = -1;
      row.markers = item.markers.map(value => {
        const point = object(value, ['atMs', 'label'], id + '.markers');
        const atMs = point.atMs;
        if (typeof atMs !== 'number' || !Number.isSafeInteger(atMs) || atMs <= last)
          invalid('Use increasing, nonnegative integer timestamps in ' + id + '.markers');
        last = atMs;
        return { atMs, label: text(point.label, id + '.markers.label') };
      });
    }
    for (const role of roles) {
      const value = item[role];
      if (value === undefined) continue;
      const field = id + '.' + role;
      if (role === 'approved') {
        if (!reference || item.proposal !== undefined)
          invalid('Use approved with a pinned reference and without proposal in ' + id);
        const key = text(value, field);
        const original = reference.items.find(candidate => candidate?.id === key);
        const media = original?.sides?.proposal ?? original?.sides?.approved;
        if (!media || !Object.keys(media).length) invalid('No proposal named ' + key + ' in the selected review.');
        row.sides.approved = media;
        row.selectedFrom = key;
        if (media.video) row.markers ??= original?.markers;
        continue;
      }
      const source = object(value, ['scene', 'capture', 'record', 'image', 'video', 'prototype'], field);
      if (source.record !== undefined && (typeof source.record !== 'boolean' || (!source.scene && !source.capture)))
        invalid('record requires a scene or capture and a boolean at ' + field);
      if (
        source.capture !== undefined &&
        (source.scene !== undefined || source.image !== undefined || source.video !== undefined)
      )
        invalid('Use capture without scene, image or video at ' + field);
      if (source.scene !== undefined && (source.image !== undefined || (source.record && source.video !== undefined)))
        invalid('Conflicting scene evidence at ' + field);
      const media = await localMedia(dir, source, field, readImage);
      if (source.capture !== undefined)
        pages.push({ row, capture: source.capture, media, field, record: source.record === true });
      else if (source.scene !== undefined)
        jobs.push({ scene: text(source.scene, field + '.scene'), record: source.record === true, media });
      else if (!Object.keys(media).length) invalid('Missing evidence at ' + field);
      row.sides[role] = media;
    }
    if (!Object.keys(row.sides).length && !row.gap) invalid('Provide evidence or explain the gap for ' + id);
    row.focus = taskFocus(item.focus, Object.keys(row.sides), id);
    row.labels = taskLabels(item.labels, row.sides, id);
    task.items.push(row);
  }
  if (reference && !task.items.some(row => row.sides.approved)) invalid('Select an approved item from the reference.');
  return {
    task,
    previews: new Map<string, string>(),
    checks: new Map<Media, ControlChecks>(),
    jobs,
    reference,
    files,
    pages,
    dir,
  };
}

function relatedScenes(config: ProjectConfig, jobs: Job[], files: string[]) {
  const sources = new Set(files);
  const selected = new Set(jobs.map(job => job.scene));
  const scenes = (config.sceneProvider?.scenes ?? []).filter(scene => scene.sources.some(file => sources.has(file)));
  const mapped = new Set(scenes.flatMap(scene => scene.sources));
  return {
    unmappedFiles: files.filter(file => !mapped.has(file)),
    candidates: scenes.filter(scene => !selected.has(scene.id)).map(({ id, title, board }) => ({ id, title, board })),
  };
}

function pngSize(uri: string) {
  const header = Buffer.from(
    uri.slice('data:image/png;base64,'.length, 'data:image/png;base64,'.length + 32),
    'base64',
  );
  if (header.length < 24 || header.toString('ascii', 12, 16) !== 'IHDR') invalid('Malformed PNG header.');
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

async function collect(
  config: ProjectConfig,
  jobs: Job[],
  theme: Theme,
  signal: AbortSignal,
  checks: Map<Media, ControlChecks>,
) {
  if (!jobs.length) return;
  const dir = await mkdtemp(path.join(tmpdir(), 'adg-task-'));
  try {
    for (const record of [false, true]) {
      const batch = jobs.filter(job => job.record === record);
      if (!batch.length) continue;
      const data = await captureScenes(config, [...new Set(batch.map(job => job.scene))], {
        theme,
        signal,
        render: true,
        record,
        'out-dir': dir,
      });
      if (!data.complete) throw new CliError('RENDER_FAILED', 'Task scene capture failed.', { data });
      for (const job of batch) {
        const row = data.results.find(r => r.id === job.scene);
        if (row?.status !== 'passed' || !row.path || (record && !row.videoPath))
          throw new CliError('RENDER_FAILED', 'Missing scene output: ' + job.scene);
        Object.assign(job.media, await localMedia(dir, { image: row.path, video: row.videoPath }, job.scene));
        if (row.capture) job.media.capture = row.capture;
        if (row.controlChecks) checks.set(job.media, row.controlChecks);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type TaskOptions = {
  out?: string;
  theme?: string;
  local?: boolean;
  title?: string;
  labels?: string[];
  startPrototype?: boolean;
  scale?: number;
  viewport?: string;
};
export async function taskReview(config: ProjectConfig, file: string | string[], options: TaskOptions) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    return await generate(config, file, options, controller.signal);
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}

async function generate(config: ProjectConfig, file: string | string[], options: TaskOptions, signal: AbortSignal) {
  const [theme] = resolveThemes(options.theme ?? 'system');
  const shortcut = Array.isArray(file);
  const startLive = options.startPrototype ?? shortcut;
  const { task, previews, checks, jobs, reference, files, pages, dir } = Array.isArray(file)
    ? await prototypeTask(file, config.root, { ...options, startPrototype: startLive }, theme, signal)
    : await withTaskImages(signal, readImage => loadTask(path.resolve(config.root, file), readImage));
  if (options.startPrototype && !task.items.some(item => Object.values(item.sides).some(m => m.prototype)))
    invalid('--mode=prototype requires an embedded HTML prototype.');
  await collect(config, jobs, theme, signal, checks);
  for (const { row, capture, record, media, field } of pages) {
    try {
      const eligible = !record && !row.focus && !media.video && Object.keys(row.sides).length === 1;
      const { preview, controlChecks, ...result } = await captureTaskPage(capture, {
        dir,
        theme,
        record,
        signal,
        prototypeUri: eligible ? media.prototype : undefined,
      });
      if (preview) previews.set(row.id, preview);
      Object.assign(media, result);
      if (controlChecks) checks.set(media, controlChecks);
    } catch (error) {
      throw new CliError(
        error instanceof CliError ? error.code : 'RENDER_FAILED',
        field + ': ' + (error as Error).message,
      );
    }
  }
  const comparison = pixelComparison(15000, signal);
  let thumbnail: string | undefined;
  const items = [];
  try {
    for (const row of task.items) {
      signal.throwIfAborted();
      const { approved, proposal, implemented } = row.sides;
      if (shortcut && startLive && !options.scale && proposal?.image) {
        row.thumbnail = await comparison.thumbnail(proposal.image);
        thumbnail ??= row.thumbnail;
        delete proposal.image;
      }
      const design = approved ?? proposal ?? row.sides.before;
      const target = design?.image;
      const attention: string[] = [];
      if (row.issue) attention.push('issue');
      if (row.gap) attention.push('gap');
      if (approved && !implemented) attention.push('missing-implementation');
      if ((approved ?? proposal)?.video && implemented && !implemented.video) attention.push('missing-recording');
      if ((approved ?? proposal)?.image && implemented && !implemented.image) attention.push('missing-image');
      if (row.markers?.length && !Object.values(row.sides).some(side => side.video))
        invalid('Markers need video in ' + row.id);
      if (design?.capture && implemented?.capture) {
        const a = design.capture,
          b = implemented.capture;
        if (a.locale !== b.locale || a.theme !== b.theme) attention.push('environment-mismatch');
        const sequence = (info: TaskCapture) => info.actions.filter(action => action !== 'waitFor').join(',');
        if (sequence(a) !== sequence(b)) attention.push('actions-mismatch');
      }
      const recordings = Object.keys(row.sides).filter(role => row.sides[role as keyof TaskItem['sides']]?.video);
      if (!attention.includes('actions-mismatch') && recordedMarkers(row, recordings).offset)
        attention.push('timing-mismatch');
      let pixels;
      for (const [role, media] of Object.entries(row.sides)) {
        const box = focusFor(row.focus, role);
        if (media.image) {
          const size = pngSize(media.image);
          if (box && (box[0] + box[2] > size.width || box[1] + box[3] > size.height))
            invalid('Focus extends beyond the image in ' + row.id + '.' + role);
        }
      }
      const pair = Object.values(row.sides).slice(-2);
      if (pair[0]?.image && pair[1]?.image) {
        const a = pngSize(pair[0].image),
          b = pngSize(pair[1].image);
        if (a.width !== b.width || a.height !== b.height) attention.push('size-mismatch');
        else if (target && implemented?.image) {
          const diff = await comparison.compare(target, implemented.image, true);
          if (diff.png) row.difference = 'data:image/png;base64,' + diff.png;
          pixels = diff.pixels;
        }
      }
      if (attention.length) row.attention = attention;
      items.push({
        id: row.id,
        title: row.title,
        group: row.group,
        selectedFrom: row.selectedFrom,
        issue: row.issue,
        gap: row.gap,
        focus: row.focus,
        labels: row.labels,
        markers: row.markers,
        attention,
        evidence: Object.fromEntries(
          Object.entries(row.sides).map(([role, media]) => [role, Object.keys(media).filter(key => key !== 'capture')]),
        ),
        controlChecks: Object.fromEntries(
          Object.entries(row.sides)
            .filter(([, m]) => checks.has(m))
            .map(([role, m]) => [role, checks.get(m)!]),
        ),
        captures: Object.fromEntries(
          Object.entries(row.sides)
            .filter(([, media]) => media.capture)
            .map(([role, media]) => [role, media.capture]),
        ),
        pixels,
      });
    }
    const cover = task.items
      .map(({ sides }) => sides.implemented?.image ?? sides.proposal?.image ?? sides.approved?.image)
      .find(Boolean);
    // A cover is optional. A reviewer with local media can still work without Chromium.
    if (cover && !options.out) thumbnail = await comparison.thumbnail(cover).catch(() => undefined);
  } finally {
    await comparison.close();
  }
  signal.throwIfAborted();
  const directory = options.local ? localReviewDirectory(config.root) : config.output;
  const sibling = !options.out && reference?.file === path.join(directory, 'task-' + reference?.sha256 + '.html');
  const live =
    options.startPrototype ??
    (shortcut ||
      task.items.every(row => {
        const sides = Object.values(row.sides);
        return (
          sides.length === 1 && sides[0].prototype && !sides[0].video && !row.focus && !sides[0].capture?.actions.length
        );
      }));
  const html = await taskReport(task, previews, theme, thumbnail, sibling, 'offline', live);
  const sha256 = digest(html);
  const output = path.resolve(config.root, options.out ?? path.join(directory, 'task-' + sha256 + '.html'));
  const reserved = /^task-([a-f0-9]{16}|[a-f0-9]{64})\.html$/i.exec(path.basename(output))?.[1];
  if (reserved && !sha256.startsWith(reserved.toLowerCase()))
    invalid('Reserved report filename does not match its SHA-256. Use the default or a descriptive name.');
  if (output === reference?.file) invalid('Choose a different --out to preserve the selected review.');
  await mkdir(path.dirname(output), { recursive: true, mode: options.local ? 0o700 : undefined });
  const temp = output + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, html, { flag: 'wx', mode: options.local ? 0o600 : undefined });
    // A link handed to a reviewer must never silently change, even through an alias.
    try {
      await link(temp, output);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (digest(await fileBytes(output)) !== sha256)
        invalid('Review output already exists. Choose another --out or use the content-addressed default.');
    }
  } finally {
    await rm(temp, { force: true });
  }
  if (!options.out && previews.size)
    await cacheTaskPreviews(task, previews).catch(() => {
      // An unavailable local cache must not block offline output.
    });
  const location = await hubReviewLocation(config, output, { local: options.local });
  return {
    data: {
      kind: 'task-review',
      path: output,
      sha256,
      reference: task.reference,
      items: items.map(item => {
        if (!('localUrl' in location.data)) return item;
        const localUrl = location.data.localUrl + '#' + item.id;
        const demos = Object.entries(item.evidence).filter(([, forms]) => forms.includes('prototype'));
        return {
          ...item,
          localUrl,
          standaloneUrls: standaloneUrls(localUrl, item.id, item.evidence),
          prototypeUrls: demos.length
            ? Object.fromEntries(demos.map(([role]) => [role, localUrl + '?try=' + role]))
            : undefined,
        };
      }),
      scope: files && relatedScenes(config, jobs, files),
      ...location.data,
    },
    warnings: location.warnings,
  };
}
