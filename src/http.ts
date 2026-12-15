import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { uiAsset } from './ui-assets.ts';
import { isViewPath } from '../public/view-route.js';

export function directLocal(request: Pick<IncomingMessage, 'headers'>) {
  return (
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$|^::1$/i.test(request.headers.host ?? '') &&
    !Object.keys(request.headers).some(
      name => name.toLowerCase() === 'forwarded' || name.toLowerCase().startsWith('x-forwarded-'),
    )
  );
}

const viewerFiles: Record<string, string | undefined> = {
  '/access.css': 'access.css',
  '/switcher.js': 'switcher.js',
  '/switcher.css': 'switcher.css',
  '/instance-actions.js': 'instance-actions.js',
  '/': 'index.html',
  '/index.html': 'index.html',
  '/viewer.js': 'viewer.js',
  '/explore.js': 'explore.js',
  '/explore-frame.js': 'explore-frame.js',
  '/explore.css': 'explore.css',
  '/explore-split.js': 'explore-split.js',
  '/explore-space.js': 'explore-space.js',
  '/explore-camera.js': 'explore-camera.js',
  '/explore-split.css': 'explore-split.css',
  '/explore-variants.js': 'explore-variants.js',
  '/explore-variants.css': 'explore-variants.css',
  '/app.js': 'app.js',
  '/auth.js': 'auth.js',
  '/theme-init.js': 'theme-init.js',
  '/favicon.svg': 'favicon.svg',
  '/boards.js': 'boards.js',
  '/assets.js': 'assets.js',
  '/frame-identity.js': 'frame-identity.js',
  '/icons.js': 'icons.js',
  '/layout.js': 'layout.js',
  '/arrangement.js': 'arrangement.js',
  '/arrangement-worker.js': 'arrangement-worker.js',
  '/relationships.js': 'relationships.js',
  '/selection.js': 'selection.js',
  '/style.css': 'style.css',
  '/tokens.css': 'tokens.css',
  '/token-catalog.js': 'token-catalog.js',
  '/motion-specimens.js': 'motion-specimens.js',
  '/comments.js': 'comments.js',
  '/comments.css': 'comments.css',
  '/comment-anchors.js': 'comment-anchors.js',
  '/context-menu.js': 'context-menu.js',
  '/comment-elements.js': 'comment-elements.js',
  '/comment-thread.js': 'comment-thread.js',
  '/player.js': 'player.js',
  '/player.css': 'player.css',
  '/motion-identity.js': 'motion-identity.js',
  '/motion-flow.js': 'motion-flow.js',
  '/motion-scene.js': 'motion-scene.js',
  '/motion-paint.js': 'motion-paint.js',
  '/art-styles.js': 'art-styles.js',
  '/view-boards.js': 'view-boards.js',
  '/view-boards.css': 'view-boards.css',
  '/view-canvas.js': 'view-canvas.js',
  '/view-navigation.js': 'view-navigation.js',
  '/view-previews.js': 'view-previews.js',
  '/ui-elements.js': 'ui-elements.js',
  '/recent-updates.js': 'recent-updates.js',
  '/view-route.js': 'view-route.js',
};
export const viewerFile = (pathname: string) => (isViewPath(pathname) ? 'index.html' : viewerFiles[pathname]);
const hubFiles: Record<string, string | undefined> = {
  '/': 'hub.html',
  '/hub.js': 'hub.js',
  '/auth.js': 'auth.js',
  '/theme-init.js': 'theme-init.js',
  '/icons.js': 'icons.js',
  '/tokens.css': 'tokens.css',
  '/hub.css': 'hub.css',
  '/access.css': 'access.css',
  '/favicon.svg': 'favicon.svg',
  '/instance-actions.js': 'instance-actions.js',
};
export const hubFile = (pathname: string) => hubFiles[pathname];
const shellTypes: Record<string, string | undefined> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};
export function json(response: ServerResponse, code: number, data: unknown) {
  response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}
export async function shell(request: IncomingMessage, response: ServerResponse, file: string, base = '/') {
  let content: string | Buffer = await readFile(uiAsset(file));
  if (file === 'index.html' && /^\/(?:p|i)\/[A-Za-z0-9_-]+\/$/.test(base)) {
    content = content.toString('utf8').replace('<base href="/">', `<base href="${base}">`);
  }
  const type = shellTypes[file.slice(file.lastIndexOf('.'))] ?? 'text/javascript';
  response.writeHead(200, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  response.end(request.method === 'HEAD' ? undefined : content);
}
