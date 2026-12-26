import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { galleryPort } from '../hub/gallery-config.ts';
import { defaultStateDirectory } from '../state-directory.ts';
import { openCachedDirectory } from './directory-cache.ts';
import type { Task } from './task-contract.ts';
import { parseTaskPayload } from './task-evidence.ts';
import type { Sharing } from './task-sharing.ts';
import { taskReport } from './task-report.ts';

const previewRoot = (state: string) => path.join(state, 'cache', 'task-previews');
const previewKey = (task: Task) => createHash('sha256').update(JSON.stringify(task)).digest('hex');

// Older reports have no static DOM. Reuse only a verified capture of the identical task on this machine.
// Opening a review must never run archived prototype code on the Hub.
export async function cacheTaskPreviews(task: Task, previews: Map<string, string>) {
  if (!previews.size) return;
  const entry = await openCachedDirectory(previewRoot(defaultStateDirectory), previewKey(task), 64, dir =>
    writeFile(path.join(dir, 'previews.json'), JSON.stringify([...previews]), { mode: 0o600 }),
  );
  await entry.close();
}

async function readPreviews(task: Task, source: string, localState?: string) {
  const previews = new Map<string, string>();
  const ids = new Set(
    task.items
      .filter(row => {
        const media = Object.values(row.sides);
        return (
          media.length === 1 &&
          !row.focus &&
          !media[0].video &&
          media[0].capture &&
          media[0].prototype &&
          media[0].image
        );
      })
      .map(row => row.id),
  );
  if (!ids.size) return previews;
  const add = (id: string, uri: string) => {
    if (
      ids.has(id) &&
      typeof uri === 'string' &&
      /^data:text\/html;charset=utf-8;base64,[A-Za-z0-9+/]+={0,2}$/.test(uri)
    )
      previews.set(id, uri);
  };
  for (const match of source.matchAll(/<script type="text\/plain" id="preview-([a-z0-9_-]+)">([^<]+)<\/script>/g))
    add(match[1], match[2]);
  if (!previews.size && localState) {
    try {
      const cache = path.join(previewRoot(localState), previewKey(task), 'previews.json');
      for (const [id, uri] of JSON.parse(await readFile(cache, 'utf8'))) add(id, uri);
    } catch {
      // The immutable PNG remains available after cache eviction.
    }
  }
  return previews;
}

export async function taskPlayer(content: Buffer, wrapped: boolean, localState?: string, sharing?: Sharing) {
  let task: Task;
  try {
    task = parseTaskPayload(content);
  } catch (error) {
    if (error instanceof CliError) return;
    throw error;
  }
  const source = content.toString('utf8');
  const header = source.slice(0, 512).match(/^<!doctype html><html\b[^>]*>/i)?.[0] ?? '';
  const theme = /\bdata-theme="(dark|light|system)"/.exec(header)?.[1] ?? 'system';
  const linked = /\sdata-linked-source[\s>]/.test(header);
  const previews = await readPreviews(task, source, localState);
  let gallery: number | 'cli' | undefined;
  if (sharing === 'owner') gallery = localState ? await galleryPort(localState).catch(() => undefined) : 'cli';
  return taskReport(
    task,
    previews,
    theme,
    undefined,
    linked && typeof sharing !== 'object',
    wrapped ? 'shell' : 'page',
    /\sdata-start-prototype[\s>]/.test(header),
    sharing,
    gallery,
  );
}
