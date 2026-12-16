import type { SceneProvider } from '../src/toolkit/scene-provider.ts';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { startServer } from '../src/server.ts';
import { startHub } from '../src/hub.ts';
import { addRoot } from '../src/hub/registry.ts';
import { commentFile } from '../src/comments.ts';
import catalogue from '../design/scene-catalog.json' with { type: 'json' };
import { startFixtureHub } from './hub-compare.ts';
import { startReviewFixture } from './review-compare.ts';
import { stableHub } from './stable-hub.ts';
import { startComponentPreview } from './component-scenes.ts';
import { prepareTaskReview } from './task-preview.ts';

const exec = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const clock = '2026-12-07T00:00:00Z';
const cases = new Map(catalogue.scenes.map(scene => [scene.id, scene]));

async function prepareViewer(directory: string) {
  await cp(path.join(root, 'fixtures/ui-project'), directory, { recursive: true });
  for (const file of ['tokens.css', 'motion-patterns.json'])
    await cp(path.join(root, 'design', file), path.join(directory, 'design', file));
  await writeFile(
    path.join(directory, 'adg.config.mjs'),
    "export default { name: 'South Bank Monitoring Station' };\n",
  );
  const git = (args: string[]) =>
    exec('git', ['-C', directory, ...args], {
      env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-06T23:50:00Z', GIT_COMMITTER_DATE: '2026-12-06T23:50:00Z' },
    });
  await git(['init', '-q', '-b', 'fixture/observations']);
  await git(['add', '.']);
  await git([
    '-c',
    'user.name=Scene Fixture',
    '-c',
    'user.email=scene@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'feat: add observation sample',
  ]);
  const source = path.join(directory, 'design/components/signal.tsx');
  await writeFile(source, (await readFile(source, 'utf8')).replace('Wind speed steady', 'Wind direction steady'));
  await git(['add', '.']);
  await git([
    '-c',
    'user.name=Scene Fixture',
    '-c',
    'user.email=scene@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'feat: update observation signal',
  ]);
  return path.join(directory, 'design');
}

async function seedComments(directory: string, stateDirectory: string | undefined) {
  const file = await commentFile(path.dirname(directory), stateDirectory);
  const at = '2026-12-06T23:58:00Z';
  const thread = (id: string, number: number, status: string, x: number) => ({
    id,
    number,
    status,
    revision: null,
    anchor: {
      kind: 'chapter',
      source: null,
      frame: null,
      layer: 'modules',
      chapter: 'Observations',
      element: null,
      x,
      y: 96,
      frameX: null,
      frameY: null,
    },
    target: { label: 'Observations', tag: null, text: null, owner: null, displayName: 'Observations' },
    messages: [
      {
        id: id + '-message',
        author: { kind: 'user' },
        text: 'Check the reading order of the observation details.',
        at,
        editedAt: null,
      },
      {
        id: id + '-reply',
        author: { kind: 'agent', name: 'Codex' },
        text: 'The action still follows its corresponding signal.',
        at,
        editedAt: null,
      },
    ],
    createdAt: at,
    updatedAt: at,
    resolvedAt: status === 'resolved' ? at : null,
    resolvedBy: status === 'resolved' ? { kind: 'user' } : null,
  });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({
      nextNumber: 3,
      threads: [thread('scene-open', 1, 'open', 180), thread('scene-resolved', 2, 'resolved', 310)],
    }),
  );
}

