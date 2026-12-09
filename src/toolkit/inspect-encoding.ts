import { resourceSlotIdentity } from './frame-identity.ts';
import { propertyGroup } from './inspect-output.ts';
import { styleDefaults } from './inspect-styles.ts';

import type {
  InspectBox,
  InspectData,
  InspectElement,
  InspectGeometry,
  InspectIdentity,
  InspectInstance,
  InspectPartInstance,
  InspectReference,
  InspectResource,
  InspectRun,
  InspectScene,
  InspectTables,
  InspectToken,
  InspectValue,
} from './inspect-output.ts';

type Ref = string | number;
type Rect = number[];
type PackedGeometry = Omit<InspectGeometry, 'box' | 'visibleBox' | 'clip' | 'layoutSize' | 'clientRects'> & {
  box?: Rect | null;
  visibleBox?: Rect | null;
  clip?: Rect | null;
  layoutSize?: number[];
  clientRects?: Rect[];
};
type PackedExtra = Omit<
  Partial<InspectElement>,
  'owner' | 'a11y' | 'markers' | 'resource' | 'backgrounds' | 'text' | 'attributes' | 'pseudo'
> & {
  owner?: Ref | null;
  a11y?: Ref;
  markers?: Ref[];
  resource?: Ref;
  backgrounds?: Ref[];
  text?: Ref[];
  attributes?: Record<string, Ref | Ref[]>;
  pseudo?: { id: Ref; style?: Ref[]; text?: Ref[] }[];
};
type PackedElement = [Ref, Ref, Ref[], Ref[] | null, PackedGeometry | Rect | null, PackedExtra?];
type PackedFragment = Omit<InspectRun['fragments'][number], 'element'> & { element: Ref };
interface PackedRun {
  id?: Ref;
  element: Ref;
  slot: string;
  raw: string;
  kind?: string;
  style?: Ref[];
  normalized?: string;
  boxes?: InspectBox[];
  accuracy?: string;
  fragments?: PackedFragment[];
}
type PackedInstance = Omit<InspectInstance, 'ids' | 'parent' | 'owner'> & {
  ids: Ref[];
  parent: Ref | null;
  owner?: Ref;
};
interface PackedScene {
  roots: Ref[];
  context: PackedElement[];
  elements: PackedElement[];
  runs: PackedRun[];
  instances: PackedInstance[];
  size: InspectScene['size'];
  runOrder?: Ref[];
}
interface DeltaChange extends Record<string, unknown> {
  id: Ref;
  unset?: string[];
  2?: Ref[];
  3?: Ref[];
  5?: PackedExtra;
  style?: Ref[];
  element?: Ref;
}
interface RowDelta {
  added?: (PackedElement | PackedRun)[];
  removed?: Ref[];
  changed?: DeltaChange[];
  styles?: Ref[][];
  order?: Ref[];
}
type SceneDelta = Partial<Pick<PackedScene, 'roots' | 'size' | 'instances'>> &
  Partial<Record<'elements' | 'context' | 'runs', RowDelta>>;
type PackedValue = string | [string, Ref[], ...string[]];
type StylePairs = Ref[];
type PackedStyle = StylePairs | [Ref | [Ref], StylePairs, ...number[][]];
type Duplicate = [Ref, number];
type DuplicateGroup = [string, number, string?];
type IdentityExtra = Omit<Partial<InspectIdentity>, 'duplicate'> & { duplicate?: Duplicate };
type IdentityRow = [Ref, string | null, number, (Duplicate | IdentityExtra)?] | [Ref, number];
type ReferenceExtras = Partial<Omit<InspectReference, 'localOverrides'>> & { localOverrides?: [string, string][] };
type PackedReference = [string, number, number, ...ReferenceExtras[]];
type PackedToken = [number | undefined, string, ...Partial<InspectToken>[]];
type PackedResource = Omit<InspectResource, 'svg'> & {
  svg?: { geometry: [string, Record<string, string>, string[]][]; viewBox?: string };
};
type PartTuple = [Ref, Ref, Ref | null];
type WirePart = Omit<InspectPartInstance, 'part' | 'root' | 'parent'> & { part: Ref; root: Ref; parent: Ref | null };
type WireTable<T> = Record<string, T> | T[];
interface PackTables extends Omit<
  InspectTables,
  'styles' | 'values' | 'references' | 'tokens' | 'resources' | 'templates'
> {
  styles: WireTable<PackedStyle | Record<string, string>>;
  values: WireTable<PackedValue | InspectValue>;
  references: WireTable<PackedReference | InspectReference>;
  tokens: Record<string, PackedToken | InspectToken>;
  resources: WireTable<PackedResource | InspectResource>;
  templates: Record<string, PackedScene>;
  properties: string[];
  identities: WireTable<IdentityRow>;
  duplicates?: WireTable<DuplicateGroup>;
  a11y?: [string | null, string | null, string][];
  elementTypes?: [Ref, Ref | null, ...string[]][];
  tokenSource?: string;
}
interface CodecInspection extends Omit<
  InspectData,
  'baseline' | 'delta' | 'additionalThemes' | 'tables' | 'partInstances' | 'matches' | 'limitations'
