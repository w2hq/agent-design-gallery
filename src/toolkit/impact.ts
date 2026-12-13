import { motionFiles, readMotion, motionSummary } from './motion.ts';
import { impactedEdges } from './motion-impact.ts';
import path from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import { CliError, nextActions } from '../cli-output.ts';
import { openProjectIndex } from './project-index.ts';
import { runBrowserJobs } from './browser.ts';
import { prepareImpactInputs, configInputFiles } from './impact-inputs.ts';
import { matchDiffFrames, selectedSources, sourceFailure } from './diff-inputs.ts';
import { selectSources, relative } from './project.ts';
import { loadImplementationMap, implementationFiles } from './implementation-map.ts';
import { normalizeFileQuery, implementationScope } from './implementation-query.ts';
import { selectorMatches } from './owner-locators.ts';

import { commandFailure, cleanup } from './results.ts';
import { indexDigest } from './index-store.ts';
import { groupImpactFrames, impactFrameCount } from './impact-output.ts';
import {
  canonicalBytes,
  capturePolicy,
  entryProjection,
  equalEntryProof,
  sharedEntryProof,
  architectureProjection,
  equalProof,
} from './impact-proof.ts';
import { trackedHash, inputBytes as bytes, verifyInputGeneration } from './input-generation.ts';
import { resolveThemes } from './theme.ts';

import type { ProjectConfig } from './config.ts';
import type { IndexedBuild, IndexedFacts, IndexedFrame } from './project-index.ts';
import type { ImplementationMap, ImplementationTarget, validateImplementationMap } from './implementation-map.ts';
import type { ImpactAssessment, ImpactFrame, ImpactReason } from './impact-output.ts';
import type { Theme } from './theme.ts';
import type { MotionGraph, MotionFrameRef } from './motion.ts';
import type { ErrorContext } from '../cli-output.ts';

type ProjectIndex = Awaited<ReturnType<typeof openProjectIndex>>;
type ImpactInputs = Awaited<ReturnType<typeof prepareImpactInputs>>;
type FileInput = Awaited<ReturnType<typeof normalizeFileQuery>>;
type RevisionChange = ImpactInputs['changes'][number];
type RelationshipGraph = Awaited<ReturnType<ProjectIndex['relationships']>>;
type SourceFailure = ReturnType<typeof sourceFailure>;
type MappingFinding = Awaited<ReturnType<typeof validateImplementationMap>>['findings'][number];
type FrameFacts = { name: string; parts: { source: string; part: string }[] } & Partial<
  Omit<IndexedFrame, 'document' | 'name' | 'html'>
>;
export type ImpactRow = MotionFrameRef & {
  status: string;
  matchKind: string | null;
  matchCandidates: MotionFrameRef[];
  before: FrameFacts | null;
  after: FrameFacts | null;
};
export type ImpactQuery =
  | ImpactInputs['query']
  | Pick<FileInput['query'], 'kind' | 'input' | 'normalized' | 'pathKind' | 'line' | 'symbol'>
  | { kind: 'token'; tokens: string[] }
  | { kind: 'source'; sources: string[]; part: string | null };
export interface ImpactView {
  side: string;
  config: ProjectConfig;
  index: ProjectIndex;
  facts: Map<string, IndexedFacts>;
  built: Map<string, IndexedBuild>;
  architecture: Map<string, Parameters<typeof architectureProjection>[0]>;
  graph: RelationshipGraph;
  routes: Map<string | null, Map<string, string[]>>;
  tokens: ReturnType<ProjectIndex['tokens']>;
  map: ImplementationMap;
  configInputs: Set<string>;
  resolved: string;
  motion: MotionGraph;
  motionBindingHits: Set<string>;
  motionTokenHits?: ImpactFact[];
  tokenFile: string;
  tokenBytes: Buffer | null;
}
interface ImpactFact {
  id: string;
  kind: string;
  source: string | null;
  part: string | null;
  token: string | null;
  themes: Theme[];
  sides: string[];
  pathIndexes: number[];
}
interface ImpactSeed {
  view: ImpactView;
  fact: ImpactFact;
  pointer: string | null;
  frames: string[] | null;
}
interface SeedOptions {
  part?: string | null;
  token?: string | null;
  selectedThemes?: Theme[];
  pathIndexes?: number[];
  pointer?: string | null;
  frames?: string[] | null;
}
type NextAction = ReturnType<typeof nextActions>[number];
export interface ImpactWarning {
  code: string;
  message: string;
  next: NextAction[];
}
interface ImpactData<Frame = ImpactFrame> extends Record<string, unknown> {
  project: string;
  complete: boolean;
  query: ImpactQuery;
  before: { kind: string; sha: string } | null;
  after: { kind: string; sha: string | null };
  selection: { themes: Theme[]; explain: boolean };
  changes: (RevisionChange & { role: string })[];
  facts: ImpactFact[];
  frames: Frame[];
  failures: SourceFailure[];
  mappingFindings: (MappingFinding & { sides: string[] })[];
  unresolvedInputs: { path: string; reason: string; fallback: string }[];
  coverage: {
    inventory: string;
    mapping: string;
    expectedRows: number;
    candidateRows: number;
    directRows: number;
    transitiveRows: number;
    renderRows: number;
    provenRows: number;
    unassessedRows: number;
    proofComplete: boolean;
    tokenScan: { reachableRows: number; fullSheetRows: number; fallbackReasons: string[] };
  };
  timings: {
    prepareMs: number;
    indexMs: number;
    materializeMs: number;
    proofMs: number;
    queryMs: number;
    generationMs: number;
    totalMs: number;
  };
}
export interface ImpactSession {
  views: ImpactView[];
  rows: ImpactRow[];
  assessments: Map<string, ImpactAssessment>;
  inputs: ImpactInputs | undefined;
  data: ImpactData;
  motionIds: Set<string>;
}
interface ImpactValues extends NonNullable<Parameters<typeof prepareImpactInputs>[1]> {
  source?: string | string[];
  file?: string;
  line?: string | number;
  symbol?: string;
  token?: string | string[];
  theme?: string;
  part?: string;
  json?: boolean;
  explain?: boolean;
  transitions?: boolean;
  restrictSources?: string[];
  'state-dir'?: string;
}
interface ImpactOptions {
  log?: (message: string) => void;
  openIndex?: typeof openProjectIndex;
  prepareInputs?: typeof prepareImpactInputs;
  consume?: (session: ImpactSession) => unknown;
  tolerateSourceFailures?: boolean;
  verifyAfterConsume?: boolean;
}
const {
  relatedSources,
}: {
  relatedSources: (
    graph: RelationshipGraph,
    source: string | null,
    direction: 'usedBy',
  ) => { path: string; via: string[] }[];
} = await import('../../public/relationships.js' as string);

