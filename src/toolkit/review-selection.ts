import type { Browser, Page } from 'playwright';
import type { ErrorCode } from '../cli-output.ts';
import type { ProjectConfig } from './config.ts';
import type { BuiltFrame, BuiltSource } from './build.ts';
import type { Theme } from './theme.ts';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { CliError, classifyError } from '../cli-output.ts';
import { browserTask, loadFrame, runBrowserJobs } from './browser.ts';
import { buildSource } from './build.ts';
import { captureExemptionKey, inspectCaptureExemptions } from './capture-exemptions.ts';
import { loadImplementationMap, validateImplementationMap } from './implementation-map.ts';
import { archFiles, listSources, readGroups, relative, selectSources, sourceDirectories } from './project.ts';
import { cleanup } from './results.ts';

function parseTarget(arg: string) {
  const hash = arg.indexOf('#');
  if (hash === -1) return { sourceArg: arg, frame: null };
  const sourceArg = arg.slice(0, hash).trim();
  const frame = arg.slice(hash + 1).trim();
  if (!sourceArg || !frame || frame.includes('#')) {
    throw new CliError('USAGE_INVALID', `Invalid frame target ${arg}; use <source>#<frame>.`);
  }
  return { sourceArg, frame };
}

type Exemption = ReturnType<typeof inspectCaptureExemptions>['active'][number];
interface SelectionEntry {
  source: string;
  frame: string;
  builtFrame: BuiltFrame;
  kind: string | null;
  proposed: string | null;
  group: string | null;
  variant: string | null;
  expressive: string | null;
  note: string | null;
  exemptReason: string | null;
}
interface SelectionOptions {
  sources?: string[];
  frames?: string[];
  groups?: string[];
  layers?: string[];
  kinds?: string[];
  exempt?: boolean;
  proposed?: boolean;
  title?: string;
  theme?: Theme;
  format: string;
  scale?: number | string;
  sharedBrowser: () => Promise<Browser>;
}
export interface ReviewFailure {
  source: string;
  frame?: string | null;
  side: string;
  code: ErrorCode;
  message: string;
}

function sourceLayer(config: ProjectConfig, file: string) {
  if (file.endsWith('.mmd')) return 'arch';
  return path.relative(config.design, file).split(path.sep)[0];
}

function resolveGroupFiles(config: ProjectConfig, groups: string[], directories: string[]) {
  if (!groups.length) return null;
  const chapters = readGroups(config.design, directories);
  const available = chapters.map(chapter => chapter.title);
  const files = new Set<string>();
  const matchedTitles = [];
  for (const query of groups) {
    let chapter = chapters.find(item => item.title === query);
    if (!chapter) {
      const lower = query.toLowerCase();
      const ci = chapters.filter(item => item.title.toLowerCase() === lower);
      if (ci.length === 1) chapter = ci[0];
    }
    if (!chapter) {
      const list = available.length
        ? ` Available groups: ${available.join(', ')}.`
        : ' No chapters are declared in design/gallery.json.';
      throw new CliError('USAGE_INVALID', `Unknown group ${JSON.stringify(query)}.${list}`);
    }
    matchedTitles.push(chapter.title);
    for (const asset of chapter.assets) {
      const file = path.resolve(config.design, asset.replace(/\.svg$/i, '.tsx'));
      files.add(file);
    }
  }
  return { files, titles: [...new Set(matchedTitles)] };
}

function resolveLayerFiles(config: ProjectConfig, layers: string[], directories: string[], allDiscovered: string[]) {
  if (!layers.length) return null;
  const hasArch = archFiles(config.arch).length > 0;
  const valid = [...directories, ...(hasArch ? ['arch'] : [])];
  const chosen = new Set<string>();
  for (const query of layers) {
    const exact = valid.find(item => item === query) ?? valid.find(item => item.toLowerCase() === query.toLowerCase());
    if (!exact) {
      throw new CliError(
        'USAGE_INVALID',
        `Unknown layer ${JSON.stringify(query)}. Available layers: ${valid.join(', ')}.`,
      );
    }
    chosen.add(exact);
  }
  return {
    files: new Set(allDiscovered.filter(file => chosen.has(sourceLayer(config, file)))),
    layers: [...chosen],
  };
}

