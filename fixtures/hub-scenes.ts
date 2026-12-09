import { uiScenes } from './ui-scenes.ts';

export const hubScenes = {
  ...uiScenes,
  scenes: uiScenes.scenes.filter(scene => scene.id.startsWith('hub.')),
  legacyFrames: uiScenes.legacyFrames.filter(entry => entry.scene.startsWith('hub.')),
  legacyChapters: uiScenes.legacyChapters.filter(entry =>
    uiScenes.scenes.some(
      scene => scene.id.startsWith('hub.') && scene.layer === entry.to.layer && scene.board === entry.to.chapter,
    ),
  ),
};
