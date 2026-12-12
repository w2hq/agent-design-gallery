import { CliError } from '../cli-output.ts';
import type { Theme } from './theme.ts';

interface SceneDeclaration {
  id: string;
  title: string;
  layer?: string;
  board?: string;
  viewport?: string;
  sources?: string[];
}

type SceneAction =
  | { click: string }
  | { hover: string }
  | { waitFor: string }
  | { fill: { selector: string; value: string } }
  | { press: { selector: string; key: string } };

interface SceneTarget {
  url: string;
  ready?: { selector: string };
  actions?: SceneAction[];
  headers?: Record<string, string>;
  clock?: string;
}

type Awaitable<T> = T | Promise<T>;

interface SceneSession {
  open(
    id: string,
    options: { signal: AbortSignal; theme: Theme; viewport: { width: number; height: number } },
  ): Awaitable<SceneTarget>;
  close(): Awaitable<void>;
}

export interface SceneProvider {
  version: 1;
  buildSnapshot?: boolean;
  scenes: SceneDeclaration[];
  legacyFrames?: { source: string; frame: string; scene: string }[];
  legacyChapters?: { layer: string; chapter: string; to: { layer: string; chapter: string } }[];
  start(options: { signal: AbortSignal }): Awaitable<SceneSession>;
}

export const validSceneId = (value: string) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,95}$/.test(value);
export const sceneFromSource = (source: string) =>
  typeof source === 'string' ? (/^scenes\/([a-z0-9][a-z0-9._-]{0,95})\.scene$/.exec(source)?.[1] ?? null) : null;
const validLayer = (value: string) =>
  typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value) && !['tokens', 'all', 'arch'].includes(value);
function invalid(message: string): never {
  throw new CliError('CONFIG_INVALID', 'sceneProvider: ' + message);
}

export function sceneViewport(value: unknown = '1440x900') {
  const match = typeof value === 'string' && /^(\d{1,4})x(\d{1,4})$/.exec(value);
  if (!match || match.slice(1).some(side => Number(side) < 1 || Number(side) > 4096)) return;
  return { width: Number(match[1]), height: Number(match[2]) };
}

export function normalizeSceneProvider(provider: SceneProvider | undefined, { runtime = false } = {}) {
  if (provider === undefined) return;
  if (provider?.version !== 1 || typeof provider.start !== 'function' || !Array.isArray(provider.scenes))
    invalid('Expected version 1, a scenes array, and a start function.');
  if (provider.buildSnapshot !== undefined && typeof provider.buildSnapshot !== 'boolean')
    invalid('Set buildSnapshot to true or false.');
  const ids = new Set();
  const relativeSource = (value: unknown) =>
    typeof value === 'string' &&
    value.length > 0 &&
    !/^(?:[/\\]|[a-z]:)/i.test(value) &&
    !value.split(/[\\/]/).some(part => !part || part === '.' || part === '..');
  const scenes = provider.scenes.map(scene => {
    if (!validSceneId(scene?.id) || ids.has(scene.id))
      invalid('Every scene needs a unique lowercase ID (letters, digits, dots, underscores or hyphens).');
    ids.add(scene.id);
    if (typeof scene.title !== 'string' || !scene.title.trim()) invalid('Set a title for ' + scene.id + '.');
    if (scene.layer !== undefined && !validLayer(scene.layer))
      invalid('Set layer to a plain category name (excluding tokens, all and arch) for ' + scene.id + '.');
    if (scene.board !== undefined && (typeof scene.board !== 'string' || !scene.board.trim()))
      invalid('Set board to a non-empty string for ' + scene.id + '.');
    const viewport = sceneViewport(scene.viewport ?? undefined);
    if (!viewport) invalid('Set viewport to WIDTHxHEIGHT (1–4096 pixels per side) for ' + scene.id + '.');
    if (
      scene.sources !== undefined &&
      (!Array.isArray(scene.sources) || scene.sources.some(value => !relativeSource(value)))
    )
      invalid('Set sources to project-relative paths for ' + scene.id + '.');
    return {
      id: scene.id,
      title: scene.title,
      layer: scene.layer ?? 'scenes',
      board: scene.board ?? 'Scenes',
      ...viewport,
      sources: scene.sources ?? [],
    };
  });
  const legacyFrames = provider.legacyFrames ?? [];
  if (!Array.isArray(legacyFrames)) invalid('Set legacyFrames to an array.');
  const aliases = new Set();
  for (const entry of legacyFrames) {
    if (
      !relativeSource(entry?.source) ||
      typeof entry.frame !== 'string' ||
      !entry.frame.trim() ||
      !ids.has(entry.scene)
    )
      invalid('Every legacyFrames entry needs source, frame and an existing scene ID.');
    const key = entry.source + '#' + entry.frame;
    if (aliases.has(key)) invalid('Duplicate legacy frame ' + key + '.');
    aliases.add(key);
  }
  const legacyChapters = provider.legacyChapters ?? [];
  if (!Array.isArray(legacyChapters)) invalid('Set legacyChapters to an array.');
  const chapters = new Set();
  for (const entry of legacyChapters) {
    if (
      !validLayer(entry?.layer) ||
      typeof entry.chapter !== 'string' ||
      !entry.chapter.trim() ||
      !validLayer(entry.to?.layer) ||
      typeof entry.to?.chapter !== 'string' ||
      !entry.to.chapter.trim() ||
      !scenes.some(scene => scene.layer === entry.to.layer && scene.board === entry.to.chapter)
    )
      invalid('Every legacyChapters entry needs layer, chapter and an existing to: { layer, chapter }.');
    const key = JSON.stringify([entry.layer, entry.chapter]);
    if (chapters.has(key)) invalid('Duplicate legacy chapter ' + key + '.');
    if (scenes.some(scene => scene.layer === entry.layer && scene.board === entry.chapter))
      invalid('A legacy chapter must no longer exist: ' + key + '.');
    chapters.add(key);
  }
  return {
    scenes,
    legacyFrames,
    legacyChapters,
    buildSnapshot: provider.buildSnapshot ?? false,
    ...(runtime ? { start: (options: Parameters<SceneProvider['start']>[0]) => provider.start(options) } : {}),
  };
}

