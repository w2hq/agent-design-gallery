import type { FrameProps } from './runtime.ts';
import type { ProjectConfig } from './config.ts';
import type { Theme } from './theme.ts';
import { moduleURL } from '../module-url.ts';
import { readFile, realpath, readdir, readlink } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { listSources, archFiles, sourceDirectories, relative, loadTokens } from './project.ts';
import { tokenLocations } from './tokens.ts';
import { CliError } from '../cli-output.ts';
import { createContentBuildStore, BuildPool } from './build-store.ts';
import { buildEnvironmentFiles, buildEnvironmentRoot } from './build-inputs.ts';
import { getKitAdapter } from './kit/index.ts';
import { configInputFiles, inputBytes, trackedHash } from './input-generation.ts';
import { canonicalBytes } from './impact-proof.ts';
import { sourceFacts } from './source-facts.ts';
import { sidecar } from './arch.ts';
import { loadImplementationMap, validateImplementationMap } from './implementation-map.ts';
import { createIndexStore, indexDigest } from './index-store.ts';
import { defaultStateDirectory } from '../state-directory.ts';
import { entryTokenReachability } from './token-reachability.ts';
import { identityVersion } from './frame-identity.ts';
import { inspectVersion } from './inspect-styles.ts';
import { frameDocument } from './frame-document.ts';
import { kitWatchDirectories } from './kit/config.ts';
export { sourceFacts } from './source-facts.ts';

const { sourceRelationships } = (await import('../../public/relationships.js' as string)) as {
  sourceRelationships: (
    assets: { path: string; imports: string[] }[],
  ) => Record<string, { uses: string[]; usedBy: string[] }>;
};

const lexical = (a: string, b: string) => (a < b ? -1 : Number(a > b));

const collectorIdentity = indexDigest(
  Buffer.concat(
    await Promise.all(
      [
        './project-index',
        './source-facts',
        './implementation-map',
        './owner-locators',
        './owner-observation',
        './frame-observation',
        './frame-facets',
        './frame-primitives',
        './frame-identity',
        './inspect-styles',
        './owner-colors',
        './tokens',
        './token-reachability',
        './arch',
        './kit/config',
      ].map(name => readFile(moduleURL(name, import.meta.url))),
    ),
  ),
);

interface ProjectIndexOptions {
  stateDirectory?: string;
  persist?: boolean;
  fresh?: boolean;
  persistBuilds?: boolean;
  frameOrigins?: boolean;
  artifactDirectory?: string;
  environmentRoot?: string;
}
export interface IndexedFrameMetadata extends Omit<FrameProps, 'children' | 'variants'> {
  localVariant?: boolean;
  preset?: string;
  html: string;
  frame?: boolean;
  kitResources?: string;
  declaration?: { source: string; line: number; column: number };
  owners?: ReturnType<typeof import('./source-facts.ts').frameOwners>;
}
export interface IndexedFrame extends IndexedFrameMetadata {
  document: (theme: Theme) => string;
}
type SourceFacts = ReturnType<typeof sourceFacts<IndexedFrameMetadata>>;
type TokenDependency = {
  frame: string;
  themes: ({ theme: string } & ReturnType<ReturnType<ReturnType<typeof entryTokenReachability>>>)[];
};
export type IndexedFacts = SourceFacts & { tokenDependencies?: TokenDependency[] };
export interface IndexedBuild {
  frames: IndexedFrame[];
  css: string;
  tokenCss: string;
  cssWithoutTokens: string;
  cssBeforeTokens: string;
  cssAfterTokens: string;
  imports: string[];
  dependencies: string[];
  dependencyHashes: Record<string, string>;
  parts: string[];
  facts?: SourceFacts;
  proofInputs?: (TokenDependency & { reasons: string[] })[];
  inputHash?: string;
  proofHash?: string;
  observationDynamic?: boolean;
  impactDynamic?: boolean;
}
type CachedIndexedBuild = Omit<IndexedBuild, 'frames'> & {
  frames: (IndexedFrameMetadata & Partial<Pick<IndexedFrame, 'document'>>)[];
};
type SourceFactsInput = Pick<IndexedBuild, 'imports' | 'dependencies' | 'parts'> & { frames: IndexedFrameMetadata[] };
type MappingSelection = Omit<Parameters<typeof validateImplementationMap>[2], 'sources' | 'getBuild'> & {
  map?: Awaited<ReturnType<typeof loadImplementationMap>>;
};
interface ObservationOptions {
  facets?: string[];
  policy?: unknown;
}
interface SavedObservation<Value> {
  facets: string[];
  value: Value;
}

