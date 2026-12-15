import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { CliError } from '../cli-output.ts';
import { sceneViewport } from './scene-provider.ts';
import {
  roles,
  standaloneUrls,
  taskPayloadTag,
  taskFocus,
  taskLabels,
  focusFor,
  recordedMarkers,
  type Rect,
} from './task-contract.ts';
import type { Media, Task, TaskItem } from './task-contract.ts';
import { cropImage, sampleVideos, type SampleVideo } from './task-samples.ts';
import { taskLink } from './task-link.ts';
import { measurePixels, pixelRegions } from './task-pixels.ts';

const kinds = ['image', 'video', 'prototype'] as const;
const metadata = ['id', 'title', 'group', 'note', 'gap', 'issue', 'selectedFrom', 'focus', 'markers', 'attention'];
const formats = { image: ['image/png'], video: ['video/mp4', 'video/webm'], prototype: ['text/html'] };

function invalid(message: string): never {
  throw new CliError('USAGE_INVALID', 'Task review: ' + message);
}

function check(ok: unknown, field: string): asserts ok {
  if (!ok) invalid('Invalid embedded ' + field + '.');
}

function fields(value: object, keys: readonly string[], field: string) {
  check(value && typeof value === 'object' && !Array.isArray(value), field);
  check(
    Object.keys(value).every(key => keys.includes(key)),
    field,
  );
}

const text = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
const itemId = (value: unknown) => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(value);
const timestamp = (value: number) => Number.isSafeInteger(value) && value >= 0;
const bytes = (uri: string) => Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');

function mediaData(uri: string, kind: (typeof kinds)[number], field: string, focus?: Rect) {
  check(typeof uri === 'string', field);
  const mime = formats[kind].find(type => uri.startsWith('data:' + type + ';base64,'));
  check(mime, field);
  const data = bytes(uri);
  check(data.length && data.toString('base64') === uri.slice(uri.indexOf(',') + 1), field);
  if (mime === 'image/png') {
    check(data.length >= 24 && data.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452', field);
    const width = data.readUInt32BE(16),
      height = data.readUInt32BE(20);
    check(width && height, field);
    if (focus) check(focus[0] + focus[2] <= width && focus[1] + focus[3] <= height, field + ' focus');
  }
  if (mime === 'video/webm') check(data.toString('hex', 0, 4) === '1a45dfa3', field);
  if (mime === 'video/mp4') check(data.toString('latin1', 4, 8) === 'ftyp', field);
}

function validateMedia(media: Media, field: string, focus?: Rect) {
  fields(media, [...kinds, 'capture'], field);
  check(
    kinds.some(kind => media[kind] !== undefined),
    field,
  );
  for (const kind of kinds) {
    const uri = media[kind];
    if (uri !== undefined) mediaData(uri, kind, field + '.' + kind, focus);
  }
  const { capture } = media;
  if (capture === undefined) return;
  fields(capture, ['viewport', 'locale', 'theme', 'actions', 'marks'], field + '.capture');
  const { viewport, locale, theme, actions, marks } = capture;
  check(text(viewport) && sceneViewport(viewport) && text(locale) && (theme === 'dark' || theme === 'light'), field);
  const action = (name: string) => ['click', 'hover', 'fill', 'press', 'waitFor'].includes(name);
  check(Array.isArray(actions) && actions.length <= 64 && actions.every(action), field + '.actions');
  if (marks !== undefined) {
    check(Array.isArray(marks) && marks.length <= 64, field + '.marks');
    let last = -1;
    for (const mark of marks) {
      fields(mark, ['action', 'atMs', 'downMs'], field + '.marks');
      check(action(mark.action) && timestamp(mark.atMs) && mark.atMs >= last, field + '.marks');
      if (mark.downMs !== undefined)
        check(mark.action === 'click' && timestamp(mark.downMs) && mark.downMs <= mark.atMs, field + '.marks.downMs');
      last = mark.atMs;
    }
  }
}

function validate(task: Task) {
  fields(task, ['title', 'summary', 'reference', 'items'], 'task');
  check(text(task.title) && (task.summary === undefined || text(task.summary)), 'task title or summary');
  if (task.reference !== undefined)
    check(typeof task.reference === 'string' && /^[0-9a-f]{64}$/.test(task.reference), 'reference');
  check(Array.isArray(task.items) && task.items.length, 'items');
  const ids = new Set<string>();
  for (const item of task.items) {
    fields(item, [...metadata, 'sides', 'difference', 'labels', 'thumbnail'], 'item');
    const { id, title, group, note, gap, issue, selectedFrom, focus, markers, sides, attention, difference } = item;
    check(itemId(id) && !ids.has(id), 'item id');
    ids.add(id);
    check(text(title) && [group, note, gap].every(value => value === undefined || text(value)), id);
    if (issue !== undefined) check(text(issue), id + '.issue');
    if (attention !== undefined) check(Array.isArray(attention) && attention.every(text), id + '.attention');
    if (markers !== undefined) {
      check(Array.isArray(markers), id + '.markers');
      let last = -1;
      for (const marker of markers) {
        fields(marker, ['atMs', 'label'], id + '.markers');
        check(timestamp(marker.atMs) && marker.atMs > last && text(marker.label), id + '.markers');
        last = marker.atMs;
      }
    }
    fields(sides, roles, id + '.sides');
    taskFocus(focus, Object.keys(sides), id);
    taskLabels(item.labels, sides, id);
    if (selectedFrom !== undefined) check(sides.approved && itemId(selectedFrom), id + '.selectedFrom');
    check((gap || Object.keys(sides).length) && !(sides.proposal && sides.approved), id + '.sides');
    for (const [role, media] of Object.entries(sides)) validateMedia(media, id + '.' + role, focusFor(focus, role));
    if (markers?.length)
      check(
        Object.values(sides).some(media => media.video),
        id + '.markers',
      );
    if (item.thumbnail !== undefined)
      check(
        typeof item.thumbnail === 'string' && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(item.thumbnail),
        id + '.thumbnail',
      );
    if (difference !== undefined) mediaData(difference, 'image', id + '.difference');
  }
}

export async function readTaskReport(file: string, sha256?: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).catch(() =>
    invalid('Cannot read ' + file),
  );
  let source;
  try {
    if (!(await handle.stat()).isFile()) invalid('Expected a task review file.');
    source = await handle.readFile();
  } finally {
    await handle.close();
  }
  const digest = createHash('sha256').update(source).digest('hex');
  if (sha256 !== undefined && sha256 !== digest)
    invalid('Reference SHA-256 mismatch. Use the original selected report and its data.sha256.');
  const hash = /^task-([a-f0-9]{16}|[a-f0-9]{64})\.html$/i.exec(path.basename(file))?.[1];
  if (hash && !digest.startsWith(hash.toLowerCase())) invalid('Task report filename SHA-256 mismatch.');
  return { task: parseTaskPayload(source), sha256: digest, file };
}

