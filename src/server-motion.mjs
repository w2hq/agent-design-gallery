import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { assetLayer } from '../public/assets.js';
import { json } from './http.mjs';
import { createIndexStore } from './toolkit/index-store.mjs';
import { frameKey, motionFlows } from './toolkit/motion-flows.mjs';
import { motionCodeExcerpt } from './toolkit/motion-inventory.mjs';
import { loadMotionPatterns } from './toolkit/motion-patterns.mjs';

export function playableLayers(assets, edges, sourcePrefix) {
  const byPath = new Map(assets.map(asset => [asset.path, assetLayer(asset)]));
  const prefix = sourcePrefix ? sourcePrefix + '/' : '';
  const layer = ref => ref.source.startsWith(prefix) && byPath.get(ref.source.slice(prefix.length));
  const playable = new Set();
  for (const { from, to } of edges) {
    const start = layer(from);
    if (start && start === layer(to)) playable.add(start);
  }
  return [...playable];
}

export function createServerMotion({ cacheDirectoryFor, readOnly, readProject, sourceBuild }) {
  const motionOwners = new Map();
  let motionFrames, playGraph, motionEdges;
  async function indexMotion(project, directory, changed, inventory, reopening = false) {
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
          const saved = reopening && !usesPatterns && (await summaries.get(key));
          if (Array.isArray(saved?.frames) && Array.isArray(saved?.edges) && Array.isArray(saved?.declarations)) {
            motionOwners.set(source, saved);
            continue;
          }
          const { sourceMotion } = await import('./toolkit/play-endpoint.mjs');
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
  function boardMotionEdges(project, directory, inventory) {
    if (motionEdges) return motionEdges;
    const prefix = path.relative(project.root, directory).split(path.sep).join('/');
    const base = prefix ? prefix + '/' : '';
    const available = ref => ref.source.startsWith(base) && inventory.has(ref.source.slice(base.length));
    const owners = [...motionOwners.keys()].sort().map(source => motionOwners.get(source));
    const edges = owners.flatMap(row => row.edges ?? []);
    const declarations = owners.flatMap(row => row.declarations ?? []);
    const { byFrame } = motionFlows(
      edges.filter(edge => available(edge.from) && available(edge.to)).map(edge => ({ edge })),
      declarations,
    );
    motionEdges = edges.map(({ trigger, ...edge }) => {
      const { on, key, value, target } = trigger;
      const flow = byFrame.get(frameKey(edge.from));
      return {
        ...edge,
        trigger: { on, key, value, target: target.anchor ?? target.key ?? target.part },
        ...(flow && { flow: { start: flow.start, id: flow.id, label: flow.label } }),
      };
    });
    return motionEdges;
  }

  function changedSources(motionSources, sidecars, inputsChanged) {
    const changedMotion = new Set([
      ...motionSources,
      ...[...new Set([...sidecars, ...motionOwners.keys()])].filter(
        name => sidecars.has(name) !== motionOwners.has(name),
      ),
    ]);
    if (inputsChanged) for (const source of sidecars) changedMotion.add(source);
    return changedMotion;
  }

  async function handle(url, response) {
    if (url.pathname === '/api/motion-code') {
      const { activeProject, root } = readProject();
      if (!activeProject) return json(response, 404, { error: 'No project is open.' });
      const config = { ...activeProject, design: root };
      const line = Number(url.searchParams.get('line'));
      const lines = motionCodeExcerpt(config, loadMotionPatterns(config), url.searchParams.get('source'), line);
      return lines ? json(response, 200, { line, lines }) : json(response, 404, { error: 'Unknown motion consumer.' });
    }
    if (url.pathname === '/api/play') {
      const { activeProject, codePaths } = readProject();
      const source = url.searchParams.get('source'),
        frame = url.searchParams.get('frame');
      if (!activeProject || !codePaths.has(source) || !source.endsWith('.tsx'))
        return json(response, 404, { error: 'Unknown playback source.' });
      const indexed = motionOwners.get(source);
      if (indexed?.error) throw indexed.error;
      if (!url.searchParams.has('scene'))
        return json(response, 200, { available: indexed?.frames.includes(frame) ?? false });
      const { playEndpoint, playbackGraph } = await import('./toolkit/play-endpoint.mjs');
      const current = readProject();
      playGraph ??= playbackGraph(current.activeProject, current.root, motionOwners, current.codePaths);
      if (indexed?.error) throw indexed.error;
      const result = await playEndpoint(
        current.activeProject,
        current.root,
        source,
        frame,
        url.searchParams.get('theme'),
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
