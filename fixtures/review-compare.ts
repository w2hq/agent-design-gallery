import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { loadConfig } from '../src/toolkit/config.ts';
import { review } from '../src/toolkit/review.ts';
import { prepareAtlas } from './hub-compare.ts';
import { prepareTaskReview } from './task-preview.ts';

const embedFixtures = new Set(['embed-review-codex', 'embed-review-antigravity', 'embed-review-zoom']);
export const reviewFixtures = new Set([
  'standalone-review',
  'standalone-review-commits',
  'standalone-review-zoom',
  ...embedFixtures,
]);

export async function startReviewFixture(port: number, directory: string, { theme = 'dark' } = {}) {
  const project = await prepareAtlas(directory, undefined, { reviewVariants: true });
  const config = await loadConfig(project);
  const documents = new Map<string, string>();
  let taskDocument: Promise<string> | undefined;
  async function renderFixture(name: string) {
    const cached = documents.get(name);
    if (cached !== undefined) return cached;
    const output = path.join(directory, `${name}.html`);
    const embed = embedFixtures.has(name);
    const codex = name === 'embed-review-codex';
    const commits = name === 'standalone-review-commits';
    await review(config, {
      ...(commits ? { commit: ['HEAD'] } : { base: 'HEAD~1' }),
      theme,
      json: true,
      out: output,
      ...(embed ? { format: 'embed', target: codex ? 'codex' : 'antigravity' } : {}),
      'viewer-url': `http://127.0.0.1:${port}/p/atlas/`,
    });
    const artifact = await readFile(output, 'utf8');
    const document = codex
      ? `<!doctype html><meta charset="utf-8"><style>body{margin:8px}</style><script>window.openai={sendFollowUpMessage:async()=>{}}</script>${artifact}`
      : artifact;
    documents.set(name, document);
    return document;
  }
  const server = createServer(async (request, response) => {
    const name = request.url?.replace(/^\//, '').split('?')[0];
    if (name === undefined || (!reviewFixtures.has(name) && name !== 'task-review')) {
      response.writeHead(404).end();
      return;
    }
    try {
      const document =
        name === 'task-review'
          ? await (taskDocument ??= prepareTaskReview(project, theme).then(file => readFile(file, 'utf8')))
          : await renderFixture(name);
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(document);
    } catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const close = () =>
    new Promise(resolve => {
      server.closeAllConnections();
      server.close(resolve);
    });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The review fixture did not bind a TCP port.');
  close.url = 'http://127.0.0.1:' + address.port + '/';
  return close;
}