const slash = (name: string) => name.split(path.sep).join('/');
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const outside = (name: string) => name === '..' || name.startsWith('../') || path.isAbsolute(name);
const array = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];
const themesFor = (values: ImpactValues) => resolveThemes(values.theme);

async function sourceInput(config: ProjectConfig, input: string, inventory: string[]) {
  try {
    return relative(config, selectSources(config, [input], { write: false })[0]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'SOURCE_NOT_FOUND') throw error;
  }
  for (const candidate of [path.resolve(config.root, input), path.resolve(config.design, input)]) {
    let file, info;
    try {
      file = await realpath(candidate);
      info = await stat(file);
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code!)) continue;
      throw error;
    }
    const name = slash(path.relative(await realpath(config.root), file));
    if (outside(name) || outside(slash(path.relative(await realpath(config.design), file)))) continue;
    if (info.isFile() && !inventory.includes(name)) return name;
  }
  throw new CliError(
    'SOURCE_NOT_FOUND',
    `Unknown design source/input ${input}; choose an existing source or design dependency.`,
  );
}

function mappingBuild(facts: IndexedFacts) {
  return {
    parts: facts.parts,
    frames: facts.frames.map(frame => ({
      name: frame.name,
      owners: frame.parts.map(part => ({ source: part.source, export: part.part })),
    })),
  };
}

