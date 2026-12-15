import { sceneCatalog, scenePath } from './toolkit/scene-provider.ts';
import { openWorkingScene } from './toolkit/scene-revision.ts';
import { resolveLegacyFrame } from './link.ts';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
// License: Adapted from ARC's MIT License tooling/design-server.mjs.
import { createServerMotion, playableLayers } from './server-motion.ts';
import { exploreFile, exploreIndex, readExplore } from './explore.ts';
import { createRecentRoutes, isRecentRoute } from './server-recent.ts';
import {
  collectProject,
  resolveScope,
  sourceRelationships,
  type AssetManifest,
  type AssetReference,
  type ProjectAsset,
} from './server-project.ts';
import { changeComment, commentFile, commentRevision, listComments, readComment } from './comments.ts';
import { randomUUID, createHash } from 'node:crypto';
import { directLocal, viewerFile, shell, json } from './http.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, writeFile, mkdir, readdir, stat, realpath } from 'node:fs/promises';
import { watch, existsSync, type FSWatcher } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { perfSpan } from './perf.ts';

import { createBuildStore } from './toolkit/build-store.ts';
import { CliError, asCliError, type ErrorCode } from './cli-output.ts';
import { cleanup } from './toolkit/results.ts';
import { createViewerCache } from './viewer-cache.ts';
import { refreshTypes, readGroups, sourceDirectories, isFeatureInternal } from './toolkit/project.ts';
import { loadConfig, type ProjectConfig } from './toolkit/config.ts';
import { kitWatchDirectories } from './toolkit/kit/config.ts';
import { parseTokens } from './toolkit/tokens.ts';
import { tokenBoard } from './boards/token-board.ts';
import { loadMotionPatterns, motionPatternFile } from './toolkit/motion-patterns.ts';
import { scanMotion } from './toolkit/motion-inventory.ts';
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const tokenFile = 'tokens.css';
function tokenSourcePath(directory: string, project: ProjectConfig) {
  const base = project.design === directory ? project.root : path.dirname(directory);
  return path.relative(base, path.join(directory, tokenFile)).split(path.sep).join('/');
}
const decompress = promisify(gunzip);
const viewerVersion = Promise.all(
  ['assets.js', 'frame-identity.js', 'layout.js', 'selection.js', 'arrangement.js', 'arrangement-worker.js'].map(file =>
    readFile(new URL('../public/' + file, import.meta.url)),
  ),
).then(parts => digest(Buffer.concat(parts)));
const defaultState = path.join(os.homedir(), '.agent-design-gallery');
type BuildStore = Awaited<ReturnType<typeof createBuildStore>>;
type BuildData = Awaited<ReturnType<BuildStore['get']>>;
type OverlayBase = Awaited<ReturnType<typeof import('./toolkit/arch-git.ts').resolveBase>>;
type SvgData = { version: string; body: string | Buffer; dependencies: string[]; imports?: string[] };
type ViewerAsset = AssetReference & {
  version: string;
  hash?: string;
  stamp?: string;
  modifiedAt?: number;
};
type ViewerState = {
  recent: string[];
  views: Record<string, unknown>;
  selections: Record<string, unknown>;
  theme: string;
  sidebar?: boolean;
};
interface Manifest extends AssetManifest<ViewerAsset> {
  directory: string | null;
  projectRoot: string | null;
  sourcePrefix: string;
  label: string;
  groups: NonNullable<AssetManifest<ViewerAsset>['groups']>;
  motionFrames?: ReturnType<typeof createServerMotion>['frames'];
  motionEdges?: ReturnType<ReturnType<typeof createServerMotion>['boardMotionEdges']>;
  revision: number;
  recent?: unknown[];
  theme: unknown;
  sidebar: unknown;
  inspector: boolean;
  tokenSource: string | null;
  view?: unknown;
  selection?: unknown;
  fixture?: Record<string, unknown>;
  legacyTarget?: { asset: string; frame: string };
  boardCss?: string;
  tokens?: [string, string, string | null][];
  motionPatternCount?: number;
  motionPatternError?: string;
  tokenBoard?: ReturnType<typeof tokenBoard>;
  tokenError?: string;
  playableLayers?: string[];
  scope?: string;
  base?: { rev: string; sha: string };
  sourceImports?: Record<string, string[]>;
  metadataTheme?: string;
  features?: Record<string, number>;
}

type DiagnosticLocation = { line: number; column: number };
type BuildDiagnostic = Error & {
  location?: DiagnosticLocation;
  errors?: { location?: DiagnosticLocation }[];
  cause?: { errors?: { location?: DiagnosticLocation }[] };
};

const lexical = (a: string, b: string) => (a < b ? -1 : Number(a > b));

interface ViewerFixtures {
  label?: string;
  assetModifiedAt?: number;
  states: Record<string, { scope?: string } & Record<string, unknown>>;
  recent?: unknown[];
}

interface ViewerOptions {
  directory?: string;
  port?: number;
  stateDirectory?: string;
  commentStateDirectory?: string;
  fixtures?: ViewerFixtures | null;
  readOnly?: boolean;
  instanceId?: string;
  onDiagnostic?: (error: CliError, location?: unknown) => void;
  onFatal?: (error: CliError) => void;
  watchDirectory?: typeof watch;
}

