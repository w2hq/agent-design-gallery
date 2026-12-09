import { CliError } from './cli-output.ts';

import type { NormalizedSceneProvider } from './toolkit/scene-provider.ts';
import { scenePath, validSceneId } from './toolkit/scene-provider.ts';
type SceneConfig = { sceneProvider?: NormalizedSceneProvider };
type SceneViewport = { width: number; height: number };

export const validSceneViewport = (value: SceneViewport | null | undefined) =>
  value && Number.isFinite(value.width) && value.width > 0 && Number.isFinite(value.height) && value.height > 0;

const relativeSource = (value: string) =>
  typeof value === 'string' &&
  value.length > 0 &&
  !/[\\:\0]/.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..');

export function legacyFrameMappings(config: SceneConfig) {
  const provider = config.sceneProvider;
  const aliases = provider?.legacyFrames ?? [];
  if (!Array.isArray(aliases)) throw new CliError('CONFIG_INVALID', 'Set sceneProvider.legacyFrames to an array.');
  const ids = new Set((provider?.scenes ?? []).map(scene => scene.id));
  const mappings = new Map<string, Set<string>>();
  for (const alias of aliases) {
    if (
      !relativeSource(alias?.source) ||
      !/\.(tsx|svg)$/i.test(alias.source) ||
      typeof alias.frame !== 'string' ||
      !alias.frame.trim() ||
      !validSceneId(alias.scene) ||
      !ids.has(alias.scene)
    )
      throw new CliError(
        'CONFIG_INVALID',
        'Legacy frame mappings need a project-relative source, a frame name, and a registered scene ID.',
      );
    const key = JSON.stringify([alias.source, alias.frame]);
    if (!mappings.has(key)) mappings.set(key, new Set());
    mappings.get(key)!.add(alias.scene);
  }
  return mappings;
}

export function legacyFrameMatch(mappings: ReturnType<typeof legacyFrameMappings>, source: string, frame: string) {
  const scenes = [...(mappings.get(JSON.stringify([source, frame])) ?? [])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return { state: scenes.length === 1 ? 'mapped' : scenes.length ? 'ambiguous' : 'unmapped', scenes };
}

export function sceneCommentAnchor(config: SceneConfig, id: string, x: number, y: number) {
  const scene = config.sceneProvider?.scenes.find(scene => scene.id === id);
  if (!scene || !validSceneId(id))
    throw new CliError('CONFIG_INVALID', 'The comment references an unregistered scene ID.');
  const viewport = { width: scene.width, height: scene.height };
  return {
    kind: 'scene',
    scene: id,
    source: scenePath(id),
    frame: id,
    layer: scene.layer,
    chapter: scene.board,
    element: null,
    x,
    y,
    frameX: x,
    frameY: y,
    ...(validSceneViewport(viewport) ? { viewport } : {}),
  };
}
