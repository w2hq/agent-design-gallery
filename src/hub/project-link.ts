import { readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { defaultStateDirectory, registeredProject } from './registry.ts';

const hubFile = (stateDirectory: string) => path.join(stateDirectory, 'hub.json');

export function localReviewDirectory(root: string, stateDirectory = defaultStateDirectory) {
  const folder = createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 20);
  return path.join(stateDirectory, 'local-reviews', folder);
}

export async function localReviewBase(root: string, stateDirectory = defaultStateDirectory) {
  const hub = await liveHub(stateDirectory);
  if (!hub) return null;
  return new URL('/local-review/' + path.basename(localReviewDirectory(root, stateDirectory)) + '/', hub.localOrigin)
    .href;
}

export function hubPublicOrigin(value: string | URL | undefined, setting = 'ADG_PUBLIC_ORIGIN') {
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    )
      return url.origin;
  } catch {}
  throw new CliError('USAGE_INVALID', `Set ${setting} to an HTTP(S) origin, for example https://design.example.com.`);
}

export async function publishHubAddress(
  stateDirectory: string,
  address: { id: string; port: number; publicOrigin?: string | null },
) {
  const file = hubFile(stateDirectory);
  const temporary = `${file}.${address.id}.tmp`;
  await writeFile(temporary, JSON.stringify(address) + '\n');
  await rename(temporary, file);
}

export async function hubAddress(stateDirectory = defaultStateDirectory) {
  let hub;
  try {
    hub = JSON.parse(await readFile(hubFile(stateDirectory), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
  if (!hub || !Number.isInteger(hub.port) || hub.port < 1 || hub.port > 65535 || typeof hub.id !== 'string')
    return null;
  const localOrigin = `http://127.0.0.1:${hub.port}`;
  return { id: hub.id as string, localOrigin, publicOrigin: (hub.publicOrigin ?? localOrigin) as string };
}

async function liveHub(stateDirectory: string) {
  const hub = await hubAddress(stateDirectory);
  if (!hub) return null;
  const { localOrigin } = hub;
  try {
    const response = await fetch(localOrigin + '/api/health', { signal: AbortSignal.timeout(750), redirect: 'error' });
    if (!response.ok || (await response.json()).id !== hub.id) return null;
  } catch {
    return null;
  }
  return hub;
}

function projectLocation(slug: string, hub: { localOrigin: string; publicOrigin: string }) {
  const pathname = `/p/${slug}/`;
  return {
    slug,
    local: new URL(pathname, hub.localOrigin).href,
    url: new URL(pathname, hub.publicOrigin).href,
  };
}

export async function hubProjectLocation(root: string, stateDirectory = defaultStateDirectory) {
  const hub = await liveHub(stateDirectory);
  if (!hub) return null;
  const project = await registeredProject(root, stateDirectory);
  return project?.slug ? projectLocation(project.slug, hub) : null;
}

export async function hubProjectURL(root: string, stateDirectory = defaultStateDirectory) {
  return (await hubProjectLocation(root, stateDirectory))?.url ?? null;
}

const sceneReviewFile = 'scene-review/index.html';
const namedReview = /^[A-Za-z0-9._-]+\.html$/i;

export function reviewRouteFile(route: string) {
  if (route === '/scene-review/') return sceneReviewFile;
  if (route === '/review.html' || route === '/review-embed.html') return route.slice(1);
  const filename = route?.startsWith('/review/') && route.slice('/review/'.length);
  return filename && namedReview.test(filename) && !filename.includes('..') ? filename : null;
}

export function hubReviewURL(
  location: { local: string } | null | undefined,
  filePath: string,
  outputDirectory: string,
) {
  if (!location || !filePath || !outputDirectory) return null;
  const resolved = path.resolve(filePath);
  const outputRoot = path.resolve(outputDirectory);
  const base = path.relative(outputRoot, resolved).split(path.sep).join('/');
  if (base === sceneReviewFile) return new URL('scene-review/', location.local).href;
  if (base === 'review.html' || base === 'review-embed.html') return new URL(base, location.local).href;
  if (namedReview.test(base) && !base.includes('..')) return new URL(`review/${base}`, location.local).href;
  return null;
}

async function sceneReviewDirectoryIsLocal(output: string) {
  try {
    const root = await realpath(output);
    return (await realpath(path.join(root, 'scene-review'))) === path.join(root, 'scene-review');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

export async function hubReviewLocation(
  config: { root: string; output: string },
  filePath: string,
  { stateDirectory = defaultStateDirectory, scenes = false, local = false } = {},
) {
  const unavailable = (code: string, message: string, argv: string[], viewer: string | null = null) => {
    const detail = { code, message, next: [{ argv, reason: message }] };
    return { viewer, data: { localUrlUnavailable: detail }, warnings: [detail] };
  };
  const offline = () => unavailable('HUB_NOT_RUNNING', 'No running ADG Hub was found.', ['adg', 'serve']);
  if (local) {
    const base = await localReviewBase(config.root, stateDirectory);
    if (!base) return offline();
    return { viewer: null, data: { localUrl: new URL(path.basename(filePath), base).href }, warnings: [] };
  }
  const hub = await liveHub(stateDirectory);
  if (!hub) return offline();
  const project = await registeredProject(config.root, stateDirectory);
  if (!project?.slug)
    return unavailable('PROJECT_NOT_REGISTERED', 'The project is not registered with the ADG Hub.', [
      'adg',
      'root',
      'scan',
    ]);
  const location = projectLocation(project.slug, hub);
  const localUrl = hubReviewURL(location, filePath, config.output);
  if (!localUrl || (localUrl.endsWith('/scene-review/') && !(await sceneReviewDirectoryIsLocal(config.output))))
    return unavailable(
      'OUTPUT_OUTSIDE_HUB_ROOT',
      'Write review HTML directly under config.output, or use config.output/scene-review/index.html for the default Scene review.',
      [
        'adg',
        'review',
        ...(scenes ? ['--scenes'] : []),
        '--out=' + path.join(config.output, scenes ? 'scenes.html' : 'review.html'),
      ],
      location.url,
    );
  return { viewer: location.url, data: { localUrl }, warnings: [] };
}