export async function impact(
  config: ProjectConfig,
  values: ImpactValues,
  {
    log = console.log,
    openIndex = openProjectIndex,
    prepareInputs = prepareImpactInputs,
    consume,
    tolerateSourceFailures = false,
    verifyAfterConsume = true,
  }: ImpactOptions = {},
) {
  const started = performance.now(),
    themes = themesFor(values);
  const timings = { prepareMs: 0, indexMs: 0, materializeMs: 0, proofMs: 0, queryMs: 0, generationMs: 0, totalMs: 0 };
  const timed = async <T>(name: keyof typeof timings, work: () => T) => {
    const start = performance.now();
    try {
      return await work();
    } finally {
      timings[name] += performance.now() - start;
    }
  };
  let inputs: ImpactInputs | undefined,
    data!: ImpactData,
    primary: unknown,
    restrictedSources: Set<string> | null = null,
    scopedChangePaths: Set<string> | null = null,
    consumed = false;
  const views: ImpactView[] = [],
    warnings: ImpactWarning[] = [],
    tracked = new Map<string, string>();
  async function track(file: string) {
    if (!tracked.has(file)) tracked.set(file, trackedHash(await bytes(file)));
  }
  const warn = (code: string, message: string, next: NextAction[] = []) => {
    if (!warnings.some(warning => warning.code === code)) warnings.push({ code, message, next });
  };
  const checkNext = (reason: string) => [{ argv: ['adg', 'check', '--read-only', '--json'], reason }];
  const verifyGeneration = async () => {
    const filterChangePath = scopedChangePaths ? (name: string) => scopedChangePaths!.has(name) : null;
    await verifyInputGeneration({ tracked, views, inputs, scoped: !!restrictedSources, filterChangePath });
    for (const v of views)
      if (
        v.motion &&
        JSON.stringify(v.motion.files) !== JSON.stringify(motionFiles(v.config).map(f => relative(v.config, f)))
      )
        throw new CliError('IMPACT_INPUT_CHANGED', 'Motion sidecar inventory changed during query.');
  };

  try {
    let query!: ImpactQuery, fileInput!: FileInput;
    await timed('prepareMs', async () => {
      if (values.base !== undefined) {
        inputs = await prepareInputs(config, values);
        query = inputs.query;
        warnings.push(...inputs.warnings);
      } else if (values.file !== undefined) {
        fileInput = await normalizeFileQuery(config, values);
        const { kind, input, normalized, pathKind, line, symbol } = fileInput.query;
        query = { kind, input, normalized, pathKind, line, symbol };
      } else if (values.token !== undefined) query = { kind: 'token', tokens: [...new Set(array(values.token))] };
      else query = { kind: 'source', sources: [], part: values.part ?? null };
    });
    data = {
      project: config.root,
      complete: false,
      query,
      before: inputs ? { kind: 'revision', sha: (query as ImpactInputs['query']).base.sha } : null,
      after: { kind: inputs?.after.revision ? 'revision' : 'working_tree', sha: inputs?.head ?? null },
      selection: { themes, explain: !!values.explain },
      changes: [],
      facts: [],
      frames: [],
      failures: [],
      mappingFindings: [],
      unresolvedInputs: [],
      coverage: {
        inventory: 'incomplete',
        mapping: 'not_requested',
        expectedRows: 0,
        candidateRows: 0,
        directRows: 0,
        transitiveRows: 0,
        renderRows: 0,
        provenRows: 0,
        unassessedRows: 0,
        proofComplete: false,
        tokenScan: { reachableRows: 0, fullSheetRows: 0, fallbackReasons: [] },
      },
      timings,
    };

    if (inputs && values.restrictSources?.length) {
      const union = new Set([...inputs.session.before.sources.keys(), ...inputs.session.after.sources.keys()]);
      restrictedSources = new Set(
        await selectedSources(
          inputs.after.config,
          inputs.before.config,
          inputs.after.config.root,
          union,
          values.restrictSources,
        ),
      );
    }
    if (inputs && !inputs!.after.revision && !restrictedSources)
      for (const change of inputs!.changes) {
        for (const name of [change.before, change.after].filter((name): name is string => Boolean(name)))
          await track(path.join(inputs!.repository, name));
      }
    for (const [side, endpoint] of (inputs
      ? [
          ['before', inputs.before],
          ['after', inputs.after],
        ]
      : [['after', { config, revision: null }]]) as [
      string,
      { config: ProjectConfig; revision: unknown; environmentRoot?: string },
    ][]) {
      const view = await timed('indexMs', async () => {
        const current = endpoint.config;
        const index = await openIndex(current, {
          stateDirectory: values['state-dir'],
          persist: !inputs && !endpoint.revision,
          fresh: !!inputs,
          persistBuilds: true,
          environmentRoot: endpoint.environmentRoot,
          artifactDirectory:
            side === 'after' && values['out-dir'] !== undefined
              ? path.resolve(current.root, values['out-dir'])
              : undefined,
        });
        const view = {
          side,
          config: current,
          index,
          facts: new Map(),
          built: new Map(),
          architecture: new Map(),
          graph: null,
          routes: new Map(),
          tokens: null,
          map: null,
          configInputs: new Set(),
          resolved: canonicalBytes(current),
        } as unknown as ImpactView;
        views.push(view);
        for (const file of await configInputFiles(current)) {
          await track(file);
          view.configInputs.add(slash(path.relative(await realpath(current.root), file)));
        }
        for (const name of ['adg.config.mjs', 'adg.config.js', 'adg.config.ts'])
          await track(path.join(current.root, name));
        const sidecars = motionFiles(current);
        for (const file of sidecars) await track(file);
        view.motion = readMotion(current, sidecars);
        view.motionBindingHits = new Set();
        view.tokenFile = path.join(current.design, 'tokens.css');
        await track(view.tokenFile);
        view.tokenBytes = await bytes(view.tokenFile);
        const initialTsx = restrictedSources
          ? index.inventory.tsx.filter(source => restrictedSources!.has(source))
          : index.inventory.tsx;
        if (inputs) await Promise.all(initialTsx.map(source => track(path.join(current.root, source))));
        return view;
      });
      const { index, config: current } = view;
      const failed = new Set();
      let targetTsx = restrictedSources
        ? index.inventory.tsx.filter(source => restrictedSources!.has(source))
        : index.inventory.tsx;
      const targetArch = restrictedSources
        ? index.inventory.architecture.filter(source => restrictedSources!.has(source))
        : index.inventory.architecture;
      if (inputs)
        await timed('materializeMs', async () => {
          const materializeList = async (list: string[]) => {
            const settled = await Promise.allSettled(
              list.map(async source => [source, await index.materialize(source)] as const),
            );
            for (const [position, result] of settled.entries()) {
              if (result.status === 'fulfilled') view.built.set(...result.value);
              else {
                if (!tolerateSourceFailures) throw result.reason;
                const source = list[position];
                failed.add(source);
                data.failures.push(
                  sourceFailure(result.reason, source, side === 'before' ? 'base' : 'current', inputs!.translate),
                );
              }
            }
          };
          await materializeList(targetTsx);
          if (restrictedSources) {
            const parentSources = [
              ...new Set(
                [...view.built.values()].flatMap(built =>
                  built.frames.map(frame => frame.parent?.source).filter((source): source is string => Boolean(source)),
                ),
              ),
            ].filter(source => index.inventory.tsx.includes(source) && !targetTsx.includes(source));
            if (parentSources.length) {
              await Promise.all(parentSources.map(source => track(path.join(current.root, source))));
              await materializeList(parentSources);
              targetTsx = [...targetTsx, ...parentSources];
            }
          }
        });
      if (inputs) await timed('materializeMs', () => index.releaseMaterializers());
      await timed('indexMs', async () => {
        const tokens = query.kind === 'token' || query.kind === 'git';
        const errors = await runBrowserJobs(
          targetTsx.filter(source => !failed.has(source)),
          tokens ? 1 : 8,
          source => index.source(source, { tokens, fresh: !!inputs }),
          (source, { value: facts }) => {
            if (!facts) return;
            view.facts.set(source, facts);
            for (const frame of facts.tokenDependencies ?? [])
              for (const row of frame.themes)
                if (themes.includes(row.theme as Theme)) {
                  const scan = data.coverage.tokenScan;
                  if (row.mode === 'reachable_declarations') scan.reachableRows++;
                  else scan.fullSheetRows++;
                  for (const reason of row.fallbackReasons)
                    if (!scan.fallbackReasons.includes(reason)) scan.fallbackReasons.push(reason);
                }
          },
          { stopOnError: true },
        );
        if (errors.length) throw errors[0];
        for (const source of targetArch) {
          try {
            const metadata = await index.architecture(source),
              file = path.join(current.root, source),
              sidecar = path.join(current.root, metadata.sidecar);
            await track(file);
            await track(sidecar);
            view.architecture.set(source, {
              source: await bytes(file),
              sidecar: await bytes(sidecar),
              tokens: view.tokenBytes,
              config: current,
            });
            view.facts.set(source, {
              source,
              parts: [],
              imports: [],
              dependencies: [source, metadata.sidecar, relative(current, view.tokenFile)],
              frames: [{ name: 'default', parts: [] }],
            });
          } catch (error) {
            if (!tolerateSourceFailures) throw error;
            data.failures.push(sourceFailure(error, source, side === 'before' ? 'base' : 'current', inputs!.translate));
          }
        }
        view.graph = await index.relationships({
          facts: view.facts,
          projectPaths: true,
          sources: targetTsx.filter(source => !failed.has(source)),
        });
        view.tokens = view.facts.size || query.kind === 'token' ? index.tokens() : [];
        if (query.kind === 'file' || query.kind === 'git') {
          view.map = await loadImplementationMap(current);
          await track(view.map.file);
        }
      });
    }
    const failedSources = new Set(data.failures.map(failure => failure.source));
    for (const view of views)
      for (const source of failedSources) {
        view.facts.delete(source);
        view.built.delete(source);
      }
    const scan = data.coverage.tokenScan;
    scan.fallbackReasons.sort(compare);
    if (scan.fullSheetRows)
      warn(
        'IMPACT_TOKEN_FALLBACK',
        `Token scan used the full sheet for ${scan.fullSheetRows} frame/theme inputs: ${scan.fallbackReasons.join(', ')}.`,
        checkNext('Repair the reported token syntax or unbalanced var() declaration, then repeat the impact query.'),
      );
    const current = views.at(-1)!,
      previous = inputs ? views[0] : null;
    const allSources = [...new Set(views.flatMap(view => [...view.facts.keys()]))].sort(compare);
    let rows: ImpactRow[];
    if (inputs) {
      const renames = inputs.changes
        .filter(change => change.status === 'renamed')
        .map(change => ({
          before: path.posix.relative(inputs!.projectPrefix || '.', change.before!),
          after: path.posix.relative(inputs!.projectPrefix || '.', change.after!),
        }));
      rows = matchDiffFrames(allSources, previous!.facts, current.facts, renames);
    } else
      rows = allSources.flatMap(source =>
        current.facts.get(source)!.frames.map(frame => ({
          source,
          frame: frame.name,
          status: 'current',
          matchKind: null,
          matchCandidates: [],
          before: null,
          after: frame,
        })),
      );
    data.coverage.expectedRows = rows.length * themes.length;
    const projections = new Map<IndexedBuild, ReturnType<typeof entryProjection>>();
    const policyBefore = previous && capturePolicy(previous.config),
      policyAfter = capturePolicy(current.config);
    const samePolicy = previous && canonicalBytes(policyBefore) === canonicalBytes(policyAfter);
    const projection = (
      view: ImpactView,
      built: IndexedBuild,
      frame: IndexedFrame,
      theme: string,
      reach: Parameters<ReturnType<typeof entryProjection>>[2],
    ) => {
      if (!projections.has(built))
        projections.set(built, entryProjection(built, view === previous ? policyBefore! : policyAfter));
      return projections.get(built)!(frame, theme, reach);
    };
    const assessments = new Map<string, ImpactAssessment>();
    const requiredParents = new Set(
      rows
        .filter(row => row.status === 'added' && row.after!.parent)
        .map(row => JSON.stringify([row.after!.parent!.source, row.after!.parent!.frame])),
    );
    const seeds: ImpactSeed[] = [],
      factKeys = new Map<string, ImpactFact>();
    function seed(
      view: ImpactView,
      kind: string,
      source: string | null,
      {
        part = null,
        token = null,
        selectedThemes = themes,
        pathIndexes = [],
        pointer = null,
        frames = null,
      }: SeedOptions = {},
    ) {
      const key = JSON.stringify([kind, source, part, token, selectedThemes, pointer, pathIndexes]);
      let fact = factKeys.get(key);
      if (!fact) {
        fact = {
          id: `f${factKeys.size + 1}`,
          kind,
          source,
          part,
          token,
          themes: selectedThemes,
          sides: [],
          pathIndexes,
        };
        factKeys.set(key, fact);
        data.facts.push(fact);
      }
      if (!fact.sides.includes(view.side)) fact.sides.push(view.side);
      seeds.push({ view, fact, pointer, frames });
    }
    function unresolved(name: string, reason: string) {
      if (!data.unresolvedInputs.some(input => input.path === name && input.reason === reason))
        data.unresolvedInputs.push({ path: name, reason, fallback: 'none' });
    }
    async function mappings(view: ImpactView, indices: ReadonlySet<number>, pathIndexes: number[] = []) {
      if (!view.map.present) {
        data.coverage.mapping = data.coverage.mapping === 'stale' ? 'stale' : 'absent';
        unresolved(view.map.source, 'mapping_absent');
        return;
      }
      if (data.coverage.mapping === 'not_requested') data.coverage.mapping = 'valid';
      const validated = await view.index.mappings({
        map: view.map,
        mappingIndices: indices,
        selected: failedSources.size ? [...view.facts.keys()] : undefined,
        getBuild: (source: string) => {
          const facts = view.facts.get(source);
          const built = mappingBuild(facts!);
          for (const frame of built.frames)
            for (const owner of frame.owners)
              owner.source = slash(path.relative(view.config.design, path.join(view.config.root, owner.source)));
          return built;
        },
      } as NonNullable<Parameters<ProjectIndex['mappings']>[0]>);
      for (const finding of validated.findings) {
        const existing = data.mappingFindings.find(
          item => JSON.stringify({ ...item, sides: undefined }) === JSON.stringify(finding),
        );
        if (existing) {
          if (!existing.sides.includes(view.side)) existing.sides.push(view.side);
        } else data.mappingFindings.push({ ...finding, sides: [view.side] });
      }
      if (validated.findings.length) data.coverage.mapping = 'stale';
      for (const [file, hash] of Object.entries(validated.implementationHashes)) {
        const name = path.join(view.config.root, file);
        const contents = await bytes(name),
          fingerprint = trackedHash(contents);
        if (
          contents === null ||
          indexDigest(contents) !== hash ||
          (tracked.has(name) && tracked.get(name) !== fingerprint)
        )
          throw new CliError('IMPACT_INPUT_CHANGED', `Implementation input changed during query: ${name}.`);
        tracked.set(name, fingerprint);
      }
      for (const binding of validated.transitionBindings ?? [])
        if (
          binding.active &&
          (query.kind === 'file' || pathIndexes.some(i => data.changes[i].role === 'implementation'))
        )
          view.motionBindingHits.add(binding.design.transition!);
      for (const binding of validated.bindings) {
        const target = binding.design,
          facts = view.facts.get(target.source);
        if (!facts) continue;
        const part = target.part && facts.parts.includes(target.part) ? target.part : null;
        const boundFrames = (target.frames ?? binding.frames).filter(name =>
          facts.frames.some(frame => frame.name === name),
        );
        seed(view, 'mapping', target.source, { part, frames: boundFrames, pointer: binding.pointer, pathIndexes });
      }
    }

    const proofBeforeQuery = timings.proofMs;
    await timed('queryMs', async () => {
      if (query.kind === 'source') {
        for (const input of array(values.source)) {
          const source = await sourceInput(config, input, allSources);
          if (!query.sources.includes(source)) query.sources.push(source);
        }
        if (
          query.part &&
          (query.sources.length !== 1 || !current.facts.get(query.sources[0])?.parts.includes(query.part))
        )
          throw new CliError(
            'IMPACT_INPUT_NOT_FOUND',
            `Unknown design part ${query.part}; choose a registered export in one TSX source.`,
          );
        for (const source of query.sources) {
          await track(path.join(config.root, source));
          seed(current, query.part ? 'part' : 'source', source, { part: query.part });
        }
      } else if (query.kind === 'token') {
        for (const token of query.tokens) {
          if (!current.tokens.some(item => item.name === token))
            throw new CliError(
              'IMPACT_INPUT_NOT_FOUND',
              `Unknown token ${token}; choose a name declared in tokens.css.`,
            );
          seed(current, 'token', relative(config, path.join(config.design, 'tokens.css')), { token });
        }
      } else if (query.kind === 'file') {
        const selector = {
          [query.pathKind === 'directory' ? 'directory' : query.pathKind === 'glob' ? 'glob' : 'file']:
            query.normalized,
        };
        const files = await implementationFiles(config, selector);
        const { mappingIndices } = implementationScope(current.map, query, fileInput.text, files, {
          includeStale: true,
        });
        for (const file of files) {
          await track(path.join(config.root, file));
          seed(current, 'implementation', file);
        }
        await mappings(current, mappingIndices);
        if (!mappingIndices.size) unresolved(query.normalized, 'mapping_unmatched');
      } else {
        const knownDependencies = new Set(
          views.flatMap(view => [...view.facts.values()].flatMap(facts => facts.dependencies)),
        );
        const mapMatches = (name: string) =>
          views.some(view =>
            view.map.mappings.some(
              mapping =>
                (!restrictedSources ||
                  restrictedSources.has((mapping.design as ImplementationTarget[] & { source: string }).source)) &&
                selectorMatches(mapping.implementation, name),
            ),
          );
        const relevantInScoped = (role: string, names: string[]) => {
          if (!restrictedSources) return true;
          if (['token', 'mapping', 'config', 'environment', 'global_css', 'architecture'].includes(role)) return true;
          if (role === 'design') return names.some(name => allSources.includes(name) || knownDependencies.has(name));
          if (role === 'implementation') return names.some(name => knownDependencies.has(name) || mapMatches(name));
          return false;
        };
        for (const change of inputs!.changes) {
          const names = [change.before, change.after]
            .filter((name): name is string => Boolean(name))
            .map(name => path.posix.relative(inputs!.projectPrefix || '.', name));
          const is = (predicate: (name: string) => boolean) => names.some(predicate);
          let role;
          if (
            is((name: string) =>
              views.some(view => relative(view.config, path.join(view.config.design, 'tokens.css')) === name),
            )
          )
            role = 'token';
          else if (is(name => views.some(view => view.map.source === name))) role = 'mapping';
          else if (is(name => views.some(view => view.configInputs.has(name)))) role = 'config';
          else if (
            is((name: string) =>
              /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(
                name,
              ),
            )
          )
            role = 'environment';
          else if (names.every(outside)) role = 'outside_design_inputs';
          else if (
            is((name: string) =>
              views.some(
                view =>
                  view.index.inventory.architecture.includes(name) ||
                  view.index.inventory.architecture.includes(name.replace(/\.md$/, '.mmd')),
              ),
            )
          )
            role = 'architecture';
          else if (is((name: string) => knownDependencies.has(name) && name.endsWith('.css'))) role = 'global_css';
          else if (
            is(
              (name: string) =>
                allSources.includes(name) ||
                knownDependencies.has(name) ||
                views.some(view => name.startsWith(relative(view.config, view.config.design) + '/')),
            )
          )
            role = 'design';
          else if (
            is(
              (name: string) =>
                mapMatches(name) || /\.(?:[cm]?[jt]sx?|css|vue|svelte|rs|go|py|swift|c|h|cpp)$/.test(name),
            )
          )
            role = 'implementation';
          else if (is((name: string) => /\.(?:md|txt|png|jpe?g|svg|webp)$/.test(name))) role = 'outside_design_inputs';
          else role = 'unknown';
          if (!relevantInScoped(role, names)) continue;
          const pathIndex = data.changes.length;
          data.changes.push({ ...change, role });
          if (!inputs!.after.revision)
            for (const name of [change.before, change.after].filter((name): name is string => Boolean(name)))
              await track(path.join(inputs!.repository, name));
          for (const view of views) {
            const repositoryName =
              view.side === 'before'
                ? change.before
                : (change.after ?? (['implementation', 'mapping'].includes(role) ? change.before : null));
            if (!repositoryName) continue;
            const name = path.posix.relative(inputs!.projectPrefix || '.', repositoryName),
              options = { pathIndexes: [pathIndex] };
            if (role === 'token') {
              const other = view === current ? previous : current;
              for (const item of view.tokens) {
                const selectedThemes = themes.filter(
                  theme =>
                    item.values.find(value => value.theme === theme)?.declaration !==
                    other!.tokens.find(token => token.name === item.name)?.values.find(value => value.theme === theme)
                      ?.declaration,
                );
                if (selectedThemes.length) seed(view, 'token', name, { ...options, token: item.name, selectedThemes });
              }
            } else if (role === 'mapping') {
              if (!current.map.present) {
                data.coverage.mapping = 'absent';
                unresolved(current.map.source, 'mapping_absent');
              }
              const otherMap = (view === current ? previous! : current).map;
              const indices = new Set(
                view.map.mappings.flatMap((mapping, i) =>
                  (!restrictedSources ||
                    restrictedSources.has((mapping.design as ImplementationTarget[] & { source: string }).source)) &&
                  !otherMap.mappings.some(other => JSON.stringify(other) === JSON.stringify(mapping))
                    ? [i]
                    : [],
                ),
              );
              await mappings(view, indices, [pathIndex]);
            } else if (role === 'implementation') {
              seed(view, 'implementation', name, options);
              const indices = new Set(
                view.map.mappings.flatMap((mapping, i) =>
                  (!restrictedSources ||
                    restrictedSources.has((mapping.design as ImplementationTarget[] & { source: string }).source)) &&
                  names.some(candidate => selectorMatches(mapping.implementation, candidate))
                    ? [i]
                    : [],
                ),
              );
              await mappings(view, indices, [pathIndex]);
              if (!indices.size) unresolved(name, 'mapping_unmatched');
            } else if (role === 'architecture')
              seed(view, 'architecture', name.endsWith('.md') ? name.replace(/\.md$/, '.mmd') : name, options);
            else if (role !== 'outside_design_inputs')
              seed(view, role === 'design' ? 'source' : role, outside(name) ? null : name, options);
          }
        }
        if (restrictedSources && !inputs!.after.revision) {
          scopedChangePaths = new Set();
          for (const file of tracked.keys()) {
            const rel = slash(path.relative(inputs!.repository, file));
            if (!outside(rel)) scopedChangePaths.add(rel);
          }
          for (const dep of knownDependencies) {
            const rel = inputs!.projectPrefix ? path.posix.join(inputs!.projectPrefix, dep) : dep;
            if (!outside(rel)) scopedChangePaths.add(rel);
          }
        }
      }

      for (const row of rows) {
        const frame: ImpactFrame = {
          ref: { source: row.source, frame: row.frame },
          status: row.status,
          matchKind: row.matchKind,
          matchCandidates: row.matchCandidates,
          themes: [],
        };
        for (const theme of themes) {
          const reasons = new Map<string, ImpactReason>();
          function add(seed: ImpactSeed, kind: string, scope: string, witness: ImpactReason['witness'], count = 1) {
            const key = JSON.stringify([seed.fact.id, kind, scope]);
            let reason = reasons.get(key);
            if (!reason) {
              reason = {
                fact: seed.fact.id,
                class: kind,
                scope,
                sides: [],
                count: 0,
                ...(values.explain ? { witness } : {}),
              };
              reasons.set(key, reason);
            }
            if (!reason.sides.includes(seed.view.side)) {
              reason.sides.push(seed.view.side);
              reason.count += count;
            }
          }
          for (const item of seeds) {
            if (!item.fact.themes.includes(theme)) continue;
            const facts = item.view.facts.get(row.source),
              declared = facts?.frames.find(frame => frame.name === row.frame);
            if (!declared) continue;
            const { kind, source, part, token } = item.fact;
            const witness = { origin: 'build', source, part, token, via: [], mappingPointer: item.pointer };
            if (['config', 'global_css', 'environment', 'unknown'].includes(kind)) {
              add(item, kind === 'unknown' ? 'unknown' : 'global', 'global', witness);
              continue;
            }
            if (kind === 'token') {
              const reach = facts!.tokenDependencies
                ?.find(value => value.frame === row.frame)
                ?.themes.find(value => value.theme === theme);
              if (reach?.names.includes(token!))
                add(item, 'token_dependency', 'transitive', {
                  ...witness,
                  origin: 'lexical',
                  via: reach.via[token!] ?? [],
                });
              else if (facts!.source.endsWith('.mmd')) add(item, 'dependency', 'transitive', witness);
              continue;
            }
            const direct = row.source === source;
            if (direct || facts!.dependencies.includes(source!)) {
              if (values.explain && !direct && !item.view.routes.has(source))
                item.view.routes.set(
                  source,
                  new Map(relatedSources(item.view.graph, source, 'usedBy').map(value => [value.path, value.via])),
                );
              const route = values.explain && !direct ? (item.view.routes.get(source)?.get(row.source) ?? []) : [];
              add(item, 'dependency', direct ? 'direct' : 'transitive', { ...witness, via: route });
            }
            const occurrences = declared.parts.filter(
              owner => owner.source === source && (!part || owner.part === part),
            );
            if (occurrences.length)
              add(
                item,
                'part_occurrence',
                direct ? 'direct' : 'transitive',
                { ...witness, origin: 'emitted', part: occurrences[0].part },
                occurrences.length,
              );
            if (kind === 'mapping' && direct && item.frames!.includes(row.frame))
              add(item, 'mapping', 'declared', { ...witness, origin: 'declaration' });
          }
          if (inputs && ['added', 'removed'].includes(row.status)) {
            const view = row.status === 'added' ? current : previous!;
            let lifecycle = seeds.find(seed => seed.view === view && seed.fact.source === row.source);
            if (!lifecycle) {
              seed(view, row.source.endsWith('.mmd') ? 'architecture' : 'source', row.source);
              lifecycle = seeds.at(-1);
            }
            add(lifecycle!, 'lifecycle', 'direct', {
              origin: 'build',
              source: row.source,
              part: null,
              token: null,
              via: [],
              mappingPointer: null,
            });
          }
          if (inputs && requiredParents.has(JSON.stringify([row.source, row.frame]))) {
            const child = rows.find(
              child =>
                child.status === 'added' &&
                child.after!.parent?.source === row.source &&
                child.after!.parent.frame === row.frame,
            );
            let support = seeds.find(seed => seed.view === current && seed.fact.source === child!.source);
            if (!support) {
              seed(current, 'source', child!.source);
              support = seeds.at(-1);
            }
            add(support!, 'dependency', 'support', {
              origin: 'build',
              source: child!.source,
              part: null,
              token: null,
              via: [],
              mappingPointer: null,
            });
          }
          const ordered = [...reasons.values()].sort(
            (a, b) => compare(a.fact, b.fact) || compare(a.class, b.class) || compare(a.scope, b.scope),
          );
          if (reasons.size) {
            data.coverage.candidateRows++;
            if (ordered.some(reason => reason.scope === 'direct')) data.coverage.directRows++;
            if (ordered.some(reason => reason.scope === 'transitive')) data.coverage.transitiveRows++;
          }
          const result: ImpactAssessment = {
            theme,
            candidate: !!reasons.size,
            disposition: 'render',
            reasons: ordered,
            proof: null,
            unassessedReasons: [],
          };
          if (inputs)
            await timed('proofMs', async () => {
              if (row.status !== 'matched' || row.matchKind !== 'exact') result.unassessedReasons = ['missing_side'];
              else if (row.source.endsWith('.mmd')) {
                const before = architectureProjection(previous!.architecture.get(row.source)!),
                  after = architectureProjection(current.architecture.get(row.source)!);
                result.proof = equalProof(before, after, 'architecture_inputs_equal', 'full_sheet', values.explain);
              } else {
                const builtBefore = previous!.built.get(row.source)!,
                  builtAfter = current.built.get(row.source)!;
                const before = builtBefore.frames.find(frame => frame.name === row.frame),
                  after = builtAfter.frames.find(frame => frame.name === row.frame);
                const proofBefore = builtBefore.proofInputs!.find(item => item.frame === row.frame);
                const proofAfter = builtAfter.proofInputs!.find(item => item.frame === row.frame);
                const reachBefore = proofBefore!.themes.find(item => item.theme === theme);
                const reachAfter = proofAfter!.themes.find(item => item.theme === theme);
                const shared =
                  samePolicy &&
                  builtBefore.impactDynamic === false &&
                  builtAfter.impactDynamic === false &&
                  builtBefore.inputHash &&
                  builtBefore.inputHash === builtAfter.inputHash &&
                  builtBefore.proofHash &&
                  builtBefore.proofHash === builtAfter.proofHash;
                result.unassessedReasons = shared
                  ? proofBefore!.reasons
                  : [...new Set([...proofBefore!.reasons, ...proofAfter!.reasons])].sort(compare);
                if (!result.unassessedReasons.length) {
                  if (shared)
                    result.proof = sharedEntryProof(
                      builtBefore,
                      before!,
                      theme,
                      policyBefore!,
                      reachBefore!,
                      values.explain,
                    );
                  else
                    result.proof = equalEntryProof(
                      projection(previous!, builtBefore, before!, theme, reachBefore!),
                      projection(current, builtAfter, after!, theme, reachAfter!),
                      values.explain,
                    );
                }
              }
              if (result.proof && !requiredParents.has(JSON.stringify([row.source, row.frame])))
                result.disposition = 'proven_unaffected';
              else result.proof = null;
            });
          if (inputs) {
            if (result.disposition === 'proven_unaffected') data.coverage.provenRows++;
            else data.coverage.renderRows++;
          } else if (reasons.size) data.coverage.renderRows++;
          else {
            result.disposition = 'unassessed';
            data.coverage.unassessedRows++;
          }
          assessments.set(JSON.stringify([row.source, row.frame, theme]), result);
          if (result.candidate || result.disposition === 'render') frame.themes.push(result);
        }
        if (frame.themes.length) data.frames.push(frame);
      }
    });
    timings.queryMs = Math.max(0, timings.queryMs - (timings.proofMs - proofBeforeQuery));
    data.coverage.inventory = data.failures.length ? 'incomplete' : 'complete';
    if (data.unresolvedInputs.length || data.mappingFindings.length)
      warn(
        'IMPACT_MAPPING_INCOMPLETE',
        'Some implementation mappings are absent, unmatched or stale; inspect the resolvable targets and findings.',
        checkNext('Repair implementation.json and its reported locators before repeating the query.'),
      );
    for (const view of views)
      view.motionTokenHits = seeds.filter(s => s.view === view && s.fact.kind === 'token').map(s => s.fact);
    const motion = await impactedEdges(views, query, themes, assessments, values.explain, values.transitions);
    motionSummary(data, motion, values.transitions);
    if (!data.frames.length && !motion.length) {
      const observed =
        query.kind === 'token'
          ? { token: query.tokens[0], theme: values.theme }
          : query.kind === 'file'
            ? { file: query.input, theme: values.theme }
            : null;
      warn(
        query.kind === 'git' ? 'IMPACT_NO_CHANGES' : 'IMPACT_NO_MATCH',
        'No frame candidates matched the changed design facts.',
        query.kind === 'git'
          ? []
          : observed
            ? nextActions('OWNER_UNSETTLED', { command: 'owner', values: observed })
            : checkNext('Inspect design inputs and emitted part coverage.'),
      );
    }

    if (consume) {
      if (!verifyAfterConsume) await timed('generationMs', verifyGeneration);
      consumed = true;
      await consume({ views, rows, assessments, inputs, data, motionIds: new Set(motion.map(r => r.id)) });
    }
  } catch (cause) {
    let error = cause as Error & { code?: string; context?: ErrorContext };
    if (inputs && (verifyAfterConsume || !consumed)) {
      try {
        await timed('generationMs', verifyGeneration);
      } catch (changed) {
        error = changed as typeof error;
      }
    }
    if ((error as NodeJS.ErrnoException).code === 'OWNER_INDEX_CHANGED')
      error = new CliError('IMPACT_INPUT_CHANGED', error.message, { cause: error }) as typeof error;
    if (inputs) {
      error.message = inputs!.translate(error.message);
      if (error.context) error.context = inputs!.translate(error.context);
    }
    primary = data ? commandFailure(error, data, warnings) : error;
  } finally {
    for (const view of [...views].reverse()) {
      try {
        await cleanup(() => view.index.close(), primary);
      } catch (cause) {
        primary = data ? commandFailure(cause, data, warnings) : cause;
      }
    }
    if (!primary) {
      try {
        if (verifyAfterConsume || !consumed) await timed('generationMs', verifyGeneration);
        data.coverage.proofComplete = !!inputs && !data.failures.length;
      } catch (cause) {
        const error =
          (cause as NodeJS.ErrnoException).code === 'OWNER_INDEX_CHANGED'
            ? new CliError('IMPACT_INPUT_CHANGED', (cause as Error).message, { cause })
            : (cause as Error);
        if (inputs) error.message = inputs!.translate(error.message);
        primary = data ? commandFailure(error, data, warnings) : error;
      }
    }
    try {
      await cleanup(() => inputs?.close(), primary);
    } catch (cause) {
      primary = data ? commandFailure(cause, data, warnings) : cause;
    }
  }

  timings.totalMs = performance.now() - started;
  if (primary && data) {
    data.coverage.proofComplete = false;
    data.coverage.unassessedRows += data.coverage.provenRows;
    data.coverage.provenRows = 0;
    for (const frame of data.frames)
      for (const row of frame.themes)
        if (row.proof) {
          row.proof = null;
          row.disposition = 'unassessed';
          row.unassessedReasons = ['incomplete_identity'];
        }
  }
  const output = data as unknown as ImpactData<ReturnType<typeof groupImpactFrames>[number]>;
  if (data) output.frames = groupImpactFrames(data.frames, { explain: !!values.explain });
  if (primary) throw primary;
  output.complete = true;
  if (!values.json) {
    log(
      `${impactFrameCount(output.frames)} listed frames; ${data.coverage.candidateRows} theme rows; ${data.coverage.unassessedRows} unassessed. ${data.coverage.provenRows} proven.`,
    );
    for (const group of output.frames)
      log(
        `${group.source}#${group.frames.join(', ')} [${group.rows.flatMap(row => row.themes).join(',')}] ${[...new Set(group.rows.flatMap(row => (row.reasons ?? []).map(reason => reason.class)))].join(', ')}`,
      );
    for (const warning of warnings) log(`${warning.code}: ${warning.message}`);
  }
  return { data: output, warnings };
}