export function parseTaskPayload(source: Buffer) {
  const start = source.indexOf(taskPayloadTag);
  const end = source.indexOf('</script>', start + taskPayloadTag.length);
  if (start < 0 || end < 0 || source.lastIndexOf(taskPayloadTag) !== start)
    invalid('Expected one task review payload.');
  let task: Task;
  try {
    const json = source.subarray(start + taskPayloadTag.length, end);
    task = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    return invalid('Invalid task review JSON.');
  }
  validate(task);
  return task;
}

async function extract(
  item: TaskItem,
  prefix: string,
  page: () => Promise<Page>,
  position?: Awaited<ReturnType<typeof taskLink>>['position'],
) {
  const files: Record<string, Partial<Record<(typeof kinds)[number] | 'focus' | 'frame', string>>> = {};
  const warnings: string[] = [];
  const videos: SampleVideo[] = [];
  const { markers } = item;
  async function save(name: string, uri: string) {
    const file = prefix + '-' + name;
    await writeFile(file, bytes(uri), { flag: 'wx' });
    return file;
  }
  for (const [role, { image, video, prototype }] of Object.entries(item.sides)) {
    const paths = (files[role] ??= {});
    const focus = focusFor(item.focus, role);
    if (prototype) paths.prototype = await save(role + '.html', prototype);
    if (image) paths.image = await save(role + '.png', image);
    if (video) {
      paths.video = await save(role + (video.startsWith('data:video/mp4;') ? '.mp4' : '.webm'), video);
      videos.push({ role, video, focus: position?.full ? undefined : focus });
    }
    if (image && focus) {
      const crop = await page()
        .then(p => p.evaluate(cropImage, { image, focus }))
        .catch(() => undefined);
      if (crop) paths.focus = await save(role + '-focus.png', crop);
      else warnings.push(role + ': unable to decode or crop the PNG in Chromium.');
    }
  }
  let samples;
  if (videos.length) {
    const { points } = recordedMarkers(
      item,
      videos.map(v => v.role),
    );
    const result = await page()
      .then(p => p.evaluate(sampleVideos, { videos, labels: item.labels, markers, points, selected: position?.atMs }))
      .catch(() => undefined);
    if (!result) warnings.push('Unable to sample videos in Chromium. Inspect the original recordings.');
    else {
      warnings.push(...result.warnings);
      for (const [role, png] of Object.entries(result.frames ?? {}))
        files[role].frame = await save(role + '-frame.png', png);
      if (result.png)
        samples = { path: await save('samples.png', result.png), timesMs: result.timesMs, source: result.source };
    }
  }
  return { files, samples, warnings };
}