export async function startServer({
  directory,
  port = 0,
  stateDirectory = defaultState,
  commentStateDirectory = stateDirectory,
  fixtures = null,
  readOnly = false,
  instanceId = randomUUID(),
  onDiagnostic,
  onFatal,
  watchDirectory = watch,
}: ViewerOptions = {}) {
  const endStartup = perfSpan('viewer-startup', undefined);
  let state: ViewerState = { recent: [], views: {}, selections: {}, theme: 'system' };
  const statePath = path.join(stateDirectory, 'state.json');
  try {
    state = { ...state, ...JSON.parse(await readFile(statePath, 'utf8')) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new CliError(
        e instanceof SyntaxError ? 'STATE_INVALID' : 'IO_FAILED',
        `Cannot read preferences: ${(e as Error).message}`,
        { cause: e },
      );
  }
  let root: string | undefined,
    cacheRoot: string | undefined,
    tokenSource: string | null = null,
    sources = sourceDirectories(),
    files = new Map<string, ProjectAsset & { hash?: string }>(),
    groups: ReturnType<typeof readGroups> = [],
    watcher: FSWatcher | null | undefined,
    archWatcher: FSWatcher | null | undefined,
    activeProject: ProjectConfig | undefined,
    kitWatchers: FSWatcher[] = [],
    refreshTimer: ReturnType<typeof setTimeout> | undefined,
    revision = 0,
    closing = false,
    buildStore: BuildStore | undefined,
    viewerCache: Awaited<ReturnType<typeof createViewerCache>> | undefined,
    codePaths = new Set<string>();
  let exploration: { revision: number; index: ReturnType<typeof exploreIndex> } | undefined;
  const cacheDirectoryFor = (directory: string) => path.join(stateDirectory, 'cache', digest(directory));
  const readProject = () => ({ root: root!, activeProject, sources, codePaths });
  const recent = createRecentRoutes({ readProject, baseManifest: () => baseManifest(), cacheDirectoryFor });
  const motion = createServerMotion({ readProject, readOnly, sourceBuild, cacheDirectoryFor });
  const overlayStores = new Map<string, Promise<BuildStore>>(),
    overlayHashes = new Set<string>();
  let resettingOverlays = false;
  const knownBuilds = new Map<string, Pick<BuildData, 'hash' | 'imports'>>(),
    legacyDependencies = new Map<string, string[]>(),
    failedSources = new Set<string>(),
    dirtyBuilds = new Set<string>();
  const describe = (built: BuildData) => ({
    ...built,
    css: undefined,
    frames: built.frames.map(({ html: _html, ...frame }) => frame),
  });
  const clients = new Set<ServerResponse>(),
    svgCache = new Map<string, SvgData>(),
    frameCounts = new Map<string, number>(),
    touched = new Set<string>();
  let writes = Promise.resolve();
  const persist = () => {
    if (fixtures) return Promise.resolve();
    const data = JSON.stringify(state, null, 2);
    writes = writes
      .catch(() => {})
      .then(async () => {
        await mkdir(stateDirectory, { recursive: true });
        await writeFile(statePath, data);
      });
    return writes;
  };
  const emit = (data: unknown, event?: string) => {
    const type = event ? `event: ${event}\n` : '';
    for (const client of clients) client.write(`${type}data: ${JSON.stringify(data)}\n\n`);
  };
  let commentsFile: string | undefined,
    commentStamp: string | null | undefined,
    checkingComments = false;
  async function readCommentStamp(file: string) {
    try {
      const info = await stat(file, { bigint: true });
      return `${info.ino}-${info.mtimeNs}-${info.ctimeNs}`;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : null;
    }
  }
  const commentTimer = setInterval(async () => {
    if (closing || !clients.size || !commentsFile || checkingComments) return;
    checkingComments = true;
    const file = commentsFile;
    try {
      const next = await readCommentStamp(file);
      if (file === commentsFile && next && next !== commentStamp) {
        commentStamp = next;
        emit({ comments: true }, 'comments');
      }
    } finally {
      checkingComments = false;
    }
  }, 400);
  commentTimer.unref?.();
  const diagnostic = (cause: unknown, name: string | null = null, fallback: ErrorCode = 'SOURCE_BUILD_FAILED') => {
    const error = cause as BuildDiagnostic;
    if ((error as Error).name === 'AbortError') return;
    const at = error.location ?? error.errors?.[0]?.location ?? error.cause?.errors?.[0]?.location;
    const source =
      name && activeProject
        ? name.endsWith('.mmd')
          ? name
          : path.relative(activeProject.root, path.join(root!, name)).split(path.sep).join('/')
        : null;
    onDiagnostic?.(
      asCliError(error, fallback),
      source
        ? {
            source,
            frame: null,
            theme: null,
            line: Number.isInteger(at?.line) && at!.line > 0 ? at!.line : null,
            column: Number.isInteger(at?.column) ? at!.column + 1 : null,
          }
        : null,
    );
  };
  const refreshError = (error: Error) => {
    if ((error as Error).name === 'AbortError') return;
    emit({ error: (error as Error).message });
    diagnostic(error, null, 'WATCH_FAILED');
  };
  const watcherError = (error: Error, kind: string) => {
    const failure = new CliError('WATCH_FAILED', `${kind} watcher: ${(error as Error).message}`, { cause: error });
    emit({ error: failure.message });
    onFatal?.(failure);
  };
  async function closeOverlays() {
    resettingOverlays = true;
    try {
      await Promise.all([...overlayStores.values()].map(async pending => (await pending).close()));
    } finally {
      overlayStores.clear();
      overlayHashes.clear();
      resettingOverlays = false;
    }
  }
  async function overlayStore(base: OverlayBase): Promise<BuildStore> {
    if (closing || resettingOverlays)
      throw Object.assign(Error('Overlay build superseded; retry after refresh.'), { name: 'AbortError' });
    const key = base.sha + '\0' + base.rev;
    if (!overlayStores.has(key)) {
      const pending = createBuildStore({
        stateDirectory,
        config: { ...activeProject!, design: root!, sources, sourceFiles: [...codePaths].sort(lexical), overlay: base },
        cacheDirectory: path.join(stateDirectory, 'cache', digest(root!), 'overlay', base.sha, digest(base.rev)),
      }).then(async store => {
        for (const built of await store.metadata()) overlayHashes.add(built.hash);
        return store;
      });
      overlayStores.set(key, pending);
      pending.catch(() => {
        if (overlayStores.get(key) === pending) overlayStores.delete(key);
      });
    }
    return overlayStores.get(key)!;
  }
  async function invalidateBuilds(paths: string[]) {
    const affected = new Set(buildStore?.invalidate(paths) ?? []);
    for (const pending of overlayStores.values())
      for (const name of (await pending).invalidate(paths)) affected.add(name);
    return [...affected];
  }
  async function overlayBuild(name: string, base: OverlayBase) {
    let built;
    try {
      built = await (await overlayStore(base)).get(name);
    } catch (error) {
      diagnostic(error, name);
      throw error;
    }
    overlayHashes.add(built.hash);
    frameCounts.set(name, built.frames.length);
    return built;
  }
  function watchArch(project: ProjectConfig, base: string) {
    archWatcher?.close();
    archWatcher = null;
    const directory = project.archDirectory as string | false;
    if (project.design !== base || !directory || !existsSync(directory)) return;
    archWatcher = watchDirectory(directory, { recursive: true }, (_event, filename) => {
      if (!filename || !/\.(mmd|md)$/.test(String(filename))) return;
      const file = path.join(directory, String(filename));
      const dependency = path.relative(base, file).split(path.sep).join('/');
      const name = path.relative(project.root, file).split(path.sep).join('/');
      touched.add(dependency);
      touched.add(name);
      invalidateBuilds([dependency, name]).catch(refreshError);
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => refresh().catch(refreshError), 80);
    });
    archWatcher.on('error', e => watcherError(e, 'Architecture'));
  }
  function watchKit(project: ProjectConfig, base: string) {
    for (const entry of kitWatchers) entry.close();
    kitWatchers = [];
    if (project.design !== base || !project.kit) return;
    for (const directory of kitWatchDirectories(project)) {
      const entry = watchDirectory(directory, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const text = String(filename);
        if (text.split(path.sep).some(part => part.startsWith('.') || part === 'node_modules')) return;
        if (!/\.(?:[cm]?[jt]sx?|css|json|svg|png|jpe?g|webp|vue)$/i.test(text)) return;
        const file = path.join(directory, text);
        const dependency = path.relative(base, file).split(path.sep).join('/');
        const name = path.relative(project.root, file).split(path.sep).join('/');
        touched.add(dependency);
        touched.add(name);
        invalidateBuilds([dependency, name]).catch(refreshError);
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => refresh().catch(refreshError), 80);
      });
      entry.on('error', e => watcherError(e, 'Kit'));
      kitWatchers.push(entry);
    }
  }
  let sceneWorker: ReturnType<typeof openWorkingScene> | undefined;
  async function closeScenes() {
    const pending = sceneWorker;
    sceneWorker = undefined;
    if (pending) await (await pending.catch(() => null))?.close();
  }
  async function openDirectory(input: string) {
    let next;
    try {
      next = await realpath(path.resolve(input.replace(/^~(?=$|[\\/])/, os.homedir())));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR')
        throw new CliError('DIRECTORY_NOT_FOUND', `Directory not found: ${input}; choose an existing directory.`, {
          cause: error,
        });
      throw error;
    }
    if (!(await stat(next)).isDirectory())
      throw new CliError('DIRECTORY_NOT_FOUND', 'Choose a directory containing SVG files.');
    const project = await loadConfig(next);
    const scenesOnly = project.sceneProvider && next === project.root && !existsSync(project.design);
    const hasTokens = !scenesOnly && (await readdir(next)).includes(tokenFile);
    if (hasTokens && !readOnly) refreshTypes(project.design === next ? project : { design: next });
    const nextSources = scenesOnly
      ? []
      : project.design === next
        ? project.sources
        : sourceDirectories({ design: next });
    const cacheDirectory = path.join(stateDirectory, 'cache');
    await mkdir(cacheDirectory, { recursive: true });
    cacheRoot = await realpath(cacheDirectory);
    const {
        files: nextFiles,
        codePaths: nextCode,
        sidecars,
      } = scenesOnly
        ? { files: new Map<string, ProjectAsset>(), codePaths: new Set<string>(), sidecars: new Set<string>() }
        : await collectProject(next, {
            project,
            sourceNames: nextSources,
            cacheRoot,
            previousFiles: files,
            reuseAssets: next === root,
          }),
      nextGroups = scenesOnly ? [] : await Promise.resolve(readGroups(next, nextSources));

    const cacheBase = path.join(cacheRoot, digest(next));
    const nextStore = await createBuildStore({
      stateDirectory,
      config: { ...project, design: next, sources: nextSources, sourceFiles: [...nextCode].sort(lexical) },
      cacheDirectory: path.join(cacheBase, 'build'),
    });
    const nextViewerCache = await createViewerCache(path.join(cacheBase, 'viewer'));
    await buildStore?.close();
    await closeOverlays();
    await viewerCache?.close();
    buildStore = nextStore;
    viewerCache = nextViewerCache;
    knownBuilds.clear();
    dirtyBuilds.clear();
    failedSources.clear();
    frameCounts.clear();
    for (const built of await buildStore.metadata()) {
      if (nextFiles.has(built.path)) {
        knownBuilds.set(built.path, built);
        Object.assign(nextFiles.get(built.path)!, { hash: built.hash, version: built.hash });
        frameCounts.set(built.path, built.frames.length);
      }
    }
    const cachePrefix = path.relative(next, cacheRoot).split(path.sep).join('/');
    const nextWatcher = scenesOnly
      ? null
      : watchDirectory(next, { recursive: true }, (_event, filename) => {
          if (
            filename &&
            String(filename)
              .split(path.sep)
              .some(part => part.startsWith('.'))
          )
            return;
          if (filename) {
            const name = String(filename).split(path.sep).join('/');
            if (cachePrefix && (name === cachePrefix || name.startsWith(cachePrefix + '/'))) return;
            touched.add(name);
            invalidateBuilds([name]).catch(refreshError);
          }
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => refresh().catch(refreshError), 80);
        });
    nextWatcher?.on('error', e => watcherError(e, 'File'));
    watcher?.close();
    watcher = nextWatcher;
    recent.reset();
    activeProject = project;
    if (!scenesOnly) {
      watchArch(project, next);
      watchKit(project, next);
    }
    root = next;
    motion.reset();
    await motion.indexMotion(project, next, sidecars, sidecars, true);
    commentsFile = await commentFile(project.root, commentStateDirectory);
    commentStamp = await readCommentStamp(commentsFile);
    tokenSource = hasTokens ? tokenSourcePath(next, project) : null;
    codePaths = nextCode;
    sources = nextSources;
    touched.clear();
    files = nextFiles;
    groups = nextGroups;
    revision++;
    svgCache.clear();
    state.recent = [root, ...state.recent.filter(p => p !== root)].slice(0, 12);
    await persist();
    emit({ revision });
  }
  let refreshing = false,
    refreshAgain = false;
  async function refresh() {
    if (closing) return;
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    refreshing = true;
    try {
      const observed = [...touched];
      const motionSources = observed
        .filter(name => name.endsWith('.motion.json'))
        .map(name => name.replace(/\.motion\.json$/, '.tsx'));

      touched.clear();
      const base = root!,
        project = await loadConfig(base),
        nextSources = project.design === base ? project.sources : sourceDirectories({ design: base }),
        {
          files: next,
          codePaths: nextCode,
          sidecars,
        } = await collectProject(base, {
          project,
          sourceNames: nextSources,
          cacheRoot,
          previousFiles: files,
          reuseAssets: base === root,
        }),
        nextGroups = await Promise.resolve(readGroups(base, nextSources));
      const tokensChanged = observed.includes(tokenFile);
      const patternsChanged = observed.includes(motionPatternFile);
      const hasTokens = tokensChanged ? (await readdir(base)).includes(tokenFile) : !!tokenSource;
      const nextTokenSource = hasTokens ? tokenSourcePath(base, project) : null;
      if (root !== base) return;
      const changedMotion = motion.changedSources(motionSources, sidecars, patternsChanged || tokensChanged);
      if (changedMotion.size) {
        await motion.indexMotion(project, base, changedMotion, sidecars);
        revision++;
        const edges = motion.boardMotionEdges(activeProject!, root!, nextCode);
        const assets = [...next.values()].filter(asset => !isFeatureInternal(asset.path, nextSources));
        const sourcePrefix = path.relative(project.root, base).split(path.sep).join('/');
        emit({
          revision,
          motionSources: [...changedMotion],
          motionFrames: motion.frames,
          motionEdges: edges,
          playableLayers: playableLayers(assets, edges, sourcePrefix),
        });
      }
      const stamps = [...new Set([...files.keys(), ...next.keys()])].filter(
        name => files.get(name)?.stamp !== next.get(name)?.stamp,
      );
      const grouping = JSON.stringify(groups) !== JSON.stringify(nextGroups);
      const kitChanged = JSON.stringify(activeProject!.kit ?? null) !== JSON.stringify(project.kit ?? null);
      const configChanged =
        JSON.stringify(sources) !== JSON.stringify(nextSources) || activeProject!.arch !== project.arch || kitChanged;
      const structural =
        configChanged ||
        [...new Set([...codePaths, ...nextCode])].some(name => codePaths.has(name) !== nextCode.has(name));
      if (structural) {
        await closeOverlays();
        await buildStore!.close();
        buildStore = await createBuildStore({
          stateDirectory,
          config: { ...project, design: base, sources: nextSources, sourceFiles: [...nextCode].sort(lexical) },
          cacheDirectory: path.join(stateDirectory, 'cache', digest(base), 'build'),
        });
      }
      const observedPaths = [...new Set([...observed, ...stamps])];
      const affected = new Set(
        await invalidateBuilds(structural ? [...knownBuilds.keys(), ...observedPaths] : observedPaths),
      );
      for (const name of failedSources) affected.add(name);
      for (const name of stamps) if (/\.(tsx|mmd)$/.test(name) && next.has(name)) affected.add(name);
      const legacyDirty = [...legacyDependencies.values()].some(dependencies =>
        dependencies.some(name => observedPaths.includes(name)),
      );
      if (
        !stamps.length &&
        !affected.size &&
        !grouping &&
        !observed.includes(exploreFile) &&
        !observed.includes('implementation.json') &&
        !legacyDirty &&
        !configChanged &&
        !tokensChanged &&
        !patternsChanged &&
        nextTokenSource === tokenSource
      )
        return;
      const changed = [...new Set([...stamps, ...affected])];
      for (const name of affected) {
        if (knownBuilds.delete(name)) dirtyBuilds.add(name);
        frameCounts.delete(name);
        if (!next.has(name)) {
          dirtyBuilds.delete(name);
          failedSources.delete(name);
          continue;
        }
        if (!/\.(tsx|mmd)$/.test(name)) continue;
        const entry = next.get(name)!;
        next.set(name, { ...entry, hash: undefined, version: `${entry.stamp}-${revision + 1}` });
      }
      for (const [name, entry] of next) {
        const built = knownBuilds.get(name);
        if (built) Object.assign(entry, { hash: built.hash, version: built.hash });
      }
      const dirty = new Set(observedPaths);
      for (const [name, dependencies] of legacyDependencies) {
        if (!next.has(name)) {
          legacyDependencies.delete(name);
          continue;
        }
        if (dependencies.some(dependency => dirty.has(dependency))) {
          for (const theme of ['light', 'dark']) svgCache.delete(`${name}\0${theme}`);
          next.set(name, { ...next.get(name)!, version: `${next.get(name)!.stamp}-${revision + 1}` });
          changed.push(name);
        }
      }
      if (activeProject!.arch !== project.arch) watchArch(project, base);
      if (kitChanged) watchKit(project, base);
      activeProject = project;
      files = next;
      tokenSource = nextTokenSource;
      codePaths = nextCode;
      if (structural) motion.invalidate();
      sources = nextSources;
      groups = nextGroups;
      revision++;
      emit({ revision, changed });
    } finally {
      refreshing = false;
      if (refreshAgain && !closing) {
        refreshAgain = false;
        await refresh();
      }
    }
  }
  const sceneProvider = () =>
    activeProject?.design === root || activeProject?.root === root ? activeProject?.sceneProvider : undefined;
  const baseManifest = (): Manifest => ({
    directory: root ?? null,
    projectRoot: activeProject?.root ?? null,
    sourcePrefix: activeProject && root ? path.relative(activeProject.root, root).split(path.sep).join('/') : '',
    label: root
      ? path.basename(root) === 'design'
        ? path.basename(path.dirname(root))
        : path.basename(root)
      : 'Agent Design Gallery',
    assets: [...files.values()]
      .filter(asset => !isFeatureInternal(asset.path, sources))
      .sort((a, b) => a.path.localeCompare(b.path)),
    groups,
    ...(motion.hasOwners
      ? { motionFrames: motion.frames, motionEdges: motion.boardMotionEdges(activeProject!, root!, codePaths) }
      : {}),
    revision,
    recent: state.recent,
    theme: state.theme,
    sidebar: state.sidebar ?? true,
    inspector: false,
    tokenSource,
  });
  const preferenceKey = (scope: string | undefined, base: string | null) =>
    base
      ? JSON.stringify([root, scope ?? 'all', 'base', base])
      : !scope || scope === 'all'
        ? root!
        : JSON.stringify([root, scope]);
  function applyFixtureManifest(data: Manifest, name: string | number | null) {
    if (!fixtures || !name) return data;
    if (Number.isFinite(fixtures.assetModifiedAt))
      data.assets = data.assets.map(a => ({ ...a, modifiedAt: fixtures.assetModifiedAt! }));
    const preset = fixtures.states[name];
    if (!preset) throw new Error(`Unknown fixture ${name}; choose a declared ADG fixture.`);
    return {
      ...data,
      ...(preset.empty ? { directory: null, projectRoot: null, sourcePrefix: '', assets: [], groups: [] } : {}),
      label: fixtures.label ?? 'agent-remote-control',
      recent: fixtures.recent,
      view: null,
      theme: preset.themeChoice ?? preset.theme,
      sidebar: preset.sidebar,
      inspector: !!preset.inspector,
      fixture: { name, ...preset },
    };
  }
  const contextFor = async (url: URL) =>
    (await viewerVersion) +
    '|' +
    (url.searchParams.get('context') ?? '') +
    (url.searchParams.has('base') ? '|base:' + url.searchParams.get('base') : '');
  async function manifest(url: URL) {
    const data = baseManifest(),
      context = await contextFor(url),
      requested = url.searchParams.get('scope');
    const catalogue = sceneCatalog(sceneProvider());
    const authored = data.assets.some(asset => asset.path.endsWith('.tsx'));
    let legacyScope;
    const oldPath = url.searchParams.get('target') ?? (requested?.startsWith('asset:') ? requested.slice(6) : null);
    const oldFrame = url.searchParams.get('target-frame') ?? url.searchParams.get('frame');
    if (oldPath && sceneProvider() && !data.assets.some(asset => asset.path === oldPath)) {
      const prefix = data.sourcePrefix ? data.sourcePrefix + '/' : '';
      const source = oldPath.startsWith(prefix) ? oldPath : prefix + oldPath;
      const matches = sceneProvider()!.legacyFrames.filter(entry => entry.source === source);
      const frame = oldFrame ?? (matches.length === 1 ? matches[0].frame : null);
      const mapped = frame && resolveLegacyFrame(activeProject!, source, frame);
      if (mapped) {
        data.legacyTarget = { asset: scenePath(mapped), frame: mapped };
        legacyScope = 'asset:' + scenePath(mapped);
      } else if (matches.length)
        throw new Error('This source now uses real scenes. Choose an exact legacy frame or open the Scenes board.');
    }
    const fixtureScope = fixtures?.states[url.searchParams.get('fixture')!]?.scope;
    // Existing scene and chapter links still resolve, including historical comment targets.
    const captureScope =
      legacyScope ||
      requested === 'layer:scenes' ||
      catalogue.assets.some(asset => asset.path === oldPath) ||
      catalogue.groups.some(
        group => 'group:' + group.title === requested && !data.groups.some(item => item.title === group.title),
      );
    if (!authored || captureScope) {
      data.assets.push(...catalogue.assets);
      data.groups = [...data.groups, ...catalogue.groups];
    }
    const desired = legacyScope ?? fixtureScope ?? requested ?? 'all';
    if (data.tokenSource) {
      try {
        const css = await readFile(path.join(data.directory!, tokenFile), 'utf8');
        const { light, dark } = parseTokens(css);
        const declarations = (values: ReadonlyMap<string, string>) =>
          [...values].map(([name, value]) => `${name}:${value};`).join('\n');
        data.boardCss = `#board-chrome{${declarations(light)}}
:where([data-theme="dark"]) #board-chrome, #board-chrome[data-theme="dark"]{${declarations(dark)}}`;
        if (desired === 'tokens' || desired === 'all') {
          data.tokens = [...light].map(([name, value]) => [name, value, dark.get(name) ?? null]);
          let patterns, inventory;
          if (desired === 'tokens')
            try {
              const config = { ...activeProject!, design: data.directory! };
              patterns = loadMotionPatterns(config, { light, dark });
              inventory = scanMotion(config, patterns, undefined, { mappedOnly: true });
              data.motionPatternCount = [...patterns.patterns.values()].filter(
                pattern => !(pattern as { extends?: string }).extends,
              ).length;
            } catch (error) {
              patterns = null;
              data.motionPatternError = (error as Error).message;
              diagnostic(error);
            }
          const prefix = data.sourcePrefix;
          data.tokenBoard = tokenBoard(data.tokenSource, css, {
            projectName: data.label,
            patterns,
            inventory,
            prefix,
            patternError: data.motionPatternError,
            patternSource: prefix ? prefix + '/' + motionPatternFile : motionPatternFile,
          });
        }
      } catch (error) {
        data.tokenError = (error as NodeJS.ErrnoException).code
          ? `Cannot read ${data.tokenSource}.`
          : (error as Error).message;
        diagnostic(new CliError('TOKENS_INVALID', (error as Error).message, { cause: error }));
      }
    }
    if (desired === 'tokens' && data.tokenSource) {
      const { layers } = resolveScope(data, sources, 'all');
      const result = { ...data, scope: 'tokens', layers, assets: [] };
      return applyFixtureManifest(result, url.searchParams.get('fixture'));
    }
    let scoped = resolveScope(data, sources, desired === 'tokens' ? 'default' : desired);
    if (data.motionEdges?.length) {
      data.playableLayers = playableLayers(data.assets, data.motionEdges, data.sourcePrefix);
      if (
        desired === 'default' &&
        !fixtureScope &&
        !url.searchParams.has('strict') &&
        url.searchParams.get('view') === 'playable' &&
        data.playableLayers.length &&
        !data.playableLayers.some((name: string) => scoped.scope === 'layer:' + name)
      ) {
        const scope = data.playableLayers.length === 1 ? 'layer:' + data.playableLayers[0] : 'all';
        scoped = resolveScope(data, sources, scope);
      }
    }
    if (url.searchParams.has('strict') && desired !== scoped.scope) throw Error('Design link target does not exist.');
    Object.assign(data, scoped);
    let base: OverlayBase | undefined;
    if (url.searchParams.has('base') && data.assets.some(asset => asset.path.endsWith('.mmd'))) {
      const overlay = await (
        await import('./toolkit/arch-git.ts')
      ).resolveBase(activeProject!, url.searchParams.get('base'));
      base = overlay;
      data.base = { rev: overlay.rev, sha: overlay.sha };
      const cached = new Map(
        (await (await overlayStore(overlay)).metadata()).map(built => [built.path, built] as const),
      );
      data.assets = data.assets.map(asset =>
        asset.path.endsWith('.mmd')
          ? {
              ...asset,
              hash: cached.get(asset.path)?.hash,
              version: cached.get(asset.path)?.hash ?? `${asset.stamp}-${overlay.sha}-${overlay.rev}`,
            }
          : { ...asset },
      );
    }
    const key = preferenceKey(data.scope, url.searchParams.get('base'));
    data.view = state.views[key] ?? null;
    data.selection = state.selections[key] ?? null;
    if (requested) {
      const rebuild = data.assets.filter(
        asset => dirtyBuilds.has(asset.path) && !(base && asset.path.endsWith('.mmd')),
      );
      let index = 0;
      await Promise.all(
        Array.from({ length: Math.min(2, rebuild.length) }, async () => {
          while (index < rebuild.length) {
            const asset = rebuild[index++];
            try {
              const built = await sourceBuild(asset.path);
              Object.assign(asset, { hash: built.hash, version: built.hash });
            } catch (error) {
              if ((error as Error).name === 'AbortError') throw error;
              dirtyBuilds.delete(asset.path);
            }
          }
        }),
      );
    }
    data.sourceImports = Object.fromEntries([...knownBuilds].map(([name, built]) => [name, built.imports]));
    const frameOnly = data.scope!.startsWith('asset:') && url.searchParams.has('frame');
    if (viewerCache && !frameOnly) {
      const mode = url.searchParams.get('metadata');
      const requestedTheme =
        url.searchParams.get('initial') === '1' && ['light', 'dark'].includes(state.theme)
          ? state.theme
          : url.searchParams.get('theme') === 'light'
            ? 'light'
            : 'dark';
      const includeLayout =
        mode === 'layout' &&
        data.view &&
        data.assets.every(asset => asset.hash && viewerCache!.hasLayout(asset.hash, requestedTheme, context));
      data.metadataTheme = requestedTheme;
      data.assets = await Promise.all(
        data.assets.map(async asset => {
          if (!asset.hash) return { ...asset };
          const metadata: Record<string, unknown> = {},
            metadataRefs: Record<string, boolean> = {},
            previewIds: Record<string, string[]> = {};
          let layout;
          for (const theme of ['light', 'dark']) {
            const reference = viewerCache!.reference(asset.hash, theme, context);
            if (reference) {
              metadataRefs[theme] = true;
              previewIds[theme] = reference.previewIds;
            }
            if (theme === requestedTheme && reference) {
              if (includeLayout) layout = await viewerCache!.layout(asset.hash, theme, context);
              if (mode === '1') metadata[theme] = (await viewerCache!.get(asset.hash, theme, context))?.metadata;
            }
          }
          return { ...asset, metadata, metadataRefs, previewIds, layout };
        }),
      );
    }
    data.features = { compactSources: 1, persistedMetadata: 1, incrementalHashes: 1 };
    return applyFixtureManifest(data, url.searchParams.get('fixture'));
  }
  async function sourceBuild(name: string) {
    const endBuild = perfSpan('build', name);
    let built;
    try {
      built = await buildStore!.get(name);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        failedSources.add(name);
        diagnostic(error, name);
      }
      throw error;
    } finally {
      endBuild?.();
    }
    knownBuilds.set(name, describe(built));
    dirtyBuilds.delete(name);
    failedSources.delete(name);
    frameCounts.set(name, built.frames.length);
    if (files.has(name)) Object.assign(files.get(name)!, { hash: built.hash, version: built.hash });
    return built;
  }
  async function svg(
    name: string,
    theme: string,
    chain: string[] = [],
    onlyFrame: string | null = null,
    base: OverlayBase | null = null,
  ): Promise<SvgData> {
    if (chain.includes(name)) throw new Error(`Circular SVG reference: ${name}`);
    const asset = files.get(name);
    if (!asset) throw new Error(`Unknown SVG: ${name}`);
    const key = `${name}\0${theme}`,
      cached = svgCache.get(key);
    if (cached?.version === asset.version) return cached;
    if (/\.(tsx|mmd)$/.test(name)) {
      const built = base && name.endsWith('.mmd') ? await overlayBuild(name, base) : await sourceBuild(name);
      const frames = onlyFrame ? built.frames.filter(frame => frame.name === onlyFrame) : built.frames;
      if (!frames.length && onlyFrame)
        throw new CliError('FRAME_NOT_FOUND', `Frame ${onlyFrame} does not exist in ${name}.`);
      const projectSource = activeProject
        ? path.relative(activeProject.root, path.join(root!, name)).split(path.sep).join('/')
        : name;
      return {
        version: built.hash,
        imports: built.imports,
        dependencies: built.dependencies,
        body: JSON.stringify({
          format: 'tsx',
          hash: built.hash,
          projectSource,
          css: built.css,
          imports: built.imports,
          component: !onlyFrame && name.endsWith('.tsx') && !name.startsWith('surfaces/'),
          frames,
        }),
      };
    }
    let content = await readFile(path.join(root!, name), 'utf8');
    content = content.replace(
      /<svg\b([^>]*)>/,
      (_, attrs) => `<svg${attrs.replace(/\sdata-theme\s*=\s*(['"]).*?\1/g, '')} data-theme="${theme}">`,
    );
    const dependencies = [name];
    const matches = [...content.matchAll(/\b(?:xlink:)?href\s*=\s*(["'])([^"']+)\1/g)];
    for (const match of matches) {
      const target = match[2];
      if (/^(?:#|data:|https?:|\/)/.test(target)) continue;
      const [relative, fragment] = target.split('#');
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(name), decodeURIComponent(relative)));
      if (dependency.startsWith('../')) throw new Error(`SVG reference leaves design directory: ${target}`);
      let data, type;
      if (/\.svg$/i.test(dependency)) {
        const nested = await svg(dependency, theme, [...chain, name]);
        data = nested.body;
        type = 'image/svg+xml';
        dependencies.push(...nested.dependencies);
      } else {
        const resolved = await realpath(path.join(root!, dependency));
        if (!resolved.startsWith(root + path.sep)) throw new Error('Asset reference leaves design directory.');
        data = await readFile(resolved);
        dependencies.push(dependency);
        type = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
        }[path.extname(dependency).toLowerCase() as '.png' | '.jpg' | '.jpeg' | '.webp'];
        if (!type) continue;
      }
      content = content.replace(
        match[0],
        `href="data:${type};base64,${Buffer.from(data).toString('base64')}${fragment ? '#' + fragment : ''}"`,
      );
    }
    const entry = {
      version: asset.version,
      body: Buffer.from(content),
      dependencies: [...new Set(dependencies)],
    };
    legacyDependencies.set(name, entry.dependencies);
    svgCache.delete(key);
    svgCache.set(key, entry);
    let bytes = [...svgCache.values()].reduce((n, item) => n + item.body.length, 0);
    while (svgCache.size > 128 || bytes > 32 * 1024 * 1024) {
      const first = svgCache.keys().next().value;
      bytes -= svgCache.get(first!)!.body.length;
      svgCache.delete(first!);
    }
    return entry;
  }
  function body(request: IncomingMessage, limit: number, raw: true, compressed?: boolean): Promise<string>;
  function body<T>(request: IncomingMessage, limit?: number, raw?: false, compressed?: boolean): Promise<T>;
  async function body(request: IncomingMessage, limit = 16384, raw = false, compressed = false): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) throw Error('Request too large.');
      chunks.push(chunk);
    }
    let bytes: Buffer = Buffer.concat(chunks);
    if (compressed && request.headers['content-encoding'] === 'gzip')
      bytes = await decompress(bytes, { maxOutputLength: limit });
    const text = bytes.toString('utf8');
    return raw ? text : JSON.parse(text || '{}');
  }
  const server = createServer(async (request, response) => {
    try {
      const host = request.headers.host;
      const url = new URL(request.url!, 'http://localhost');
      const file = ['GET', 'HEAD'].includes(request.method!) && viewerFile(url.pathname);
      if (file) return await shell(request, response, file, request.headers['x-adg-viewer-base'] as string | undefined);
      if (!directLocal(request)) return json(response, 401, { error: 'Unauthorized' });
      if (request.method === 'GET' && isRecentRoute(url.pathname)) return await recent.handle(url, response);
      if (request.method === 'GET' && (url.pathname === '/api/motion-code' || url.pathname === '/api/play'))
        return await motion.handle(url, response);
      if (url.pathname === '/api/comments') {
        if (request.method !== 'GET' && request.method !== 'POST')
          return json(response, 405, { error: 'Use GET or POST.' });
        if (
          request.method === 'POST' &&
          request.headers.origin &&
          ![`http://${host}`, `https://${host}`].includes(request.headers.origin)
        )
          return json(response, 403, { error: 'Cross-origin request refused.' });
        if (!activeProject) return json(response, 404, { error: 'No project is open.' });
        const { root: projectRoot } = activeProject;
        if (request.method === 'GET') {
          if (url.searchParams.has('id'))
            return json(
              response,
              200,
              await readComment(projectRoot, commentStateDirectory, url.searchParams.get('id')),
            );
          const [result, revision] = await Promise.all([
            listComments(projectRoot, commentStateDirectory, { status: url.searchParams.get('status') ?? 'all' }),
            commentRevision(projectRoot),
          ]);
          return json(response, 200, { ...result, revision });
        }
        const input = await body<Parameters<typeof changeComment>[2]>(request, 256 * 1024);
        return json(response, 200, await changeComment(projectRoot, commentStateDirectory, input, { viewer: true }));
      }
      if (url.pathname === '/api/cache-stats' && request.method === 'GET')
        return json(response, 200, {
          process: process.memoryUsage(),
          builds: buildStore?.stats(),
          viewer: viewerCache?.stats(),
        });
      if (url.pathname === '/api/health' && request.method === 'GET')
        return json(response, 200, { id: instanceId, capabilities: { keyAuth: 1 } });
      if (request.method === 'POST') {
        if (
          request.headers.origin &&
          request.headers.origin !== `http://${host}` &&
          request.headers.origin !== `https://${host}`
        ) {
          response.writeHead(403);
          response.end('Cross-origin request refused.');
          return;
        }
        const cacheRoute = url.pathname.match(/^\/(metadata|preview)\/([a-f0-9]{64})$/);
        if (cacheRoute) {
          const [, kind, hash] = cacheRoute,
            theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light',
            context = await contextFor(url);
          if (![...knownBuilds.values()].some(built => built.hash === hash) && !overlayHashes.has(hash))
            return json(response, 409, { error: 'Source changed; reload its metadata.' });
          if (kind === 'metadata') {
            const data = await body<{
                metadata?: Parameters<Awaited<ReturnType<typeof createViewerCache>>['save']>[3] & {
                  full: { width: number; height: number };
                };
              }>(request, 32 * 1024 * 1024, false, true),
              metadata = data.metadata;
            if (
              !metadata ||
              !Array.isArray(metadata.parts) ||
              !metadata.full ||
              !Number.isFinite(metadata.full.width) ||
              !Number.isFinite(metadata.full.height)
            )
              throw Error('Invalid measured source metadata.');
            await viewerCache!.save(hash, theme, context, metadata);
          } else {
            const source = await body(request, 32 * 1024 * 1024, true, true),
              crop = url.searchParams.get('crop') ?? 'overview';
            if (!/^\s*<svg\b/.test(source)) throw Error('Expected an SVG preview.');
            await viewerCache!.savePreview(hash, theme, context, crop, source);
          }
          return json(response, 200, { ok: true });
        }
        const data = await body<{
          sidebar?: boolean;
          scope?: string;
          theme?: string;
          view?: { x: number; y: number; scale: number };
          selection?: { path: string | null; form?: unknown; group?: unknown; element?: unknown };
        }>(request);
        if (url.pathname === '/preferences') {
          if (typeof data.sidebar === 'boolean') state.sidebar = data.sidebar;
          const key = preferenceKey(data.scope, url.searchParams.get('base'));
          if (['system', 'light', 'dark'].includes(data.theme!)) state.theme = data.theme!;
          if (
            root &&
            data.view &&
            ['x', 'y', 'scale'].every(k => Number.isFinite(data.view![k as 'x' | 'y' | 'scale'])) &&
            data.view.scale > 0
          )
            state.views[key] = data.view;
          if (
            root &&
            data.selection &&
            (data.selection.path === null ||
              files.has(data.selection.path) ||
              sceneProvider()?.scenes.some(scene => scenePath(scene.id) === data.selection!.path))
          ) {
            state.selections[key] = {
              path: data.selection.path,
              form: typeof data.selection.form === 'string' ? data.selection.form : null,
              group: typeof data.selection.group === 'string' ? data.selection.group : null,
              element: data.selection.element ?? null,
            };
          }
          await persist();
        } else {
          response.writeHead(404);
          response.end();
          return;
        }
        return json(response, 200, { ok: true });
      }
      if (!['GET', 'HEAD'].includes(request.method!)) {
        response.writeHead(405);
        response.end();
        return;
      }
      if (url.pathname === '/explore' || url.pathname === '/explore-index') {
        const version = revision;
        const current = () => {
          if (closing || version !== revision)
            throw Object.assign(Error('Gallery changed; retry after refresh.'), { name: 'AbortError' });
        };
        const config = root ? await readExplore(root, sceneProvider()) : null;
        current();
        if (!config || !activeProject || !root) return json(response, 200, null);
        if (url.pathname === '/explore' && url.searchParams.has('covers'))
          return json(response, 200, {
            title: config.title,
            entries: config.entries.map(({ title, description, cover, aliases }) => ({
              title,
              description,
              cover,
              aliases,
            })),
            revision,
          });
        if (exploration?.revision !== version) {
          const names = [...files.keys()]
            .filter(name => name.endsWith('.tsx') && !isFeatureInternal(name, sources))
            .sort(lexical);
          const index = exploreIndex(
            { ...activeProject, design: root },
            names,
            name => {
              current();
              return sourceBuild(name);
            },
            config,
            groups,
          );
          exploration = { revision, index };
          index.catch(() => {
            if (exploration?.index === index) exploration = undefined;
          });
        }
        const { gallery, ...index } = await exploration.index;
        current();
        if (url.pathname === '/explore') return json(response, 200, { ...gallery, revision });
        return json(response, 200, {
          ...index,
          gallery: url.searchParams.has('gallery') ? gallery : undefined,
          revision,
        });
      }
      if (url.pathname === '/events') {
        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
        });
        response.write(`data: ${JSON.stringify({ revision })}\n\n`);
        clients.add(response);
        response.on('close', () => clients.delete(response));
        return;
      }
      const metadataRoute = url.pathname.match(/^\/metadata\/([a-f0-9]{64})$/);
      if (metadataRoute) {
        const saved = await viewerCache?.readMetadata(
          metadataRoute[1],
          url.searchParams.get('theme') === 'dark' ? 'dark' : 'light',
          await contextFor(url),
        );
        if (!saved) return json(response, 404, { error: 'Source metadata is not cached.' });
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(`{"metadata":${saved.text},"previewIds":${JSON.stringify(saved.previewIds)}}`);
        return;
      }
      const previewRoute = url.pathname.match(/^\/preview\/([a-f0-9]{64})$/);
      if (previewRoute) {
        const content = await viewerCache?.preview(
          previewRoute[1],
          url.searchParams.get('theme') === 'dark' ? 'dark' : 'light',
          await contextFor(url),
          url.searchParams.get('crop') ?? 'overview',
        );
        if (!content) {
          response.writeHead(404);
          response.end('Preview is not cached.');
          return;
        }
        response.writeHead(200, {
          'Content-Type': 'image/svg+xml',
          'Cache-Control': 'private, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(request.method === 'HEAD' ? undefined : content);
        return;
      }
      let content, type, etag;
      const sceneRoute = /^\/scene-preview\/([a-z0-9][a-z0-9._-]{0,95})$/.exec(url.pathname);
      if (sceneRoute && request.method === 'GET') {
        if (request.headers['sec-fetch-site'] === 'cross-site')
          return json(response, 403, { error: 'Cross-site scene capture refused.' });
        const provider = sceneProvider();
        const scene = provider?.scenes.find(entry => entry.id === sceneRoute[1]);
        if (!scene) return json(response, 404, { error: 'Scene not found.' });
        const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
        if (closing) return json(response, 409, { error: 'The viewer is closing.' });
        const pending = (sceneWorker ??= openWorkingScene(activeProject!));
        const worker = await pending.catch(error => {
          if (sceneWorker === pending) sceneWorker = undefined;
          throw error;
        });
        const png = await worker.capture(scene, theme);
        if (response.destroyed) return;
        response.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(png);
        return;
      }
      if (url.pathname === '/manifest') {
        content = JSON.stringify(await manifest(url));
        type = 'application/json';
      } else if (url.pathname === '/relationships') {
        const assets = await Promise.all(
          [...files.keys()]
            .filter(name => /\.(tsx|mmd)$/.test(name))
            .map(async name => ({ path: name, imports: (await sourceBuild(name)).imports })),
        );
        content = JSON.stringify(sourceRelationships(assets));
        type = 'application/json';
      } else if (url.pathname.startsWith('/asset/')) {
        const name = decodeURIComponent(url.pathname.slice(7));
        if (!files.has(name) || isFeatureInternal(name, sources)) {
          response.writeHead(404);
          response.end('Unknown SVG.');
          return;
        }
        const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
        const base =
          name.endsWith('.mmd') && url.searchParams.has('base')
            ? await (await import('./toolkit/arch-git.ts')).resolveBase(activeProject!, url.searchParams.get('base'))
            : null;
        const onlyFrame = url.searchParams.get('frame');
        const variant = onlyFrame ? `-${digest(onlyFrame)}` : '';
        etag = `"${files.get(name)!.version}-${theme}${variant}"`;
        if (!base && request.headers['if-none-match'] === etag) {
          response.writeHead(304);
          response.end();
          return;
        }
        const rendered = await svg(name, theme, [], onlyFrame, base);
        content = rendered.body;
        etag = `"${rendered.version}-${theme}${variant}"`;
        type = /\.(tsx|mmd)$/.test(name) ? 'application/json' : 'image/svg+xml';
      } else {
        response.writeHead(404);
        response.end('Not found.');
        return;
      }
      response.writeHead(200, {
        'Content-Type': `${type}; charset=utf-8`,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        ...(etag ? { ETag: etag } : {}),
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (response.destroyed) return;
      const status =
        { COMMENT_NOT_FOUND: 404, COMMENT_FORBIDDEN: 403 }[
          (error as NodeJS.ErrnoException).code as 'COMMENT_NOT_FOUND' | 'COMMENT_FORBIDDEN'
        ] ?? ((error as Error).name === 'AbortError' ? 409 : 400);
      return json(response, status, { error: (error as Error).message });
    }
  });
  let closePromise: Promise<void> | undefined;
  const close = () =>
    (closePromise ??= (async () => {
      closing = true;
      await recent.close();
      clearTimeout(refreshTimer);
      clearInterval(commentTimer);
      let primary;
      for (const step of [
        async () => {
          watcher?.close();
        },
        closeScenes,
        async () => {
          archWatcher?.close();
        },
        async () => {
          for (const entry of kitWatchers) entry.close();
          kitWatchers = [];
        },
        async () => {
          for (const client of clients) client.end();
          const disconnected = server.listening ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
          server.closeAllConnections();
          await disconnected;
        },
        async () => {
          await writes;
        },
        async () => {
          await buildStore?.close();
        },
        closeOverlays,
        async () => {
          await viewerCache?.close();
        },
      ]) {
        try {
          await cleanup(step, primary);
        } catch (error) {
          primary = error;
        }
      }
      if (primary) throw primary;
    })());
  try {
    if (directory) await openDirectory(directory);
    await new Promise<void>((resolve, reject) => {
      const startupError = (error: Error) => {
        server.off('listening', listening);
        reject(error);
      };
      const listening = () => {
        server.off('error', startupError);
        server.on('error', error => {
          if (!closing) onFatal?.(asCliError(error));
        });
        resolve();
      };
      server.once('error', startupError);
      server.listen(port, '127.0.0.1', listening);
    });
  } catch (cause) {
    const primary = asCliError(cause);
    await cleanup(close, primary);
    throw primary;
  }
  endStartup?.();
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The viewer did not bind a TCP port.');
  return {
    id: instanceId,
    directory: root,
    stateDirectory: path.resolve(stateDirectory),
    url: `http://127.0.0.1:${address.port}/`,
    port: address.port,
    close,
    cacheStats: () => ({ builds: buildStore?.stats(), viewer: viewerCache?.stats() }),
    stats: () => {
      const entries = [...files.keys()].filter(name => /\.(tsx|mmd)$/.test(name) && !isFeatureInternal(name, sources));
      const sceneCount = entries.some(file => file.endsWith('.tsx')) ? 0 : (sceneProvider()?.scenes.length ?? 0);
      return {
        sourceCount: entries.length + sceneCount,
        frameCount: entries.every(name => frameCounts.has(name))
          ? entries.reduce((n, name) => n + frameCounts.get(name)!, sceneCount)
          : null,
      };
    },
  };
}