export const scenePath = (id: string) => 'scenes/' + id + '.scene';

export function sceneCatalog(provider: NormalizedSceneProvider | undefined) {
  const assets = [],
    boards = new Map<string, { title: string; assets: string[] }>();
  for (const { id, title, board, layer, width, height } of provider?.scenes ?? []) {
    const path = scenePath(id),
      full = { x: 0, y: 0, width, height };
    assets.push({
      path,
      name: title,
      layer,
      format: 'scene',
      version: '1',
      full,
      component: false,
      parts: [{ ...full, id, name: id, kind: 'screen' }],
    });
    if (!boards.has(board)) boards.set(board, { title: board, assets: [] });
    boards.get(board)!.assets.push(path);
  }
  return { assets, groups: [...boards.values()] };
}

export function sceneTarget(target: SceneTarget) {
  const url = new URL(target?.url);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw new Error('The scene needs a loopback HTTP(S) URL without credentials.');
  const selector = target.ready?.selector;
  if (target.ready !== undefined && (typeof selector !== 'string' || !selector.trim()))
    throw new Error('Set ready.selector to a non-empty CSS selector.');
  const actions = target.actions ?? [];
  if (!Array.isArray(actions) || actions.length > 64) throw new Error('Set actions to an array of up to 64 steps.');
  for (const action of actions) {
    if (!action || typeof action !== 'object' || Object.keys(action).length !== 1)
      throw new Error('Each action needs one operation.');
    const [kind] = Object.keys(action),
      value: unknown = Object.values(action)[0];
    const string = (value: unknown) => typeof value === 'string' && value.trim();
    if (
      ['click', 'hover', 'waitFor'].includes(kind)
        ? !string(value)
        : kind === 'fill'
          ? !(
              value &&
              typeof value === 'object' &&
              'selector' in value &&
              string(value.selector) &&
              'value' in value &&
              typeof value.value === 'string'
            )
          : kind === 'press'
            ? !(
                value &&
                typeof value === 'object' &&
                'selector' in value &&
                string(value.selector) &&
                'key' in value &&
                string(value.key)
              )
            : true
    )
      throw new Error('Use click, hover, waitFor, fill or press actions.');
  }
  const headers = target.headers ?? {};
  if (
    !headers ||
    Array.isArray(headers) ||
    typeof headers !== 'object' ||
    Object.entries(headers).some(
      ([key, value]) =>
        typeof value !== 'string' ||
        /[\r\n]/.test(key + value) ||
        /^(host|cookie|connection|content-length)$/i.test(key),
    )
  )
    throw new Error('Set headers to string HTTP header values without connection or cookie headers.');
  if (target.clock !== undefined && (!Number.isFinite(Date.parse(target.clock)) || typeof target.clock !== 'string'))
    throw new Error('Set clock to an ISO date string.');
  return { url, selector, actions, headers, clock: target.clock };
}

export type NormalizedSceneProvider = NonNullable<ReturnType<typeof normalizeSceneProvider>>;
export type Scene = NormalizedSceneProvider['scenes'][number];