async function inspectImages(
  item: TaskItem,
  page: () => Promise<Page>,
  outDir?: string,
  regions?: ReturnType<typeof pixelRegions>,
) {
  const warnings: string[] = [];
  const files: Record<string, { image: string }> = {};
  const pixels: Record<string, Awaited<ReturnType<typeof measurePixels>>> = {};
  async function save(uri: string, suffix = '') {
    if (!outDir) invalid('Specify --out-dir to export images.');
    const file = path.join(outDir, randomUUID() + suffix + '.png');
    await writeFile(file, bytes(uri), { flag: 'wx' });
    return file;
  }
  for (const [role, { image }] of Object.entries(item.sides)) {
    if (!image) {
      warnings.push(role + ': no saved PNG.');
      continue;
    }
    if (!regions) {
      files[role] = { image: await save(image) };
      continue;
    }
    const blank = await page();
    const results = await blank.evaluate(measurePixels, { image, regions, exportCrops: !!outDir, inspectAlpha: true });
    for (const result of results) {
      if (result.warning) warnings.push(role + ' ' + result.rect.join(',') + ': ' + result.warning);
      if (result.png) result.png = await save(result.png);
      if (result.zoom) result.zoom = await save(result.zoom, '-4x');
    }
    pixels[role] = results;
  }
  if (!Object.keys(item.sides).length) warnings.push('No saved PNG.');
  return { id: item.id, warnings, ...(regions ? { pixels } : { files }) };
}

export async function taskEvidence(
  input: string,
  options: {
    item?: string;
    outDir?: string;
    blind?: boolean;
    pixels?: string[];
  },
) {
  const regions = options.pixels && pixelRegions(options.pixels);
  const { file, position } = await taskLink(input);
  if (position && options.item && position.item !== options.item)
    invalid('The linked item differs from --item. Remove the link fragment to select another item.');
  const { task, sha256 } = await readTaskReport(file);
  const target = position?.item ?? options.item;
  const selected = task.items.filter(item => target === undefined || target === item.id);
  if (!selected.length) invalid('Unknown task review item. Omit --item to list available IDs.');
  if (position?.prototype && !selected[0].sides[position.prototype as keyof TaskItem['sides']]?.prototype)
    invalid('This item does not contain the linked prototype.');
  if ((options.blind || regions) && !selected.some(item => Object.values(item.sides).some(side => side.image)))
    invalid('No saved PNG. Choose a still or create the prototype review with --mode=screenshot.');
  let browser: Browser | undefined, page: Page | undefined;
  async function offlinePage() {
    browser ??= await (await import('playwright')).chromium.launch();
    return (page ??= await browser.newPage({ offline: true, serviceWorkers: 'block' }));
  }
  let outDir;
  if (options.outDir) {
    await mkdir(options.outDir, { recursive: true });
    outDir = await mkdtemp(path.join(options.outDir, options.blind ? 'blind-' : 'task-' + sha256.slice(0, 12) + '-'));
  }
  const items = [];
  try {
    for (const [index, item] of selected.entries()) {
      if (options.blind || regions) {
        items.push(await inspectImages(item, offlinePage, outDir, regions));
        continue;
      }
      const { sides: media, difference: _difference, thumbnail: _thumbnail, ...summary } = item;
      const sides = Object.entries(media);
      const evidence = Object.fromEntries(sides.map(([role, media]) => [role, kinds.filter(kind => media[kind])]));
      const captures = Object.fromEntries(sides.filter(([, m]) => m.capture).map(([role, m]) => [role, m.capture]));
      const output =
        outDir &&
        (await extract(item, path.join(outDir, index + 1 + '-' + item.id.slice(0, 64)), offlinePage, position));
      items.push({
        ...summary,
        attention: item.attention ?? [],
        evidence,
        standaloneUrls: standaloneUrls(input, item.id, evidence),
        captures: Object.keys(captures).length ? captures : undefined,
        ...output,
      });
    }
    if (options.blind || regions) return { kind: options.blind ? 'task-blind' : 'task-pixels', sha256, outDir, items };
    return {
      kind: 'task-evidence',
      path: file,
      sha256,
      title: task.title,
      summary: task.summary,
      reference: task.reference,
      position,
      outDir,
      items,
    };
  } catch (error) {
    if (outDir) await rm(outDir, { recursive: true, force: true });
    throw error;
  } finally {
    await browser?.close();
  }
}
