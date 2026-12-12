import { launch, readyResources } from './browser.ts';
import { sceneTarget } from './scene-provider.ts';
import { setTimeout as pause } from 'node:timers/promises';
import type { NormalizedSceneProvider, Scene } from './scene-provider.ts';
import type { Theme } from './theme.ts';
import type { Browser, BrowserContext } from 'playwright';

type Provider = NormalizedSceneProvider & Required<Pick<NormalizedSceneProvider, 'start'>>;
type Session = Awaited<ReturnType<Provider['start']>>;
interface Batch {
  controller: AbortController;
  jobs: Map<string, Promise<Buffer>>;
  acquisitions: Promise<void>[];
  cleanupFailures: unknown[];
  browser?: Promise<Browser>;
  session?: Promise<Session>;
}

const timeout = 15_000;
const cancelled = () => new DOMException('Scene capture cancelled.', 'AbortError');

function abortable<Value>(
  work: () => Value | Promise<Value>,
  signal: AbortSignal,
  dispose: (value: Value) => void | Promise<void> = () => {},
  acquisitions?: Promise<void>[],
): Promise<Value> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const completion = Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return work();
      })
      .then(async value => {
        if (signal.aborted) await dispose(value);
        else resolve(value);
      }, reject);
    acquisitions?.push(completion);
    void completion.catch(reject);
    const remove = () => signal.removeEventListener('abort', abort);
    void completion.then(remove, remove);
  });
}

async function release(batch: Batch) {
  const deadline = AbortSignal.timeout(5000),
    failures = [...batch.cleanupFailures];
  try {
    const acquired = await abortable(() => Promise.allSettled(batch.acquisitions), deadline);
    failures.push(...acquired.filter(result => result.status === 'rejected').map(result => result.reason));
  } catch (error) {
    failures.push(error);
  }
  const results = await Promise.allSettled(
    [batch.session, batch.browser].map(
      acquisition =>
        acquisition?.then(
          resource => {
            const closing = Promise.resolve().then(() => resource.close());
            closing.catch(() => {});
            return abortable(() => closing, deadline);
          },
          () => {},
        ) as Promise<void>,
    ),
  );
  failures.push(...results.filter(result => result.status === 'rejected').map(result => result.reason));
  if (failures.length) throw new AggregateError(failures, 'Scene cleanup failed.');
}

export function createSceneCapture() {
  const batches = new Map<Provider, Batch>(),
    pending = new Set<Promise<Buffer>>();
  let closed = false;
  const cleanupFailures: unknown[] = [];
  function capture(provider: Provider, scene: Scene, theme: Theme, recording?: string) {
    if (closed) throw cancelled();
    let batch = batches.get(provider);
    if (!batch) {
      batch = { controller: new AbortController(), jobs: new Map(), acquisitions: [], cleanupFailures: [] };
      batches.set(provider, batch);
    }
    const key = scene.id + ':' + theme + ':' + (recording ?? '');
    if (batch.jobs.has(key)) return batch.jobs.get(key)!;
    if (pending.size >= 4) throw new Error('Scene capture is busy; refresh to try again.');
    const work = run(batch, provider, scene, theme, recording).finally(async () => {
      batch.jobs.delete(key);
      try {
        if (!batch.jobs.size && batches.get(provider) === batch) {
          batches.delete(provider);
          batch.controller.abort(cancelled());
          try {
            await release(batch);
          } catch (error) {
            cleanupFailures.push(error);
            throw error;
          }
        }
      } finally {
        pending.delete(work);
      }
    });
    batch.jobs.set(key, work);
    pending.add(work);
    return work;
  }
  return {
    capture,
    async close() {
      closed = true;
      for (const batch of batches.values()) batch.controller.abort(cancelled());
      await Promise.allSettled(pending.keys());
      if (cleanupFailures.length)
        throw new AggregateError(cleanupFailures, 'Scene resources could not be fully released.');
    },
  };
}

