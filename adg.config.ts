import { uiScenes } from './fixtures/ui-scenes.ts';
import type { RawConfig } from './src/toolkit/config.ts';

export default {
  sceneProvider: { ...uiScenes, buildSnapshot: true },
  compare: { fixture: scene => ({ scene, theme: 'light' }) },
  requires: '>=0.22.0',
  check: {
    strictLayers: true,
    strictMotion: true,
    lifecycle: true,
    sourceHygiene: {
      languages: ['javascript', 'typescript'],
      files: 'filesystem',
      include: ['adg.config.ts', '{src,public,tooling,design,fixtures}/**/*.{js,cjs,mjs,ts,tsx}'],
      exclude: ['**/node_modules/**'],
    },
  },
} satisfies RawConfig;
