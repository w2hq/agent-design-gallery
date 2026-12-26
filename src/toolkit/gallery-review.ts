import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { CliError, sanitize } from '../cli-output.ts';
import { readReview } from '../hub/review-shares.ts';
import { configFile, loadConfig, type ProjectConfig } from './config.ts';
import { recentTaskCatalog, taskCover } from './task-catalog.ts';
import { parseTaskPayload } from './task-evidence.ts';
import type { Role, TaskItem } from './task-contract.ts';

// AAL runs ADG in its bound checkout. Never fall back to a parent project or the local-review archive.
export async function galleryProject(cwd: string) {
  try {
    const root = await realpath(cwd);
    const file = configFile(root);
    if (!file || (await realpath(file)) !== file) throw new Error();
    const config = await loadConfig(root, { discover: false });
    const { output } = config;
    const relative = path.relative(root, output);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) throw new Error();
    const directory = await realpath(output).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (directory && (directory !== output || !(await stat(directory)).isDirectory())) throw new Error();
    return config;
  } catch {
    throw new CliError(
      'GALLERY_PROJECT_INVALID',
      'Run in the ADG project root with a valid config and an in-project output directory.',
    );
  }
}

function publicText(value: string) {
  if (
    sanitize(value) !== value ||
    /(?:file:\/|~\/|\/(?:Users|home|root|tmp|var|private|opt|etc|Volumes)\/|\b[a-z]:[\\/]|\\\\[^\\]+\\)/i.test(value) ||
    /(?:<\/?[a-z][^>]*>|<!doctype\b|data:\s*text\/html|javascript:)/i.test(value) ||
    /\b(?:password|secret|token|api[-_]?key|access_token|key)["']?\s*[:=]/i.test(value)
  )
    throw new CliError(
      'GALLERY_REVIEW_INVALID',
      'Remove local paths, credentials or HTML from the review text and capture a new task review.',
    );
  return value;
}

function cover(value?: string) {
  if (!value) return;
  const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
  if (
    value.startsWith('data:image/webp;') &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  )
    return value;
  if (value.startsWith('data:image/jpeg;') && bytes.toString('hex', 0, 3) === 'ffd8ff') return value;
}

export async function galleryList(config: ProjectConfig, thumbnails: boolean) {
  const reviews = [];
  for (const { task, thumbnail } of await recentTaskCatalog(config)) {
    const { sha256, title, summary, items, updatedAt } = task;
    try {
      reviews.push({
        sha256,
        title: publicText(title),
        summary: summary && publicText(summary),
        updatedAt,
        items,
        thumbnail: thumbnails ? cover(thumbnail) : undefined,
      });
    } catch {
      // A private header must not hide the other reviews.
    }
  }
  return { reviews };
}

const roleNames = { before: '改动前', proposal: '方案', approved: '确认稿', implemented: '实际实现' };

function visibleFields<T>(fields: Partial<Record<Role, T>> | undefined, sides: TaskItem['sides']) {
  if (!fields) return;
  const entries = Object.entries(fields).filter(([role]) => Object.hasOwn(sides, role));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function galleryItem(item: TaskItem, missing: string[]) {
  const { id, title, note, issue, group, markers, selectedFrom } = item;
  const sides: Partial<Record<Role, { image?: string; video?: string }>> = {};
  const gaps = item.gap ? [item.gap] : [];
  const omitted: Role[] = [];
  for (const role of Object.keys(item.sides) as Role[]) {
    const { image, video } = item.sides[role]!;
    if (image || video) sides[role] = { image, video };
    else {
      omitted.push(role);
      gaps.push(roleNames[role] + '仅含交互原型，未附截图或录像。');
    }
  }
  if (omitted.length && !Object.keys(sides).length) missing.push(...omitted.map(role => id + '.' + role));
  const labels = visibleFields(item.labels, sides);
  const focus = Array.isArray(item.focus) ? item.focus : visibleFields(item.focus, sides);
  const gap = gaps.join('\n') || undefined;
  for (const text of [
    id,
    title,
    note,
    issue,
    gap,
    group,
    selectedFrom,
    ...Object.values(labels ?? {}),
    ...(markers ?? []).map(m => m.label),
  ])
    if (text) publicText(text);
  return { id, title, note, issue, gap, group, selectedFrom, labels, focus, markers, sides };
}

export async function galleryExport(output: string, sha256: string) {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new CliError('USAGE_INVALID', 'Use a full lowercase review SHA-256.');
  const review = await readReview(output, 'task-' + sha256 + '.html').catch(() => undefined);
  if (!review || review.digest !== sha256)
    throw new CliError(
      'GALLERY_REVIEW_INVALID',
      'Review unavailable in this project or SHA-256 mismatch. Check adg gallery list --json.',
    );
  let task, thumbnail;
  try {
    task = parseTaskPayload(review.content);
    thumbnail = cover(taskCover(review.content));
  } catch {
    throw new CliError('GALLERY_REVIEW_INVALID', 'Invalid task review. Recreate the report from trusted inputs.');
  }
  const { title, summary, reference } = task;
  const missing: string[] = [];
  const items = task.items.map(item => galleryItem(item, missing));
  if (missing.length)
    throw new CliError(
      'GALLERY_MEDIA_MISSING',
      'No saved screenshot or recording for ' +
        missing.join(', ') +
        '. Recreate the trusted prototype with adg review --prototype=<file> --scale=1 or supply a task capture. Pin the new review for approved sides.',
    );
  return {
    schemaVersion: 1,
    sha256,
    title: publicText(title),
    summary: summary && publicText(summary),
    reference,
    thumbnail,
    items,
  };
}
