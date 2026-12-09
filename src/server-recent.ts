import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { ProjectConfig } from './toolkit/config.ts';
import type { AssetManifest, AssetReference } from './server-project.ts';
import type { runRecentJob } from './recent-job.ts';
import { resolveScope } from './server-project.ts';
import { json } from './http.ts';

const recentRoutes = new Set([
  '/api/recent-visit',
  '/api/recent-updates',
  '/api/recent-state',
  '/api/recent-visual',
  '/api/recent-frames',
]);
export const isRecentRoute = (pathname: string) => recentRoutes.has(pathname);

interface RecentRoutesOptions {
  readProject: () => { root: string; sources: string[]; activeProject?: ProjectConfig };
  baseManifest: () => AssetManifest<AssetReference>;
  cacheDirectoryFor: (directory: string) => string;
}

export function createRecentRoutes({ readProject, baseManifest, cacheDirectoryFor }: RecentRoutesOptions) {
  const recentJobs = new Map<AbortController, ReturnType<typeof runRecentJob>>();
  const recentPages = new Map<string, Awaited<ReturnType<typeof runRecentJob>>>();
  let historyRepository: string | null | undefined;

  async function handle(url: URL, response: ServerResponse) {
    const { activeProject } = readProject();
    if (!activeProject) return json(response, 404, { error: 'No project is open.' });
    const { visitRevision, dirtyGeneration } = await import('./recent-history.ts');
    const visual = url.pathname === '/api/recent-visual';
    const feed = url.pathname === '/api/recent-frames';
    if (!feed && !visual && url.pathname !== '/api/recent-updates') {
      const visit = await visitRevision(readProject().activeProject!.root);
      if (visit.branch && url.pathname === '/api/recent-state') {
        const { activeProject } = readProject();
        visit.generation = (await dirtyGeneration(activeProject!.root, visit.head, activeProject!.output)).generation;
      }
      return json(response, 200, visit);
    }
    const day = Number(url.searchParams.get('day')),
      week = Number(url.searchParams.get('week'));
    if (
      !Number.isSafeInteger(day) ||
      !Number.isSafeInteger(week) ||
      week <= 0 ||
      week > day ||
      day - week > 7 * 86400000
    )
      return json(response, 400, { error: 'Invalid local period boundaries.' });
    const offset = Number(url.searchParams.get('offset'));
    if (feed && (!Number.isSafeInteger(offset) || offset < 0 || offset % 20 || offset > Number.MAX_SAFE_INTEGER - 20))
      return json(response, 400, { error: 'Invalid recent frame offset.' });
    const { runRecentJob } = await import('./recent-job.ts');
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    const sendEvent = (event: Record<string, unknown>) => {
      if (!response.destroyed) response.write(JSON.stringify(event) + '\n');
    };
    if (visual) {
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      sendEvent({ phase: 'Preparing visual comparison' });
    }
    const { root, sources, activeProject: currentProject } = readProject();
    const scoped = feed ? resolveScope(baseManifest(), sources, url.searchParams.get('scope') ?? 'all') : undefined;
    const since = url.searchParams.get('since');
    let direct, cacheKey;
    if (feed) {
      const directory = root,
        started = performance.now();
      const { root: projectRoot, archDirectory, output } = currentProject!;
      const config = { root: projectRoot, design: directory, sources, archDirectory, output };
      const params = {
        day,
        week,
        since,
        latest: url.searchParams.get('latest') === '1',
        scope: scoped!.scope,
        visible:
          scoped!.scope === 'all'
            ? []
            : scoped!.assets.map(asset => asset.path).sort((a, b) => (a < b ? -1 : Number(a > b))),
        frame: url.searchParams.get('frame'),
      };
      const { recentFrameState } = await import('./recent-frames.ts');
      const state = await recentFrameState(config, params, historyRepository);
      if (controller.signal.aborted) return;
      if (directory !== readProject().root) return json(response, 200, { stale: true });
      if (!state.available) return json(response, 200, state);
      historyRepository = state.dirty!.repository;
      if (offset && url.searchParams.get('snapshot') !== state.snapshot) return json(response, 200, { stale: true });
      cacheKey = JSON.stringify([directory, state.snapshot, offset]);
      const cached = recentPages.get(cacheKey),
        preparationMs = performance.now() - started;
      if (cached)
        return json(response, 200, { ...cached, timings: { gitScanMs: preparationMs, frameDiffMs: 0, cached: true } });
      direct = { feed, config, state, offset, preparationMs, ...params };
    }
    const current = readProject();
    const job = runRecentJob(
      {
        root: current.activeProject!.root,
        directory: path.join(cacheDirectoryFor(current.root), feed ? 'recent-frames' : 'recent'),
        ...direct,
        day,
        week,
        since,
        visual: visual && {
          base: url.searchParams.get('from'),
          head: url.searchParams.get('to'),
          generation: url.searchParams.get('generation'),
        },
      },
      controller.signal,
      visual ? sendEvent : null,
    );
    recentJobs.set(controller, job);
    // Why: Send leading JSON whitespace heartbeats so reverse proxies do not drop idle connections during cold comparisons.
    const heartbeat = setInterval(() => {
      if (!response.destroyed) {
        if (!response.headersSent)
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.write('\n');
      }
    }, 10000);
    try {
      const result = await job;
      if (feed && !result.stale && !result.failures?.length) {
        recentPages.set(cacheKey!, result);
        if (recentPages.size > 32) recentPages.delete(recentPages.keys().next().value!);
      }
      if (!response.destroyed) {
        if (visual) {
          sendEvent({ result });
          response.end();
        } else if (response.headersSent) response.end(JSON.stringify(result));
        else json(response, 200, result);
      }
    } catch (error) {
      if (!response.headersSent) throw error;
      if (!response.destroyed) response.end(JSON.stringify({ error: (error as Error).message }));
    } finally {
      clearInterval(heartbeat);
      recentJobs.delete(controller);
    }
  }

  return {
    handle,
    reset() {
      for (const controller of recentJobs.keys()) controller.abort();
      recentPages.clear();
      historyRepository = null;
    },
    async close() {
      for (const controller of recentJobs.keys()) controller.abort();
      await Promise.allSettled(recentJobs.values());
    },
  };
}
