import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ProjectConfig } from './config.ts';
import type { ImplementationBinding } from './implementation-map.ts';
import type { IndexedFrame } from './project-index.ts';
import { isFeatureInternal, relative, sourceDirectories, sourceFeature } from './project.ts';
import { frameOwners } from './source-facts.ts';

type Source = {
  frames: IndexedFrame[];
  imports: string[];
  dependencies?: string[];
  parts?: string[];
};

function* supportFiles(directory: string): Generator<string> {
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* supportFiles(file);
    else if (entry.isFile()) yield file;
  }
}

function add(map: Map<string, Set<string>>, key: string, value: string) {
  const values = map.get(key) ?? new Set<string>();
  values.add(value);
  map.set(key, values);
}

export async function libraryInventory(
  config: ProjectConfig,
  builds: ReadonlyMap<string, Source>,
  mapping: { bindings: ImplementationBinding[]; transitionBindings: ImplementationBinding[] } | null,
) {
  const directories = sourceDirectories(config);
  const projectPath = (name: string) => relative(config, path.resolve(config.design, name));
  const local = (source: string) => relative({ root: config.design }, path.resolve(config.root, source));
  const entries = [...builds.keys()].filter(name => name.endsWith('.tsx')).sort();
  const importedBy = new Map<string, Set<string>>(),
    usedBy = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  const partKey = (source: string, part: string) => JSON.stringify([source, part]);
  for (const source of entries) {
    const built = builds.get(source)!;
    for (const name of built.imports) add(importedBy, projectPath(name), source);
    for (const name of built.dependencies ?? []) {
      if (name.startsWith('art/') || name.startsWith('fixtures/')) add(usedBy, projectPath(name), source);
    }
    for (const frame of built.frames) {
      for (const owner of frame.owners ?? frameOwners(frame.html)) {
        const file = projectPath(owner.source);
        if (file !== source) add(owners, partKey(file, owner.export), source);
      }
    }
  }
  const bindings = mapping ? [...mapping.bindings, ...mapping.transitionBindings] : null;
  const mapped = new Map<string, Set<string>>();
  for (const binding of bindings ?? []) {
    if (binding.active) for (const file of binding.files) add(mapped, binding.design.source, file);
  }
  const variantSets: { source: string; owners: string[]; frames: string[] }[] = [];
  const totals = { primary: 0, contextual: 0, variants: 0, samples: 0, fixtures: 0 };
  const sources = entries.map(source => {
    const built = builds.get(source)!;
    const name = local(source);
    const organization = { primary: 0, contextual: 0, variants: 0, samples: 0, fixtures: 0 };
    const peers = new Map<string, { owners: string[]; frames: string[] }>();
    const folder = name.slice(0, name.lastIndexOf('/') + 1);
    for (const frame of built.frames) {
      if (frame.fixture) organization.fixtures++;
      if (frame.preset) organization.samples++;
      else if (frame.localVariant) organization.variants++;
      else if (frame.stateOf) organization.contextual++;
      else {
        organization.primary++;
        if (frame.fixture || frame.capture || frame.parent || frame.proposed || frame.kind || frame.expressive)
          continue;
        const localOwners = (frame.owners ?? frameOwners(frame.html))
          .filter(o => o.source === name || (name.endsWith('/index.tsx') && o.source.startsWith(folder)))
          .map(o => o.source + '#' + o.export)
          .sort();
        if (!localOwners.length) continue;
        const key = JSON.stringify([localOwners, frame.width, frame.height, frame.locale, frame.group, frame.entry]);
        const peer = peers.get(key) ?? { owners: localOwners, frames: [] };
        peer.frames.push(frame.name);
        peers.set(key, peer);
      }
    }
    for (const category of Object.keys(organization) as (keyof typeof organization)[])
      totals[category] += organization[category];
    for (const peer of peers.values()) if (peer.frames.length > 1) variantSets.push({ source, ...peer });
    return {
      source,
      internal: isFeatureInternal(name, directories),
      frames: built.frames.length,
      organization,
      importedBy: [...(importedBy.get(source) ?? [])].sort(),
      implementationFiles: [...(mapped.get(source) ?? [])].sort(),
      parts: (built.parts ?? []).map(part => ({
        part,
        renderedBy: [...(owners.get(partKey(source, part)) ?? [])].sort(),
      })),
    };
  });
  const supports = [];
  const byStem = new Map<string, Set<string>>();
  const hashes = new Map<string, Set<string>>();
  for (const dir of ['art', 'fixtures']) {
    for (const file of supportFiles(path.join(config.design, dir))) {
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of createReadStream(file)) {
        bytes += chunk.length;
        hash.update(chunk);
      }
      const sha256 = hash.digest('hex'),
        source = relative(config, file);
      add(hashes, sha256, source);
      if (dir === 'art') add(byStem, source.slice(0, source.length - path.extname(file).length), source);
      supports.push({ source, bytes, sha256, usedBy: [...(usedBy.get(source) ?? [])].sort() });
    }
  }
  const artworkGroups = [...byStem.values()].filter(files => files.size > 1).map(files => [...files]);
  const production = directories.filter(layer => layer !== 'studies');
  const components = sources.filter(s => production.length > 1 && local(s.source).split('/')[0] === production[0]);
  const features = new Map<string, Set<string>>();
  for (const row of sources) {
    const group = sourceFeature(local(row.source), directories);
    if (row.internal) add(features, group, row.source);
  }
  const componentUsage = components.map(({ source, parts, importedBy }) => {
    const consumers = new Set(
      [...importedBy, ...parts.flatMap(p => p.renderedBy)]
        .map(local)
        .filter(file => production.indexOf(file.split('/')[0]) > 0)
        .map(file => sourceFeature(file, directories)),
    );
    return { source, features: [...consumers].sort() };
  });
  return {
    summary: {
      sources: sources.length,
      organization: totals,
      entries: sources.filter(s => !s.internal).length,
      internal: sources.filter(s => s.internal).length,
      activeBindings: bindings?.filter(b => b.active).length ?? null,
      inactiveBindings: bindings?.filter(b => !b.active).length ?? null,
      implementationFiles: new Set(sources.flatMap(s => s.implementationFiles)).size,
      supportFiles: supports.length,
      supportBytes: supports.reduce((n, s) => n + s.bytes, 0),
    },
    sources,
    supports,
    artworkGroups,
    candidates: {
      variantSets,
      entriesWithoutBindings: mapping
        ? sources
            .filter(
              row =>
                !row.internal &&
                production.includes(local(row.source).split('/')[0]) &&
                !row.implementationFiles.length,
            )
            .map(row => row.source)
        : null,
      identicalFiles: [...hashes.values()].filter(files => files.size > 1).map(files => [...files]),
      outsideBuild: supports.filter(s => !s.usedBy.length).map(s => s.source),
      detachedInternals: sources.filter(s => s.internal && !s.importedBy.length).map(s => s.source),
      singlePartFeatures: [...features].filter(([, files]) => files.size === 1).map(([feature]) => feature),
      narrowComponents: componentUsage.filter(row => row.features.length < 2),
    },
  };
}