> {
  baseline: PackedScene;
  delta: (SceneDelta & { theme: string }) | null;
  additionalThemes?: Record<string, PackedScene>;
  tables: PackTables;
  partInstances: WirePart[] | PartTuple[];
  matches: { element: Ref; runs?: Ref[] }[];
  limitations: { elements: Ref[] }[];
}
interface PackSceneContext {
  tables: Pick<PackTables, 'a11y' | 'elementTypes'> & { resources: InspectTables['resources'] };
  partInstances: Pick<InspectPartInstance, 'part' | 'root'>[];
}
type UnpackSceneContext = PackSceneContext & { selection: { fields: readonly string[] } };
type SceneTemplate = Pick<InspectScene, 'elements' | 'runs'>;
type TemplateProbe = {
  definition: SceneTemplate;
  items: { root: InspectElement; ids: string[]; origin: number[]; at: number }[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clone = <T>(value: T) => structuredClone(value);
const boxKeys = ['x', 'y', 'width', 'height'] as const;
const properties = Object.keys(styleDefaults);
const shortDigest = (s: string) => Buffer.from(s, 'hex').toString('base64url');
const fullDigest = (s: string) => Buffer.from(s, 'base64url').toString('hex');
const stability = ['semantic', 'authored', 'positional', 'resource'];
const box = (value: InspectBox | null) => (value === null ? null : boxKeys.map(k => value[k]));
const unbox = (value: Rect | null) =>
  value === null ? null : (Object.fromEntries(boxKeys.map((k, i) => [k, value[i]])) as unknown as InspectBox);

export function styleValues(
  data: { tables: { styles: Record<string, unknown>; values?: InspectTables['values'] } },
  element: { style?: string[]; geometry?: Pick<InspectGeometry, 'layoutSize'> },
) {
  const result: Record<string, InspectValue> = {};
  for (const key of element.style ?? [])
    for (const [property, value] of Object.entries((data.tables.styles[key] ?? {}) as Record<string, string>)) {
      result[property] =
        value === '$width' || value === '$height'
          ? { css: element.geometry!.layoutSize![value.slice(1) as 'width' | 'height'] + 'px', attribution: 'raw' }
          : data.tables.values![value];
    }
  return result;
}

function geometryScene(scene: InspectScene, encode: boolean) {
  const nodes = new Map([...scene.context, ...scene.elements].map(e => [e.id, e]));
  const done = new Set();
  function visit(e: InspectElement) {
    if (done.has(e.id)) return;
    done.add(e.id);
    const parent = nodes.get(e.parent!);
    if (parent) visit(parent);
    const inheritedClip = parent ? clips.get(parent.id) : { x: 0, y: 0, ...scene.size };
    const g = e.geometry;
    if (!g) {
      clips.set(e.id, inheritedClip);
      return;
    }
    if (encode) {
      const clip = g.clip;
      const above = parent ? clips.get(parent.id) : { x: 0, y: 0, ...scene.size };
      if (g.box) {
        if (same(g.visibleBox, g.box)) delete g.visibleBox;
        if (e.namespace === 'html' && same(g.layoutSize, { width: g.box.width, height: g.box.height }))
          delete g.layoutSize;
        if (same(g.clip, above)) delete g.clip;
        if (g.clipAccuracy === 'rect') delete g.clipAccuracy;
        if (g.visibility === 'visible') delete g.visibility;
      }
      clips.set(e.id, clip ?? above);
      const packed = g as unknown as PackedGeometry;
      for (const k of ['box', 'visibleBox', 'clip'] as const) if (k in g) packed[k] = box(g[k]!);
      if (g.layoutSize) packed.layoutSize = [g.layoutSize.width, g.layoutSize.height];
      if (g.clientRects) packed.clientRects = g.clientRects.map(rect => box(rect)!);
    } else {
      const packed = g as unknown as PackedGeometry;
      for (const k of ['box', 'visibleBox', 'clip'] as const) if (k in g) g[k] = unbox(packed[k]!);
      if (packed.layoutSize) g.layoutSize = { width: packed.layoutSize[0], height: packed.layoutSize[1] };
      if (packed.clientRects) g.clientRects = packed.clientRects.map(rect => unbox(rect)!);
      if (g.box) {
        g.visibility ??= 'visible';
        if (!('visibleBox' in g)) g.visibleBox = clone(g.box);
        if (e.namespace === 'html') g.layoutSize ??= { width: g.box.width, height: g.box.height };
        g.clip ??= clone(inheritedClip);
        g.clipAccuracy ??= 'rect';
      }
      clips.set(e.id, g.clip ?? inheritedClip);
    }
  }
  const clips = new Map<string, InspectBox | null | undefined>();
  for (const e of nodes.values()) visit(e);
}

const defaults = {
  namespace: 'html',
  parent: null,
  children: [],
  role: null,
  name: null,
  a11y: 'ignored',
  attributes: {},
};
function sceneDefaults(scene: InspectScene, encode: boolean, fields: readonly string[]) {
  for (const e of [...scene.context, ...scene.elements] as unknown as Record<string, unknown>[]) {
    for (const [k, v] of Object.entries(defaults)) {
      if (encode) {
        if (same(e[k], v)) delete e[k];
      } else if (!(k in e) && (fields.includes('structure') || !['role', 'name', 'a11y', 'attributes'].includes(k)))
        e[k] = clone(v);
    }
  }
}

function changes(before: object, after: object): Record<string, unknown> & { unset?: string[] } {
  const set: Record<string, unknown> = {},
    unset: string[] = [];
  for (const [key, value] of Object.entries(after))
    if (!same(value, (before as Record<string, unknown>)[key])) set[key] = value;
  for (const key of Object.keys(before)) if (!(key in after)) unset.push(key);
  return { ...set, ...(unset.length ? { unset } : {}) };
}
function sceneDelta(before: PackedScene, after: PackedScene) {
  const delta: SceneDelta = {};
  for (const field of ['elements', 'context', 'runs'] as const) {
    const a = new Map(before[field].map(e => [rowId(e), e])),
      b = new Map(after[field].map(e => [rowId(e), e]));
    const added = after[field].filter(e => !a.has(rowId(e))),
      removed = before[field].filter(e => !b.has(rowId(e))).map(rowId),
      changed = [];
    const styles = [];
    for (const e of after[field])
      if (a.has(rowId(e))) {
        const previous = a.get(rowId(e))!,
          diff = changes(previous, e);
        if (field !== 'runs' && diff[3] && (previous as PackedElement)[3]?.length === (e as PackedElement)[3]!.length) {
          styles.push([
            rowId(e),
            ...(e as PackedElement)[3]!.flatMap((key, i) =>
              key === (previous as PackedElement)[3]![i] ? [] : [i, key],
            ),
          ]);
          delete diff[3];
        }
        if (Object.keys(diff).length) changed.push({ id: rowId(e), ...diff });
      }
    const order = after[field].map(rowId),
      oldOrder = before[field]
        .filter(e => b.has(rowId(e)))
        .map(rowId)
        .concat(added.map(rowId));
    if (added.length || removed.length || changed.length || styles.length || !same(order, oldOrder))
      delta[field] = {
        ...(added.length ? { added } : {}),
        ...(removed.length ? { removed } : {}),
        ...(changed.length ? { changed } : {}),
        ...(styles.length ? { styles } : {}),
        ...(!same(order, oldOrder) ? { order } : {}),
      };
  }
  for (const field of ['roots', 'size', 'instances'] as const)
    if (!same(before[field], after[field]))
      (delta as Record<typeof field, PackedScene[typeof field]>)[field] = after[field];
  return delta;
}
function applyDelta(baseline: PackedScene, delta: SceneDelta) {
  const scene = clone(baseline);
  for (const field of ['elements', 'context', 'runs'] as const)
    if (delta[field]) {
      const diff = delta[field]!,
        map = new Map(scene[field].filter(e => !diff.removed?.includes(rowId(e))).map(e => [rowId(e), e]));
      for (const e of diff.added ?? []) map.set(rowId(e), clone(e));
      for (const { id, unset = [], ...change } of diff.changed ?? []) {
        const e = map.get(id);
        if (!e) throw Error('Invalid inspect delta element ' + id);
        Object.assign(e, clone(change));
        for (const key of unset) delete (e as unknown as Record<string, unknown>)[key];
      }
      for (const [id, ...pairs] of diff.styles ?? []) {
        const row = map.get(id) as PackedElement;
        for (let i = 0; i < pairs.length; i += 2) row[3]![pairs[i] as number] = pairs[i + 1];
      }
      (scene as Record<typeof field, (PackedElement | PackedRun | undefined)[]>)[field] = (
        diff.order ?? [...map.keys()]
      ).map(id => map.get(id));
    }
  for (const field of ['roots', 'size', 'instances'] as const)
    if (field in delta)
      (scene as Record<typeof field, PackedScene[typeof field] | undefined>)[field] = clone(delta[field]);
  return scene;
}
const rowId = (e: PackedElement | PackedRun): Ref =>
  Array.isArray(e) ? e[0] : (e.id ?? e.element + '/text-' + e.slot);

function packScene(scene: Pick<InspectScene, 'context' | 'elements' | 'runs'>, data: PackSceneContext) {
  const svg = svgSlots(scene, data.tables);
  const packed = scene as unknown as PackedScene;
  const pack = (e: InspectElement): PackedElement => {
    const { id, tag, children, style, geometry, parent, ...other } = e;
    const extra: PackedExtra = other;
    const above = nodes.get(parent!);
    const inferred = tag === 'svg' || (above?.namespace === 'svg' && above.tag !== 'foreignObject') ? 'svg' : 'html';
    if ((e.namespace ?? 'html') === inferred) delete extra.namespace;
    if (extra.attributes && svg.has(id)) {
      const attrs = { ...extra.attributes };
      for (const [k, v] of Object.entries(svg.get(id)!)) if (attrs[k] === v) delete attrs[k];
      if (Object.keys(attrs).length) extra.attributes = attrs;
      else delete extra.attributes;
    }
    if (extra.owner === above?.owner) delete extra.owner;
    else if (extra.owner === undefined && above?.owner) extra.owner = null;
    if (
      extra.markers &&
      same(
        extra.markers,
        data.partInstances.filter(i => i.root === id).map(i => i.part),
      )
    )
      delete extra.markers;
    const ownRuns = scene.runs.filter(r => r.element === id).map(r => r.id);
    if (extra.text && same(extra.text, ownRuns)) delete extra.text;
    if ('a11y' in extra || 'role' in extra || 'name' in extra) {
      const semantics: [string | null, string | null, string] = [
        extra.role ?? null,
        extra.name ?? null,
        (extra.a11y ?? 'ignored') as string,
      ];
      const table = (data.tables.a11y ??= []);
      let key = table.findIndex(r => same(r, semantics));
      if (key < 0) {
        key = table.length;
        table.push(semantics);
      }
      delete extra.role;
      delete extra.name;
      extra.a11y = key;
    }
    let g = (geometry ?? null) as unknown as PackedGeometry | Rect | null;
    if (g && Object.keys(g).length === 1 && Array.isArray((g as PackedGeometry).box)) g = (g as PackedGeometry).box!;

    const row: PackedElement = [id, tag, children ?? [], style ?? null, g];
    if (Object.keys(extra).length) row.push(extra);
    return row;
  };
  const nodes = new Map([...scene.context, ...scene.elements].map(e => [e.id, e]));
  packed.runs = scene.runs.map(r => {
    const { id, normalized, style, fragments, ...rest } = r,
      owner = nodes.get(r.element),
      slot = id.slice(id.lastIndexOf('/text-') + 6);
    const simple =
      fragments.length === 1 &&
      fragments[0].element === r.element &&
      fragments[0].start === 0 &&
      fragments[0].end === r.raw.length;
    return {
      element: r.element,
      slot,
      ...(r.kind !== 'dom' ? { kind: r.kind } : {}),
      raw: r.raw,
      ...(!same(style, owner?.style) ? { style } : {}),
      ...(simple
        ? {
            boxes: fragments[0].boxes,
            ...(fragments[0].accuracy !== 'range' ? { accuracy: fragments[0].accuracy } : {}),
          }
        : { fragments }),
      ...(normalized !==
      r.raw
        .normalize('NFC')
        .replace(/\p{White_Space}+/gu, ' ')
        .trim()
        ? { normalized }
        : {}),
      ...(rest.kind !== r.kind ? rest : {}),
    };
  });
  packed.context = scene.context.map(pack);
  packed.elements = scene.elements.map(pack);
}
function unpackScene(scene: PackedScene, data: UnpackSceneContext) {
  for (const row of [...scene.context, ...scene.elements])
    if (typeof row[1] === 'number') {
      const [tag, semantics, namespace] = data.tables.elementTypes![row[1]];
      row[1] = tag;
      row[5] = { ...(semantics === null ? {} : { a11y: semantics }), ...(namespace ? { namespace } : {}), ...row[5] };
    }
  const unpack = ([id, tag, children, style, geometry, extra = {}]: PackedElement) =>
    ({
      id,
      tag,
      ...(children.length ? { children } : {}),
      ...(style ? { style } : {}),
      ...(geometry ? { geometry: Array.isArray(geometry) ? { box: geometry } : geometry } : {}),
      ...extra,
    }) as InspectElement;
  const expanded = scene as unknown as InspectScene;
  expanded.context = scene.context.map(unpack);
  expanded.elements = scene.elements.map(unpack);
  const nodes = new Map([...expanded.context, ...expanded.elements].map(e => [e.id, e]));
  for (const e of nodes.values()) for (const id of e.children ?? []) if (nodes.has(id)) nodes.get(id)!.parent = e.id;
  const visited = new Set();
  function inherited(e: InspectElement) {
    if (visited.has(e.id)) return;
    visited.add(e.id);
    const parent = nodes.get(e.parent!);
    if (parent) inherited(parent);
    e.namespace ??= e.tag === 'svg' || (parent?.namespace === 'svg' && parent.tag !== 'foreignObject') ? 'svg' : 'html';
    if (e.owner === null) delete e.owner;
    else if (!('owner' in e) && parent?.owner) e.owner = parent.owner;
    if (typeof e.a11y === 'number') {
      const [role, name, a11y] = data.tables.a11y![e.a11y];
      e.role = role;
      e.name = name;
      e.a11y = a11y;
    }
    if (data.selection.fields.includes('structure')) {
      const markers = data.partInstances.filter(i => i.root === e.id).map(i => i.part);
      if (markers.length) e.markers ??= markers;
    }
  }
  for (const e of nodes.values()) inherited(e);
  if (data.selection.fields.includes('structure'))
    for (const [id, attrs] of svgSlots(expanded, data.tables))
      nodes.get(id)!.attributes = { ...attrs, ...nodes.get(id)!.attributes };
  expanded.runs = scene.runs.map(r => {
    const { slot, boxes, accuracy, fragments, normalized, style, ...rest } = r,
      owner = nodes.get(r.element as string);
    const resolved = style ?? owner?.style;
    return {
      id: r.element + '/text-' + slot,
      kind: r.kind ?? 'dom',
      ...rest,
      normalized:
        normalized ??
        r.raw
          .normalize('NFC')
          .replace(/\p{White_Space}+/gu, ' ')
          .trim(),
      ...(resolved ? { style: resolved } : {}),
      fragments: fragments ?? [
        { element: r.element, start: 0, end: r.raw.length, boxes, accuracy: accuracy ?? 'range' },
      ],
    } as InspectRun;
  });
  for (const r of expanded.runs) {
    const node = nodes.get(r.element) ?? [...nodes.values()].flatMap(e => e.pseudo ?? []).find(p => p.id === r.element);
    if (node && !node.text) node.text = [];
    if (node && !node.text!.includes(r.id)) node.text!.push(r.id);
  }
}

function svgSlots(scene: Pick<InspectScene, 'context' | 'elements'>, tables: Pick<InspectTables, 'resources'>) {
  const nodes = new Map([...scene.context, ...scene.elements].map(e => [e.id, e])),
    result = new Map<string, Record<string, string>>();
  for (const root of nodes.values())
    if (tables.resources[root.resource!]?.svg) {
      const definition = tables.resources[root.resource!].svg!.geometry;
      let slot = 0;
      function visit(e: InspectElement) {
        const fact = definition[slot++];
        if (fact && fact.tag === e.tag)
          result.set(e.id, Object.fromEntries(Object.entries(fact.attributes).filter(([, v]) => v !== 'embedded')));
        for (const id of e.children ?? []) if (nodes.has(id)) visit(nodes.get(id)!);
      }
      const count = (e: InspectElement): number =>
        1 + (e.children ?? []).reduce((n, id) => n + (nodes.has(id) ? count(nodes.get(id)!) : 0), 0);
      if (count(root) === definition.length) visit(root);
    }
  return result;
}

function elementTypes(scene: PackedScene, tables: Pick<PackTables, 'elementTypes'>) {
  const types = (tables.elementTypes ??= []);
  for (const row of [...scene.context, ...scene.elements]) {
    const extra = row[5] ?? {},
      type: [Ref, Ref | null, ...string[]] = [
        row[1],
        extra.a11y ?? null,
        ...(extra.namespace ? [extra.namespace] : []),
      ];
    let key = types.findIndex(t => same(t, type));
    if (key < 0) {
      key = types.length;
      types.push(type);
    }
    row[1] = key;
    delete extra.a11y;
    delete extra.namespace;
    if (!Object.keys(extra).length) row.length = 5;
  }
}

function packStyles(styles: InspectTables['styles'], dictionary: string[]) {
  const previous = new Map<
      string,
      { key: string; style: Record<string, string>; entries: [string, string, number][] }[]
    >(),
    indices = new Map(dictionary.map((p, i) => [p, i]));
  const scalar = (v: Ref) => (typeof v === 'number' ? String(v).length : v.length + 2);
  const size = (pairs: Ref[]) => 2 + pairs.reduce<number>((n, v) => n + scalar(v), 0) + Math.max(0, pairs.length - 1);
  for (const [key, style] of Object.entries(styles)) {
    const entries = Object.entries(style).map(([p, v]): [string, string, number] => [p, v, indices.get(p)!]),
      group = propertyGroup(entries[0][0]);
    let packed: PackedStyle = entries.flatMap(([, v, p]) => [p, v]);
    let length = size(packed);
    for (const other of previous.get(group) ?? []) {
      const diff = entries.filter(([p, v]) => other.style[p] !== v).flatMap(([, v, p]) => [p, v]);
      const removed = other.entries.filter(([p]) => !(p in style)).map(([, , p]) => p);
      const candidateLength = 2 + scalar(other.key) + 1 + size(diff) + (removed.length ? 1 + size(removed) : 0);
      if (candidateLength < length) {
        packed = [other.key, diff, ...(removed.length ? [removed] : [])];
        length = candidateLength;
      }
    }
    const peers = previous.get(group) ?? [];
    peers.push({ key, style, entries });
    previous.set(group, peers);
    (styles as unknown as Record<string, PackedStyle>)[key] = packed;
  }
}
function unpackStyles(styles: Record<string, PackedStyle>, dictionary: string[]) {
  const resolved = new Map<string, Record<string, string>>();
  function read(key: string): Record<string, string> {
    if (resolved.has(key)) return resolved.get(key)!;
    const row = styles[key];
    const based = typeof row[0] === 'string',
      pairs = (based ? row[1] : row) as StylePairs;
    const style = {
      ...(based ? read(row[0] as string) : {}),
      ...Object.fromEntries(
        Array.from({ length: pairs.length / 2 }, (_, i) => [
          dictionary[pairs[i * 2] as number],
          pairs[i * 2 + 1] as string,
        ]),
      ),
    };
    for (const p of based ? ((row[2] ?? []) as number[]) : []) delete style[dictionary[p]];
    resolved.set(key, style);
    return style;
  }
  for (const key of Object.keys(styles)) read(key);
  for (const [key, value] of resolved) (styles as unknown as InspectTables['styles'])[key] = value;
}

const round = (n: number) => Math.round(n * 100) / 100 || 0;
function moveGeometry(value: InspectGeometry | undefined, origin: number[], direction: number) {
  if (!value) return;
  const packed = value as unknown as PackedGeometry | Rect;
  const rect = (r: Rect | null) => {
    if (r) {
      r[0] = round(r[0] + direction * origin[0]);
      r[1] = round(r[1] + direction * origin[1]);
    }
  };
  if (Array.isArray(packed)) {
    rect(packed);
    return;
  }
  for (const field of ['box', 'visibleBox', 'clip'] as const) if (packed[field]) rect(packed[field]!);
  for (const r of packed.clientRects ?? []) rect(r);
}
function localAddresses<T>(value: T, map: ReadonlyMap<string, string>, key = ''): T {
  if (key === 'attributes' && value)
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        ['href', 'for', 'aria-labelledby', 'aria-describedby'].includes(k) ? localAddresses(v, map, 'element') : v,
      ]),
    ) as T;
  if (typeof value === 'string' && addressFields.has(key))
    return value.replace(/(?:^|(?<=#))(?:e[0-9a-z]+|@\d+)(?=::|\/text-|$)/g, id => map.get(id) ?? id) as T;
  if (Array.isArray(value)) return value.map(v => localAddresses(v, map, key)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localAddresses(v, map, k)])) as T;
  return value;
}
function templateScene(scene: InspectScene, tables: { templates: Record<string, SceneTemplate> }) {
  const nodes = new Map(scene.elements.map(e => [e.id, e])),
    groups = new Map<string, TemplateProbe>(),
    ownText = new Map<string, unknown[][]>(),
    textKeys = new Map<string, string>();
  for (const r of scene.runs) {
    const id = r.element.replace(/::.+$/, ''),
      rows = ownText.get(id) ?? [];
    rows.push([r.kind, r.raw, r.normalized, r.style]);
    ownText.set(id, rows);
  }
  function textKey(e: InspectElement): string {
    if (!textKeys.has(e.id))
      textKeys.set(
        e.id,
        JSON.stringify([
          ownText.get(e.id) ?? [],
          ...(e.children ?? []).filter(id => nodes.has(id)).map(id => textKey(nodes.get(id)!)),
        ]),
      );
    return textKeys.get(e.id)!;
  }
  const probes = new Map<string, string>(),
    counts = new Map<string, number>();
  for (const e of scene.elements)
    if (e.children?.length && e.geometry?.box) {
      const key = JSON.stringify([e.tag, e.namespace, e.style, e.role, e.name, e.resource, textKey(e)]);
      probes.set(e.id, key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  for (const root of scene.elements) {
    if ((counts.get(probes.get(root.id)!) ?? 0) < 2) continue;
    if (!root.children?.length || !root.geometry?.box) continue;
    const subtree: InspectElement[] = [];
    function visit(e: InspectElement) {
      subtree.push(e);
      for (const id of e.children ?? []) if (nodes.has(id)) visit(nodes.get(id)!);
    }
    visit(root);
    const ids = subtree.map(e => e.id),
      mapping = new Map(ids.map((id, i) => [id, '@' + i])),
      origin = (root.geometry.box as unknown as Rect).slice(0, 2);
    const ownRuns = scene.runs.filter(r => ids.includes(r.element.replace(/::.+$/, '')));
    const normalized = localAddresses({ elements: subtree, runs: ownRuns }, mapping);
    normalized.elements[0].parent = '$parent';
    for (const e of normalized.elements) {
      moveGeometry(e.geometry, origin, -1);
      if (e.owner === root.owner && e.owner) e.owner = '$owner';
    }
    for (const r of normalized.runs)
      for (const f of r.fragments)
        for (const b of f.boxes) {
          b.x = round(b.x - origin[0]);
          b.y = round(b.y - origin[1]);
        }
    const key = JSON.stringify(normalized),
      group = groups.get(key) ?? { definition: normalized, items: [] };
    group.items.push({ root, ids, origin, at: scene.elements.indexOf(root) });
    groups.set(key, group);
  }
  const removed = new Set<string>(),
    removedRuns = new Set<string>();
  for (const group of [...groups.values()].sort(
    (a, b) => b.definition.elements.length - a.definition.elements.length,
  )) {
    const available = group.items.filter(i => i.ids.every(id => !removed.has(id)));
    if (available.length < 2) continue;
    const key = 't' + Object.keys(tables.templates).length;
    const instances = available.map(i => ({
      at: i.at,
      template: key,
      ids: i.ids,
      origin: i.origin,
      parent: i.root.parent ?? null,
      ...(i.root.owner ? { owner: i.root.owner } : {}),
    }));
    const oldBytes = available.reduce((n: number, i) => n + JSON.stringify(i.ids.map(id => nodes.get(id))).length, 0),
      newBytes = JSON.stringify(group.definition).length + JSON.stringify(instances).length;
    if (newBytes >= oldBytes) continue;
    tables.templates[key] = group.definition;
    scene.instances.push(...instances);
    for (const i of available)
      for (const id of i.ids) {
        removed.add(id);
        for (const r of scene.runs) if (r.element === id || r.element.startsWith(id + '::')) removedRuns.add(r.id);
      }
  }
  scene.elements = scene.elements.filter(e => !removed.has(e.id));
  scene.runs = scene.runs.filter(r => !removedRuns.has(r.id));
  scene.instances.sort((a, b) => a.at - b.at);
}
function expandTemplates(scene: PackedScene, tables: PackTables) {
  if (!scene.instances.length) return;
  const nodes = scene.elements;
  for (const instance of scene.instances) {
    const packedDefinition = clone(tables.templates[instance.template]);
    const context = { tables: tables as PackSceneContext['tables'], partInstances: [] };
    unpackScene(packedDefinition, { ...context, selection: { fields: [] } });
    const definition = packedDefinition as unknown as InspectScene;
    const map = new Map(instance.ids.map((id, i) => ['@' + i, id as string]));
    const { elements, runs } = localAddresses(definition, map);
    elements[0].parent = instance.parent as string | null;
    for (const e of elements) {
      moveGeometry(e.geometry, instance.origin, 1);
      if (e.owner === '$owner') e.owner = instance.owner as string | undefined;
    }
    for (const r of runs)
      for (const f of r.fragments)
        for (const b of f.boxes) {
          b.x = round(b.x + instance.origin[0]);
          b.y = round(b.y + instance.origin[1]);
        }
    const expanded = { context: [], elements, runs };
    packScene(expanded, context);
    const packed = expanded as unknown as PackedScene;
    elementTypes(packed, tables);
    nodes.splice(instance.at, 0, ...packed.elements);
    scene.runs.push(...packed.runs);
  }
  if (scene.runOrder) {
    const order = new Map(scene.runOrder.map((id, i) => [id, i]));
    scene.runs.sort((a, b) => order.get(rowId(a))! - order.get(rowId(b))!);
    delete scene.runOrder;
  }
  scene.instances = [];
}

const addressFields = new Set([
  'id',
  'parent',
  'children',
  'roots',
  'element',
  'elements',
  'root',
  'href',
  'for',
  'aria-labelledby',
  'aria-describedby',
  'text',
  'runs',
  'removed',
  'order',
  'ids',
]);
function addresses<T>(value: T, map: ReadonlyMap<string, string>, encode: boolean, key = ''): T {
  if (key === 'attributes' && value) {
    const links = new Set(['href', 'for', 'aria-labelledby', 'aria-describedby']);
    const link = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(link);
      if (!encode && v && typeof v === 'object' && 'literal' in v) return v.literal;
      if (
        encode &&
        typeof v === 'string' &&
        !/e1_[a-f0-9]{24}/.test(v) &&
        /^#?(?:e[0-9a-z]+|\d+)(?=::|\/text-|$)/.test(v)
      )
        return { literal: v };
      return addresses(v, map, encode, 'element');
    };
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, links.has(k) ? link(v) : v])) as T;
  }
  if (typeof value === 'string')
    return addressFields.has(key)
      ? (value.replace(
          encode ? /e1_[a-f0-9]{24}/g : /(?:^|(?<=#))e[0-9a-z]+(?=::|\/text-|$)/g,
          id => map.get(id) ?? id,
        ) as T)
      : value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = addresses(value[i], map, encode, key);
    return value;
  }
  if (value && typeof value === 'object') {
    const entries = value as Record<string, unknown>;
    for (const k of Object.keys(entries)) entries[k] = addresses(entries[k], map, encode, k);
    return value;
  }
  return value;
}