export const uiScenes = {
  version: 1,
  scenes: catalogue.scenes.map(({ id, title, layer, board, viewport, sources }) => ({
    id,
    title,
    layer,
    board,
    sources: [
      ...sources,
      ...(sources.includes('fixtures/task-preview.ts') ? ['design/fixtures/review.ts'] : []),
      ...(sources.includes('fixtures/stable-hub.ts') ? ['design/fixtures/projects.ts'] : []),
    ],
    ...(viewport ? { viewport } : {}),
  })),
  legacyFrames: catalogue.legacyFrames,
  legacyChapters: catalogue.legacyChapters,
  async start({ signal }) {
    signal.throwIfAborted();
    const temporary = await mkdtemp(path.join(tmpdir(), 'adg-ui-scenes-'));
    type Resource = { url: string; close(): unknown };
    const resources = new Map<string, Promise<Resource>>();
    let project: Promise<string> | undefined;
    let closing: Promise<void> | undefined;
    const resource = (key: string, create: () => Promise<Resource>) => {
      const existing = resources.get(key);
      if (existing) return existing;
      const next = create();
      resources.set(key, next);
      return next;
    };
    return {
      async open(id, { signal, theme }) {
        signal.throwIfAborted();
        const scene = cases.get(id);
        if (closing || !scene) throw new Error('Unknown or closed UI scene: ' + id);
        let server, url, initial;
        if (scene.family === 'component') {
          server = await resource('components', startComponentPreview);
          url = '/?id=' + encodeURIComponent(id);
          initial = '#preview[data-ready="true"]';
        } else if (scene.family === 'viewer') {
          project ??= prepareViewer(path.join(temporary, 'viewer-project'));
          const directory = await project;
          const key = (scene.comments ? id : 'viewer') + '-' + theme;
          server = await resource(key, async () => {
            const stateDirectory = path.join(temporary, key);
            if (scene.comments) await seedComments(directory, stateDirectory);
            const states = Object.fromEntries(
              catalogue.scenes
                .filter(row => row.family === 'viewer')
                .map(row => [row.id, { ...row.state, theme, themeChoice: theme }]),
            );
            return startServer({
              directory,
              stateDirectory,
              fixtures: {
                label: 'South Bank Monitoring Station',
                states,
                recent: [],
                assetModifiedAt: Date.parse(clock) - 600000,
              },
            });
          });
          url = scene.url ?? '/?fixture=' + encodeURIComponent(id);
          initial = scene.url ? '#app-bar:not([hidden])' : '[data-fixture-ready="' + id + '"]';
        } else if (scene.family === 'hub') {
          server = await resource('hub-' + scene.kind, async () => {
            const stateDirectory = path.join(temporary, 'hub-' + scene.kind);
            if (scene.kind === 'populated') return stableHub(await startFixtureHub(0, stateDirectory), temporary);
            if (scene.kind === 'recent') {
              const hub = await startFixtureHub(0, stateDirectory);
              try {
                await prepareTaskReview(path.join(stateDirectory, 'fixture-projects', 'atlas'), 'light');
                return await stableHub(hub, temporary);
              } catch (error) {
                await hub.close();
                throw error;
              }
            }
            if (scene.kind === 'no-projects') {
              const empty = path.join(stateDirectory, 'empty-root');
              await mkdir(empty, { recursive: true });
              await addRoot(empty, 1, stateDirectory);
            }
            return stableHub(await startHub({ port: 0, stateDirectory }), temporary);
          });
          url = scene.url!;
          initial = scene.headers
            ? '.access-card'
            : url === '/'
              ? '#projects .hub-empty, #projects .project-row'
              : '#app-directory[aria-controls="project-switcher"]';
        } else {
          // Task review inputs must not appear in the standalone report's Git diff.
          const key = (scene.fixture === 'task-review' ? 'task-' : 'report-') + theme;
          server = await resource(key, async () => {
            const directory = path.join(temporary, key);
            await mkdir(directory, { recursive: true });
            const close = await startReviewFixture(0, directory, { theme });
            return { url: close.url, close };
          });
          url = '/' + scene.fixture;
          initial =
            scene.fixture === 'task-review'
              ? '#views .art .ready'
              : scene.fixture!.startsWith('embed-')
                ? '#embed-root'
                : '#gallery:not([hidden]) .bar';
        }
        signal.throwIfAborted();
        const selector = scene.ready ?? initial;
        const healthy = 'html:not([data-fixture-error]):not(:has(#error:not([hidden])))';
        const ready = selector.startsWith('[data-fixture-ready=')
          ? healthy + selector
          : healthy + ' :is(' + selector + ')';
        return {
          url: new URL(url, server.url).href,
          clock,
          ...(scene.headers ? { headers: scene.headers } : {}),
          actions: [{ waitFor: initial }, ...scene.actions],
          ready: { selector: ready },
        };
      },
      close() {
        return (closing ??= (async () => {
          try {
            await project?.catch(() => {});
            const results = await Promise.allSettled(
              [...resources.values()].map(job => job.then(value => value.close())),
            );
            const failed = results.find(result => result.status === 'rejected');
            if (failed) throw failed.reason;
          } finally {
            await rm(temporary, { recursive: true, force: true });
          }
        })());
      },
    };
  },
} satisfies SceneProvider;
