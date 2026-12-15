import { decodeHTMLAttribute } from 'entities';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './cli-output.ts';
import { implementationFiles, loadImplementationMap } from './toolkit/implementation-map.ts';
import { sceneFromSource, scenePath, type NormalizedSceneProvider } from './toolkit/scene-provider.ts';
import { portablePath } from './toolkit/owner-locators.ts';
import type { IndexedFrameMetadata } from './toolkit/project-index.ts';
import { frameOwners, frameOwnerInstances } from './toolkit/source-facts.ts';
import type { ProjectConfig } from './toolkit/config.ts';

type State = { frame: string; title: string; group?: string };
interface Explore {
  title: string;
  entries: {
    title: string;
    description: string;
    cover: string;
    id?: string;
    aliases?: Record<string, string>;
    states?: State[];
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

export async function readExplore(directory: string, provider?: NormalizedSceneProvider): Promise<Explore | null> {
  const file = path.join(directory, exploreFile);
  try {
    if (!(await lstat(file)).isFile()) throw Error('Expected a regular file.');
    const data: Explore = JSON.parse(await readFile(file, 'utf8'));
    if (!text(data?.title) || !Array.isArray(data.entries) || !data.entries.length)
      throw Error('Set title and at least one entry.');
    const boards = new Set<string>();
    for (const [i, entry] of data.entries.entries()) {
      const id = sceneFromSource(entry?.cover);
      if (id && text(entry.title) && text(entry.description)) {
        const cover = provider?.scenes.find(scene => scene.id === id);
        if (!cover || !provider) throw Error('Unknown scene cover: ' + id);
        if (entry.states || entry.aliases || boards.has(cover.board))
          throw Error('Use one cover per scene board without explicit states or aliases: ' + cover.board);
        boards.add(cover.board);
        entry.states = [cover, ...provider.scenes.filter(scene => scene.board === cover.board && scene !== cover)].map(
          scene => ({ frame: scenePath(scene.id) + '#' + scene.id, title: scene.title }),
        );
        entry.cover = entry.states[0].frame;
        continue;
      }
      if (
        !text(entry?.title) ||
        !text(entry.description) ||
        !reference(entry.cover) ||
        (entry.id !== undefined && !text(entry.id)) ||
        (entry.aliases !== undefined &&
          (!object(entry.aliases) ||
            !Object.entries(entry.aliases).every(([key, value]) => reference(key) && text(value)))) ||
        (entry.states !== undefined &&
          (!Array.isArray(entry.states) || entry.states.some(state => !text(state?.title) || !reference(state.frame))))
      )
        throw Error(
          `entries[${i}]: expected title, description, cover and optional states with source.tsx#frame references.`,
        );
    }
    if (data.actions !== undefined && !Array.isArray(data.actions)) throw Error('Expected actions to be an array.');
    for (const [i, action] of (data.actions ?? []).entries()) {
      if (
        (action?.from !== '*' && !reference(action?.from, true)) ||
        !text(action.selector) ||
        !(action.to === 'back' || reference(action.to)) ||
        !text(action.title)
      )
        throw Error(`actions[${i}]: expected from, selector, to and title.`);
    }
    if (data.parts !== undefined && !object(data.parts)) throw Error('Expected a parts object.');
    for (const [id, part] of Object.entries(data.parts ?? {})) {
      if (
        // Kit part keys are identifiers relative to design/, checked against actual rendered owners.
        !reference(id.replace(/^(?:\.\.\/)+/, '')) ||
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

type Groups = { assets: string[] }[];
export type ExploreAction = NonNullable<Explore['actions']>[number];

function target(source: string, to: string) {
  if (to === 'back') return to;
  const [file, name, extra] = to.split('#');
  if (!name || extra !== undefined) return to;
  return (file ? (file.endsWith('.tsx') ? file : file + '.tsx') : source) + '#' + name;
}

export function resolveExplore(config: Explore, sources: Map<string, IndexedFrameMetadata[]>, groups: Groups) {
  const issues = new Set<string>();
  const entries = config.entries.map(entry => ({
    ...entry,
    states: [...(entry.states ?? [])],
    variants: [] as (State & { stateOf: string; preset?: string })[],
  }));
  const families = new Map<
    string,
    { title: string; states: State[]; variants: (typeof entries)[number]['variants'] }
  >();
  const presets: Record<string, { frame: string; state: string; title?: string }> = {};
  const byId = new Map<string, (typeof entries)[number]>();
  const bySource = new Map<string, (typeof entries)[number]>();
  for (const [i, entry] of entries.entries()) {
    if (entry.id) {
      if (byId.has(entry.id)) issues.add('Duplicate entry: ' + entry.id);
      byId.set(entry.id, entry);
    }
    if (config.entries[i].states) continue;
    const [cover] = entry.cover.split('#');
    const chapter = groups.find(group => group.assets.includes(cover));
    for (const source of chapter?.assets ?? [cover]) {
      if (bySource.has(source))
        issues.add('Multiple entries for ' + source + '. Use separate chapters or explicit states.');
      bySource.set(source, entry);
    }
  }
  // Keep the chapter's reading order even when parallel compilation finishes out of order.
  const order = new Set([...bySource.keys(), ...sources.keys()]);
  const known = new Map<string, string[]>();
  const owners = new Set<string>();
  const titles = new Map<string, string>();
  const parts = structuredClone(config.parts ?? {});
  const actions = [...(config.actions ?? [])];
  const defaults = new Map<string, ExploreAction>();
  const derived: ExploreAction[] = [];
  for (const source of order) {
    for (const frame of sources.get(source) ?? []) {
      const id = source + '#' + frame.name;
      const keys = (frame.owners ?? frameOwners(frame.html)).map(owner => owner.source + '#' + owner.export);
      known.set(id, keys);
      for (const key of keys) owners.add(key);
      const title = frame.title ?? frame.variant ?? frame.name;
      titles.set(id, title);
      const parent = frame.stateOf && sources.get(source)?.find(item => item.name === frame.stateOf);
      if (frame.stateOf && (!parent || parent.stateOf || (frame.entry && frame.entry !== parent.entry)))
        issues.add(id + ': stateOf must identify a primary frame in the same source and entry');
      const entryId = parent ? parent.entry : frame.entry;
      const entry = entryId ? byId.get(entryId) : bySource.get(source);
      if (frame.entry && !entry) issues.add(id + ': unknown entry ' + frame.entry);
      if (parent) {
        const stateOf = source + '#' + parent.name;
        if (!frame.preset || frame.title) {
          let owner = entry ?? families.get(stateOf);
          if (!owner) {
            owner = {
              title: source
                .replace(/(\/index)?\.tsx$/, '')
                .split('/')
                .at(-1)!,
              states: [{ frame: stateOf, title: parent.title ?? parent.variant ?? parent.name }],
              variants: [],
            };
            families.set(stateOf, owner);
          }
          owner.variants.push({ frame: id, title, stateOf, preset: frame.preset });
        }
        if (frame.preset) {
          presets[id] = { frame: stateOf, state: frame.preset, title: frame.title };
          continue;
        }
      } else if (entry) {
        const group =
          frame.group || (frame.kind === 'specimen' ? '组件示例' : frame.kind === 'host' ? '平台差异' : undefined);
        entry.states.push({ frame: id, title, group: entry.cover === id ? undefined : group });
      }
      for (const subject of new Set(frame.subjects?.split(/\s+/))) {
        const matches = keys.filter(key => key === subject || key.endsWith('#' + subject));
        if (matches.length !== 1) {
          issues.add(id + ': expected one owner for ' + subject + ', found ' + matches.length);
          continue;
        }
        const key = matches[0];
        if (config.parts?.[key]?.examples) continue;
        const part = (parts[key] ??= {});
        (part.examples ??= []).push(id);
      }
      // Both JSX engines serialize attributes with double quotes. Collect a shared
      // control's target once, regardless of the number of rendered instances.
      for (const [, value] of frame.html.matchAll(/\sdata-adg-to="([^"]*)"/g)) {
        const raw = decodeHTMLAttribute(value);
        const to = target(source, raw);
        const from = raw.startsWith('#') ? source + '#*' : '*';
        const selector = '[data-adg-to=' + JSON.stringify(raw) + ']';
        defaults.set(from + selector, { from, selector, to, title: '' });
      }
      for (const [selector, link] of Object.entries(frame.links ?? {})) {
        const { to, title } = typeof link === 'string' ? { to: link, title: '' } : link;
        derived.push({ from: id, selector, to: target(source, to), title: title ?? '' });
      }
    }
  }
  for (const [i, entry] of entries.entries()) {
    for (const state of entry.states) titles.set(state.frame, state.title);
    if (!config.entries[i].states?.length) {
      const cover = entry.states.findIndex(state => state.frame === entry.cover);
      if (cover < 0) issues.add('Cover outside entry: ' + entry.cover);
      else entry.states.unshift(...entry.states.splice(cover, 1));
    }
  }
  for (const action of [...defaults.values(), ...derived]) {
    if (!action.title) action.title = action.to === 'back' ? '返回' : (titles.get(action.to) ?? action.to);
    actions.push(action);
  }
  function check(key: string) {
    if (!known.has(key)) issues.add('Unknown frame: ' + key);
  }
  for (const entry of entries) {
    if (sceneFromSource(entry.cover.split('#')[0])) continue;
    check(entry.cover);
    for (const state of entry.states) check(state.frame);
  }
  for (const action of actions) {
    if (action.from !== '*' && !action.from.endsWith('#*')) check(action.from);
    if (action.to !== 'back' && !known.has(action.to))
      issues.add('Unknown target: ' + action.to + ' from ' + action.from + ' ' + action.selector);
  }
  for (const [key, part] of Object.entries(parts)) {
    if (!owners.has(key)) issues.add('Unknown component: ' + key);
    for (const example of part.examples ?? []) {
      check(example);
      const keys = known.get(example);
      if (keys && !keys.includes(key)) issues.add('Frame ' + example + ' does not contain ' + key + '.');
    }
  }
  for (const family of families.values()) {
    const source = family.states[0].frame.split('#')[0];
    const members = [...family.states, ...family.variants];
    const common = known
      .get(members[0].frame)
      ?.filter(key => key.startsWith(source + '#') && members.every(member => known.get(member.frame)?.includes(key)));
    if (common?.length === 1) family.title = common[0].split('#')[1];
  }
  return {
    gallery: { title: config.title, entries, families: [...families.values()], actions, parts, presets },
    issues,
  };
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

export async function exploreIndex(
  config: Config,
  sources: string[],
  build: (name: string) => Promise<Build>,
  explore: Explore,
  groups: Groups,
) {
  const metadata = new Map<string, IndexedFrameMetadata[]>();
  async function describe(source: string) {
    const built = await build(source);
    metadata.set(source, built.frames);
    return built.frames
      .filter(frame => !frame.preset)
      .map(frame => {
        const counts = new Map<string, number>();
        for (const owner of frameOwnerInstances(frame.html)) {
          const id = owner.source + '#' + owner.export;
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
        const repeated = [...counts].filter(([, n]) => n > 1);
        return {
          source,
          version: built.hash,
          localVariant: frame.localVariant,
          name: frame.name,
          width: frame.width,
          height: frame.height,
          kind: frame.kind,
          fixture: frame.fixture,
          group: frame.group,
          title: frame.title,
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
  const bySource = new Map(sources.map(source => [source, metadata.get(source)!.map(frame => frame.name)]));
  const { gallery, issues } = resolveExplore(
    explore,
    new Map(sources.map(name => [name, metadata.get(name)!])),
    groups,
  );
  if (issues.size) throw new CliError('CONFIG_INVALID', [...issues].join('\n'));
  const views = rows.flat();
  return {
    gallery,
    frames: views.filter(view => !view.localVariant),
    variants: views.filter(view => view.localVariant),
    implementations: await implementationIndex(config, bySource),
  };
}
