import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rename, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { json } from '../http.ts';
import { loadConfig } from '../toolkit/config.ts';
import { parseTaskPayload } from '../toolkit/task-evidence.ts';
import { taskPlayer } from '../toolkit/task-player.ts';
import { registeredProjects } from './registry.ts';

export async function readReview(root: string, filename: string) {
  const expected = path.join(await realpath(root), filename);
  const target = await realpath(expected);
  if (target !== expected || !(await stat(target)).isFile()) return;
  const content = await readFile(target);
  const expectedHash = /^task-([a-f0-9]{16}|[a-f0-9]{64})\.html$/.exec(path.basename(filename))?.[1];
  const digest = expectedHash && createHash('sha256').update(content).digest('hex');
  if (expectedHash && !digest?.startsWith(expectedHash)) return;
  return { content, digest, expectedHash };
}

const route = /^\/p\/([\w-]+)\/review\/(task-[0-9a-f]{64}\.html)$/;
async function batch(state: string, review: string) {
  const match = route.exec(review);
  if (!match) return;
  const project = (await registeredProjects(state)).find(item => item.slug === match[1]);
  if (!project) return;
  const config = await loadConfig(project.path, { checkVersion: false, discover: false });
  return (await readReview(config.output, match[2]))?.content;
}

export type ReviewShare = {
  id: string;
  note: string;
  position: string;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
};
type RecordOnDisk = ReviewShare & { review: string };
const validId = /^[a-f0-9]{64}$/;
const folder = (state: string, prefix: string) => path.join(state, 'review-shares', prefix.slice(0, 16));
const file = (state: string, id: string) => path.join(folder(state, id), id + '.json');

async function readLink(state: string, id: string): Promise<RecordOnDisk | undefined> {
  if (!validId.test(id)) return;
  try {
    const entry = JSON.parse(await readFile(file(state, id), 'utf8'));
    if (entry.id === id && Number.isSafeInteger(entry.expiresAt) && route.test(entry.review)) return entry;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function save(state: string, entry: RecordOnDisk) {
  const target = file(state, entry.id);
  const temp = target + '.' + randomBytes(8).toString('hex');
  await writeFile(temp, JSON.stringify(entry), { mode: 0o600, flag: 'wx' });
  await rename(temp, target);
}

export async function manageShares(
  request: IncomingMessage,
  response: ServerResponse,
  state: string,
  origin: string | null,
) {
  if (request.method !== 'POST') return json(response, 405, { error: 'POST required.' });
  if (request.headers['content-type']?.split(';')[0] !== 'application/json')
    return json(response, 415, { error: 'JSON required.' });
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 4096) return json(response, 413, { error: 'Request too large.' });
    chunks.push(chunk);
  }
  const {
    action,
    review,
    id,
    hours,
    note = '',
    position = '',
  } = JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {};
  if (typeof review !== 'string' || !route.test(review)) return json(response, 400, { error: 'Invalid review.' });
  const prefix = createHash('sha256').update(review).digest('hex').slice(0, 16);
  const dir = folder(state, prefix);
  let created: string | undefined;
  if (action === 'create') {
    if (
      ![1, 24, 72, 168].includes(hours) ||
      typeof note !== 'string' ||
      note.length > 24 ||
      typeof position !== 'string' ||
      position.length > 1024 ||
      !/^#[a-z0-9_-]+(?:\?[\w.,%=&+-]*)?$/.test(position)
    )
      return json(response, 400, { error: 'Invalid share settings.' });
    const content = await batch(state, review);
    if (!content || !parseTaskPayload(content).items.some(row => '#' + row.id === position.split('?')[0]))
      return json(response, 404, { error: 'Review not found.' });
    const createdAt = Date.now();
    created = prefix + randomBytes(24).toString('hex');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await save(state, {
      id: created,
      review,
      position,
      note: note.trim(),
      createdAt,
      expiresAt: createdAt + hours * 3600000,
    });
  } else if (action === 'revoke') {
    const link = typeof id === 'string' && (await readLink(state, id));
    if (!link || link.review !== review) return json(response, 404, { error: 'Link not found.' });
    if (!link.revokedAt) await save(state, { ...link, revokedAt: Date.now() });
  } else if (action !== 'list') return json(response, 400, { error: 'Invalid action.' });
  const names = await readdir(dir).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const links: ReviewShare[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const link = await readLink(state, name.slice(0, -5));
    if (link?.review === review) links.push(link);
  }
  json(response, 200, { origin, created, links: links.sort((a, b) => b.createdAt - a.createdAt) });
}

// Only the stored route selects the immutable batch. Never dispatch a guest request to the project proxy or archive.
export async function sharedReview(request: IncomingMessage, response: ServerResponse, state: string, url: URL) {
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  const fail = (status: number, message: string) => {
    response.statusCode = status;
    response.end(
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${message} · ADG</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;display:grid;place-items:center;margin:0;height:100dvh;text-align:center;font:14px system-ui}h1{font-size:19px}p{opacity:.75}</style><main><b>ADG</b><h1>${message}</h1><p>请联系分享者获取新的评审链接。</p></main></html>`,
    );
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, '不支持此操作');
  try {
    const id = url.pathname.slice(3);
    const link = !url.search && (await readLink(state, id));
    if (link) {
      if (link.revokedAt) return fail(410, '分享链接已撤销');
      if (link.expiresAt <= Date.now()) return fail(410, '分享链接已过期');
      if (request.method === 'HEAD') return response.end();
      const content = await batch(state, link.review);
      const player = content && (await taskPlayer(content, false, undefined, { expiresAt: link.expiresAt }));
      const current = await readLink(state, id);
      if (current?.revokedAt) return fail(410, '分享链接已撤销');
      if (link.expiresAt <= Date.now()) return fail(410, '分享链接已过期');
      if (player && current?.review === link.review) return response.end(player);
    }
  } catch {
    // Never send filesystem paths, project errors or unvalidated archive bytes to guests.
  }
  fail(404, '分享链接不可用');
}