async function run(batch: Batch, provider: Provider, scene: Scene, theme: Theme, recording?: string): Promise<Buffer> {
  const signal = AbortSignal.any([batch.controller.signal, AbortSignal.timeout(timeout)]);
  let stage = 'start',
    context: BrowserContext | undefined;
  try {
    if (!batch.session) {
      const startSignal = AbortSignal.any([batch.controller.signal, AbortSignal.timeout(timeout)]);
      batch.session = abortable(
        async () => {
          const session = await provider.start({ signal: startSignal });
          if (typeof session?.open !== 'function' || typeof session.close !== 'function') {
            if (typeof session?.close === 'function') await session.close();
            throw new Error('start() must return an open() and close() method.');
          }
          return session;
        },
        startSignal,
        session => session.close(),
        batch.acquisitions,
      );
    }
    const session = await abortable(() => batch.session!, signal);
    stage = 'open';
    const viewport = { width: scene.width, height: scene.height };
    const { url, selector, actions, headers, clock } = sceneTarget(
      await abortable(() => session.open(scene.id, { signal, theme, viewport }), signal),
    );
    stage = 'browser';
    batch.browser ??= abortable(launch, batch.controller.signal, browser => browser.close(), batch.acquisitions);
    const browser = await abortable(() => batch.browser!, signal);
    context = await abortable(
      () =>
        browser.newContext({
          viewport,
          colorScheme: theme,
          extraHTTPHeaders: headers,
          reducedMotion: recording ? 'no-preference' : 'reduce',
          locale: 'en-US',
          timezoneId: 'UTC',
          serviceWorkers: 'block',
        }),
      signal,
      value => value.close(),
      batch.acquisitions,
    );
    const page = await abortable(async () => {
      await context!.routeWebSocket('**/*', socket => socket.close());
      const page = await context!.newPage();
      await context!.route('**/*', route => {
        try {
          const request = route.request();
          if (
            new URL(request.url()).origin !== url.origin ||
            (request.isNavigationRequest() && request.frame().page() !== page)
          )
            return route.abort();
          return route.continue();
        } catch {
          return route.abort();
        }
      });
      // Why: Chromium follows redirects before checking the destination unless CDP intercepts the response.
      const protocol = await context!.newCDPSession(page);
      protocol.on('Fetch.requestPaused', async event => {
        try {
          const location = event.responseHeaders?.find(header => header.name.toLowerCase() === 'location')?.value;
          const redirect = [301, 302, 303, 307, 308].includes(event.responseStatusCode!);
          if (
            new URL(event.request.url).origin !== url.origin ||
            (redirect && location && new URL(location, event.request.url).origin !== url.origin)
          )
            await protocol.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
          else await protocol.send('Fetch.continueResponse', { requestId: event.requestId });
        } catch {
          await protocol
            .send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' })
            .catch(() => {});
        }
      });
      await protocol.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
      return page;
    }, signal);
    if (clock) await abortable(() => page.clock.setFixedTime(new Date(clock)), signal);
    stage = 'navigate';
    const response = await abortable(() => page.goto(url.href, { waitUntil: 'load', timeout }), signal);
    if (!response?.ok() || new URL(page.url()).origin !== url.origin)
      throw new Error(
        response
          ? 'The preview returned HTTP ' + response.status() + ' or left its origin.'
          : 'The preview did not respond.',
      );
    if (recording) {
      stage = 'record';
      await abortable(() => page.screencast.start({ path: recording, size: viewport, fps: 30 }), signal);
    }
    // Give hover, press and release distinct frames without spending the scene deadline on long sequences.
    const interval = Math.min(300, Math.floor(2400 / Math.max(actions.length, 1)));
    stage = 'actions';
    for (const action of actions) {
      const [kind] = Object.keys(action),
        value = (action as Record<string, string | { selector: string; value?: string; key?: string }>)[kind];
      const node = page.locator('css=' + (typeof value === 'string' ? value : value.selector));
      if (recording && kind !== 'waitFor') await pause(interval, undefined, { signal });
      await abortable(
        () =>
          kind === 'click'
            ? node.click({ timeout, delay: recording ? Math.min(90, interval) : 0 })
            : kind === 'hover'
              ? node.hover({ timeout })
              : kind === 'fill'
                ? node.fill((value as { value: string }).value, { timeout })
                : kind === 'press'
                  ? node.press((value as { key: string }).key, { timeout })
                  : node.first().waitFor({ state: 'visible', timeout }),
        signal,
      );
    }
    stage = 'ready';
    if (selector)
      await abortable(
        () =>
          page
            .locator('css=' + selector)
            .first()
            .waitFor({ state: 'visible', timeout }),
        signal,
      );
    await abortable(() => page.evaluate(readyResources as () => Promise<void>), signal);
    if (recording) {
      stage = 'record';
      await pause(1000, undefined, { signal });
      await abortable(() => page.screencast.stop(), signal);
    }
    stage = 'capture';
    return await abortable(() => page.screenshot({ animations: 'disabled', timeout }), signal);
  } catch (caught) {
    const error = caught as Error;
    if (batch.controller.signal.aborted) throw batch.controller.signal.reason;
    const detail =
      signal.aborted || error.name === 'TimeoutError' ? 'Timed out.' : String(error.message ?? error).split('\n')[0];
    throw new Error('Scene ' + scene.id + ' (' + stage + '): ' + detail, { cause: error });
  } finally {
    if (context)
      await abortable(() => context!.close(), AbortSignal.timeout(5000)).catch(error => {
        batch.cleanupFailures.push(error);
        throw error;
      });
  }
}
