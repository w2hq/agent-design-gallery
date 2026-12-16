import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { hubAddress, reviewRouteFile } from '../hub/project-link.ts';
import { defaultStateDirectory, registeredProjects } from '../hub/registry.ts';
import { prototypePosition } from './task-contract.ts';
import { loadConfig } from './config.ts';

function invalid(): never {
  throw new CliError('USAGE_INVALID', 'Use a task report path or a keyless review link from this ADG Hub.');
}

async function reportFile(root: string, name: string) {
  const file = path.join(await realpath(root).catch(invalid), name);
  if ((await realpath(file).catch(invalid)) !== file) invalid();
  return path.join(root, name);
}

// Resolve a pasted link using the local registry. Never retrieve the URL or forward credentials.
export async function taskLink(input: string) {
  if (!/^https?:\/\//i.test(input)) return { file: input };
  if (!URL.canParse(input)) invalid();
  const url = new URL(input);
  const hub = await hubAddress();
  if (!hub || ![hub.localOrigin, hub.publicOrigin].includes(url.origin) || url.username || url.password) invalid();
  if (url.origin === hub.localOrigin && url.searchParams.has('prototype')) {
    const position = prototypePosition(url);
    if (!position || !/\/task-[a-f0-9]{64}\.html$/.test(url.pathname)) invalid();
    url.search = '';
    url.hash = position.item + '?try=' + position.prototype;
  }
  const query = [...url.searchParams.keys()];
  if (query.length && (url.pathname !== '/' || query.length !== 1 || query[0] !== 'review')) invalid();
  const route = url.searchParams.get('review') ?? url.pathname;
  const local = /^\/local-review\/([0-9a-f]{20}\/task-[0-9a-f]{64}\.html)$/.exec(route);
  let file;
  if (local && url.origin === hub.localOrigin && !query.length) {
    file = await reportFile(defaultStateDirectory, 'local-reviews/' + local[1]);
  } else {
    const match = /^\/p\/([\w-]+)(\/review\/.+)$/.exec(route);
    if (!match) invalid();
    const name = reviewRouteFile(match[2]);
    if (!name) invalid();
    const project = (await registeredProjects()).find(p => p.slug === match[1]);
    if (!project) invalid();
    const config = await loadConfig(project.path, { checkVersion: false, discover: false });
    file = await reportFile(config.output, name);
  }
  const [item, params] = url.hash.slice(1).split('?');
  if (!item) return { file };
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(item)) invalid();
  const q = new URLSearchParams(params);
  const time = q.get('time');
  const atMs = time === null ? undefined : Math.round(Number(time) * 1000);
  if (time !== null && (!/^\d+(\.\d+)?$/.test(time) || !Number.isSafeInteger(atMs))) invalid();
  const view = q.get('view');
  if (view && !['before', 'proposal', 'approved', 'implemented', 'split', 'difference', 'compare'].includes(view))
    invalid();
  const pair = q.get('pair') ?? undefined;
  if (pair && !['before', 'all'].includes(pair)) invalid();
  const lens = q.get('lens')?.split(',').map(Number);
  if (lens && (lens.length !== 2 || !lens.every(n => n >= 0 && n <= 1))) invalid();
  const split = q.has('split') ? Number(q.get('split')) : undefined;
  if (split !== undefined && !(split >= 0 && split <= 100)) invalid();
  const media = q.get('media') ?? (time !== null ? 'video' : undefined);
  if (media && !['still', 'video'].includes(media)) invalid();
  const prototype = q.get('try') ?? undefined;
  if (prototype !== undefined && !['before', 'proposal', 'approved', 'implemented'].includes(prototype)) invalid();
  return {
    file,
    position: {
      item,
      prototype,
      view: view ?? undefined,
      pair,
      media,
      atMs,
      split,
      lens,
      full: q.get('full') === '1',
      rate: q.get('rate') === '0.5' ? 0.5 : 1,
    },
  };
}
