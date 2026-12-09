import { isFeatureEntry, isFeatureInternal, sourceFeature } from './project.ts';

type ImportGraph = Record<string, { uses: readonly string[] }>;

const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function importDirectionViolations(graph: ImportGraph, sources: string[], { strictLayers = false } = {}) {
  const production = sources.filter((name: string) => name !== 'studies'),
    rank = new Map(production.map((name, index) => [name, index])),
    moduleLayer = production.length >= 3 ? production[1] : null,
    topLayer = production.at(-1);
  const violations = [];
  for (const source of Object.keys(graph).sort(lexical)) {
    const from = source.split('/')[0];
    if (!rank.has(from)) continue;
    for (const target of [...new Set(graph[source].uses)].sort(lexical)) {
      const to = target.split('/')[0];
      if (!rank.has(to)) continue;
      const sameLayer = rank.get(to)! === rank.get(from)!,
        crossFeature =
          sameLayer &&
          rank.get(from)! === rank.get(moduleLayer!) &&
          sourceFeature(source, sources) !== sourceFeature(target, sources);
      const surfaceInternal = from === topLayer && to === moduleLayer && !isFeatureEntry(target, sources);
      const sameLayerViolation =
        sameLayer && rank.get(from)! > 0 && (rank.get(from)! !== rank.get(moduleLayer!) || crossFeature);
      if (rank.get(to)! > rank.get(from)! || (strictLayers && (sameLayerViolation || surfaceInternal))) {
        violations.push({ source, target, from, to, sameLayer, featureBoundary: crossFeature || surfaceInternal });
      }
    }
  }
  return violations;
}

export function singleConsumerComponents(
  graph: ImportGraph,
  sources: string[],
  partsBySource: Record<string, readonly string[]>,
) {
  const production = sources.filter((name: string) => name !== 'studies');
  const rank = new Map(production.map((name, index) => [name, index]));
  const reverse = new Map<string, string[]>();
  for (const [source, row] of Object.entries(graph))
    for (const target of new Set(row.uses ?? [])) {
      const list = reverse.get(target) ?? [];
      list.push(source);
      reverse.set(target, list);
    }
  const warnings = [];
  for (const [source, parts] of Object.entries(partsBySource)) {
    const layer = source.split('/')[0];
    if (layer !== production[0] || !rank.has(layer)) continue;
    for (const part of parts) {
      const consumers = new Set<string>();
      const queue = [source],
        seen = new Set([source]);
      while (queue.length)
        for (const importer of reverse.get(queue.shift()!) ?? []) {
          if (seen.has(importer)) continue;
          seen.add(importer);
          const importerLayer = importer.split('/')[0];
          if (importerLayer === layer) queue.push(importer);
          else if (rank.has(importerLayer) && rank.get(importerLayer)! > rank.get(layer)!)
            consumers.add(sourceFeature(importer, sources));
        }
      if (consumers.size < 2)
        warnings.push({
          code: 'SINGLE_CONSUMER_COMPONENT',
          source,
          part,
          consumers: [...consumers].sort(lexical),
          message: `${source}#${part} is reached by ${consumers.size} distinct higher-layer source${consumers.size === 1 ? '' : 's'}; move it back to its feature or add another feature consumer`,
        });
    }
  }
  return warnings;
}

type ChapterWarning = {
  code: string;
  message: string;
  next: never[];
  count?: number;
  paths?: string[];
  chapter?: string;
};

export function chapterWarnings(files: string[], groups: { assets: string[]; title: string }[], sources: string[]) {
  const production = sources.filter((source: string) => source !== 'studies');
  const requiredLayers = new Set(production.slice(0, Math.min(2, production.length - 1)));
  files = files.filter(file => !isFeatureInternal(file, sources));
  const inventory = new Set(files);
  const assigned = new Set(groups.flatMap(group => group.assets));
  const missing = files.filter(file => requiredLayers.has(file.split('/')[0]) && !assigned.has(file)).sort(lexical);
  const warnings: ChapterWarning[] = [];
  if (missing.length)
    warnings.push({
      code: 'CHAPTER_SOURCES_UNASSIGNED',
      count: missing.length,
      paths: missing,
      message: `${missing.length} component/module sources have no gallery.json chapter: ${missing.join(', ')}.`,
      next: [],
    });
  for (const group of groups) {
    const paths = [...new Set(group.assets.filter(source => inventory.has(source)))];
    if (paths.length > 12)
      warnings.push({
        code: 'CHAPTER_TOO_LARGE',
        chapter: group.title,
        count: paths.length,
        paths,
        message: `Chapter "${group.title}" has ${paths.length} sources; split it into feature chapters of about 3 to 12 sources.`,
        next: [],
      });
  }
  return warnings;
}
