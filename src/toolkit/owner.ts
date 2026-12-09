import type { Browser, Page } from 'playwright';
import type { ArgumentValues } from '../cli-output.ts';
import type { ProjectConfig } from './config.ts';
import type { Theme } from './theme.ts';
import type { ImplementationBinding, ImplementationSelector } from './implementation-map.ts';
import type { OwnerBox, OwnerComponent, OwnerNode, OwnerPaletteValue } from './owner-observation.ts';
import { boundEdges, tokenEdges, transitionQuery } from './motion-queries.ts';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError, nextActions } from '../cli-output.ts';
import { openProjectIndex } from './project-index.ts';
import { loadImplementationMap, implementationFiles, validateImplementationMap } from './implementation-map.ts';
import { regionAt } from './owner-locators.ts';
import { normalizeFileQuery, implementationScope } from './implementation-query.ts';
import { launch, browserTask } from './browser.ts';
import {
  observeOwnerFrame,
  observeOwnerPalette,
  occurrenceContext,
  observationEnvironment,
} from './owner-observation.ts';
import { commandFailure, cleanup } from './results.ts';
import { indexDigest } from './index-store.ts';
import { buildSource } from './build.ts';
import { listSources, sourceDirectories, selectSources, relative } from './project.ts';

type Index = Awaited<ReturnType<typeof openProjectIndex>>;
export interface OwnerOptions {
  log?: typeof console.log;
  openIndex?: typeof openProjectIndex;
  launchBrowser?: typeof launch;
  environment?: typeof observationEnvironment;
}
export interface OwnerArguments extends ArgumentValues {
  'state-dir'?: string;
  theme?: string;
  locale?: string;
  transitions?: boolean;
}
export interface OwnerFrameRef {
  source: string;
  frame: string;
}
export interface OwnerFrame extends OwnerFrameRef {
  theme: Theme | null;
  locale?: string | null;
  proposed?: string | null;
}
export interface AuthoredLocation {
  source: string;
  line: number;
}
export interface OwnerEvidence {
  matchKind: string;
  frame: OwnerFrameRef | null;
  theme: Theme | null;
  elementPath: string | null;
  elementId?: string;
  boxes: (OwnerBox | null | undefined)[];
  owners: { source: string; part: string }[];
  detail: { kind: string; implementation?: string; [name: string]: unknown };
  authoredIn?: AuthoredLocation[];
  references?: { token: string; kind: string; via: string[] }[];
}
export interface OwnerRow {
  source: string;
  part: string | null;
  matchKind: string;
  rank: number[];
  frames: OwnerFrame[];
  tokens: string[];
  evidence: OwnerEvidence[];
  implementation?: ImplementationSelector;
  authoredIn?: AuthoredLocation[];
}
export interface TokenRow {
  name: string;
  source: string;
  matchKind: string;
  values: {
    theme: Theme;
    declaration: string;
    line?: number;
    inherited: boolean;
    resolved: string | null;
    rgba: number[] | null;
    via: string[];
  }[];
  evidence: OwnerEvidence[];
}
export interface OwnerData<Query> extends Record<string, unknown> {
  project: string;
  complete: boolean;
  query: Query;
  region: { boundaryLine: number; symbol: string; mapped: boolean; nextBoundaryLine: number } | null;
  owners: OwnerRow[];
  tokens: TokenRow[];
  ambiguous: boolean;
  tokenAmbiguous: boolean;
  matchedImplementationFiles: string[];
  mappingFindings: Awaited<ReturnType<typeof validateImplementationMap>>['findings'];
  coverage: {
    discoveredSources: number;
    builtSources: number;
    requestedObservations: number;
    completedObservations: number;
    mappingState: string;
    activeBindings: number;
    excludedBindings: number;
    domain: string;
  };
  motion?: { count: number };
}
export interface OwnerWarning {
  code: string;
  message: string;
  next: ReturnType<typeof nextActions>;
}

