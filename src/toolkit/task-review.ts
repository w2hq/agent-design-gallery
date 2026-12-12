import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { hubReviewLocation } from '../hub/project-link.ts';
import type { ProjectConfig } from './config.ts';
import { captureScenes } from './scene-commands.ts';
import { pixelComparison } from './scene-review.ts';
import { taskReport, taskPayloadTag } from './task-report.ts';
import { resolveThemes } from './theme.ts';

const roles = ['before', 'proposal', 'approved', 'implemented'] as const;
type Role = (typeof roles)[number];
export type Media = { image?: string; video?: string; prototype?: string };
export type TaskItem = {
  id: string;
  title: string;
  group?: string;
  note?: string;
  gap?: string;
  focus?: [number, number, number, number];
  sides: Partial<Record<Role, Media>>;
  difference?: string;
  attention?: string[];
};
export type Task = { title: string; summary?: string; items: TaskItem[]; reference?: string };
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
  const bytes = await fileBytes(file);
  const sha256 = digest(bytes);
  if (sha256 !== ref.sha256)
    invalid('Reference SHA-256 mismatch. Use the original selected report and its data.sha256.');
  const source = bytes.toString();
  const start = source.indexOf(taskPayloadTag);
  const end = source.indexOf('</script>', start);
  if (start < 0 || end < 0) invalid('Expected a task review as the reference.');
  const data = parse(source.slice(start + taskPayloadTag.length, end), file) as Task;
  if (!Array.isArray(data?.items)) invalid('Missing task review items.');
  return { sha256, file, items: data.items };
}

const dataURL = (mime: string, bytes: Buffer) => 'data:' + mime + ';base64,' + bytes.toString('base64');
async function localMedia(dir: string, input: Record<string, unknown>, field: string) {
  const media: Media = {};
  for (const kind of ['image', 'video', 'prototype'] as const) {
    if (input[kind] === undefined) continue;
    const file = path.resolve(dir, text(input[kind], field + '.' + kind));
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
async function loadTask(file: string) {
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
  const ids = new Set<string>();
  for (const entry of input.items) {
    const item = object(entry, ['id', 'title', 'group', 'note', 'gap', 'focus', ...roles], 'item');
    const id = text(item.id, 'id');
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || ids.has(id)) invalid('Expected a unique lowercase item id: ' + id);
    ids.add(id);
    const row: TaskItem = {
      id,
      title: text(item.title, id + '.title'),
      group: optional(item.group, 'group'),
      note: optional(item.note, 'note'),
      gap: optional(item.gap, 'gap'),
      sides: {},
    };
    if (item.focus !== undefined) {
      if (
        !Array.isArray(item.focus) ||
        item.focus.length !== 4 ||
        !item.focus.every((v, i) => Number.isSafeInteger(v) && v >= (i < 2 ? 0 : 1))
      )
        invalid('Use [x,y,width,height] pixel coordinates in ' + id + '.focus');
      row.focus = item.focus as TaskItem['focus'];
    }
    for (const role of roles) {
      const value = item[role];
      if (value === undefined) continue;
      const field = id + '.' + role;
      if (role === 'approved') {
        if (!reference || item.proposal !== undefined)
          invalid('Use approved with a pinned reference and without proposal in ' + id);
        const key = text(value, field);
        const media = reference.items.find(candidate => candidate?.id === key)?.sides?.proposal;
        if (!media || !Object.keys(media).length) invalid('No proposal named ' + key + ' in the selected review.');
        object(media, ['image', 'prototype', 'video'], 'reference.proposal');
        for (const [kind, value] of Object.entries(media)) {
          if (
            typeof value !== 'string' ||
            !(kind === 'image'
              ? value.startsWith('data:image/png;base64,')
              : kind === 'prototype'
                ? value.startsWith('data:text/html;base64,')
                : /^data:video\/(mp4|webm);base64,/.test(value))
          )
            invalid('Expected embedded media in ' + field);
        }
        row.sides.approved = media;
        continue;
      }
      const source = object(value, ['scene', 'record', 'image', 'video', 'prototype'], field);
      if (source.record !== undefined && (typeof source.record !== 'boolean' || !source.scene))
        invalid('record requires a scene and a boolean at ' + field);
      if (source.scene !== undefined && (source.image !== undefined || (source.record && source.video !== undefined)))
        invalid('Conflicting scene evidence at ' + field);
      const media = await localMedia(dir, source, field);
      if (source.scene !== undefined)
        jobs.push({ scene: text(source.scene, field + '.scene'), record: source.record === true, media });
      else if (!Object.keys(media).length) invalid('Missing evidence at ' + field);
      row.sides[role] = media;
    }
    if (!Object.keys(row.sides).length && !row.gap) invalid('Provide evidence or explain the gap for ' + id);
    task.items.push(row);
  }
  if (reference && !task.items.some(row => row.sides.approved)) invalid('Select an approved item from the reference.');
  return { task, jobs, reference, files };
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

async function collect(config: ProjectConfig, jobs: Job[], theme: string) {
  if (!jobs.length) return;
  const dir = await mkdtemp(path.join(tmpdir(), 'adg-task-'));
  try {
    for (const record of [false, true]) {
      const batch = jobs.filter(job => job.record === record);
      if (!batch.length) continue;
      const data = await captureScenes(config, [...new Set(batch.map(job => job.scene))], {
        theme,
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
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function taskReview(config: ProjectConfig, file: string, options: { out?: string; theme?: string }) {
  const { task, jobs, reference, files } = await loadTask(path.resolve(config.root, file));
  const [theme] = resolveThemes(options.theme ?? 'system');
  await collect(config, jobs, theme);
  const comparison = pixelComparison(15000, new AbortController().signal);
  const items = [];
  try {
    for (const row of task.items) {
      const { approved, proposal, implemented } = row.sides;
      const design = approved ?? proposal;
      const target = design?.image;
      const attention: string[] = [];
      if (row.gap) attention.push('gap');
      if (approved && !implemented) attention.push('missing-implementation');
      if (design?.video && implemented && !implemented.video) attention.push('missing-recording');
      if (target && implemented && !implemented.image) attention.push('missing-image');
      let pixels;
      const sizes = Object.values(row.sides).flatMap(m => (m.image ? [pngSize(m.image)] : []));
      if (row.focus) {
        const [x, y, w, h] = row.focus;
        if (sizes.some(size => x + w > size.width || y + h > size.height))
          invalid('Focus extends beyond the image in ' + row.id);
      }
      if (target && implemented?.image) {
        const a = pngSize(target),
          b = pngSize(implemented.image);
        if (a.width !== b.width || a.height !== b.height) attention.push('size-mismatch');
        else {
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
        gap: row.gap,
        attention,
        evidence: Object.fromEntries(Object.entries(row.sides).map(([role, media]) => [role, Object.keys(media)])),
        pixels,
      });
    }
  } finally {
    await comparison.close();
  }
  const html = await taskReport(task, theme);
  const sha256 = digest(html);
  const output = path.resolve(
    config.root,
    options.out ?? path.join(config.output, 'task-' + sha256.slice(0, 16) + '.html'),
  );
  if (output === reference?.file) invalid('Choose a different --out to preserve the selected review.');
  await mkdir(path.dirname(output), { recursive: true });
  const temp = output + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, html);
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
  const location = await hubReviewLocation(config, output);
  return {
    data: {
      kind: 'task-review',
      path: output,
      sha256,
      reference: task.reference,
      items,
      scope: files && relatedScenes(config, jobs, files),
      ...location.data,
    },
    warnings: location.warnings,
  };
}
