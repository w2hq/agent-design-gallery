import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './cli-output.ts';
import { implementationFiles, loadImplementationMap } from './toolkit/implementation-map.ts';
import { portablePath } from './toolkit/owner-locators.ts';
import type { IndexedFrameMetadata } from './toolkit/project-index.ts';
import { frameOwners, frameOwnerInstances } from './toolkit/source-facts.ts';
import type { ProjectConfig } from './toolkit/config.ts';

interface Explore {
  title: string;
  entries: {
    title: string;
    description: string;
    cover: string;
    states: { frame: string; title: string }[];
  }[];
  actions?: { from: string; selector: string; to: string; title: string }[];
  parts?: Record<string, { title?: string; transparent?: boolean; examples?: string[] }>;
}

const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const object = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value);
function reference(value: unknown, wildcard = false) {
  if (!text(value)) return false;
  const segments = value.split('#');
  return (
    segments.length === 2 &&
    portablePath(segments[0]) &&
    segments[0].endsWith('.tsx') &&
    text(segments[1]) &&
    (wildcard || segments[1] !== '*')
  );
}

export const exploreFile = 'explore.json';

export async function readExplore(directory: string): Promise<Explore | null> {
  const file = path.join(directory, exploreFile);
  try {
    if (!(await lstat(file)).isFile()) throw Error('Expected a regular file.');
    const data: Explore = JSON.parse(await readFile(file, 'utf8'));
    if (!text(data?.title) || !Array.isArray(data.entries) || !data.entries.length)
      throw Error('Set title and at least one entry.');
    for (const [i, entry] of data.entries.entries()) {
      if (
        !text(entry?.title) ||
        !text(entry.description) ||
        !reference(entry.cover) ||
        !Array.isArray(entry.states) ||
        entry.states.some(state => !text(state?.title) || !reference(state.frame))
      )
        throw Error(
          `entries[${i}]: expected title, description, cover and named states with source.tsx#frame references.`,
        );
    }
    if (data.actions !== undefined && !Array.isArray(data.actions)) throw Error('Expected actions to be an array.');
    for (const [i, action] of (data.actions ?? []).entries()) {
      if (
        !reference(action?.from, true) ||
        !text(action.selector) ||
        !(action.to === 'back' || reference(action.to)) ||
        !text(action.title)
      )
        throw Error(`actions[${i}]: expected from, selector, to and title.`);
    }
    if (data.parts !== undefined && !object(data.parts)) throw Error('Expected a parts object.');
    for (const [id, part] of Object.entries(data.parts ?? {})) {
      if (
        !reference(id) ||
        !object(part) ||
        (part.title !== undefined && !text(part.title)) ||
        (part.transparent !== undefined && typeof part.transparent !== 'boolean') ||
        (part.examples !== undefined &&
          (!Array.isArray(part.examples) || part.examples.some(frame => !reference(frame))))
      )
        throw Error(`parts[${id}]: expected source.tsx#Export with optional title, transparent and examples.`);
    }
    return data;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CliError('CONFIG_INVALID', exploreFile + ': ' + (cause as Error).message, { cause });
  }
}

function ownerKeys(frame: IndexedFrameMetadata) {
  return (frame.owners ?? frameOwners(frame.html)).map(owner => owner.source + '#' + owner.export);
}

export function exploreReferences(config: Explore, sources: Map<string, IndexedFrameMetadata[]>) {
  const known = new Map<string, string[]>();
  const owners = new Set<string>();
  for (const [source, frames] of sources) {
    for (const frame of frames) {
      const keys = ownerKeys(frame);
      known.set(source + '#' + frame.name, keys);
      for (const owner of keys) owners.add(owner);
    }
  }
  const missing = new Set<string>();
  function check(key: string) {
    if (!known.has(key)) missing.add('Unknown frame: ' + key);
  }
  for (const entry of config.entries) {
    check(entry.cover);
    for (const state of entry.states) check(state.frame);
  }
  for (const action of config.actions ?? []) {
    if (!action.from.endsWith('#*')) check(action.from);
    if (action.to !== 'back') check(action.to);
  }
  for (const [key, part] of Object.entries(config.parts ?? {})) {
    if (!owners.has(key)) missing.add('Unknown component: ' + key);
    for (const example of part.examples ?? []) {
      check(example);
      const keys = known.get(example);
      if (keys && !keys.includes(key)) missing.add(`Frame ${example} does not contain ${key}.`);
    }
  }
  return missing;
}

type Build = { hash: string; frames: IndexedFrameMetadata[] };
type Config = Pick<ProjectConfig, 'root' | 'design' | 'output'>;

async function implementationIndex(config: Config, frames: Map<string, string[]>) {
  const { mappings } = await loadImplementationMap(config);
  const owners = new Map<string, Set<string>>();
  const prefix = path.relative(config.root, config.design).split(path.sep).join('/');
  const filesBySelector = new Map<string, string[]>();
  for (const { implementation, design } of mappings) {
    const selector = JSON.stringify(implementation);
    const files = filesBySelector.get(selector) ?? (await implementationFiles(config, implementation));
    filesBySelector.set(selector, files);
    if (!files.length) continue;
    for (const target of design) {
      if (target.transition) continue;
      const source = path.posix.relative(prefix, target.source);
      for (const name of target.part ? [target.part] : (target.frames ?? frames.get(source) ?? [])) {
        const id = source + '#' + name;
        const links = owners.get(id) ?? new Set<string>();
        for (const file of files) links.add(file);
        owners.set(id, links);
      }
    }
  }
  return Object.fromEntries(Array.from(owners, ([id, paths]) => [id, [...paths]]));
}

export async function exploreIndex(config: Config, sources: string[], build: (name: string) => Promise<Build>) {
  async function describe(source: string) {
    const built = await build(source);
    return built.frames.map(frame => {
      const counts = new Map<string, number>();
      for (const owner of frameOwnerInstances(frame.html)) {
        const id = owner.source + '#' + owner.export;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const repeated = [...counts].filter(([, n]) => n > 1);
      return {
        source,
        version: built.hash,
        name: frame.name,
        width: frame.width,
        height: frame.height,
        kind: frame.kind,
        fixture: frame.fixture,
        group: frame.group,
        variant: frame.variant,
        owners: [...counts.keys()],
        instances: repeated.length ? Object.fromEntries(repeated) : undefined,
      };
    });
  }
  const rows: Awaited<ReturnType<typeof describe>>[] = [];
  let next = 0;
  // Keep cold indexing from queueing the whole library ahead of visible frame requests.
  async function worker() {
    while (next < sources.length) {
      const i = next++;
      rows[i] = await describe(sources[i]);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const bySource = new Map(sources.map((source, i) => [source, rows[i].map(frame => frame.name)]));
  return { frames: rows.flat(), implementations: await implementationIndex(config, bySource) };
}
