import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { hubProjectLocation, hubReviewURL, localReviewBase, localReviewDirectory } from '../hub/project-link.ts';
import { registeredProjects } from '../hub/registry.ts';
import { configFile, loadConfig, type ProjectConfig } from './config.ts';
import type { Task } from './task-contract.ts';

const marker = '<!--adg-task-catalog-v1:';
const limit = 12;
const headerSize = 64 * 1024;
const filename = /^task-([a-f0-9]{64})\.html$/;
const maxCandidates = 96;

function thumbnail(value: unknown) {
  return typeof value === 'string' &&
    value.length <= 32768 &&
    /^data:image\/(jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value)
    ? value
    : undefined;
}

export function taskCatalogTag(task: Task & { thumbnail?: string }) {
  const { items } = task;
  const comparison = items.some(({ sides }) => sides.implemented && (sides.approved || sides.proposal || sides.before));
  const metadata = {
    title: task.title.trim().slice(0, 256),
    summary: task.summary?.trim().slice(0, 512),
    phase: comparison ? 'comparison' : items.some(item => item.sides.implemented) ? 'implementation' : 'proposal',
    attention: items.filter(item => item.attention?.length).length,
    itemIds: items.map(item => item.id),
    proposalIds: items.filter(item => item.sides.proposal).map(item => item.id),
    reference: task.reference,
    thumbnail: thumbnail(task.thumbnail),
  };
  const encode = () => Buffer.from(JSON.stringify(metadata)).toString('base64');
  let encoded = encode();
  if (encoded.length > headerSize - 1024) {
    metadata.thumbnail = undefined;
    encoded = encode();
  }
  return encoded.length <= headerSize - 1024 ? marker + encoded + '-->' : '';
}

function validIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(id));
}

function metadata(source: string) {
  const start = source.indexOf(marker);
  const end = source.indexOf('-->', start);
  if (start < 0 || start > 1024 || end < 0 || !source.startsWith('<!doctype html>')) return;
  const encoded = source.slice(start + marker.length, end);
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) return;
  const data: Record<string, unknown> = JSON.parse(Buffer.from(encoded, 'base64').toString());
  const { title, summary, phase, attention, itemIds, proposalIds, reference } = data;
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 256 ||
    (summary !== undefined && (typeof summary !== 'string' || summary.length > 512)) ||
    (phase !== 'proposal' && phase !== 'implementation' && phase !== 'comparison') ||
    !validIds(itemIds) ||
    !itemIds.length ||
    !validIds(proposalIds) ||
    (reference !== undefined && (typeof reference !== 'string' || !/^[a-f0-9]{64}$/.test(reference))) ||
    typeof attention !== 'number' ||
    !Number.isSafeInteger(attention) ||
    attention < 0 ||
    attention > itemIds.length
  )
    return;
  const ids = new Set(itemIds);
  if (ids.size !== itemIds.length || proposalIds.some(id => !ids.has(id))) return;
  return {
    task: { title, summary, phase, attention, items: itemIds.length },
    itemIds,
    proposalIds,
    reference,
    thumbnail: thumbnail(data.thumbnail),
  };
}

export function taskCover(content: Buffer) {
  return metadata(content.toString('utf8', 0, headerSize))?.thumbnail;
}

async function readHeader(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 7) return;
    const tail = await handle.read(Buffer.alloc(7), 0, 7, info.size - 7);
    if (tail.buffer.toString() !== '</html>') return;
    const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(headerSize), 0, 2048, 0);
    let length = bytesRead;
    if (bytesRead === 2048 && !buffer.subarray(0, length).includes('-->'))
      length += (await handle.read(buffer, length, headerSize - length, length)).bytesRead;
    return metadata(buffer.toString('utf8', 0, length));
  } finally {
    await handle.close();
  }
}

export async function recentTaskCatalog(config: ProjectConfig) {
  const files = (await readdir(config.output, { withFileTypes: true }).catch(() => [])).filter(
    entry => entry.isFile() && filename.test(entry.name),
  );
  const candidates = [];
  for (let i = 0; i < files.length; i += 32) {
    const batch = await Promise.all(
      files.slice(i, i + 32).map(async entry => {
        const file = path.join(config.output, entry.name);
        const info = await lstat(file).catch(() => null);
        if (info?.isFile()) return { file, mtime: info.mtimeMs, sha256: entry.name.match(filename)![1] };
      }),
    );
    for (const row of batch) if (row) candidates.push(row);
  }
  candidates.sort((a, b) => b.mtime - a.mtime || a.sha256.localeCompare(b.sha256));
  const results = [];
  const seen = new Map<string, Set<string>>();
  for (const { file, mtime, sha256 } of candidates.slice(0, maxCandidates)) {
    const row = await readHeader(file).catch(() => null);
    if (!row) continue;
    // A title can be reused for unrelated work. Only fold overlapping items or a pinned source.
    const keys = seen.get(row.task.title) ?? new Set<string>();
    const duplicate = row.itemIds.some(id => keys.has(id));
    for (const id of row.itemIds) keys.add(id);
    seen.set(row.task.title, keys);
    if (duplicate) continue;
    const source = row.reference ? candidates.find(candidate => candidate.sha256 === row.reference) : undefined;
    const pinned = source && (await readHeader(source.file).catch(() => null));
    if (pinned?.task.title === row.task.title) for (const id of pinned.itemIds) keys.add(id);
    const task = { ...row.task, project: config.name, sha256, updatedAt: new Date(mtime).toISOString() };
    results.push({
      ...row,
      task,
      path: file,
      pinned: source && pinned && { file: source.file, proposalIds: pinned.proposalIds },
    });
    if (results.length === limit) break;
  }
  return results;
}

export async function localTaskReviews(config: ProjectConfig, local = false) {
  const reviews = await recentTaskCatalog(local ? { ...config, output: localReviewDirectory(config.root) } : config);
  if (!reviews.length) return [];
  const base = local ? await localReviewBase(config.root) : null;
  const location = local ? null : await hubProjectLocation(config.root);
  const link = (file: string) => ({
    path: file,
    localUrl: base
      ? new URL(path.basename(file), base).href
      : (hubReviewURL(location, file, config.output) ?? undefined),
  });
  return reviews.map(({ task, path: file, itemIds, proposalIds, reference, pinned }) => ({
    ...task,
    ...link(file),
    itemIds,
    proposalIds,
    reference: reference && {
      sha256: reference,
      ...(pinned && { ...link(pinned.file), proposalIds: pinned.proposalIds }),
    },
  }));
}

export async function hubTaskReviews(stateDirectory: string) {
  const results = [];
  for (const { path: root, slug } of await registeredProjects(stateDirectory)) {
    if (!slug || !/^[A-Za-z0-9_-]+$/.test(slug)) continue;
    try {
      if (!configFile(root)) continue;
      const config = await loadConfig(root, { checkVersion: false, discover: false });
      for (const { path: file, task, thumbnail } of await recentTaskCatalog(config)) {
        results.push({ ...task, slug, thumbnail, url: `/p/${slug}/review/${path.basename(file)}` });
      }
    } catch {
      // Missing and invalid projects must not hide other registered projects.
    }
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
}
