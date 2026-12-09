import { parse, type FlowchartModel, type SequenceModel } from 'pele';
import { buildArch, inspectArch, vocabulary, type ArchBuildOptions, type StateDiagram } from './arch.ts';
import { readFileSync } from 'node:fs';
import { readBase, type GitRevision } from './arch-git.ts';
import { escape } from './html.ts';

import type { ProjectConfig } from './config.ts';

type Model = ReturnType<typeof parse>;
type DiffClass = 'added' | 'changed' | 'removed';
type Overlay = {
  model: Model;
  nodes: Map<string, DiffClass>;
  edges: Map<string, DiffClass>;
  changes: string[];
  classes: DiffClass[];
  unsupported?: string;
};
type DiffEdge = {
  start: string;
  end: string;
  text: string;
  type?: string;
  stroke?: string;
  parent?: string;
  diff?: DiffClass;
};
type FlowGroup = FlowchartModel['subgraphs'][number];
type FlowNode = FlowchartModel['nodes'] extends Map<string, infer N> ? N : never;
type FlowElement = { kind: 'node'; value: FlowNode } | { kind: 'subgraph'; value: FlowGroup };
type Message = SequenceModel['messages'][number] & { diff?: DiffClass; classes?: string | string[] };
const diffClasses: DiffClass[] = ['added', 'changed', 'removed'];
const words = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value.join(' ') : (value ?? '')).split(/[\s,]+/).filter(Boolean);
const addClass = <K extends string>(object: Partial<Record<K, string | string[]>>, key: K, name: DiffClass) => {
  object[key] = Array.isArray(object[key]) ? [...words(object[key]), name] : [...words(object[key]), name].join(' ');
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const labelDetail = (text: string | undefined) => (text?.trim() ? `: ${text}` : '');
const diffLabel = (name: string, text: string) =>
  name !== 'changed' && text?.trim() ? `${name === 'added' ? '+' : '-'} ${text}` : text;
function changeDetail(
  oldLabel: string,
  label: string,
  oldParent: string | undefined,
  parent: string | undefined,
  oldShape: string | undefined,
  shape: string | undefined,
) {
  const changes = [];
  if (oldLabel !== label) changes.push(`${oldLabel} -> ${label}`);
  if (oldParent !== parent) changes.push(`parent ${oldParent ?? 'root'} -> ${parent ?? 'root'}`);
  if (oldShape !== shape) changes.push(`shape ${oldShape} -> ${shape}`);
  return changes.join('; ') || 'structure changed';
}
const identityEdges = <Edge extends DiffEdge>(edges: Edge[]) => {
  const counts = new Map<string, number>();
  return new Map(
    edges.map(edge => {
      const pair = JSON.stringify([edge.start, edge.end]),
        index = counts.get(pair) ?? 0;
      counts.set(pair, index + 1);
      return [JSON.stringify([edge.start, edge.end, index]), edge];
    }),
  );
};
function compareNodes<Node>(
  current: Map<string, Node>,
  base: Map<string, Node>,
  describe: (node: Node) => [string, string],
  kind: string,
  result: Overlay,
  insert: (id: string, node: Node) => void,
) {
  for (const [id, node] of current) {
    const old = base.get(id),
      name = !old ? 'added' : same(describe(node), describe(old)) ? null : 'changed';
    if (name) {
      result.nodes.set(id, name);
      result.changes.push(
        `${name === 'added' ? '+' : '~'} ${kind} ${id}${name === 'changed' ? `: ${changeDetail(describe(old!)[0], describe(node)[0], undefined, undefined, describe(old!)[1], describe(node)[1])}` : ''}`,
      );
    }
  }
  for (const [id, node] of base)
    if (!current.has(id)) {
      insert(id, structuredClone(node));
      result.nodes.set(id, 'removed');
      result.changes.push(`- ${kind} ${id}`);
    }
}
function compareEdges<Edge extends DiffEdge>(current: Edge[], base: Edge[], kind: string, result: Overlay) {
  const oldEdges = identityEdges(base),
    newEdges = identityEdges(current);
  for (const [key, edge] of newEdges) {
    const old = oldEdges.get(key),
      name = !old
        ? 'added'
        : !same([old.text, old.type, old.stroke, old.parent], [edge.text, edge.type, edge.stroke, edge.parent])
          ? 'changed'
          : null;
    if (name) {
      edge.diff = name;
      const detail =
        name === 'changed'
          ? changeDetail(
              old!.text,
              edge.text,
              old!.parent,
              edge.parent,
              `${old!.type ?? ''}/${old!.stroke ?? ''}`,
              `${edge.type ?? ''}/${edge.stroke ?? ''}`,
            )
          : edge.text;
      result.changes.push(`${name === 'added' ? '+' : '~'} ${kind} ${edge.start} -> ${edge.end}${labelDetail(detail)}`);
    }
  }
  for (const [key, edge] of oldEdges)
    if (!newEdges.has(key)) {
      const ghost = structuredClone(edge);
      ghost.diff = 'removed';
      current.push(ghost);
      result.changes.push(`- ${kind} ${edge.start} -> ${edge.end}${labelDetail(edge.text)}`);
    }
  return current;
}
function flowchart(model: FlowchartModel, base: FlowchartModel | null, result: Overlay) {
  const groups = new Map(model.subgraphs.map(g => [g.id, g])),
    oldGroups = new Map((base?.subgraphs ?? []).map(g => [g.id, g]));
  const parents = (groups: Map<string, FlowGroup>) =>
    new Map([...groups].flatMap(([id, g]) => g.nodes.map(child => [child, id] as const)));
  const parent = parents(groups),
    oldParent = parents(oldGroups),
    currentGroups = new Set(groups.keys());
  // Why: Pele emits a placeholder entry in model.nodes for edge-referenced subgraphs; deduplicate against subgraphs.
  const elements = (nodes: Map<string, FlowNode>, groups: Map<string, FlowGroup>) =>
    new Map<string, FlowElement>([
      ...[...nodes].filter(([id]) => !groups.has(id)).map(([id, value]) => [id, { kind: 'node', value }] as const),
      ...[...groups].map(([id, value]) => [id, { kind: 'subgraph', value }] as const),
    ]);
  const current = elements(model.nodes, groups),
    old = elements(base?.nodes ?? new Map(), oldGroups);
  const describe = (element: FlowElement, parent?: string): [string, string, string | undefined] => [
    element.kind === 'subgraph' ? element.value.title : (element.value.text ?? element.value.id),
    element.kind === 'subgraph' ? 'group' : (element.value.type ?? 'square'),
    parent,
  ];
  for (const [id, element] of current) {
    const previous = old.get(id),
      name = !previous
        ? 'added'
        : same(describe(element, parent.get(id)), describe(previous, oldParent.get(id)))
          ? null
          : 'changed';
    if (name) {
      result.nodes.set(id, name);
      result.changes.push(
        `${name === 'added' ? '+' : '~'} ${element.kind} ${id}${previous ? `: ${changeDetail(describe(previous)[0], describe(element)[0], oldParent.get(id), parent.get(id), describe(previous)[1], describe(element)[1])}` : ''}`,
      );
    }
  }
  for (const [id, element] of old)
    if (!current.has(id)) {
      const ghost = structuredClone(element.value);
      if (element.kind === 'subgraph') {
        (ghost as FlowGroup).nodes = [];
        groups.set(id, ghost as FlowGroup);
        if (base!.nodes.has(id)) model.nodes.set(id, structuredClone(base!.nodes.get(id)!));
      } else model.nodes.set(id, ghost as FlowNode);
      result.nodes.set(id, 'removed');
      result.changes.push(`- ${element.kind} ${id}`);
      if (currentGroups.has(oldParent.get(id)!)) parent.set(id, oldParent.get(id)!);
    }
  for (const g of groups.values()) g.nodes = [];
  for (const [child, id] of parent) if (groups.has(id)) groups.get(id)!.nodes.push(child);
  model.subgraphs = [...groups.values()];
  const flow = model as FlowchartModel & {
    subgraphLookup: Map<string, FlowGroup>;
    members: Set<string>;
    edgeById: Map<string, FlowchartModel['edges'][number]>;
  };
  flow.subgraphLookup = groups;
  flow.members = new Set(parent.keys());
  for (const [id, name] of result.nodes) addClass((groups.get(id) ?? model.nodes.get(id))!, 'classes', name);
  const toEdge = (e: FlowchartModel['edges'][number]): FlowchartModel['edges'][number] & DiffEdge => ({
    ...e,
    text: e.text ?? '',
  });
  const edges = (model.edges = compareEdges(model.edges.map(toEdge), (base?.edges ?? []).map(toEdge), 'edge', result));
  const used = new Set();
  for (const [i, edge] of edges.entries()) {
    if (!edge.id || used.has(edge.id)) edge.id = `adg-overlay-edge${i}`;
    used.add(edge.id);
    if (edge.diff) {
      if (edge.stroke === 'invisible') edge.stroke = 'normal';
      addClass(edge, 'classes', edge.diff);
      result.edges.set(edge.id, edge.diff);
      edge.text = diffLabel(edge.diff, edge.text);
    }
  }
  flow.edgeById = new Map(edges.map(edge => [edge.id!, edge]));
}
function state(model: StateDiagram, base: StateDiagram | null, result: Overlay) {
  const originalNodes = new Map(model.graph.nodes.map(node => [node.id, node])),
    oldNodes = new Map((base?.graph.nodes ?? []).map(node => [node.id, node]));
  const currentIds = new Set(originalNodes.keys());
  const label = (node: StateDiagram['graph']['nodes'][number]) =>
    [node.label, ...(node.description ?? [])].filter(Boolean).join(': ');
  for (const [id, node] of originalNodes) {
    const old = oldNodes.get(id),
      name = !old
        ? 'added'
        : same(
              [node.label, node.description, node.parentId, node.shape, node.isGroup],
              [old.label, old.description, old.parentId, old.shape, old.isGroup],
            )
          ? null
          : 'changed';
    if (name) {
      result.nodes.set(id, name);
      result.changes.push(
        `${name === 'added' ? '+' : '~'} state ${id}${old ? `: ${changeDetail(label(old), label(node), old.parentId, node.parentId, old.shape, node.shape)}` : ''}`,
      );
    }
  }
  for (const [id, node] of oldNodes)
    if (!originalNodes.has(id)) {
      const ghost = structuredClone(node);
      if (!currentIds.has(ghost.parentId!)) delete ghost.parentId;
      model.graph.nodes.push(ghost);
      result.nodes.set(id, 'removed');
      result.changes.push(`- state ${id}`);
    }
  for (const node of model.graph.nodes)
    if (result.nodes.has(node.id)) addClass(node, 'cssClasses', result.nodes.get(node.id)!);
  const transitions = (source: StateDiagram | null) => {
    const parents: (string | undefined)[] = [];
    const visit = (doc: StateDiagram['rootDoc'] | undefined, parent: string | undefined) => {
      for (const stmt of doc ?? []) {
        const item = stmt as { stmt?: string; doc?: StateDiagram['rootDoc']; id?: string };
        if (item.stmt === 'relation') parents.push(parent);
        if (item.doc) visit(item.doc, item.id);
      }
    };
    visit(source?.rootDoc, undefined);
    return (source?.graph.edges ?? []).map((edge, index): StateDiagram['graph']['edges'][number] & DiffEdge => ({
      ...edge,
      text: edge.label ?? '',
      parent: parents[index],
    }));
  };
  const edges = compareEdges(transitions(model), transitions(base), 'transition', result);
  model.graph.edges = edges.map((edge, i) => {
    edge.id = `edge${i}`;
    edge.label = edge.text;
    if (edge.diff) {
      addClass(edge, 'classes', edge.diff);
      result.edges.set(edge.id, edge.diff);
      edge.label = diffLabel(edge.diff, edge.text);
    }
    return edge;
  });
}
function sequence(model: SequenceModel, base: SequenceModel | null, result: Overlay) {
  const oldActors = base?.actors ?? new Map();
  compareNodes(
    model.actors,
    oldActors,
    a => [a.description, a.type],
    'participant',
    result,
    (id, node) => {
      const box = node.box && model.boxes.find(box => box.name === node.box!.name);
      node.box = box;
      if (box) box.actorKeys.push(id);
      model.actors.set(id, node);
    },
  );
  const actors = [...model.actors];
  actors.forEach(([, actor], i) => {
    actor.prevActor = actors[i - 1]?.[0];
    actor.nextActor = actors[i + 1]?.[0];
  });
  for (const [id, name] of result.nodes)
    addClass(model.actors.get(id) as { classes?: string | string[] }, 'classes', name);
  const all = model.messages,
    isMessage = (m: Message): m is Message & { message: string } =>
      m.from !== undefined && m.to !== undefined && typeof m.message === 'string';
  const current = all.filter(isMessage),
    old = (base?.messages ?? []).filter(isMessage),
    key = (m: Message) => JSON.stringify([m.from, m.to, m.message]);
  const rows = Array.from({ length: old.length + 1 }, () => new Uint32Array(current.length + 1));
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = current.length - 1; j >= 0; j--)
      rows[i][j] = key(old[i]) === key(current[j]) ? 1 + rows[i + 1][j + 1] : Math.max(rows[i + 1][j], rows[i][j + 1]);
  const aligned: (Message & { message: string })[] = [];
  let i = 0,
    j = 0;
  while (i < old.length || j < current.length) {
    if (i < old.length && j < current.length && key(old[i]) === key(current[j])) {
      aligned.push({ ...current[j++] });
      i++;
    } else if (
      i < old.length &&
      j < current.length &&
      old[i].from === current[j].from &&
      old[i].to === current[j].to &&
      rows[i][j] === rows[i + 1][j + 1]
    ) {
      aligned.push({ ...old[i++], diff: 'removed' }, { ...current[j++], diff: 'added' });
    } else if (i < old.length && (j === current.length || rows[i + 1][j] >= rows[i][j + 1]))
      aligned.push({ ...old[i++], diff: 'removed' });
    else aligned.push({ ...current[j++], diff: 'added' });
  }
  const merged: typeof aligned = [];
  for (let n = 0; n < aligned.length; n++) {
    const a = aligned[n],
      b = aligned[n + 1];
    if (a.diff && b?.diff && a.diff !== b.diff && a.from === b.from && a.to === b.to) {
      const next = a.diff === 'added' ? a : b,
        previous = a.diff === 'removed' ? a : b;
      merged.push({ ...next, diff: 'changed' });
      result.changes.push(`~ message ${a.from} -> ${a.to}: ${previous.message} -> ${next.message}`);
      n++;
    } else {
      merged.push(a);
      if (a.diff)
        result.changes.push(`${a.diff === 'added' ? '+' : '-'} message ${a.from} -> ${a.to}${labelDetail(a.message)}`);
    }
  }
  const withControls: Message[] = [];
  let cursor = 0;
  for (const message of merged) {
    if (message.diff !== 'removed') {
      while (cursor < all.length && !isMessage(all[cursor])) withControls.push(all[cursor++]);
      cursor++;
    }
    withControls.push(message);
  }
  withControls.push(...all.slice(cursor));
  const positions = new Map<string, number>();
  model.messages = withControls.map((message, index) => {
    if (message.diff !== 'removed') positions.set(message.id, index);
    message.id = String(index);
    if (message.diff) {
      addClass(message, 'classes', message.diff);
      result.edges.set(`i${index}`, message.diff);
      message.message = diffLabel(message.diff, message.message as string);
    }
    return message;
  });
  for (const entries of [model.createdActors, model.destroyedActors])
    for (const [id, index] of entries) entries.set(id, positions.get(String(index)) ?? index);
}
function overlayModels(current: Model, base: Model | null = null) {
  // Why: Pele brands parse models internally, so mutate the current model in place to preserve its brand.
  const result: Overlay = { model: current, nodes: new Map(), edges: new Map(), changes: [], classes: [] };
  if (!['flowchart', 'state', 'sequence'].includes(current.type) || (base && base.type !== current.type)) {
    result.unsupported = `Proposal overlays are unsupported for ${base && base.type !== current.type ? 'a change of diagram type' : current.type}.`;
    return result;
  }
  if (current.type === 'flowchart') flowchart(current, base as FlowchartModel | null, result);
  else if (current.type === 'state') state(current as StateDiagram, base as StateDiagram | null, result);
  else if (current.type === 'sequence') sequence(current, base as SequenceModel | null, result);
  result.classes = diffClasses.filter(name => [...result.nodes.values(), ...result.edges.values()].includes(name));
  return result;
}
const decode = (value: string) =>
  value.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (_, s: string) =>
    s[0] === '#'
      ? String.fromCodePoint(parseInt(s.slice(s[1] === 'x' ? 2 : 1), s[1] === 'x' ? 16 : 10))
      : { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }[s as 'amp' | 'quot' | 'apos' | 'lt' | 'gt'],
  );
