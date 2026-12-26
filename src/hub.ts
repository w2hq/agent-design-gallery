import type { AddressInfo } from 'node:net';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { manageShares, readReview, sharedReview } from './hub/review-shares.ts';
import path from 'node:path';
import { startServer } from './server.ts';
import { listProjects, listRoots, registeredProjects, scanRoots, defaultStateDirectory } from './hub/registry.ts';
import { galleryGuest } from './hub/gallery-guest.ts';
import { proxy } from './hub/proxy.ts';
import { listInstances, stopInstance } from './hub/instances.ts';
import { hubKey, authorized } from './hub/auth.ts';
import { directLocal, hubFile, json, shell, viewerFile } from './http.ts';
import { CliError, asCliError, type classifyError } from './cli-output.ts';
import { loadConfig } from './toolkit/config.ts';
import { taskPlayer } from './toolkit/task-player.ts';
import { parseTaskPayload } from './toolkit/task-evidence.ts';
import { prototypePosition } from './toolkit/task-contract.ts';
import { taskPolicy } from './toolkit/task-policy.ts';
import { hubTaskReviews } from './toolkit/task-catalog.ts';
import { cleanup } from './toolkit/results.ts';
import { hubPublicOrigin, publishHubAddress, reviewRouteFile } from './hub/project-link.ts';

type Viewer = Awaited<ReturnType<typeof startServer>>;
type Diagnostic = ReturnType<typeof classifyError>['error'] | CliError;
interface ViewerEntry {
  active: number;
  last: number;
  pending?: Promise<Viewer>;
  viewer?: Viewer;
}

interface HubOptions {
  port?: number;
  stateDirectory?: string;
  publicOrigin?: string | null;
  idleTimeout?: number;
  onDiagnostic?: (error: Diagnostic, location?: unknown) => void;
  onFatal?: (error: CliError) => void;
  startViewer?: typeof startServer;
}

async function sendReview(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  root: string,
  filename: string,
  stateDirectory: string,
) {
  const { method } = request;
  const missing = () => json(response, 404, { error: 'Review file not found.' });
  if (method !== 'GET' && method !== 'HEAD') return json(response, 405, { error: 'Review HTML files are read-only.' });
  try {
    const review = await readReview(root, filename);
    if (!review) return missing();
    const { content, digest, expectedHash } = review;
    const name = path.basename(filename);
    let body: Buffer | string = content;
    if (digest) response.setHeader('Vary', 'Accept, Sec-Fetch-Dest');
    if (url.searchParams.has('prototype')) {
      const position = prototypePosition(url);
      if (!directLocal(request) || expectedHash?.length !== 64 || !position) return missing();
      let task;
      try {
        task = parseTaskPayload(content);
      } catch (error) {
        if (error instanceof CliError) return missing();
        throw error;
      }
      const prototype = task.items.find(row => row.id === position.item)?.sides[position.prototype]?.prototype;
      if (!prototype) return missing();
      body = Buffer.from(prototype.split(',')[1], 'base64');
      response.setHeader('Content-Security-Policy', taskPolicy([prototype]));
      response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    } else if (digest && url.searchParams.get('download') === '1') {
      response.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    } else if (digest) {
      // Plain fetches still return the original, content-addressed bytes.
      const accept = request.headers.accept ?? '';
      const wrapped = accept === 'application/vnd.adg.task+json';
      if (wrapped || request.headers['sec-fetch-dest'] === 'document' || accept.includes('text/html')) {
        const owner = expectedHash?.length === 64 && url.pathname.startsWith('/p/');
        const player = await taskPlayer(
          content,
          wrapped,
          directLocal(request) ? stateDirectory : undefined,
          owner ? 'owner' : undefined,
        );
        if (player) {
          response.setHeader('X-ADG-Review-SHA256', digest);
          if (wrapped) return json(response, 200, { archive: content.toString('utf8'), player });
          body = player;
        }
      }
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    response.end(method === 'HEAD' ? undefined : body);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code!)) return missing();
    throw error;
  }
}