export function discoverProject(config: ProjectConfig) {
  const tsx = listSources(config.design, sourceDirectories(config)).map(file => relative(config, file));
  return { tsx, architecture: archFiles(config.arch).map(file => relative(config, file)) };
}

export function tokenFacts(config: Pick<ProjectConfig, 'design' | 'root'>) {
  const { light, dark } = loadTokens(config);
  const locations = tokenLocations(readFileSync(path.join(config.design, 'tokens.css'), 'utf8'));
  return [...light].map(([name, value]) => ({
    name,
    source: relative(config, path.join(config.design, 'tokens.css')),
    values: [
      { theme: 'light', declaration: value, inherited: false },
      { theme: 'dark', declaration: dark.get(name) ?? value, inherited: !dark.has(name) },
    ].map(item => ({
      ...item,
      line: (item.theme === 'dark' && !item.inherited ? locations.dark : locations.light).get(name),
      references: [...item.declaration.matchAll(/var\(\s*(--[\w-]+)/g)].map(match => match[1]),
    })),
  }));
}

async function resolutionFiles(config: ProjectConfig, artifactDirectory?: string) {
  const files = new Set<string>();
  const seen = new Set<string>();
  async function visit(directory: string) {
    if (seen.has(directory)) return;
    seen.add(directory);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (['.git', '.adg', 'node_modules'].includes(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (file === config.output) continue;
      if (entry.isDirectory()) await visit(file);
      else if (!(
        artifactDirectory &&
        !path.relative(artifactDirectory, file).startsWith('..') &&
        !path.isAbsolute(path.relative(artifactDirectory, file)) &&
        /\.(?:png|json)$/.test(file)
      )) {
        const name = path.relative(config.design, file).split(path.sep).join('/');
        files.add(
          entry.isSymbolicLink()
            ? JSON.stringify([
                name,
                await readlink(file),
                await realpath(file).then(
                  target => path.relative(config.design, target),
                  () => null,
                ),
              ])
            : name,
        );
      }
    }
  }
  try {
    await visit(config.design);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  for (const dir of kitWatchDirectories(config)) {
    try {
      await visit(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return [...files].sort(lexical);
}

export async function openProjectIndex(
  config: ProjectConfig,
  {
    stateDirectory = defaultStateDirectory,
    persist = true,
    fresh = false,
    persistBuilds = persist,
    frameOrigins = false,
    artifactDirectory,
    environmentRoot,
  }: ProjectIndexOptions = {},
) {
  const inventory = discoverProject(config),
    root = await realpath(config.root),
    buildPromises = new Map<string, Promise<CachedIndexedBuild>>();
  const sources = new Set(inventory.tsx);
  const directory = path.join(stateDirectory, 'cache', indexDigest(root), 'index-v1');
  const shards = await createIndexStore({ directory, persist });
  const buildDirectory = path.join(stateDirectory, 'cache', 'content-build-v1');
  let storePromise: ReturnType<typeof createContentBuildStore> | undefined,
    closed = false;
  let freshPool: BuildPool | undefined,
    context: ReturnType<typeof canonicalBytes> | undefined,
    resolution: string[] | undefined;
  const materializations = new Map<string, Promise<IndexedBuild>>(),
    readHashes = new Map<string, ReturnType<typeof hashFile>>();
  const physicalDesign = inventory.tsx.length ? await realpath(config.design) : config.design;
  const workerConfig = {
    root,
    design: physicalDesign,
    output: config.output,
    sources: config.sources,
    ...(config.kit ? { kit: config.kit } : {}),
    vendorStateDirectory: stateDirectory,
    environmentRoot: environmentRoot ?? buildEnvironmentRoot(root),
    allowLegacy: false,
    frameOrigins,
    proofInputs: true,
  };
  const observedInputs = new Map<string, string>(),
    requestedSources = new Set<string>();
  const assertOpen = () => {
    if (closed) throw Error('Project index is closed.');
  };
  const designName = (source: string) =>
    path.relative(config.design, path.join(config.root, source)).split(path.sep).join('/');
  const hashFile = async (file: string) => trackedHash(await inputBytes(file));
  async function buildContext() {
    const environment = buildEnvironmentFiles(root, workerConfig.environmentRoot);
    const resolverFiles = resolution!
      .filter((name: string) => /(?:^|\/)(?:package\.json|[jt]sconfig[^/]*\.json)$/.test(name))
      .map((name: string) => path.resolve(physicalDesign, name));
    const inputs = [...new Set([...environment, ...resolverFiles, ...(await configInputFiles(config))])].sort(lexical);
    const files = await Promise.all(inputs.map(async file => [path.relative(root, file), await hashFile(file)]));
    const adapter = getKitAdapter(config);
    const installed = adapter?.vendorEnvironment(
      { ...config } as Parameters<NonNullable<typeof adapter>['vendorEnvironment']>[0],
      root,
      physicalDesign,
      workerConfig.environmentRoot,
    );
    return {
      installed,
      identity: canonicalBytes({
        design: path.relative(root, physicalDesign),
        sources: config.sources,
        check: config.check,
        kit: config.kit,
        diff: config.diff,
        frameOrigins,
        files,
        installed,
        runtime: [
          process.version,
          process.platform,
          process.arch,
          Intl.DateTimeFormat().resolvedOptions().locale,
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        ],
      }),
    };
  }
  async function hashesFor(dependencies: string[]) {
    return Object.fromEntries(
      await Promise.all(
        dependencies.map((name: string) => {
          if (!readHashes.has(name)) readHashes.set(name, hashFile(path.resolve(physicalDesign, name)));
          return readHashes.get(name)!.then(hash => [name, hash]);
        }),
      ),
    );
  }
  if (fresh || persistBuilds) resolution = await resolutionFiles(config, artifactDirectory);
  async function getBuild(source: string): Promise<CachedIndexedBuild> {
    assertOpen();
    if (!sources.has(source)) throw Error(`Undiscovered TSX source ${source}.`);
    requestedSources.add(source);
    if (!buildPromises.has(source))
      buildPromises.set(
        source,
        (async () => {
          if (!persistBuilds) return materialize(source);
          storePromise ??= (async () => {
            const { identity, installed } = await buildContext();
            context = identity;
            return createContentBuildStore({
              config: { ...workerConfig, vendorEnvironment: installed },
              cacheDirectory: buildDirectory,
              context: [context, resolution],
              hashesFor,
            });
          })();
          const built = (await (await storePromise).get(designName(source))) as CachedIndexedBuild;
          return observeDependencies(built);
        })().finally(() => buildPromises.delete(source)),
      );
    return buildPromises.get(source)!;
  }
  function observeDependencies<Build extends { dependencyHashes: Record<string, string> }>(built: Build) {
    for (const [name, hash] of Object.entries(built.dependencyHashes)) {
      if (observedInputs.has(name) && observedInputs.get(name) !== hash)
        throw new CliError('OWNER_INDEX_CHANGED', `Design dependency changed during query: ${name}.`);
      observedInputs.set(name, hash);
    }
    return built;
  }
  function materialize(source: string) {
    assertOpen();
    if (!sources.has(source)) throw Error(`Undiscovered TSX source ${source}.`);
    if (!materializations.has(source)) {
      requestedSources.add(source);
      const load =
        persistBuilds && fresh
          ? getBuild(source)
          : (freshPool ??= new BuildPool()).run(
              { config: workerConfig, name: designName(source) },
              new AbortController().signal,
            );
      materializations.set(
        source,
        load.then(value => {
          const built = value as CachedIndexedBuild;
          observeDependencies(built);
          for (const frame of built.frames) frame.document = theme => frameDocument(frame, theme, built.css);
          return built as IndexedBuild;
        }),
      );
    }
    return materializations.get(source)!;
  }
  async function cached<Value>(
    projection: string,
    inputs: unknown,
    collect: () => Value | Promise<Value>,
  ): Promise<Value> {
    const key = JSON.stringify({ version: 1, collectorIdentity, projection, inputs });
    const hit = await shards.get(key);
    if (hit !== null) return hit as Value;
    const value = await collect();
    await shards.put(key, value);
    return value;
  }
  return {
    inventory,
    getBuild,
    materialize,
    async releaseMaterializers() {
      const pool = freshPool;
      freshPool = undefined;
      await pool?.close();
      if (storePromise) await (await storePromise).releaseWorkers();
    },
    async source(source: string, { tokens = false, fresh = false } = {}): Promise<IndexedFacts> {
      const built = fresh ? await materialize(source) : await getBuild(source);
      if (fresh && built.facts) return tokens ? { ...built.facts, tokenDependencies: built.proofInputs } : built.facts;
      if (!tokens && built.facts?.source === source) return built.facts;
      const inputs = fresh
        ? null
        : {
            source,
            build:
              built.inputHash ??
              indexDigest(
                JSON.stringify({ ...built, frames: built.frames.map(({ document: _document, ...frame }) => frame) }),
              ),
          };
      const sourceBuild: SourceFactsInput = built;
      const facts = fresh
        ? sourceFacts(config, source, sourceBuild)
        : await cached('source', inputs, () => sourceFacts(config, source, sourceBuild));
      if (!tokens) return facts;
      const collect = () => {
        const scan = entryTokenReachability(
          (built.cssBeforeTokens + built.cssAfterTokens).replace(/<\/style/gi, '<\\/style'),
          built.tokenCss,
        );
        return built.frames.map(frame => {
          const reach = scan(frameDocument(frame, 'light', ''));
          return { frame: frame.name, themes: ['light', 'dark'].map(theme => ({ theme, ...reach(theme) })) };
        });
      };
      const tokenDependencies = fresh ? collect() : await cached('token-dependencies', inputs, collect);
      return { ...facts, tokenDependencies };
    },
    tokens() {
      assertOpen();
      return tokenFacts(config);
    },
    async mappings({ selected, map: supplied, ...selection }: MappingSelection = {}) {
      assertOpen();
      const map = supplied ?? (await loadImplementationMap(config));
      return {
        map,
        ...(await validateImplementationMap(config, map, {
          sources: inventory.tsx,
          selected,
          getBuild: getBuild as (source: string) => Promise<SourceFactsInput>,
          ...selection,
        })),
      };
    },
    async observation<Value>(
      source: string,
      built: { css: string },
      frame: IndexedFrameMetadata,
      theme: Theme,
      environment: string | null,
      collect: () => Value | Promise<Value>,
      { facets = ['owner', 'identity'], policy = null }: ObservationOptions = {},
    ) {
      assertOpen();
      if (environment === null) return collect();
      const coverage = [...new Set(facets)].sort(lexical);
      const inputs = {
        source,
        document: indexDigest(frameDocument(frame, theme, built.css)),
        metadata: { width: frame.width ?? null, height: frame.height ?? null, parent: frame.parent ?? null },
        theme,
        environment,
        policy,
        identityVersion,
        inspectVersion,
      };
      const keyFor = (facets: string[]) =>
        JSON.stringify({ version: 1, collectorIdentity, projection: 'frame-observation', inputs, facets });
      const key = keyFor(coverage),
        saved = (await shards.get(key)) as SavedObservation<Value> | null;
      if (
        Array.isArray(saved?.facets) &&
        Object.hasOwn(saved, 'value') &&
        saved.facets.every((f: string) => coverage.includes(f)) &&
        coverage.every(f => saved.facets.includes(f))
      )
        return saved.value;
      const full = ['a11y', 'color', 'identity', 'layout', 'owner', 'structure', 'text', 'typography'];
      if (coverage.every(f => full.includes(f)) && coverage.length < full.length) {
        const richer = (await shards.get(keyFor(full))) as SavedObservation<Value> | null;
        if (
          Array.isArray(richer?.facets) &&
          Object.hasOwn(richer, 'value') &&
          coverage.every(f => richer.facets.includes(f))
        )
          return richer.value;
      }
      const value = await collect();
      await shards.put(key, { facets: coverage, value });
      return value;
    },
    async palette<Value>(
      tokens: readonly { name: string }[],
      theme: Theme,
      environment: string | null,
      collect: () => Value | Promise<Value>,
    ) {
      assertOpen();
      return environment === null ? collect() : cached('owner-palette', { tokens, theme, environment }, collect);
    },
    async color<Value>(input: string, environment: string | null, collect: () => Value | Promise<Value>) {
      assertOpen();
      if (environment === null) return collect();
      const key = JSON.stringify({ version: 1, collectorIdentity, projection: 'query-colors', environment });
      const entries = new Map<string, Value>(((await shards.get(key)) as [string, Value][] | null) ?? []);
      if (entries.has(input)) return entries.get(input)!;
      const value = await collect();
      entries.set(input, value);
      while (entries.size > 128) entries.delete(entries.keys().next().value!);
      await shards.put(key, [...entries]);
      return value;
    },
    async verifyInputs({ scoped = false } = {}) {
      if (!scoped) {
        if (JSON.stringify(discoverProject(config)) !== JSON.stringify(inventory))
          throw new CliError('OWNER_INDEX_CHANGED', 'Design source inventory changed during query.');
        if (
          resolution &&
          JSON.stringify(await resolutionFiles(config, artifactDirectory)) !== JSON.stringify(resolution)
        )
          throw new CliError('OWNER_INDEX_CHANGED', 'Design resolution inventory changed during query.');
        if (context && (await buildContext()).identity !== context)
          throw new CliError('OWNER_INDEX_CHANGED', 'Build environment changed during query.');
      }
      const results = await Promise.all(
        [...observedInputs].map(async ([name, hash]) => [
          name,
          hash,
          await hashFile(path.resolve(physicalDesign, name)),
        ]),
      );
      for (const [name, expected, actual] of results) {
        if (expected !== actual)
          throw new CliError('OWNER_INDEX_CHANGED', `Design dependency changed during query: ${name}.`);
      }
    },
    async architecture(source: string) {
      assertOpen();
      if (!inventory.architecture.includes(source)) throw Error(`Undiscovered architecture source ${source}.`);
      const side = source.replace(/\.mmd$/, '.md');
      let text = '';
      try {
        text = await readFile(path.join(config.root, side), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      return cached('architecture', { source, text }, () => ({ source, sidecar: side, ...sidecar(text) }));
    },
    async relationships({
      facts: supplied,
      projectPaths = false,
      sources = inventory.tsx,
    }: { facts?: ReadonlyMap<string, Pick<SourceFacts, 'imports'>>; projectPaths?: boolean; sources?: string[] } = {}) {
      const assets = await Promise.all(
        sources.map(async source => {
          const facts = supplied?.get(source) ?? (await this.source(source));
          if (projectPaths) return { path: source, imports: facts.imports };
          const designRelative = (file: string) =>
            path.relative(config.design, path.join(config.root, file)).split(path.sep).join('/');
          return { path: designRelative(source), imports: facts.imports.map(designRelative) };
        }),
      );
      assets.push(...inventory.architecture.map(source => ({ path: source, imports: [] })));
      return sourceRelationships(assets);
    },
    stats: async () => ({
      shards: shards.stats(),
      builds: storePromise ? (await storePromise).stats() : null,
      materializations: freshPool?.stats() ?? null,
      requestedSources: [...requestedSources],
    }),
    async close() {
      closed = true;
      try {
        if (storePromise) await (await storePromise).close();
      } finally {
        try {
          await freshPool?.close();
          materializations.clear();
        } finally {
          await shards.close();
        }
      }
    },
  };
}
