import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import type { ProjectConfig } from './toolkit/config.ts';
import { CliError } from './cli-output.ts';
import { isFeatureInternal, listSources, readGroups } from './toolkit/project.ts';
import { currentHead } from './toolkit/arch-git.ts';
import { groupAssets } from './server-project.ts';
import { hubProjectURL } from './hub/project-link.ts';
import { sceneCatalog, sceneFromSource, validSceneId } from './toolkit/scene-provider.ts';
import { legacyFrameMappings, legacyFrameMatch, sceneCommentAnchor, validSceneViewport } from './comments-scenes.ts';

type Author = { kind: string; name?: string };
type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
type Anchor = Point & {
  kind: string;
  scene?: string | null;
  viewport?: Pick<Box, 'width' | 'height'>;
  source: string | null;
  frame: string | null;
  layer: string | null;
  chapter: string | null;
  element: { id: string } | null;
  frameX: number | null;
  frameY: number | null;
};
type Target = {
  label: string;
  tag?: string | null;
  text?: string | null;
  owner?: string | null;
  displayName?: string | null;
};
type Placement = { anchor: Anchor; target: Target; revision: string | null };
type CommentMessage = { id: string; author: Author; text: string; at: string; editedAt: string | null };
interface CommentThread extends Placement {
  id: string;
  number: number;
  status: string;
  messages: CommentMessage[];
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  resolvedBy: Author | null;
  legacyAnchor?: Anchor;
}
interface Store {
  nextNumber: number;
  threads: CommentThread[];
}
type CommentInput = {
  action: string;
  id?: string | number | null;
  message?: string;
  messageId?: string;
  anchor?: Omit<Anchor, 'layer' | 'chapter'> & Partial<Pick<Anchor, 'layer' | 'chapter'>>;
  target?: Target;
  revision?: string | null;
};
type ObservedElement = {
  id: string;
  tag: string;
  role?: string | null;
  name?: string | null;
  children: string[];
  attributes?: Record<string, string>;
  geometry?: { box?: Box | null };
};
type ObservedScene = { runs: { kind: string; element: string; raw: string }[]; elements: ObservedElement[] };

const defaultStateDirectory = path.join(os.homedir(), '.agent-design-gallery');
const statuses = ['open', 'resolved', 'all'];
const kinds = ['element', 'frame', 'source', 'chapter', 'scene'];
const viewerActions = ['create', 'reply', 'edit', 'delete', 'delete-thread', 'move', 'resolve', 'reopen'];
const user = { kind: 'user' };
const invalid = (message: string) => new CliError('USAGE_INVALID', message);
const string = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const object = (value: unknown): value is object => !!value && typeof value === 'object' && !Array.isArray(value);
const normalizeText = (value: string) =>
  value
    .normalize('NFC')
    .replace(/\p{White_Space}+/gu, ' ')
    .trim()
    .slice(0, 120) || null;

export async function commentFile(root: string, stateDirectory = defaultStateDirectory) {
  const key = createHash('sha256')
    .update(await realpath(root))
    .digest('hex');
  return path.join(stateDirectory, 'comments', key + '.json');
}

export async function commentRevision(root: string) {
  try {
    return await currentHead({ root });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'GIT_UNAVAILABLE') return null;
    throw error;
  }
}

async function withProjectLock<T>(file: string, mutate: () => T | Promise<T>) {
  const lock = file + '.lock',
    folder = path.dirname(file);
  const owner = `${process.pid}-${randomUUID()}`;
  await mkdir(folder, { recursive: true });
  const candidate = await mkdtemp(path.join(folder, '.lock-'));
  const removeEmptyLock = async () => {
    try {
      await rmdir(lock);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'EPERM'].includes((error as NodeJS.ErrnoException).code!)) throw error;
    }
  };
  const removeOwner = async (name: string) => {
    await rm(path.join(lock, name), { force: true });
    await removeEmptyLock();
  };
  const deadline = Date.now() + 5000;
  try {
    await writeFile(path.join(candidate, owner), '');
    for (;;) {
      try {
        await rename(candidate, lock);
        break;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code!)) throw error;
        let entries: string[];
        try {
          entries = await readdir(lock);
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          entries = [];
        }
        if (!entries.length) await removeEmptyLock();
        for (const entry of entries) {
          const pid = Number(/^(\d+)-[\da-f-]+$/.exec(entry)?.[1]);
          if (!pid) continue;
          try {
            process.kill(pid, 0);
          } catch (cause) {
            if ((cause as NodeJS.ErrnoException).code === 'ESRCH') await removeOwner(entry);
          }
        }
        if (Date.now() >= deadline)
          throw new CliError('IO_FAILED', `Timed out waiting to write comments at ${file}; retry.`);
        await delay(25);
      }
    }
    try {
      return await mutate();
    } finally {
      await removeOwner(owner);
    }
  } finally {
    await rm(candidate, { recursive: true, force: true });
  }
}