export async function startHub({
  port = 4310,
  stateDirectory = defaultStateDirectory,
  publicOrigin = process.env.ADG_PUBLIC_ORIGIN,
  idleTimeout = 300_000,
  onDiagnostic,
  onFatal,
  startViewer = startServer,
}: HubOptions = {}) {
  publicOrigin = hubPublicOrigin(publicOrigin!);
  await hubKey(stateDirectory);
  let closing = false;
  const id = randomUUID(),
    viewers = new Map<string, ViewerEntry>(),
    streams = new Set<ServerResponse>();
  const stopping = new Map<string, ReturnType<typeof stopInstance>>();
  const projects = async () =>
    (await listProjects(stateDirectory)).map(project => ({
      ...project,
      ...viewers.get(project.slug!)?.viewer?.stats(),
      url: `/p/${project.slug}/`,
    }));
  const server = createServer(async (request, response) => {
    try {
      if (closing) return json(response, 503, { error: 'Hub is stopping.' });
      const url = new URL(request.url!, 'http://localhost');
      const read = ['GET', 'HEAD'].includes(request.method!);
      const projectRoute = url.pathname.match(/^\/p\/([A-Za-z0-9_-]+)(\/.*)?$/);
      const instanceRoute = url.pathname.match(/^\/i\/([A-Za-z0-9_-]+)(\/.*)?$/);
      const stopRoute = url.pathname.match(/^\/api\/instances\/([A-Za-z0-9_-]+)\/stop$/);
      const route = projectRoute ?? instanceRoute;
      const publicFile = read && (route ? viewerFile(route[2] ?? '/') : hubFile(url.pathname));
      if (
        publicFile &&
        (!instanceRoute || ['switcher.js', 'switcher.css', 'instance-actions.js', 'theme-init.js'].includes(publicFile))
      ) {
        if (route && !route[2]) {
          response.writeHead(302, { Location: `${url.pathname}/${url.search}` });
          response.end();
          return;
        }
        return await shell(request, response, publicFile, (projectRoute && `/p/${projectRoute[1]}/`) as string);
      }
      if (url.pathname.startsWith('/gallery/'))
        return await galleryGuest(request, response, stateDirectory, url.pathname);
      if (url.pathname.startsWith('/s/')) return await sharedReview(request, response, stateDirectory, url);
      const localTask = /^\/local-review\/([0-9a-f]{20}\/task-[0-9a-f]{64}\.html)$/.exec(url.pathname);
      if (localTask) {
        if (!directLocal(request)) return json(response, 404, { error: 'Review file not found.' });
        return await sendReview(
          request,
          response,
          url,
          stateDirectory,
          'local-reviews/' + localTask[1],
          stateDirectory,
        );
      }
      if (!publicFile && !(await authorized(request, url, stateDirectory)))
        return json(response, 401, { error: 'Unauthorized' });
      if (
        request.method === 'POST' &&
        request.headers.origin &&
        ![`http://${request.headers.host}`, `https://${request.headers.host}`].includes(request.headers.origin)
      )
        return json(response, 403, { error: 'Cross-origin request refused.' });
      if (url.pathname === '/api/review-shares')
        return await manageShares(request, response, stateDirectory, publicOrigin ?? null);
      if (url.pathname === '/api/health' && request.method === 'GET') return json(response, 200, { id });
      if (url.pathname === '/api/projects' && request.method === 'GET') return json(response, 200, await projects());
      if (url.pathname === '/api/reviews' && request.method === 'GET')
        return json(response, 200, await hubTaskReviews(stateDirectory));
      if (url.pathname === '/api/instances' && request.method === 'GET')
        return json(response, 200, await listInstances(stateDirectory));
      if (stopRoute && request.method === 'POST') {
        const instanceId = stopRoute[1];
        if (!stopping.has(instanceId))
          stopping.set(
            instanceId,
            stopInstance(instanceId, stateDirectory).finally(() => stopping.delete(instanceId)),
          );
        const status = await stopping.get(instanceId)!;
        if (status === 200) return json(response, 200, { ok: true });
        const error = {
          404: 'Instance is no longer live.',
          409: 'Cannot verify that this viewer can be stopped.',
          503: 'The viewer is still shutting down.',
        }[status];
        return json(response, status, { error });
      }
      if (url.pathname === '/api/roots' && request.method === 'GET')
        return json(response, 200, await listRoots(stateDirectory));
      if (url.pathname === '/api/rescan' && request.method === 'POST')
        return json(response, 200, (await scanRoots(undefined, stateDirectory)).data.roots);
      if (route) {
        if (
          !read &&
          !(
            request.method === 'POST' &&
            (route[2] === '/api/comments' ||
              route[2] === '/preferences' ||
              route[2] === '/catalog' ||
              /^\/(metadata|preview)\/[a-f0-9]{64}$/.test(route[2] ?? ''))
          )
        )
          return json(response, 405, {
            error: 'Only comments, viewer preferences and derived cache data may be changed.',
          });
        if (instanceRoute) {
          const instance = (await listInstances(stateDirectory)).find(item => item.id === instanceRoute[1]);
          if (!instance) return json(response, 404, { error: 'Instance is no longer live.' });
          if (!instance.proxyable)
            return json(response, 409, { error: 'Instance viewer does not support authenticated proxying.' });
          if (!route[2]) {
            response.writeHead(302, { Location: `${url.pathname}/${url.search}` });
            response.end();
            return;
          }
          streams.add(response);
          try {
            await proxy(request, response, instance.port, route[2] + url.search, `/i/${instance.id}/`, onDiagnostic);
          } finally {
            streams.delete(response);
          }
          return;
        }
        const slug = projectRoute![1];
        const filename = reviewRouteFile(route[2]);
        if (filename) {
          if (!read) return json(response, 405, { error: 'Review HTML files are read-only.' });
          const project = (await registeredProjects(stateDirectory)).find(item => item.slug === slug);
          if (!project) return json(response, 404, { error: 'Unknown project; run adg root scan.' });
          const config = await loadConfig(project.path, { checkVersion: false, discover: false });
          return await sendReview(request, response, url, config.output, filename, stateDirectory);
        }
        let entry = viewers.get(slug);
        if (!entry) {
          entry = { active: 0, last: Date.now() };
          entry.pending = (async () => {
            const project = (await listProjects(stateDirectory)).find(item => item.slug === slug);
            if (!project) throw new CliError('PROJECT_NOT_FOUND', 'Unknown project; run adg root scan.');
            if ('error' in project && project.error) {
              await loadConfig(project.path);
              throw new CliError('CONFIG_INVALID', project.error);
            }
            entry!.viewer = await startViewer({
              directory: project.design!,
              commentStateDirectory: stateDirectory,
              stateDirectory: path.join(stateDirectory, 'projects', slug),
              onDiagnostic,
              onFatal,
            });
            return entry!.viewer;
          })();
          viewers.set(slug, entry);
        }
        try {
          await entry.pending;
        } catch (error) {
          if (viewers.get(slug) === entry) viewers.delete(slug);
          throw error;
        }
        entry.active++;
        try {
          await proxy(request, response, entry.viewer!.port, route[2] + url.search, `/p/${slug}/`, onDiagnostic);
        } finally {
          entry.active--;
          entry.last = Date.now();
        }
        return;
      }
      json(response, read ? 404 : 405, { error: 'Not found.' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'STATE_INVALID') onFatal?.(error as CliError);
      else if (
        (error as Error).name !== 'AbortError' &&
        !['PROJECT_NOT_FOUND', 'USAGE_INVALID'].includes((error as NodeJS.ErrnoException).code!)
      )
        onDiagnostic?.(asCliError(error));
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else json(response, 400, { error: (error as Error).message });
    }
  });
  const reap = setInterval(
    () => {
      for (const [slug, entry] of viewers) {
        if (!entry.active && entry.viewer && Date.now() - entry.last > idleTimeout) {
          viewers.delete(slug);
          entry.viewer.close().catch((error: Error) => {
            if (!closing) onDiagnostic?.(new CliError('SHUTDOWN_FAILED', error.message, { cause: error }));
          });
        }
      }
    },
    Math.min(idleTimeout, 30_000),
  );
  reap.unref();
  let closePromise: Promise<void> | undefined;
  const close = () =>
    (closePromise ??= (async () => {
      closing = true;
      clearInterval(reap);
      let primary;
      const steps = [
        async () => {
          for (const response of streams) response.destroy();
          const disconnected = server.listening ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
          server.closeAllConnections();
          await disconnected;
        },
        ...[...viewers.values()].map(entry => async () => {
          let viewer;
          try {
            viewer = await entry.pending;
          } catch {
            return;
          }
          await viewer!.close();
        }),
      ];
      for (const step of steps)
        try {
          await cleanup(step, primary);
        } catch (error) {
          primary = error;
        }
      if (primary) throw primary;
    })());
  try {
    await new Promise<void>((resolve, reject) => {
      const startupError = (error: Error) => {
        server.off('listening', listening);
        reject(error);
      };
      const listening = () => {
        server.off('error', startupError);
        server.on('error', error => {
          if (!closing) onFatal?.(asCliError(error));
        });
        resolve();
      };
      server.once('error', startupError);
      server.listen(port, '127.0.0.1', listening);
    });
    await publishHubAddress(stateDirectory, { id, port: (server.address() as AddressInfo).port, publicOrigin });
  } catch (cause) {
    const primary = asCliError(cause);
    await cleanup(close, primary);
    throw primary;
  }
  return {
    id,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    port: (server.address() as AddressInfo).port,
    stateDirectory: path.resolve(stateDirectory),
    close,
  };
}