export const compareRanks = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};
export const compareNames = (a: string | null | undefined, b: string | null | undefined) => {
  const x = Array.from(a ?? ''),
    y = Array.from(b ?? '');
  for (let i = 0; i < Math.min(x.length, y.length); i++)
    if (x[i] !== y[i]) return x[i].codePointAt(0)! - y[i].codePointAt(0)!;
  return x.length - y.length;
};
function fileRank(selector: ImplementationSelector, locator: string | null = null) {
  const rank = locator === 'mapping_symbol' ? 0 : locator === 'mapping_symbol_region' ? 1 : 2;
  if (selector.file) return [0, 0, 0, 0, rank];
  if (selector.directory) return [1, -selector.directory.split('/').filter(Boolean).length, 0, 0, rank];
  const prefix = selector.glob!.search(/[?*]/);
  return [
    2,
    -(prefix < 0 ? selector.glob!.length : prefix),
    selector.glob!.split('/').filter((segment: string) => /[?*]/.test(segment)).length,
    -selector.glob!.replace(/[?*]/g, '').length,
    rank,
  ];
}

function bindingKind(selector: ImplementationSelector, query: Awaited<ReturnType<typeof normalizeFileQuery>>['query']) {
  return selector.symbol && query.symbol && query.line === null
    ? 'mapping_symbol'
    : selector.symbol && query.line !== null
      ? 'mapping_symbol_region'
      : selector.file
        ? 'mapping_file'
        : selector.directory
          ? 'mapping_directory'
          : 'mapping_glob';
}

async function ownerPart(config: ProjectConfig, values: OwnerArguments, { log = console.log }: OwnerOptions = {}) {
  const raw = values.part as string,
    split = raw.indexOf('#'),
    sourceInput = split < 0 ? raw : raw.slice(0, split),
    part = split < 0 ? null : raw.slice(split + 1);
  if (!sourceInput.trim() || (part !== null && !part.trim()))
    throw new CliError('USAGE_INVALID', 'Use --part=<source> or --part=<source>#<Export>.');
  const selected = selectSources(config, [sourceInput], { write: false });
  const source = relative(config, selected[0]),
    designSource = source;
  const data: OwnerData<{ kind: string; input: string; normalized: string; source: string; part: string | null }> = {
    project: config.root,
    complete: false,
    query: { kind: 'part', input: raw, normalized: raw, source, part },
    region: null,
    owners: [],
    tokens: [],
    ambiguous: false,
    tokenAmbiguous: false,
    matchedImplementationFiles: [],
    mappingFindings: [],
    coverage: {
      discoveredSources: listSources(config.design, sourceDirectories(config)).length,
      builtSources: 0,
      requestedObservations: 0,
      completedObservations: 0,
      mappingState: 'absent',
      activeBindings: 0,
      excludedBindings: 0,
      domain: 'tsx',
    },
  };
  const map = await loadImplementationMap(config);
  data.coverage.mappingState = map.present ? 'valid' : 'absent';
  if (!map.present) {
    data.complete = true;
    const missingWarning = {
      code: 'OWNER_MAPPING_MISSING',
      message: 'Add implementation.json to declare implementation ownership.',
      next: [],
    };
    return { data, warnings: [missingWarning] };
  }
  const validated = await validateImplementationMap(config, map, {
    sources: listSources(config.design, sourceDirectories(config)).map(file => relative(config, file)),
    getBuild: (target: string) =>
      buildSource(config, path.join(config.root, target), { write: false, allowLegacy: false }) as Promise<{
        frames: { name: string; html: string }[];
        parts?: string[];
      }>,
  });
  data.mappingFindings = validated.findings;
  data.coverage.mappingState = validated.findings.length ? 'stale' : 'valid';
  const warnings: OwnerWarning[] = validated.findings.length
    ? [
        {
          code: 'OWNER_MAPPING_STALE',
          message: 'Repair the reported implementation mapping findings, then repeat the query.',
          next: [],
        },
      ]
    : [];
  for (const binding of validated.bindings.filter(
    binding =>
      binding.active &&
      binding.design.source === designSource &&
      (part === null ? binding.design.part === undefined : binding.design.part === part),
  )) {
    data.coverage.activeBindings++;
    const selector = binding.implementation;
    const implementations = binding.files.map((file: string) => ({
      file,
      symbol: selector.symbol ?? null,
      region:
        binding.anchorLine === null
          ? null
          : ((validated.regions[file] ?? []).find(region => region.line === binding.anchorLine) ?? null),
    }));
    const row: OwnerRow = {
      source,
      part,
      matchKind: 'mapping_part',
      rank: fileRank(selector, 'mapping_symbol'),
      frames: binding.frames.map(frame => ({ source, frame, theme: null, locale: null, proposed: null })),
      tokens: [],
      evidence: [],
      implementation: selector,
    };
    for (const implementation of implementations)
      row.evidence.push({
        matchKind: 'mapping_part',
        frame: null,
        theme: null,
        elementPath: null,
        boxes: [],
        owners: [],
        detail: {
          kind: 'mapping',
          file: map.source,
          pointer: binding.pointer,
          implementation: implementation.file,
          selector,
          symbol: selector.symbol ?? null,
          region: implementation.region,
        },
      });
    data.owners.push(row);
  }
  await boundEdges(config, validated.transitionBindings, data, values.transitions);
  data.complete = true;
  if (!data.owners.length && !data.motion?.count)
    warnings.push({
      code: 'OWNER_NO_MATCH',
      message: 'No implementation binding matched the requested design part.',
      next: [],
    });
  if (!values.json)
    for (const row of data.owners)
      log(
        `${row.source}${row.part ? `#${row.part}` : ''} [${row.matchKind}] ${row.evidence.map(e => e.detail.implementation).join(', ')}`,
      );
  return { data, warnings };
}