function defaultSelectionLabel({
  title,
  exempt,
  proposed,
  kinds = [],
  groupTitles,
  resolvedLayers,
  positionalCount,
  singleSourceLabel,
}: {
  title: string | null;
  exempt: boolean;
  proposed: boolean;
  kinds?: string[];
  groupTitles: string[];
  resolvedLayers: string[];
  positionalCount: number;
  singleSourceLabel: string | null;
}) {
  if (title) return title;
  if (exempt && proposed) return 'Proposed capture exemptions';
  if (exempt) return 'Capture exemptions';
  if (proposed) return 'Proposed frames';
  if (kinds.length === 1) return `${kinds[0].charAt(0).toUpperCase() + kinds[0].slice(1)} frames`;
  if (kinds.length > 1) return `${kinds.map(item => item.charAt(0).toUpperCase() + item.slice(1)).join(' & ')} frames`;
  if (groupTitles.length === 1) return groupTitles[0];
  if (groupTitles.length > 1) return `${groupTitles.length} groups`;
  if (resolvedLayers.length === 1) return resolvedLayers[0].charAt(0).toUpperCase() + resolvedLayers[0].slice(1);
  if (resolvedLayers.length > 1) return `${resolvedLayers.length} layers`;
  if (positionalCount === 1 && singleSourceLabel) return singleSourceLabel;
  return 'Selected frames';
}

