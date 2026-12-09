import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { ProjectConfig } from './toolkit/config.ts';
import type { MotionDeclaration, MotionEdge, MotionFrameRef, MotionRecord } from './toolkit/motion.ts';
import type { playbackGraph, playEndpoint, sourceMotion } from './toolkit/play-endpoint.ts';
import type { AssetReference } from './server-project.ts';
import { assetLayer } from './server-project.ts';
import { json } from './http.ts';
import { createIndexStore } from './toolkit/index-store.ts';
import { frameKey, motionFlows } from './toolkit/motion-flows.ts';
import { motionCodeExcerpt } from './toolkit/motion-inventory.ts';
import { loadMotionPatterns } from './toolkit/motion-patterns.ts';

export function playableLayers(
  assets: AssetReference[],
  edges: Pick<MotionEdge, 'from' | 'to'>[],
  sourcePrefix: string,
) {
  const byPath = new Map(assets.map(asset => [asset.path, assetLayer(asset)]));
  const prefix = sourcePrefix ? sourcePrefix + '/' : '';
  const layer = (ref: MotionFrameRef) => ref.source.startsWith(prefix) && byPath.get(ref.source.slice(prefix.length));
  const playable = new Set<string>();
  for (const { from, to } of edges) {
    const start = layer(from);
    if (start && start === layer(to)) playable.add(start);
  }
  return [...playable];
}

type IndexedMotionEdge = Pick<MotionEdge, 'id' | 'from' | 'to' | 'trigger' | 'label'>;
type BoardMotionEdge = Omit<IndexedMotionEdge, 'trigger'> & {
  trigger: Omit<MotionEdge['trigger'], 'target'> & { target?: string | number };
  flow?: { start: MotionFrameRef; id: string; label: string };
};
interface MotionOwner {
  frames: string[];
  edges?: IndexedMotionEdge[];
  declarations?: MotionDeclaration[];
  motion?: ReturnType<typeof sourceMotion>;
  error?: unknown;
}
interface MotionRouteOptions {
  cacheDirectoryFor: (directory: string) => string;
  readOnly: boolean;
  readProject: () => { root: string; activeProject?: ProjectConfig; codePaths: ReadonlySet<string> };
  sourceBuild: Parameters<typeof playEndpoint>[5];
}

