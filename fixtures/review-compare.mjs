import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { loadConfig } from '../src/toolkit/config.mjs';
import { review } from '../src/toolkit/review.mjs';
import { prepareAtlas } from './hub-compare.mjs';

const embedFixtures = new Set(['embed-review-codex', 'embed-review-antigravity', 'embed-review-zoom']);
export const reviewFixtures = new Set(['standalone-review', 'standalone-review-commits', 'standalone-review-zoom', ...embedFixtures]);

export async function startReviewFixture(port, directory, { theme = 'dark' } = {}) {
  const project = await prepareAtlas(directory, undefined, { reviewVariants: true });
  const config = await loadConfig(project);
  const documents = new Map();
  async function renderFixture(name) {
    if (documents.has(name)) return documents.get(name);
    const output = path.join(directory, `${name}.html`);
    const embed = embedFixtures.has(name);
    const codex = name === 'embed-review-codex';
    const commits = name === 'standalone-review-commits';
    await review(config, {
      ...(commits ? { commit: ['HEAD'] } : { base: 'HEAD~1' }),
      theme, json: true, out: output,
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
    if (!reviewFixtures.has(name)) { response.writeHead(404).end(); return; }
    try {
      const document = await renderFixture(name);
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(document);
    } catch (error) {
      response.writeHead(500).end(error.message);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const close = () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
  close.url = 'http://127.0.0.1:' + server.address().port + '/';
  return close;
}
