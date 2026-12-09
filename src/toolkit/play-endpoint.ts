import type { ProjectConfig } from './config.ts';
import type { MotionEdge, MotionFrameRef, MotionGraph } from './motion.ts';
import type { Tokens } from './tokens.ts';
import { edgePresentation } from './motion-label.ts';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { frameKey, motionFlows } from './motion-flows.ts';
import { readMotion, resolveMotionToken, timingRefs, transformRefs } from './motion.ts';
import { relative, loadTokens } from './project.ts';
import { CliError } from '../cli-output.ts';

export function sourceMotion(config: ProjectConfig, root: string, source: string) {
  const owner = relative(config, path.join(root, source));
  const sidecar = path.join(root, source.replace(/\.tsx$/, '.motion.json'));
  const graph = readMotion(config, existsSync(sidecar) ? [sidecar] : []);
  return {
    records: graph.records.filter(r => r.valid && r.edge.from.source === owner),
    declarations: graph.declarations,
  };
}
export function playbackGraph(
  config: ProjectConfig,
  root: string,
  owners: Map<string, { error?: unknown; motion?: ReturnType<typeof sourceMotion> }>,
  inventory: ReadonlySet<string>,
) {
  const records: MotionGraph['records'] = [],
    declarations: MotionGraph['declarations'] = [];
  for (const source of [...owners.keys()].sort((a, b) => (a < b ? -1 : Number(a > b)))) {
    const indexed = owners.get(source)!;
    if (indexed.error) continue;
    try {
      indexed.motion ??= sourceMotion(config, root, source);
      records.push(...indexed.motion.records);
      declarations.push(...indexed.motion.declarations);
    } catch (error) {
      indexed.error = error;
    }
  }
  const design = relative(config, root);
  const prefix = design ? design + '/' : '';
  const available = (ref: MotionFrameRef) =>
    ref.source.startsWith(prefix) && inventory.has(ref.source.slice(prefix.length));
  const playable = records.filter(({ edge }) => available(edge.from) && available(edge.to));
  return { records, flows: motionFlows(playable, declarations).byFrame };
}

export async function playEndpoint(
  config: ProjectConfig,
  root: string,
  source: string,
  frame: string,
  theme: string,
  build: (source: string) => Promise<{
    css: string;
    frames: { name: string; html: string; width?: number | null; height?: number | null }[];
  }>,
  graph: ReturnType<typeof playbackGraph>,
) {
  const ref = { source: relative(config, path.join(root, source)), frame };
  const records = graph.records.filter(r => r.edge.from.source === ref.source && r.edge.from.frame === frame);
  const built = await build(source),
    endpoint = built.frames.find(f => f.name === frame);
  if (!endpoint) throw new CliError('FRAME_NOT_FOUND', 'Unknown playback frame.');
  const tokens = loadTokens(config),
    design = relative(config, root);
  const edges = records.map(({ edge }) => playbackEdge(edge, endpoint, tokens, theme, design));
  return {
    design,
    source,
    frame,
    html: endpoint.html,
    css: built.css,
    width: endpoint.width,
    height: endpoint.height,
    edges,
    flow: graph.flows.get(frameKey(ref)) ?? null,
  };
}

function playbackEdge(edge: MotionEdge, endpoint: { html: string }, tokens: Tokens, theme: string, design: string) {
  const resolve = (refs: ReturnType<typeof timingRefs> | ReturnType<typeof transformRefs>) =>
    Object.fromEntries(
      refs.map(({ pointer, name, kind }) => [pointer, resolveMotionToken(tokens, theme, name, kind).value]),
    );
  const timings = resolve(timingRefs(edge)),
    transforms = resolve(transformRefs(edge));
  if ([...Object.values(timings), ...Object.values(transforms)].includes(null))
    throw Error('Unresolved motion token on ' + edge.id + '. Run adg check.');
  return {
    ...edge,
    ...edgePresentation(edge, endpoint.html, design),
    authoredLabel: !!edge.label,
    timings,
    ...(Object.keys(transforms).length && { transforms }),
  };
}