async function readStore(file: string, contents?: Buffer): Promise<Store> {
  let data: Store;
  try {
    data = JSON.parse((contents ?? (await readFile(file, 'utf8'))).toString());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { nextNumber: 1, threads: [] };
    if (error instanceof SyntaxError)
      throw new CliError('STATE_INVALID', `Invalid comments file: ${file}`, { cause: error });
    throw error;
  }
  if (!object(data) || !Number.isSafeInteger(data.nextNumber) || data.nextNumber < 1 || !Array.isArray(data.threads))
    throw new CliError('STATE_INVALID', `Invalid comments file: ${file}`);
  return data;
}

async function writeStore(file: string, data: Store) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

function findThread(threads: CommentThread[], id?: string | number | null) {
  const number =
    typeof id === 'number' || (typeof id === 'string' && /^#?[1-9]\d*$/.test(id))
      ? Number(String(id).replace(/^#/, ''))
      : null;
  const index = threads.findIndex(thread => thread.id === id || thread.number === number);
  if (index === -1) throw new CliError('COMMENT_NOT_FOUND', `Unknown comment thread ${JSON.stringify(id ?? null)}.`);
  return index;
}

const sourcePath = (value: unknown) =>
  string(value) &&
  /\.(tsx|svg|scene)$/i.test(value) &&
  !/[\\:\0]/.test(value) &&
  value.split('/').every((part: string) => part && part !== '.' && part !== '..');

function placement(input: Pick<CommentInput, 'anchor' | 'target'>, revision: string | null): Placement {
  const { anchor, target } = input;
  if (!object(anchor) || !kinds.includes(anchor.kind) || !object(target) || !string(target.label))
    throw invalid('Provide a comment anchor and target label.');
  const { kind, layer = null, chapter = null, x, y } = anchor;
  const isScene = kind === 'scene';
  const scene = isScene ? anchor.scene : null;
  const viewport = isScene ? anchor.viewport : undefined;
  const hasFrame = kind === 'frame' || kind === 'element' || isScene;
  const source = kind === 'chapter' ? null : anchor.source;
  const frame = hasFrame ? anchor.frame : null;
  const element = kind === 'element' ? anchor.element : null;
  const frameX = hasFrame ? anchor.frameX : null,
    frameY = hasFrame ? anchor.frameY : null;
  if (
    (source !== null && !sourcePath(source)) ||
    (kind !== 'chapter' && !source) ||
    (isScene && (!validSceneId(scene!) || sceneFromSource(source!) !== scene || frame !== scene)) ||
    (viewport !== undefined && !validSceneViewport(viewport)) ||
    (!isScene && source?.endsWith('.scene')) ||
    (hasFrame && (!string(frame) || !Number.isFinite(frameX) || !Number.isFinite(frameY))) ||
    (kind === 'element' && (typeof element?.id !== 'string' || !/^e1_[\da-f]+$/.test(element.id))) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    (layer !== null && !string(layer)) ||
    (chapter !== null && !string(chapter)) ||
    (kind === 'chapter' && (!layer || !chapter || ['tokens', 'arch'].includes(layer)))
  )
    throw invalid('Provide a valid target identity and point for the comment anchor.');
  if (revision !== null && (!string(revision) || revision.length > 128 || /[\r\n]/.test(revision)))
    throw invalid('Provide a Git revision or null.');
  if (target.displayName != null && !string(target.displayName)) throw invalid('Provide a valid target display name.');
  const snapshot = { label: target.label, tag: null, text: null, owner: null, displayName: target.displayName ?? null };
  if (element) {
    if (
      !string(target.tag) ||
      (target.text != null && typeof target.text !== 'string') ||
      (target.owner != null && !string(target.owner))
    )
      throw invalid('Provide a valid element snapshot.');
    Object.assign(snapshot, { tag: target.tag, text: target.text?.slice(0, 120) || null, owner: target.owner ?? null });
  }
  return {
    anchor: {
      kind,
      ...(isScene ? { scene } : {}),
      ...(viewport === undefined ? {} : { viewport: { width: viewport.width, height: viewport.height } }),
      source,
      frame,
      layer,
      chapter,
      element: element ? { id: element.id } : null,
      x,
      y,
      frameX,
      frameY,
    },
    target: snapshot,
    revision,
  };
}

function messageText(text: unknown) {
  if (!string(text) || Array.from(text).length > 10000)
    throw invalid('Provide a message between 1 and 10,000 characters.');
  return text;
}

function addMessage(thread: CommentThread, text: unknown, author: Author, at: string) {
  thread.messages.push({ id: randomUUID(), author, text: messageText(text), at, editedAt: null });
}

function reopen(thread: CommentThread) {
  Object.assign(thread, { status: 'open', resolvedAt: null, resolvedBy: null });
}

function linked(thread: CommentThread, projectURL: string | null) {
  return {
    ...thread,
    target: { displayName: null, ...thread.target },
    link: projectURL ? new URL(`?comment=${thread.number}`, projectURL).href : null,
  };
}

export async function listComments(
  root: string,
  stateDirectory: string | undefined,
  { status = 'all', source, frame, scene }: { status?: string; source?: string; frame?: string; scene?: string } = {},
) {
  if (!statuses.includes(status)) throw invalid('Choose --status=open, --status=resolved or --status=all.');
  const { threads } = await readStore(await commentFile(root, stateDirectory));
  const matches = threads.filter(
    thread =>
      (status === 'all' || thread.status === status) &&
      (source === undefined || thread.anchor.source === source) &&
      (frame === undefined || thread.anchor.frame === frame) &&
      (scene === undefined || thread.anchor.scene === scene),
  );
  const projectURL = matches.length ? await hubProjectURL(root, stateDirectory) : null;
  return { threads: matches.map(thread => linked(thread, projectURL)) };
}

export async function readComment(root: string, stateDirectory: string | undefined, id: string | null) {
  const { threads } = await readStore(await commentFile(root, stateDirectory));
  const thread = threads[findThread(threads, id)];
  return { thread: linked(thread, await hubProjectURL(root, stateDirectory)) };
}

export async function migrateComments(
  config: ProjectConfig,
  stateDirectory: string | undefined,
  { apply = false } = {},
) {
  if (typeof apply !== 'boolean') throw invalid('Set apply to a boolean.');
  const mappings = legacyFrameMappings(config);
  const file = await commentFile(config.root, stateDirectory);
  const migrate = async () => {
    let original;
    try {
      original = await readFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const store = original === undefined ? { nextNumber: 1, threads: [] } : await readStore(file, original);
    const changes = [],
      skipped = [];
    let alreadyScene = 0;
    for (const thread of store.threads) {
      const anchor = thread?.anchor;
      if (!object(anchor)) throw new CliError('STATE_INVALID', 'A comment has an invalid anchor. Migration stopped.');
      const identity = { id: thread.id, number: thread.number, source: anchor.source, frame: anchor.frame };
      if (anchor.kind === 'scene') {
        alreadyScene++;
        const scene = config.sceneProvider?.scenes.find(scene => scene.id === anchor.scene);
        if (scene && (anchor.layer !== scene.layer || anchor.chapter !== scene.board)) {
          changes.push({ ...identity, scene: scene.id, reason: 'scene-classification' });
          thread.legacyAnchor ??= structuredClone(anchor);
          thread.anchor = { ...anchor, layer: scene.layer, chapter: scene.board };
        }
        continue;
      }
      if (anchor.kind === 'chapter') {
        const mapping = config.sceneProvider?.legacyChapters?.find(
          entry => entry.layer === anchor.layer && entry.chapter === anchor.chapter,
        );
        if (mapping) {
          changes.push({
            ...identity,
            reason: 'chapter-classification',
            from: { layer: anchor.layer, chapter: anchor.chapter },
            to: mapping.to,
          });
          thread.legacyAnchor ??= structuredClone(anchor);
          thread.anchor = { ...anchor, ...mapping.to };
        } else {
          const current = config.sceneProvider?.scenes.some(
            scene => scene.layer === anchor.layer && scene.board === anchor.chapter,
          );
          skipped.push({ ...identity, reason: current ? 'chapter-current' : 'chapter-requires-remap' });
        }
        continue;
      }
      if (anchor.kind === 'element') {
        skipped.push({ ...identity, reason: 'element-requires-remap' });
        continue;
      }
      if (anchor.kind !== 'frame') {
        skipped.push({ ...identity, reason: 'unsupported-anchor' });
        continue;
      }
      const match = legacyFrameMatch(mappings, anchor.source!, anchor.frame!);
      if (match.state !== 'mapped') {
        skipped.push({ ...identity, reason: match.state, ...(match.scenes.length ? { scenes: match.scenes } : {}) });
        continue;
      }
      const { x, y } = anchor;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        skipped.push({ ...identity, reason: 'invalid-point' });
        continue;
      }
      const scene = match.scenes[0];
      changes.push({ ...identity, scene });
      thread.legacyAnchor ??= structuredClone(anchor);
      thread.anchor = sceneCommentAnchor(config, scene, x, y);
    }
    const report = {
      applied: apply,
      total: store.threads.length,
      planned: changes.length,
      migrated: 0,
      alreadyScene,
      changes,
      skipped,
      backup: null as string | null,
    };
    if (apply && changes.length) {
      const backup = file + '.before-scenes-' + createHash('sha256').update(original!).digest('hex') + '.bak';
      try {
        await writeFile(backup, original!, { mode: 0o600, flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (!(await readFile(backup)).equals(original!))
          throw new CliError(
            'STATE_INVALID',
            'The comment migration backup differs from the original. Migration stopped.',
          );
      }
      await writeStore(file, store);
      report.migrated = changes.length;
      report.backup = backup;
    }
    return report;
  };
  return apply ? withProjectLock(file, migrate) : migrate();
}

export async function changeComment(
  root: string,
  stateDirectory: string | undefined,
  input: CommentInput,
  { viewer = false, author }: { viewer?: boolean; author?: string } = {},
) {
  if (
    !object(input) ||
    !viewerActions.includes(input.action) ||
    (!viewer && !['reply', 'resolve'].includes(input.action))
  )
    throw invalid('Choose a supported comment action.');
  const { action, id, message, messageId } = input;
  const actor: Author = viewer ? user : { kind: 'agent', name: author?.trim() };
  if (!viewer && !string(actor.name)) throw invalid('Set --author to the agent name.');
  const file = await commentFile(root, stateDirectory);
  const placed = ['create', 'move'].includes(action)
    ? placement(input, input.revision === undefined ? await commentRevision(root) : input.revision)
    : null;
  const projectURL = await hubProjectURL(root, stateDirectory);
  const thread = await withProjectLock(file, async () => {
    const store = await readStore(file),
      { threads } = store,
      now = new Date().toISOString();
    if (action === 'create') {
      const thread: CommentThread = {
        id: randomUUID(),
        number: store.nextNumber++,
        status: 'open',
        ...placed!,
        messages: [],
        createdAt: now,
        updatedAt: now,
        resolvedAt: null,
        resolvedBy: null,
      };
      addMessage(thread, message, actor, now);
      threads.push(thread);
      await writeStore(file, store);
      return thread;
    }
    const index = findThread(threads, id),
      thread = threads[index];
    switch (action) {
      case 'reply':
        addMessage(thread, message, actor, now);
        if (viewer && thread.status === 'resolved') reopen(thread);
        break;
      case 'resolve':
        if (message !== undefined) addMessage(thread, message, actor, now);
        Object.assign(thread, { status: 'resolved', resolvedAt: now, resolvedBy: actor });
        break;
      case 'reopen':
        reopen(thread);
        break;
      case 'edit':
      case 'delete': {
        const index = thread.messages.findIndex(entry => entry.id === messageId);
        if (index === -1) throw new CliError('COMMENT_NOT_FOUND', 'Unknown comment message.');
        const entry = thread.messages[index];
        if (entry.author.kind !== 'user')
          throw new CliError('COMMENT_FORBIDDEN', 'Only your own messages can be edited or deleted.');
        if (action === 'edit') Object.assign(entry, { text: messageText(message), editedAt: now });
        else thread.messages.splice(index, 1);
        break;
      }
      case 'move':
        Object.assign(thread, placed);
        break;
    }
    const removed = action === 'delete-thread' || !thread.messages.length;
    if (removed) threads.splice(index, 1);
    else thread.updatedAt = now;
    await writeStore(file, store);
    return removed ? null : thread;
  });
  return { thread: thread ? linked(thread, projectURL) : null };
}

const quote = (value: string) => (/^[\w/.#=-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'");
const inspectArgv = ({ source, frame }: Anchor, element: string | null) => [
  'adg',
  'inspect',
  ...(frame ? [`--frame=${frame}`] : []),
  ...(element ? [`--element=${element}`] : []),
  '--json',
  '--',
  source!,
];

function observedText(scene: ObservedScene, element: ObservedElement, displayName?: string | null) {
  const domRuns = scene.runs.filter(run => run.kind === 'dom');
  const direct = domRuns
    .filter(run => run.element === element.id)
    .map(run => run.raw)
    .join('');
  const name = element.role && element.name;
  if (!displayName) return normalizeText(name || direct);
  const named = normalizeText(element.attributes?.['aria-label'] || element.attributes?.alt || name || direct);
  if (named) return named;
  const children = new Map(scene.elements.map(entry => [entry.id, entry.children]));
  const descendants = new Set(element.children);
  for (const child of descendants) for (const id of children.get(child) ?? []) descendants.add(id);
  const descendantText = domRuns
    .filter(run => descendants.has(run.element))
    .map(run => run.raw)
    .join('');
  return normalizeText(descendantText || element.attributes?.title || '');
}

export async function readCommentContext(config: ProjectConfig, stateDirectory: string | undefined, id: string | null) {
  const { thread } = await readComment(config.root, stateDirectory, id);
  const { anchor, target } = thread;
  const result: typeof thread & {
    state: string;
    elementBox: Box | null;
    commands: { inspect: string | null };
    migration?: { reason: string; to: { layer: string; chapter: string } };
  } = { ...thread, state: 'attached', elementBox: null, commands: { inspect: null } };
  if (anchor.kind === 'scene') {
    const scene = config.sceneProvider?.scenes.find(scene => scene.id === anchor.scene);
    if (!scene) result.state = 'gone';
    else {
      result.anchor = { ...anchor, layer: scene.layer, chapter: scene.board };
      if (anchor.viewport && (anchor.viewport.width !== scene.width || anchor.viewport.height !== scene.height))
        result.state = 'changed';
    }
  } else if (anchor.kind === 'chapter') {
    const assets = listSources(config.design, config.sources)
      .map(file => path.relative(config.design, file).split(path.sep).join('/'))
      .filter(file => !isFeatureInternal(file, config.sources))
      .map(file => ({ path: file }));
    const groups = readGroups(config.design, config.sources);
    const catalogue = sceneCatalog(config.sceneProvider);
    const chapters = groupAssets({
      assets: [...assets, ...catalogue.assets],
      groups: [...groups, ...catalogue.groups],
    });
    if (!chapters.some(group => group.layer === anchor.layer && group.title === anchor.chapter)) {
      const mapping = config.sceneProvider?.legacyChapters?.find(
        entry => entry.layer === anchor.layer && entry.chapter === anchor.chapter,
      );
      result.state = mapping ? 'changed' : 'gone';
      if (mapping) result.migration = { reason: 'chapter-classification', to: mapping.to };
    }
  } else {
    const file = path.resolve(config.root, anchor.source!);
    const candidates = listSources(config.design, config.sources);
    if (!candidates.includes(file)) {
      const legacy =
        file.endsWith('.svg') &&
        file.startsWith(config.design + path.sep) &&
        (
          await stat(file).catch(error => {
            if (
              (error as NodeJS.ErrnoException).code !== 'ENOENT' &&
              (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
            )
              throw error;
          })
        )?.isFile();
      if (!legacy) result.state = 'gone';
    }
    let elementId: string | null = null;
    if (result.state === 'attached' && anchor.frame && file.endsWith('.tsx')) {
      const { inspect } = await import('./toolkit/inspect.ts');
      try {
        const { data } = await inspect(config, [anchor.source!] as Parameters<typeof inspect>[1], {
          frame: anchor.frame,
          ...(anchor.element ? {} : { theme: 'light' }),
          wrappers: 'all',
          fields: 'structure,layout,text',
          json: true,
          expand: true,
          ...(stateDirectory ? { 'state-dir': stateDirectory } : {}),
        });
        if (anchor.element) {
          const scenes = [data.baseline, ...Object.values(data.additionalThemes!)] as ObservedScene[];
          const matches = scenes.flatMap(scene =>
            scene.elements.filter(entry => entry.id === anchor.element!.id).map(element => ({ scene, element })),
          );
          const match =
            matches.find(({ element }) => element.geometry?.box?.width && element.geometry?.box?.height) ?? matches[0];
          if (match) {
            const { scene, element } = match;
            elementId = element.id;
            result.elementBox = element.geometry?.box ?? null;
            if (element.tag !== target.tag || observedText(scene, element, target.displayName) !== target.text)
              result.state = 'changed';
          } else result.state = 'changed';
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'SOURCE_NOT_FOUND') result.state = 'gone';
        else if ((error as NodeJS.ErrnoException).code === 'FRAME_NOT_FOUND') result.state = 'changed';
        else throw error;
      }
    }
    if (file.endsWith('.tsx')) result.commands.inspect = inspectArgv(anchor, elementId).map(quote).join(' ');
  }
  return { thread: result };
}