function stampOverlay(svg: string, overlay: Overlay) {
  return svg.replace(/<g\b[^>]*>/g, (tag: string) => {
    const classes = /\bclass="([^"]*)"/.exec(tag),
      id = /\bdata-id="([^"]*)"/.exec(tag);
    if (!classes || !id) return tag;
    const name = /\bpele-(?:edge|edge-label)\b/.test(classes[1])
      ? overlay.edges.get(decode(id[1]))
      : /\bpele-(?:node|cluster)\b/.test(classes[1])
        ? overlay.nodes.get(decode(id[1]))
        : null;
    return name ? tag.replace(classes[0], `class="${[...new Set([...words(classes[1]), name])].join(' ')}"`) : tag;
  });
}
function overlayStyles() {
  const shape = ':is(rect,path,polygon,circle,ellipse)';
  return `:root{--arch-added:var(--accent,#6a5ad0);--arch-changed:var(--accent,#6a5ad0);--arch-removed:var(--text-tertiary,#737373)}:root[data-theme="dark"]{--arch-added:var(--accent,#ab9fff);--arch-changed:var(--accent,#ab9fff);--arch-removed:var(--text-tertiary,#a3a3a3)}
${diffClasses
  .map(
    name => `[data-adg-arch] .pele :is(.pele-node,.pele-cluster).${name}>${shape}{stroke:var(--arch-${name});stroke-width:2.5px;stroke-dasharray:${name === 'changed' ? '4 3' : name === 'removed' ? '5 4' : 'none'}}
[data-adg-arch] .pele .pele-edge.${name},[data-adg-arch] .pele .pele-edge.${name}>:is(path,line,polyline){stroke:var(--arch-${name});stroke-width:2.25px;stroke-dasharray:${name === 'changed' ? '4 3' : name === 'removed' ? '5 4' : 'none'}}
[data-adg-arch] .pele .pele-edge.${name} .pele-marker{fill:var(--arch-${name});stroke:var(--arch-${name});stroke-dasharray:none}
[data-adg-arch] .pele .pele-edge-label.${name}{fill:var(--arch-${name})}`,
  )
  .join('\n')}
[data-adg-arch] .pele :is(.pele-node,.pele-cluster,.pele-edge).removed{opacity:.5}
[data-adg-arch] .pele .pele-edge-label.removed text{opacity:.5}
.arch-key.changed .arch-swatch{border:2.5px dashed var(--arch-color);background:transparent}.arch-key.added .arch-swatch{border-width:2.5px;background:transparent}.arch-key.removed .arch-swatch{border:2px dashed var(--arch-color);background:transparent;opacity:.5}
.arch-comparison{margin-bottom:16px;color:var(--text-secondary,var(--text));font-size:12px}`;
}
export async function buildOverlay(
  config: Pick<ProjectConfig, 'design'>,
  file: string,
  { base, browser, snapshot }: Omit<ArchBuildOptions, 'model'> & { base?: GitRevision } = {},
) {
  snapshot ??= new Map();
  const revision = base!;
  const old = await readBase(revision, file),
    bytes = readFileSync(file);
  snapshot.set(file, bytes);
  const text = bytes.toString('utf8');
  const checked = inspectArch(text, Infinity);
  if (checked.problems.length) throw Error(checked.problems.map(problem => problem.message).join('\n'));
  const overlay = overlayModels(checked.model!, old.text === null ? null : parse(old.text));
  const built = await buildArch(config, file, { model: overlay.model, browser, snapshot });
  const frame = built.frames[0],
    used = new Set(checked.classes);
  for (const match of frame.html.matchAll(/<g\b[^>]*\bclass="([^"]*)"/g))
    for (const name of words(match[1])) if (vocabulary.includes(name)) used.add(name);
  const names = [...vocabulary.filter(name => used.has(name)), ...overlay.classes];
  const swatches = names
    .map(
      name =>
        `<span class="arch-key ${name}" style="--arch-color:var(--arch-${name})"><i class="arch-swatch"></i>${name}</span>`,
    )
    .join('');
  let html = stampOverlay(frame.html, overlay);
  if (swatches)
    html = html.includes('class="arch-legend"')
      ? html.replace(/<div class="arch-legend">[\s\S]*?<\/div>/, () => `<div class="arch-legend">${swatches}</div>`)
      : html.replace(
          '<section data-adg-arch>',
          () => `<section data-adg-arch><div class="arch-legend">${swatches}</div>`,
        );
  html = html.replace(
    /(<section data-adg-arch>)([\s\S]*?)(<svg\b)/,
    (_, start, legend, svg) =>
      `${start}${legend}<div class="arch-comparison">Compared with ${revision.sha.slice(0, 7)} (${escape(revision.rev)})</div>${svg}`,
  );
  const css = overlayStyles() + '\n' + built.css;
  const plain = (value: string) =>
    decode(value.replace(/<br\s*\/?>/gi, ' ').replace(/<\/?(?:b|i|em|strong|span|code)\b[^>]*>/gi, ''));
  const note = [frame.note, overlay.unsupported, ...overlay.changes.map(plain)].filter(Boolean).join('\n');
  const output = { ...frame, html, note };
  output.document = theme =>
    `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div data-adg-frame="default">${html}</div></body></html>`;
  return { ...built, frames: [output], css, baseBlob: old.blob };
}