export async function collectSelection(
  config: ProjectConfig,
  {
    sources = [],
    frames = [],
    groups = [],
    layers = [],
    kinds = [],
    exempt = false,
    proposed = false,
    title,
    theme,
    format,
    scale,
    sharedBrowser,
  }: SelectionOptions,
) {
  const directories = sourceDirectories(config);
  const allDiscovered = selectSources(config, [], { write: false });
  const allTsxRelative = listSources(config.design, directories).map(file => relative(config, file));
  const byRelative = new Map(allDiscovered.map(file => [relative(config, file), file]));

  const parsedTargets = sources.map(parseTarget);
  const explicitEntries = [];
  const positionalFiles = new Set<string>();
  for (const target of parsedTargets) {
    const [file] = selectSources(config, [target.sourceArg], { write: false });
    const rel = relative(config, file);
    positionalFiles.add(file);
    explicitEntries.push({ file, source: rel, frame: target.frame });
  }

  const groupScope = resolveGroupFiles(config, groups, directories);
  const layerScope = resolveLayerFiles(config, layers, directories, allDiscovered);
  const map = await loadImplementationMap(config);
  const mapExemptions = map.present && map.captureExemptions?.length ? map.captureExemptions : [];

  let candidateFiles;
  if (positionalFiles.size || groupScope || layerScope) {
    const sets = [
      positionalFiles.size ? positionalFiles : null,
      groupScope?.files ?? null,
      layerScope?.files ?? null,
    ].filter((scope): scope is Set<string> => Boolean(scope));
    const orderedBase = positionalFiles.size ? [...positionalFiles] : allDiscovered.filter(file => sets[0].has(file));
    candidateFiles = orderedBase.filter(file => sets.every(set => set.has(file)));
  } else if (exempt) {
    const exemptFiles = [];
    const seen = new Set();
    for (const entry of mapExemptions) {
      const file = byRelative.get(entry.source);
      if (file && !seen.has(file)) {
        seen.add(file);
        exemptFiles.push(file);
      }
    }
    candidateFiles = exemptFiles;
  } else {
    candidateFiles = allDiscovered;
  }

  if (exempt) {
    const exemptSources = new Set(mapExemptions.map(entry => entry.source));
    candidateFiles = candidateFiles.filter(file => exemptSources.has(relative(config, file)));
  }

  const builtAfter = new Map<string, BuiltSource>();
  const failures: ReviewFailure[] = [];
  const needsArchBrowser = candidateFiles.some(file => file.endsWith('.mmd'));
  const archBrowser = needsArchBrowser ? await sharedBrowser() : null;

  for (const file of candidateFiles) {
    const rel = relative(config, file);
    try {
      const built = await buildSource(config, file, {
        allowLegacy: false,
        write: false,
        browser: file.endsWith('.mmd') ? archBrowser : undefined,
      });
      builtAfter.set(rel, built);
    } catch (error) {
      const diagnostic = classifyError(error).error;
      failures.push({ source: rel, side: 'current', code: diagnostic.code, message: diagnostic.message });
    }
  }

  const activeExemptionMap = new Map<string, Exemption>();
  let activeExemptions: Exemption[] = [];
  if (mapExemptions.length && builtAfter.size) {
    const builtSources = [...builtAfter.keys()].filter(source => !source.endsWith('.mmd'));
    const relevantSources = [...new Set(mapExemptions.map(({ source }) => source))].filter(source =>
      builtAfter.has(source),
    );
    if (relevantSources.length) {
      const { bindings } = await validateImplementationMap(config, map, {
        sources: allTsxRelative,
        selected: relevantSources,
        getBuild: source => builtAfter.get(source) as { frames: Pick<BuiltFrame, 'name' | 'html'>[]; parts?: string[] },
      });
      activeExemptions = inspectCaptureExemptions(config, map, {
        sources: allTsxRelative,
        built: builtAfter,
        bindings,
        selected: builtSources,
      }).active;
      for (const entry of activeExemptions) activeExemptionMap.set(captureExemptionKey(entry), entry);
    }
  }

  const allowedFiles = new Set(candidateFiles);
  const frameFilter = frames.length ? new Set(frames) : null;
  const kindFilter = kinds.length ? new Set(kinds) : null;
  const matchedFrameFlags = new Set();
  const ordered: SelectionEntry[] = [];
  const seenFrames = new Set();
  const pushEntry = (source: string, frame: BuiltFrame) => {
    const entryKey = JSON.stringify([source, frame.name]);
    if (seenFrames.has(entryKey)) return;
    if (exempt && !activeExemptionMap.has(entryKey)) return;
    if (proposed && !frame.proposed) return;
    if (kindFilter && !kindFilter.has(frame.kind ?? 'screen')) return;
    if (frameFilter && !frameFilter.has(frame.name)) return;
    if (frameFilter) matchedFrameFlags.add(frame.name);
    seenFrames.add(entryKey);
    ordered.push({
      source,
      frame: frame.name,
      builtFrame: frame,
      kind: frame.kind ?? null,
      proposed: frame.proposed ?? null,
      group: frame.group ?? null,
      variant: frame.variant ?? null,
      expressive: frame.expressive ?? null,
      note: frame.note ?? null,
      exemptReason: activeExemptionMap.get(entryKey)?.reason ?? null,
    });
  };

  if (explicitEntries.length) {
    for (const target of explicitEntries) {
      if (!allowedFiles.has(target.file)) continue;
      const built = builtAfter.get(target.source);
      if (!built) continue;
      if (target.frame !== null) {
        const found = built.frames.find(candidate => candidate.name === target.frame);
        if (!found) {
          throw new CliError(
            'FRAME_NOT_FOUND',
            `Unknown frame ${target.frame} in ${target.source}; choose a declared frame.`,
          );
        }
        pushEntry(target.source, found);
      } else {
        for (const frame of built.frames) pushEntry(target.source, frame);
      }
    }
  } else if (exempt) {
    for (const entry of activeExemptions) {
      const built = builtAfter.get(entry.source);
      const found = built?.frames.find(candidate => candidate.name === entry.frame);
      if (found) pushEntry(entry.source, found);
    }
  } else {
    for (const file of candidateFiles) {
      const rel = relative(config, file);
      const built = builtAfter.get(rel);
      if (!built) continue;
      for (const frame of built.frames) pushEntry(rel, frame);
    }
  }

  if (frameFilter && !failures.length) {
    const missing = frames.find(name => !matchedFrameFlags.has(name));
    if (missing) {
      throw new CliError('FRAME_NOT_FOUND', `Unknown frame ${missing}; choose a declared frame.`);
    }
  }

  const needsPng = format === 'png';
  const needMeasure = ordered.filter(item => needsPng || !(item.builtFrame.width! > 0 && item.builtFrame.height! > 0));
  const sizes = new Map<SelectionEntry, { width: number; height: number }>();
  const captures = new Map<SelectionEntry, string>();

  for (const item of ordered) {
    if (item.builtFrame.width! > 0 && item.builtFrame.height! > 0) {
      sizes.set(item, { width: item.builtFrame.width!, height: item.builtFrame.height! });
    }
  }

  if (needMeasure.length) {
    const browser = await sharedBrowser();
    const concurrency = Math.min(4, availableParallelism(), needMeasure.length);
    const deviceScaleFactor = needsPng ? Number(scale ?? 2) : 1;
    const measureFailures = await runBrowserJobs(
      needMeasure,
      concurrency,
      async item => {
        let page: Page | undefined, failure: unknown;
        try {
          page = await browserTask(browser, () => browser.newPage({ deviceScaleFactor }));
          const box = await loadFrame(page, item.builtFrame, theme);
          if (!box) throw new Error('Frame has no visible bounds.');
          const size = { width: Math.max(1, Math.ceil(box.width)), height: Math.max(1, Math.ceil(box.height)) };
          if (!needsPng) return { size, image: null };
          const png = await browserTask(browser, () => page!.locator('[data-adg-frame]').screenshot());
          return { size, image: `data:image/png;base64,${png.toString('base64')}` };
        } catch (error) {
          failure = error;
          throw error;
        } finally {
          if (page) await cleanup(() => page!.close(), failure);
        }
      },
      (item, settled) => {
        if (settled.error) {
          const diagnostic = classifyError(settled.error).error;
          failures.push({
            source: item.source,
            frame: item.frame,
            side: 'current',
            code: diagnostic.code,
            message: diagnostic.message,
          });
        } else {
          sizes.set(item, settled.value!.size);
          if (settled.value!.image) captures.set(item, settled.value!.image);
        }
      },
    );
    if (measureFailures.length && !failures.length) throw measureFailures[0];
  }

  const readyItems = ordered.filter(item => sizes.has(item));
  const selectedExemptions = readyItems
    .filter(item => item.exemptReason)
    .map(item => ({ source: item.source, frame: item.frame, reason: item.exemptReason! }));

  const singleSource = positionalFiles.size === 1 ? relative(config, [...positionalFiles][0]) : null;
  const uniqueKinds = [...new Set(kinds)];
  const label = defaultSelectionLabel({
    title: title?.trim() || null,
    exempt,
    proposed,
    kinds: uniqueKinds,
    groupTitles: groupScope?.titles ?? [],
    resolvedLayers: layerScope?.layers ?? [],
    positionalCount: positionalFiles.size,
    singleSourceLabel: singleSource ? singleSource.replace(/^design\//, '').replace(/\.(?:tsx|mmd)$/, '') : null,
  });

  return {
    label,
    items: readyItems.map(item => ({
      ...item,
      size: sizes.get(item)!,
      image: captures.get(item) ?? null,
    })),
    built: { before: new Map<string, BuiltSource>(), after: builtAfter },
    failures,
    complete: failures.length === 0,
    captureExemptions: selectedExemptions,
    query: {
      label,
      sources: sources.slice(),
      frames: frames.slice(),
      groups: groupScope?.titles ?? [],
      layers: layerScope?.layers ?? [],
      kinds: uniqueKinds,
      exempt: Boolean(exempt),
      proposed: Boolean(proposed),
    },
  };
}