export function createServerMotion({ cacheDirectoryFor, readOnly, readProject, sourceBuild }: MotionRouteOptions) {
  const motionOwners = new Map<string, MotionOwner>();
  let motionFrames: Record<string, string[]> | undefined;
  let playGraph: ReturnType<typeof playbackGraph> | null | undefined;
  let motionEdges: BoardMotionEdge[] | null | undefined;
  async function indexMotion(
    project: ProjectConfig,
    directory: string,
    changed: ReadonlySet<string>,
    inventory: ReadonlySet<string>,
    reopening = false,
  ) {
    playGraph = motionEdges = null;
    if (!changed.size) return;
    const summaries = await createIndexStore({
      directory: path.join(cacheDirectoryFor(directory), 'motion-frames'),
      persist: !readOnly,
    });
    try {
      for (const source of changed) {
        if (!inventory.has(source)) {
          motionOwners.delete(source);
          continue;
        }
        try {
          const file = path.join(directory, source.replace(/\.tsx$/, '.motion.json'));
          const { ino, size, ctimeNs } = await stat(file, { bigint: true });
          const key = JSON.stringify([3, project.root, source, String(ino), String(size), String(ctimeNs)]);
          const usesPatterns = (await readFile(file, 'utf8')).includes('"pattern"');
          const saved = (reopening && !usesPatterns && (await summaries.get(key))) as MotionOwner | false | null;
          if (
            saved &&
            Array.isArray(saved.frames) &&
            Array.isArray(saved?.edges) &&
            Array.isArray(saved?.declarations)
          ) {
            motionOwners.set(source, saved);
            continue;
          }
          const { sourceMotion } = await import('./toolkit/play-endpoint.ts');
          const motion = sourceMotion(project, directory, source);
          const frames = [...new Set(motion.records.map(r => r.edge.from.frame))];
          const edges = motion.records.map(({ edge: { id, from, to, trigger, label } }) => ({
            id,
            from,
            to,
            trigger,
            label,
          }));
          const entry = { frames, edges, declarations: motion.declarations };
          motionOwners.set(source, { ...entry, motion });
          if (!usesPatterns) await summaries.put(key, entry);
        } catch (error) {
          motionOwners.set(source, { error, frames: [] });
        }
      }
      motionFrames = Object.fromEntries([...motionOwners].map(([source, row]) => [source, row.frames]));
      playGraph = motionEdges = null;
    } finally {
      await summaries.close();
    }
  }
  function boardMotionEdges(project: ProjectConfig, directory: string, inventory: ReadonlySet<string>) {
    if (motionEdges) return motionEdges;
    const prefix = path.relative(project.root, directory).split(path.sep).join('/');
    const base = prefix ? prefix + '/' : '';
    const available = (ref: MotionFrameRef) =>
      ref.source.startsWith(base) && inventory.has(ref.source.slice(base.length));
    const owners = [...motionOwners.keys()]
      .sort((a, b) => (a < b ? -1 : Number(a > b)))
      .map(source => motionOwners.get(source)!);
    const edges = owners.flatMap(row => row.edges ?? []);
    const declarations = owners.flatMap(row => row.declarations ?? []);
    const { byFrame } = motionFlows(
      edges.filter(edge => available(edge.from) && available(edge.to)).map(edge => ({ edge }) as MotionRecord),
      declarations,
    );
    motionEdges = edges.map(({ trigger, ...edge }) => {
      const { on, key, value, target } = trigger;
      const flow = byFrame.get(frameKey(edge.from)) as
        | (ReturnType<typeof motionFlows>['byFrame'] extends Map<string, infer Flow>
            ? Flow & { id: string; label: string }
            : never)
        | undefined;
      return {
        ...edge,
        trigger: { on, key, value, target: target.anchor ?? target.key ?? target.part },
        ...(flow && { flow: { start: flow.start, id: flow.id, label: flow.label } }),
      };
    });
    return motionEdges;
  }

  function changedSources(motionSources: Iterable<string>, sidecars: ReadonlySet<string>, inputsChanged: boolean) {
    const changedMotion = new Set([
      ...motionSources,
      ...[...new Set([...sidecars, ...motionOwners.keys()])].filter(
        name => sidecars.has(name) !== motionOwners.has(name),
      ),
    ]);
    if (inputsChanged) for (const source of sidecars) changedMotion.add(source);
    return changedMotion;
  }

  async function handle(url: URL, response: ServerResponse) {
    if (url.pathname === '/api/motion-code') {
      const { activeProject, root } = readProject();
      if (!activeProject) return json(response, 404, { error: 'No project is open.' });
      const config = { ...activeProject, design: root };
      const line = Number(url.searchParams.get('line'));
      const lines = motionCodeExcerpt(config, loadMotionPatterns(config), url.searchParams.get('source')!, line);
      return lines ? json(response, 200, { line, lines }) : json(response, 404, { error: 'Unknown motion consumer.' });
    }
    if (url.pathname === '/api/play') {
      const { activeProject, codePaths } = readProject();
      const source = url.searchParams.get('source'),
        frame = url.searchParams.get('frame');
      if (!activeProject || !codePaths.has(source!) || !source!.endsWith('.tsx'))
        return json(response, 404, { error: 'Unknown playback source.' });
      const indexed = motionOwners.get(source!);
      if (indexed?.error) throw indexed.error;
      if (!url.searchParams.has('scene'))
        return json(response, 200, { available: indexed?.frames.includes(frame!) ?? false });
      const { playEndpoint, playbackGraph } = await import('./toolkit/play-endpoint.ts');
      const current = readProject();
      playGraph ??= playbackGraph(current.activeProject!, current.root, motionOwners, current.codePaths);
      if (indexed?.error) throw indexed.error;
      const result = await playEndpoint(
        current.activeProject!,
        current.root,
        source!,
        frame!,
        url.searchParams.get('theme')!,
        sourceBuild,
        playGraph,
      );
      return json(response, 200, result);
    }
  }

  return {
    boardMotionEdges,
    changedSources,
    handle,
    indexMotion,
    get hasOwners() {
      return motionOwners.size > 0;
    },
    get frames() {
      return motionFrames;
    },
    reset() {
      motionOwners.clear();
      motionFrames = motionEdges = undefined;
    },
    invalidate() {
      playGraph = motionEdges = null;
    },
  };
}