function indexTables(data: CodecInspection, encode: boolean) {
  const names = ['values', 'styles', 'references', 'parts', 'resources', 'identities', 'duplicates'] as const;
  const prefixes = {
    values: 'v',
    styles: 's',
    references: 'r',
    parts: 'p',
    resources: 'r',
    identities: 'e',
    duplicates: 'd',
  };
  const maps = Object.fromEntries(
    names.map(name => [
      name,
      new Map<Ref, Ref>(
        encode
          ? Object.keys(data.tables[name] ?? {}).map((k, i) => [k, i])
          : ((data.tables[name] as unknown[] | undefined) ?? []).map((_, i) => [
              i,
              prefixes[name] + (name === 'identities' ? i.toString(36) : i),
            ]),
      ),
    ]),
  ) as Record<(typeof names)[number], Map<Ref, Ref>>;
  if (!encode)
    data.partInstances = (data.partInstances as PartTuple[]).map(([part, root, parent], i) => ({
      id: 'i' + i,
      part,
      root,
      parent: parent === null ? null : 'i' + parent,
    }));
  const owners = new Map<Ref, Ref>((data.partInstances as WirePart[]).map((p, i) => (encode ? [p.id, i] : [i, p.id])));
  const ref = (name: (typeof names)[number], key: Ref) => maps[name].get(key) ?? key;
  function address<T extends Ref | null>(value: T): T extends null ? null : Ref {
    if (encode && typeof value === 'string') {
      if (maps.identities.has(value)) return ref('identities', value) as T extends null ? null : Ref;
      return value.replace(/(?:^|(?<=#))e[0-9a-z]+(?=::|\/text-|$)/g, key =>
        String(ref('identities', key)),
      ) as T extends null ? null : Ref;
    }
    if (!encode) {
      if (typeof value === 'number') return ref('identities', value) as T extends null ? null : Ref;
      if (typeof value === 'string')
        return value.replace(
          /(?:^|(?<=#))\d+(?=::|\/text-|$)/g,
          key => ref('identities', Number(key)) as string,
        ) as T extends null ? null : Ref;
    }
    return value as unknown as T extends null ? null : Ref;
  }
  function node(row: PackedElement) {
    row[0] = address(row[0]);
    row[2] = row[2].map(address);
    if (row[3]) row[3] = row[3].map(k => ref('styles', k));
    const e = row[5];
    if (!e) return;
    if (e.owner !== undefined && e.owner !== null) e.owner = owners.get(e.owner);
    if (e.markers) e.markers = e.markers.map(k => ref('parts', k));
    if (e.resource !== undefined) e.resource = ref('resources', e.resource);
    if (e.backgrounds) e.backgrounds = e.backgrounds.map(k => ref('resources', k));
    if (e.text) e.text = e.text.map(address);
    for (const p of e.pseudo ?? []) {
      p.id = address(p.id);
      if (p.style) p.style = p.style.map(k => ref('styles', k));
      if (p.text) p.text = p.text.map(address);
    }
    for (const k of ['href', 'for', 'aria-labelledby', 'aria-describedby'])
      if (e.attributes?.[k])
        e.attributes[k] = Array.isArray(e.attributes[k])
          ? (e.attributes[k] as Ref[]).map(address)
          : address(e.attributes[k] as Ref);
  }
  function run(r: PackedRun) {
    r.element = address(r.element);
    if (r.id) r.id = address(r.id);
    if (r.style) r.style = r.style.map(k => ref('styles', k));
    for (const f of r.fragments ?? []) f.element = address(f.element);
  }
  function scene(s: PackedScene) {
    if (s.roots) s.roots = s.roots.map(address);
    s.context.forEach(node);
    s.elements.forEach(node);
    s.runs.forEach(run);
    if (s.runOrder) s.runOrder = s.runOrder.map(address);
    for (const i of s.instances ?? []) {
      i.ids = i.ids.map(address);
      i.parent = address(i.parent);
      if (i.owner !== undefined) i.owner = owners.get(i.owner);
    }
  }
  scene(data.baseline);
  for (const definition of Object.values(data.tables.templates)) scene(definition);
  if (data.delta) {
    const d = data.delta;
    if (d.roots) d.roots = d.roots.map(address);
    for (const field of ['elements', 'context', 'runs'] as const)
      if (d[field]) {
        const diff = d[field];
        if (diff.removed) diff.removed = diff.removed.map(address);
        if (diff.order) diff.order = diff.order.map(address);
        for (const row of diff.styles ?? []) {
          row[0] = address(row[0]);
          for (let i = 2; i < row.length; i += 2) row[i] = ref('styles', row[i]);
        }
        for (const r of diff.added ?? []) {
          if (field === 'runs') run(r as PackedRun);
          else node(r as PackedElement);
        }
        for (const r of diff.changed ?? []) {
          r.id = address(r.id);
          if (field === 'runs') {
            if (r.style) r.style = r.style.map(k => ref('styles', k));
            if (r.element !== undefined) r.element = address(r.element);
          } else {
            if (r[2]) r[2] = r[2].map(address);
            if (r[3]) r[3] = r[3].map(k => ref('styles', k));
            if (r[5]) {
              const fake = [null, null, [], null, null, r[5]] as unknown as PackedElement;
              node(fake);
            }
          }
        }
      }
  }
  for (const m of data.matches) {
    m.element = address(m.element);
    if (m.runs) m.runs = m.runs.map(address);
  }
  for (const l of data.limitations) l.elements = l.elements.map(address);
  for (const p of data.partInstances as WirePart[]) {
    p.part = ref('parts', p.part);
    p.root = address(p.root);
  }
  if (encode)
    data.partInstances = (data.partInstances as WirePart[]).map(p => [
      p.part,
      p.root,
      p.parent === null ? null : owners.get(p.parent)!,
    ]);
  for (const value of Object.values(data.tables.values as WireTable<PackedValue>))
    if (Array.isArray(value)) value[1] = value[1].map(k => ref('references', k));
  for (const row of Object.values(data.tables.styles as WireTable<PackedStyle>)) {
    const based = encode ? typeof row[0] === 'string' : Array.isArray(row[0]),
      pairs = (based ? row[1] : row) as StylePairs;
    if (based) row[0] = encode ? [ref('styles', row[0] as Ref)] : ref('styles', (row[0] as [Ref])[0]);
    for (let i = 1; i < pairs.length; i += 2) pairs[i] = ref('values', pairs[i]);
  }
  for (const row of Object.values(data.tables.identities)) {
    if (row.length === 2) row[0] = ref('identities', row[0]);
    if (Array.isArray(row[3])) row[3][0] = ref('duplicates', row[3][0]);
    else if (row[3]?.duplicate) row[3].duplicate[0] = ref('duplicates', row[3].duplicate[0]);
  }
  function urls<T>(v: T): T {
    if (typeof v === 'string')
      return v.replace(
        /url\(r(\d+)\)/g,
        (_, n) => 'url(' + (encode ? 'r' + ref('resources', 'r' + n) : ref('resources', Number(n))) + ')',
      ) as T;
    if (Array.isArray(v)) return v.map(urls) as T;
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, urls(x)])) as T;
    return v;
  }
  data.tables.values = urls(data.tables.values);
  for (const name of names) {
    const table = data.tables[name];
    if (!table) {
      if (encode) continue;
      delete (data.tables as Partial<PackTables>)[name];
      continue;
    }
    (data.tables as unknown as Record<string, unknown>)[name] = encode
      ? Object.values(table)
      : Object.fromEntries(Object.entries(table).map(([k, v]) => [ref(name, Number(k)), v]));
  }
}

function factTables(data: CodecInspection, encode: boolean) {
  const t = data.tables;
  const references = t.references as Record<string, PackedReference | InspectReference>;
  const resources = t.resources as Record<string, PackedResource | InspectResource>;
  if (encode) {
    for (const [key, r] of Object.entries(references as Record<string, InspectReference>)) {
      const flags = (r.kind === 'alias' ? 2 : r.kind === 'fallback' ? 4 : 0) | (r.inherited ? 1 : 0),
        extra: NonNullable<PackedReference[3]> = {};
      if (r.expression !== `var(${r.token})`) extra.expression = r.expression;
      if (r.via?.length) extra.via = r.via;
      if (r.localOverrides?.length) extra.localOverrides = r.localOverrides.map(d => [d.name, d.declaration]);
      if (r.basis) extra.basis = r.basis;
      references[key] = [
        r.token,
        t.properties.indexOf(r.property),
        flags,
        ...(Object.keys(extra).length ? [extra] : []),
      ];
    }
    if (Object.keys(t.tokens).length) {
      t.tokenSource = (Object.values(t.tokens)[0] as InspectToken).source;
      for (const [name, r] of Object.entries(t.tokens as Record<string, InspectToken>)) {
        const extra: Partial<InspectToken> = {};
        if (r.source !== t.tokenSource) extra.source = r.source;
        if (r.resolved !== r.declaration) extra.resolved = r.resolved;
        if (r.dark) {
          extra.dark = { ...r.dark };
        }
        t.tokens[name] = [r.line, r.declaration, ...(Object.keys(extra).length ? [extra] : [])];
      }
    }
    for (const r of Object.values(resources as Record<string, InspectResource>))
      if (r.svg) {
        (r as unknown as PackedResource).svg!.geometry = r.svg.geometry.map(n => [n.tag, n.attributes, n.children]);
        if (r.mime === 'image/svg+xml') delete r.mime;
      }
  } else {
    for (const [key, [token, p, flags, extra = {}]] of Object.entries(references as Record<string, PackedReference>)) {
      const { localOverrides, ...rest } = extra;
      references[key] = {
        token,
        property: t.properties[p],
        kind: flags & 4 ? 'fallback' : flags & 2 ? 'alias' : 'direct',
        expression: extra.expression ?? `var(${token})`,
        ...(flags & 1 ? { inherited: true } : {}),
        ...rest,
        ...(localOverrides
          ? { localOverrides: localOverrides.map(([name, declaration]) => ({ name, declaration })) }
          : {}),
      };
    }
    for (const [name, [line, declaration, extra = {}]] of Object.entries(t.tokens as Record<string, PackedToken>)) {
      const { dark, ...rest } = extra;
      t.tokens[name] = {
        source: t.tokenSource!,
        line,
        declaration,
        resolved: declaration,
        ...rest,
        ...(dark ? { dark } : {}),
      };
    }
    delete t.tokenSource;
    for (const r of Object.values(resources as Record<string, PackedResource>))
      if (r.svg) {
        r.mime ??= 'image/svg+xml';
        (r as unknown as InspectResource).svg!.geometry = r.svg.geometry.map(([tag, attributes, children], i) => ({
          id: 'g' + i,
          tag,
          attributes,
          children,
        }));
      }
  }
}

export function compactInspection(input: InspectData | CompactInspection) {
  return compact(input, true);
}

export type CompactInspection = CodecInspection & { encoding: 'compact' };

function compact(input: InspectData | CompactInspection, templates: boolean): InspectData | CompactInspection {
  if (input.encoding === 'compact' || input.mode === 'catalog') return input;
  let data = clone(input as InspectData);
  const packed = data as unknown as CompactInspection;
  packed.tables.a11y = [];
  const scenes = [data.baseline!, ...Object.values(data.additionalThemes)],
    identities: Record<string, IdentityRow> = {},
    ids = new Map<string, string>(),
    groups: Record<string, DuplicateGroup> = {},
    groupKeys = new Map<string, string>(),
    allNodes = new Map(scenes.flatMap(s => [...s.context, ...s.elements]).map(e => [e.id, e])),
    originalIdentity = new Map<string, InspectIdentity>();
  for (const scene of scenes)
    for (const e of [...scene.context, ...scene.elements])
      if (!ids.has(e.id)) {
        const key = 'e' + ids.size.toString(36),
          { guard, stability: s, duplicate, ...rest } = e.identity;
        const extra: IdentityExtra = rest;
        ids.set(e.id, key);
        originalIdentity.set(e.id, e.identity);
        const row: IdentityRow = [e.id, shortDigest(guard), stability.indexOf(s)];
        if (duplicate) {
          let group = groupKeys.get(duplicate.group);
          if (!group) {
            group = 'd' + groupKeys.size;
            groupKeys.set(duplicate.group, group);
            groups[group] = [shortDigest(duplicate.group), duplicate.count];
          }
          extra.duplicate = [group, duplicate.ordinal];
        }
        if (Object.keys(extra).length)
          row.push(Object.keys(extra).length === 1 && extra.duplicate ? extra.duplicate : extra);
        identities[key] = row;
      }
  for (const scene of scenes) {
    geometryScene(scene, true);
    sceneDefaults(scene, true, data.selection.fields);
    for (const e of [...scene.context, ...scene.elements])
      if (same(e.identity, originalIdentity.get(e.id))) delete (e as Partial<InspectElement>).identity;
  }
  for (const [full, key] of ids) {
    const e = allNodes.get(full)!,
      ownIdentity = originalIdentity.get(full)!;
    if (ownIdentity.stability === 'resource') {
      let parent = allNodes.get(e.parent!);
      while (parent && originalIdentity.get(parent.id)?.stability === 'resource') parent = allNodes.get(parent.parent!);
      if (parent) identities[key] = [ids.get(parent.id)!, ownIdentity.slot!];
    }
  }
  for (const [key, group] of Object.entries(groups)) {
    const members = Object.values(identities).filter(
      r => (Array.isArray(r[3]) ? r[3][0] : r[3]?.duplicate?.[0]) === key,
    );
    if (members.length && members.every(r => r[1] === members[0][1])) {
      group.push(members[0][1] as string);
      for (const row of members) (row as [Ref, string | null, number, (Duplicate | IdentityExtra)?])[1] = null;
    }
  }
  data = addresses(data, ids, true);
  packed.tables.identities = identities;
  if (Object.keys(groups).length) packed.tables.duplicates = groups;
  for (const [key, value] of Object.entries(data.tables.values))
    (packed.tables.values as Record<string, PackedValue>)[key] =
      value.attribution === 'raw' ? value.css : [value.css, value.refs ?? [], ...(value.reason ? [value.reason] : [])];
  const used = new Set([
    ...Object.values(data.tables.styles).flatMap(s => Object.keys(s)),
    ...Object.values(data.tables.references).map(r => r.property),
  ]);
  packed.tables.properties = [
    ...properties.filter(p => used.has(p)),
    ...[...used].filter(p => !properties.includes(p)).sort(),
  ];
  packStyles(data.tables.styles, packed.tables.properties);
  for (const ref of Object.values(data.tables.references)) if (ref.basis === 'authored_reference') delete ref.basis;
  for (const resource of Object.values(data.tables.resources)) if (resource.svg) delete resource.svg.definitions;
  const baselineBefore = templates ? { ...data.baseline!, instances: [] } : null;
  for (const scene of [data.baseline!, ...Object.values(data.additionalThemes)]) {
    packScene(scene, { tables: packed.tables as PackSceneContext['tables'], partInstances: data.partInstances });
    elementTypes(scene as unknown as PackedScene, packed.tables);
  }
  packed.delta = Object.keys(data.additionalThemes).length
    ? {
        theme: Object.keys(data.additionalThemes)[0],
        ...sceneDelta(packed.baseline, Object.values(packed.additionalThemes!)[0]),
      }
    : null;
  delete packed.additionalThemes;
  if (baselineBefore) {
    baselineBefore.runOrder = baselineBefore.runs.map(r => r.id);
    templateScene(baselineBefore, data.tables as { templates: Record<string, SceneTemplate> });
  }
  if (baselineBefore?.instances.length) {
    packScene(baselineBefore, {
      tables: packed.tables as PackSceneContext['tables'],
      partInstances: data.partInstances,
    });
    elementTypes(baselineBefore as unknown as PackedScene, packed.tables);
    data.baseline = baselineBefore;
    for (const definition of Object.values(data.tables.templates) as InspectScene[]) {
      definition.context = [];
      definition.instances = [];
      packScene(definition, { tables: packed.tables as PackSceneContext['tables'], partInstances: data.partInstances });
      elementTypes(definition as unknown as PackedScene, packed.tables);
    }
  }
  factTables(packed, true);
  indexTables(packed, true);
  data.encoding = 'compact';
  if (templates && Object.keys(data.tables.templates).length) {
    const ordinary = compact(input, false);
    if (Buffer.byteLength(JSON.stringify(ordinary)) <= Buffer.byteLength(JSON.stringify(data))) return ordinary;
  }
  return packed;
}

export function expandInspection(input: InspectData | CompactInspection): InspectData {
  if (input.encoding !== 'compact') return clone(input as InspectData);
  const packed = clone(input as CompactInspection);
  let data = packed as unknown as InspectData;
  indexTables(packed, false);
  factTables(packed, false);
  expandTemplates(packed.baseline, packed.tables);
  packed.additionalThemes = packed.delta ? { [packed.delta.theme]: applyDelta(packed.baseline, packed.delta) } : {};
  for (const scene of [packed.baseline, ...Object.values(packed.additionalThemes)])
    unpackScene(scene, {
      tables: packed.tables as PackSceneContext['tables'],
      selection: data.selection,
      partInstances: data.partInstances,
    });
  const identities = packed.tables.identities as Record<string, IdentityRow>,
    ids = new Map<string, string>(),
    resolvedMetadata = new Map<string, InspectIdentity>();
  const nodes = new Map(
    [data.baseline!, ...Object.values(data.additionalThemes)]
      .flatMap(s => [...s.context, ...s.elements])
      .map(e => [e.id, e]),
  );
  function identity(key: string): InspectIdentity {
    if (resolvedMetadata.has(key)) return resolvedMetadata.get(key)!;
    const row = identities[key];
    if (row.length === 2) {
      identity(row[0] as string);
      const e = nodes.get(key)!,
        resource = resourceSlotIdentity(
          ids.get(row[0] as string)!,
          row[1],
          e.tag,
          e.namespace === 'svg' ? 'http://www.w3.org/2000/svg' : (e.namespace ?? 'http://www.w3.org/1999/xhtml'),
        );
      ids.set(key, resource.id);
      resolvedMetadata.set(key, resource.identity);
      return resource.identity;
    }
    const duplicate = Array.isArray(row[3]) ? row[3] : row[3]?.duplicate;
    ids.set(key, row[0] as string);
    const value = {
      stability: stability[row[2]],
      guard: fullDigest(row[1] ?? (packed.tables.duplicates as Record<string, DuplicateGroup>)[duplicate![0]][2]!),
    };
    resolvedMetadata.set(key, value);
    return value;
  }
  const metadata = new Map(Object.keys(identities).map(key => [key, identity(key)]));
  for (const scene of [data.baseline!, ...Object.values(data.additionalThemes)]) {
    sceneDefaults(scene, false, data.selection.fields);
    for (const e of [...scene.context, ...scene.elements]) {
      const [, , , rawExtra = {}] = identities[e.id],
        extra = Array.isArray(rawExtra) ? { duplicate: rawExtra } : rawExtra,
        { duplicate, ...rest } = extra;
      if (!e.identity)
        e.identity =
          identities[e.id].length === 2
            ? resourceSlotIdentity(
                ids.get(identities[e.id][0] as string)!,
                identities[e.id][1] as number,
                e.tag,
                e.namespace === 'svg'
                  ? 'http://www.w3.org/2000/svg'
                  : e.namespace === 'html'
                    ? 'http://www.w3.org/1999/xhtml'
                    : e.namespace,
              ).identity
            : { ...metadata.get(e.id)!, ...rest };
      if (duplicate) {
        const [group, count] = (packed.tables.duplicates as Record<string, DuplicateGroup>)[duplicate[0]];
        e.identity.duplicate = { group: fullDigest(group), ordinal: duplicate[1], count };
      }
    }
    geometryScene(scene, false);
  }
  delete (packed.tables as Partial<PackTables>).identities;
  delete packed.tables.duplicates;
  delete packed.tables.a11y;
  delete packed.tables.elementTypes;
  data.tables.templates = {};
  for (const [key, value] of Object.entries(packed.tables.values as Record<string, PackedValue>))
    data.tables.values[key] =
      typeof value === 'string'
        ? { css: value, attribution: 'raw' }
        : {
            css: value[0],
            attribution: value[2] ? 'unresolved' : 'references',
            ...(value[1].length ? { refs: value[1] as string[] } : {}),
            ...(value[2] ? { reason: value[2] } : {}),
          };
  unpackStyles(packed.tables.styles as Record<string, PackedStyle>, packed.tables.properties);
  delete (packed.tables as Partial<PackTables>).properties;
  for (const ref of Object.values(data.tables.references)) ref.basis ??= 'authored_reference';
  for (const resource of Object.values(data.tables.resources))
    if (resource.svg)
      resource.svg.definitions = resource.svg.geometry.filter(d =>
        ['defs', 'linearGradient', 'radialGradient', 'mask', 'clipPath'].includes(d.tag),
      );
  data = addresses(data, ids, false);
  data.delta = null;
  data.encoding = 'expanded';
  return data;
}