export async function owner(
  config: ProjectConfig,
  values: OwnerArguments,
  {
    log = console.log,
    openIndex = openProjectIndex,
    launchBrowser = launch,
    environment = observationEnvironment,
  }: OwnerOptions = {},
) {
  if (values.transition !== undefined) return transitionQuery(config, 'owner', [], values, log);
  if (values.part !== undefined) return ownerPart(config, values, { log });
  if (values.file === undefined) {
    const result = await (
      await import('./owner-search.ts')
    ).searchOwner(config, values, { log, openIndex, launchBrowser, environment });
    if (values.token !== undefined) {
      await tokenEdges(config, values, result.data);
      if (result.data.motion?.count) result.warnings = result.warnings.filter(w => w.code !== 'OWNER_NO_MATCH');
    }
    return result;
  }
  const { query, text } = await normalizeFileQuery(config, values);
  const data: OwnerData<typeof query> = {
    project: config.root,
    complete: false,
    query,
    region: null,
    owners: [],
    tokens: [],
    ambiguous: false,
    tokenAmbiguous: false,
    matchedImplementationFiles: [],
    mappingFindings: [],
    coverage: {
      discoveredSources: 0,
      builtSources: 0,
      requestedObservations: 0,
      completedObservations: 0,
      mappingState: 'absent',
      activeBindings: 0,
      excludedBindings: 0,
      domain: 'tsx',
    },
  };
  const warnings: OwnerWarning[] = [],
    context = { command: 'owner', values },
    warned = new Set();
  const warn = (code: string, message: string, retry = false) => {
    if (warned.has(code)) return;
    warned.add(code);
    warnings.push({
      code,
      message,
      next: retry
        ? nextActions('OWNER_UNSETTLED', context).map(action => ({ ...action, reason: message }))
        : [{ argv: ['adg', 'check', '--read-only', '--json'], reason: message }],
    });
  };
  let index: Index | undefined, browser: Browser | undefined, page: Page | undefined, primary: unknown;
  const rows = new Map<string, OwnerRow>(),
    tokenResults = new Map<string, TokenRow>(),
    frameOrder = new Map<string, string[]>();
  try {
    const selector = {
      [query.pathKind === 'directory' ? 'directory' : query.pathKind === 'glob' ? 'glob' : 'file']: query.normalized,
    };
    const files = await implementationFiles(config, selector);
    data.matchedImplementationFiles = files;
    const map = await loadImplementationMap(config);
    data.coverage.mappingState = map.present ? 'valid' : 'absent';
    index = await openIndex(config, { stateDirectory: values['state-dir'] });
    data.coverage.discoveredSources = index.inventory.tsx.length;
    const { mappingIndices, region: queryRegion } = implementationScope(map, query, text, files);
    if (query.line !== null && queryRegion)
      data.region = {
        boundaryLine: queryRegion.line,
        symbol: queryRegion.symbol,
        mapped: queryRegion.mapped.length > 0,
        nextBoundaryLine: queryRegion.nextBoundaryLine,
      };
    const validated = await index.mappings({
      map,
      mappingIndices,
      implementationSelection: files,
      onFinding: finding => {
        data.mappingFindings.push(finding);
        data.coverage.mappingState = 'stale';
      },
    });
    data.mappingFindings = validated.findings;
    data.coverage.mappingState = !map.present ? 'absent' : validated.findings.length ? 'stale' : 'valid';
    await boundEdges(config, validated.transitionBindings, data, values.transitions);
    const active = validated.bindings.filter(binding => binding.active);
    const allBindings = [...validated.bindings, ...validated.transitionBindings];
    const activeBindings = allBindings.filter(binding => binding.active);
    data.coverage.activeBindings = activeBindings.length;
    data.coverage.excludedBindings = allBindings.length - activeBindings.length;
    if (!map.present)
      warn('OWNER_MAPPING_MISSING', 'Add implementation.json to declare implementation ownership, then validate it.');
    if (validated.findings.length)
      warn('OWNER_MAPPING_STALE', 'Repair the reported implementation mapping findings, then repeat the query.');
    if (
      (query.line !== null || query.symbol !== null) &&
      !activeBindings.some(binding => binding.implementation.symbol)
    )
      warn(
        'OWNER_LOCATOR_UNMAPPED',
        'Add or refine a symbol/anchor binding for this implementation region, then repeat the query.',
        true,
      );
    const tasks = new Map<
      string,
      OwnerFrameRef & { theme: Theme; bindings: { row: OwnerRow; binding: ImplementationBinding }[] }
    >();
    for (const binding of active) {
      const target = binding.design,
        key = JSON.stringify([target.source, target.part ?? null]),
        kind = bindingKind(binding.implementation, query),
        rank = fileRank(binding.implementation, kind);
      if (!rows.has(key))
        rows.set(key, {
          source: target.source,
          part: target.part ?? null,
          matchKind: kind,
          rank,
          frames: [],
          tokens: [],
          evidence: [],
        });
      const row = rows.get(key)!;
      if (compareRanks(rank, row.rank) < 0) {
        row.rank = rank;
        row.matchKind = kind;
      }
      if (target.part && !binding.frames.length)
        warn(
          'OWNER_PART_UNOBSERVED',
          'The declared part has no rendered specimen in its owning source; add coverage when needed.',
        );
      if (!binding.frames.length) addMapping(row, binding, null, null, []);
      for (const frame of binding.frames)
        for (const theme of query.themes) {
          const identity = JSON.stringify([target.source, frame, theme]);
          if (!tasks.has(identity)) tasks.set(identity, { source: target.source, frame, theme, bindings: [] });
          tasks.get(identity)!.bindings.push({ row, binding });
        }
    }
    function projectOwners(owners: OwnerComponent[]) {
      return owners.map(item => ({
        source: path.posix.join(path.relative(config.root, config.design).split(path.sep).join('/'), item.source),
        part: item.export,
      }));
    }
    function addMapping(
      row: OwnerRow,
      binding: ImplementationBinding,
      ref: OwnerFrameRef | null,
      theme: Theme | null,
      roots: OwnerNode[],
    ) {
      const kind = bindingKind(binding.implementation, query);
      for (const implementation of binding.files) {
        const boundary =
          binding.anchorLine === null ? null : regionAt(validated.regions[implementation] ?? [], binding.anchorLine);
        const matches = roots.length ? roots : [null];
        for (const node of matches)
          row.evidence.push({
            matchKind: kind,
            frame: ref,
            theme,
            elementPath: node?.path ?? null,
            ...(node?.elementId ? { elementId: node.elementId } : {}),
            boxes: node ? [node.box] : [],
            owners: node ? projectOwners(node.owners) : [],
            detail: {
              kind: 'mapping',
              file: map.source,
              pointer: binding.pointer,
              implementation,
              selector: binding.implementation,
              locatorMatched: query.line === null && query.symbol === null ? null : !!binding.implementation.symbol,
              anchorLine: binding.anchorLine,
              nextBoundaryLine: boundary?.nextBoundaryLine ?? null,
            },
          });
      }
    }
    const definitions = tasks.size ? index.tokens() : [],
      byName = new Map(definitions.map(token => [token!.name, token]));
    data.coverage.requestedObservations = tasks.size;
    const env = tasks.size ? await environment() : null;
    const getPage = async () => {
      browser ??= await launchBrowser();
      page ??= await browserTask(browser, () => browser!.newPage({ locale: 'en-US', timezoneId: 'UTC' }));
      return page;
    };
    const palettes = new Map<Theme, OwnerPaletteValue[]>(),
      tokenSource = tasks.size ? await readFile(path.join(config.design, 'tokens.css'), 'utf8') : '';
    function tokenVia(name: string, theme: Theme, seen = new Set([name])): string[] {
      const result = [];
      for (const ref of byName.get(name)?.values.find(value => value.theme === theme)?.references ?? [])
        if (!seen.has(ref)) {
          seen.add(ref);
          result.push(ref, ...tokenVia(ref, theme, seen));
        }
      return result;
    }
    for (const task of tasks.values()) {
      const built = await index.getBuild(task.source),
        frame = built.frames.find(frame => frame.name === task.frame)!;
      frameOrder.set(
        task.source,
        built.frames.map(frame => frame.name),
      );
      const observation = await observeOwnerFrame(
        index,
        task.source,
        built,
        frame,
        task.theme,
        env,
        getPage,
        definitions,
      );
      if (!palettes.has(task.theme))
        palettes.set(task.theme, await observeOwnerPalette(index, definitions, task.theme, env, getPage, tokenSource));
      const ref = { source: task.source, frame: task.frame },
        palette = new Map(palettes.get(task.theme)!.map(value => [value.name, value]));
      for (const { row, binding } of task.bindings) {
        const roots = binding.design.part
          ? observation.nodes.filter(
              node =>
                node.box &&
                node.owners.some(owner =>
                  projectOwners([owner]).some(part => part.source === row.source && part.part === row.part),
                ),
            )
          : observation.nodes.filter(node => node.path === '0' && node.box);
        if (row.part && !roots.length)
          warn(
            'OWNER_PART_UNOBSERVED',
            'The declared part has no painted occurrence in a bound frame; inspect its authored coverage.',
          );
        if (
          !row.frames.some(
            frame => frame.source === ref.source && frame.frame === ref.frame && frame.theme === task.theme,
          )
        )
          row.frames.push({
            ...ref,
            theme: task.theme,
            locale: frame.locale ?? null,
            proposed: frame.proposed ?? null,
          });
        addMapping(row, binding, ref, task.theme, roots);
        for (const rawReference of observation.references) {
          const reference = occurrenceContext(observation, rawReference);
          if (row.part && !roots.some(root => reference.ancestors.includes(root.path))) continue;
          if (!row.tokens.includes(reference.token)) row.tokens.push(reference.token);
          const token = byName.get(reference.token),
            value = token?.values.find(value => value.theme === task.theme),
            observed = palette.get(reference.token);
          if (!value || !observed) continue;
          if (!tokenResults.has(token!.name))
            tokenResults.set(token!.name, {
              name: token!.name,
              source: token!.source,
              matchKind: 'token_name',
              values: [],
              evidence: [],
            });
          const result = tokenResults.get(token!.name)!;
          if (!result.values.some(value => value.theme === task.theme)) {
            const via = tokenVia(token!.name, task.theme);
            result.values.push({
              theme: task.theme,
              declaration: value.declaration,
              line: value.line,
              inherited: value.inherited,
              resolved: observed.resolved,
              rgba: observed.rgba,
              via,
            });
            result.evidence.push({
              matchKind: 'token_name',
              frame: null,
              theme: task.theme,
              elementPath: null,
              boxes: [],
              owners: [],
              detail: {
                kind: 'token',
                token: token!.name,
                declaration: value.declaration,
                resolved: observed.resolved,
                via,
                source: token!.source,
                line: value.line,
                inherited: value.inherited,
              },
            });
            if (observed.resolved === null)
              warn(
                'OWNER_TOKEN_UNRESOLVED',
                `Repair unresolved token ${token!.name} in its reported theme, then validate the token sheet.`,
              );
          }
        }
      }
      data.coverage.completedObservations++;
      data.owners = [...rows.values()];
      data.tokens = [...tokenResults.values()];
    }
    await index.verifyInputs();
    const inputs = {
      ...validated.implementationHashes,
      ...(text !== null ? { [query.normalized]: indexDigest(text) } : {}),
    };
    for (const [file, expected] of Object.entries(inputs))
      if (indexDigest(await readFile(path.join(config.root, file))) !== expected)
        throw new CliError('OWNER_INDEX_CHANGED', `Implementation locator changed during query: ${file}.`);
    let mapHash = null;
    try {
      mapHash = indexDigest(await readFile(map.file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (mapHash !== (map.inputHash ?? null))
      throw new CliError('OWNER_INDEX_CHANGED', 'Implementation mappings changed during the query.');
    data.owners = [...rows.values()];
    data.tokens = [...tokenResults.values()];
  } catch (cause) {
    primary = commandFailure(cause, data, warnings);
  }
  if (index) {
    try {
      const stats = await index.stats();
      data.coverage.builtSources = stats.requestedSources?.length ?? 0;
    } catch (cause) {
      if (!primary) primary = commandFailure(cause, data, warnings);
    }
  }
  for (const close of [() => page?.close(), () => browser?.close(), () => index?.close()]) {
    try {
      await cleanup(close, primary);
    } catch (cause) {
      primary = commandFailure(cause, data, warnings);
    }
  }
  if (primary) throw primary;
  data.owners.sort(
    (a, b) => compareRanks(a.rank, b.rank) || compareNames(a.source, b.source) || compareNames(a.part, b.part),
  );
  for (const row of data.owners) {
    const order = (a: OwnerFrame, b: OwnerFrame) =>
      compareNames(a.source, b.source) ||
      (frameOrder.get(a.source)?.indexOf(a.frame) ?? -1) - (frameOrder.get(b.source)?.indexOf(b.frame) ?? -1) ||
      query.themes.indexOf(a.theme!) - query.themes.indexOf(b.theme!);
    row.frames.sort(order);
    row.evidence.sort(
      (a, b) =>
        order(
          a.frame ? { ...a.frame, theme: a.theme } : { source: '', frame: '', theme: null },
          b.frame ? { ...b.frame, theme: b.theme } : { source: '', frame: '', theme: null },
        ) ||
        Number(a.elementPath ?? -1) - Number(b.elementPath ?? -1) ||
        compareNames(a.detail.kind, b.detail.kind) ||
        compareNames(JSON.stringify(a.detail), JSON.stringify(b.detail)),
    );
    row.tokens.sort(compareNames);
    row.evidence = [...new Map(row.evidence.map(evidence => [JSON.stringify(evidence), evidence])).values()];
  }
  for (const token of data.tokens) {
    token.values.sort((a, b) => query.themes.indexOf(a.theme!) - query.themes.indexOf(b.theme!));
    token.evidence.sort((a, b) => query.themes.indexOf(a.theme!) - query.themes.indexOf(b.theme!));
  }
  data.tokens.sort((a, b) => compareNames(a.name, b.name));
  data.ambiguous = data.owners.length > 1 && compareRanks(data.owners[0].rank, data.owners[1].rank) === 0;
  if (data.ambiguous)
    warn(
      'OWNER_AMBIGUOUS',
      'Several owners share the best rank; narrow the file locator, text or theme before choosing an owner.',
      true,
    );
  if (!data.owners.length && !data.tokens.length && !data.motion?.count)
    warn(
      'OWNER_NO_MATCH',
      'No ownership evidence matched. Validate current sources and add or refine an implementation mapping.',
    );
  if (!data.coverage.discoveredSources)
    warnings.push({ code: 'EMPTY_SELECTION', message: 'No TSX design sources were discovered.', next: [] });
  data.complete = true;
  if (!values.json) {
    if (!data.owners.length && !data.motion?.count) log('No ownership evidence matched.');
    if (data.ambiguous) log('Multiple owners share the best rank.');
    for (const row of data.owners)
      log(
        `${row.source}${row.part ? `#${row.part}` : ''} [${row.matchKind}] ${[...new Set(row.frames.map(frame => frame.frame))].join(', ')}${row.tokens.length ? `; tokens: ${row.tokens.join(', ')}` : ''}`,
      );
    for (const warning of warnings) log(`${warning.code}: ${warning.message}`);
  }
  return { data, warnings };
}
