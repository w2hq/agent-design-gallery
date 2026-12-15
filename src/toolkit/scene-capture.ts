import type { ComparisonResult, ComparisonTarget } from './compare.ts';
import { CliError } from '../cli-output.ts';
import { launch, readyResources } from './browser.ts';
import { checkControls, type ControlChecks } from './control-checks.ts';
import { staticPreview } from './task-preview.ts';
import { sceneTarget } from './scene-provider.ts';
import { observeInputs, type TaskCapture } from './scene-timing.ts';
import { setTimeout as pause } from 'node:timers/promises';
import type { NormalizedSceneProvider, Scene } from './scene-provider.ts';
import type { SpatialOptions, SpatialResult } from './spatial.ts';
import type { Theme } from './theme.ts';
import type { Browser, BrowserContext } from 'playwright';

type Provider = NormalizedSceneProvider & Required<Pick<NormalizedSceneProvider, 'start'>>;
type Session = Awaited<ReturnType<Provider['start']>>;
interface CapturedPage {
  png: Buffer;
  controlChecks?: ControlChecks;
  preview?: string;
  capture: TaskCapture;
}
interface Batch {
  controller: AbortController;
  jobs: Map<string, Promise<CapturedPage>>;
  comparisons: Map<string, Promise<ComparisonResult>>;
  measures: Map<string, Promise<SpatialResult>>;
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

function newBatch(): Batch {
  return {
    controller: new AbortController(),
    jobs: new Map(),
    comparisons: new Map(),
    measures: new Map(),
    acquisitions: [],
    cleanupFailures: [],
  };
}

export function createSceneCapture() {
  const batches = new Map<Provider, Batch>(),
    pending = new Set<Promise<unknown>>();
  let closed = false;
  const cleanupFailures: unknown[] = [];
  function schedule<T>(
    provider: Provider,
    select: (batch: Batch) => Map<string, Promise<T>>,
    key: string,
    start: (batch: Batch) => Promise<T>,
  ) {
    if (closed) throw cancelled();
    let batch = batches.get(provider);
    if (!batch) {
      batch = newBatch();
      batches.set(provider, batch);
    }
    const jobs = select(batch);
    if (jobs.has(key)) return jobs.get(key)!;
    if (pending.size >= 4) throw new Error('Scene capture is busy; refresh to try again.');
    const work = start(batch).finally(async () => {
      jobs.delete(key);
      try {
        if (!batch.jobs.size && !batch.measures.size && !batch.comparisons.size && batches.get(provider) === batch) {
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
    jobs.set(key, work);
    pending.add(work);
    return work;
  }
  function render(provider: Provider, scene: Scene, theme: Theme, recording?: string, inspect = false) {
    const key = scene.id + ':' + theme + ':' + inspect + ':' + (recording ?? '');
    return schedule(
      provider,
      batch => batch.jobs,
      key,
      batch => run(batch, { provider, scene }, theme, { recording, inspect }),
    );
  }
  return {
    compare(provider: Provider, scene: Scene, theme: Theme, options: ComparisonTarget) {
      return schedule(
        provider,
        batch => batch.comparisons,
        JSON.stringify([scene.id, theme, options]),
        batch => run(batch, { provider, scene }, theme, { compare: options }),
      );
    },
    measure(provider: Provider, scene: Scene, theme: Theme, options: SpatialOptions) {
      const key = JSON.stringify([scene.id, theme, options]);
      return schedule(
        provider,
        batch => batch.measures,
        key,
        batch => run(batch, { provider, scene }, theme, { measure: options }),
      );
    },
    capture: async (...args: Parameters<typeof render>) => (await render(...args)).png,
    render,
    async close() {
      closed = true;
      for (const batch of batches.values()) batch.controller.abort(cancelled());
      await Promise.allSettled(pending.keys());
      if (cleanupFailures.length)
        throw new AggregateError(cleanupFailures, 'Scene resources could not be fully released.');
    },
  };
}

interface LocalPage {
  target: ReturnType<typeof sceneTarget>;
  viewport: { width: number; height: number };
  locale: string;
  html?: Buffer;
  preview?: boolean;
  scale?: number;
  signal?: AbortSignal;
}

export function captureLocalPage(source: LocalPage, theme: Theme, recording?: string) {
  return localBatch(batch => run(batch, source, theme, { recording, inspect: true }));
}

export function measurePrototype(
  html: Buffer,
  viewport: LocalPage['viewport'],
  theme: Theme,
  options: SpatialOptions,
): Promise<SpatialResult> {
  const source = { target: sceneTarget({ url: 'http://127.0.0.1/' }), viewport, locale: 'en-US', html };
  return localBatch(batch => run(batch, source, theme, { measure: options }));
}

async function localBatch<T>(start: (batch: Batch) => Promise<T>) {
  const batch = newBatch();
  try {
    return await start(batch);
  } finally {
    batch.controller.abort(cancelled());
    await release(batch);
  }
}

function startSession(batch: Batch, provider: Provider) {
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

  return batch.session;
}

type Source = { provider: Provider; scene: Scene } | LocalPage;
type Render = { recording?: string; inspect: boolean };
type Compare = { compare: ComparisonTarget };
type Measure = { measure: SpatialOptions };
function run(batch: Batch, source: Source, theme: Theme, job: Compare): Promise<ComparisonResult>;
function run(batch: Batch, source: Source, theme: Theme, job: Render): Promise<CapturedPage>;
function run(batch: Batch, source: Source, theme: Theme, job: Measure): Promise<SpatialResult>;
async function run(
  batch: Batch,
  source: Source,
  theme: Theme,
  job: Render | Measure | Compare,
): Promise<CapturedPage | SpatialResult | ComparisonResult> {
  const recording = 'recording' in job ? job.recording : undefined;
  const local = 'target' in source ? source : undefined;
  const signal = AbortSignal.any([
    batch.controller.signal,
    AbortSignal.timeout(timeout),
    ...(local?.signal ? [local.signal] : []),
  ]);
  let stage = 'start',
    context: BrowserContext | undefined;
  try {
    const viewport = 'scene' in source ? { width: source.scene.width, height: source.scene.height } : source.viewport;
    let target;
    if ('provider' in source) {
      const session = await abortable(() => startSession(batch, source.provider), signal);
      stage = 'open';
      target = sceneTarget(await abortable(() => session.open(source.scene.id, { signal, theme, viewport }), signal));
    } else target = source.target;
    const { url, selector, actions, headers, clock } = target;
    const capture: TaskCapture = {
      viewport: viewport.width + 'x' + viewport.height,
      theme,
      locale: local?.locale ?? 'en-US',
      actions: actions.map(action => Object.keys(action)[0]),
      ...(recording ? { marks: [] } : {}),
    };
    stage = 'browser';
    batch.browser ??= abortable(launch, batch.controller.signal, browser => browser.close(), batch.acquisitions);
    const browser = await abortable(() => batch.browser!, signal);
    context = await abortable(
      () =>
        browser.newContext({
          viewport,
          deviceScaleFactor: local?.scale ?? 1,
          colorScheme: theme,
          extraHTTPHeaders: headers,
          reducedMotion: recording ? 'no-preference' : 'reduce',
          locale: capture.locale,
          timezoneId: 'UTC',
          serviceWorkers: 'block',
        }),
      signal,
      value => value.close(),
      batch.acquisitions,
    );
    const { page, timing } = await abortable(async () => {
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
          if (local?.html) {
            if (request.url() !== url.href || !request.isNavigationRequest() || request.frame() !== page.mainFrame())
              return route.abort();
            return route.fulfill({
              contentType: 'text/html; charset=utf-8',
              headers: {
                'Content-Security-Policy':
                  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'",
              },
              body: local.html,
            });
          }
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
      const timing = capture.marks && actions.length ? await observeInputs(protocol, capture.marks) : undefined;
      return { page, timing };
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
      // Chromium rounds the screencast limit down to even pixels. Let FFmpeg pad an odd edge instead of shrinking the page.
      const size = local
        ? { width: viewport.width + (viewport.width % 2), height: viewport.height + (viewport.height % 2) }
        : viewport;
      await abortable(() => page.screencast.start({ path: recording, size, fps: 30 }), signal);
      timing?.start();
    }
    // Give hover, press and release distinct frames without spending the scene deadline on long sequences.
    const interval = Math.min(300, Math.floor(2400 / Math.max(actions.length, 1)));
    stage = 'actions';
    for (const [index, action] of actions.entries()) {
      if (local || recording) stage = 'actions, step ' + (index + 1);
      const [kind] = Object.keys(action),
        value = (action as Record<string, string | { selector: string; value?: string; key?: string }>)[kind];
      const node = page.locator('css=' + (typeof value === 'string' ? value : value.selector));
      if (recording && kind !== 'waitFor') await pause(interval, undefined, { signal });
      timing?.begin(kind);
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
      if (timing) await abortable(() => timing.end(), signal);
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
    if ('compare' in job) {
      stage = 'compare';
      const { readComparison } = await import('./compare.ts');
      return await abortable(() => readComparison(page, job.compare), signal);
    }
    if ('measure' in job) {
      stage = 'measure';
      const { measureSpatial } = await import('./spatial.ts');
      return await abortable(() => measureSpatial(page, job.measure), signal);
    }
    stage = 'capture';
    const png = await abortable(
      () =>
        page.screenshot({
          animations: 'disabled',
          // Stabilize a focused caret only for the still, leaving the recording's native blink intact.
          ...(local ? { caret: 'initial', style: ':focus { caret-animation: manual !important }' } : {}),
          timeout,
        }),
      signal,
    );
    const preview =
      local?.html && local.preview && local.scale !== 2
        ? await abortable(() => staticPreview(page, png), signal).catch(() => undefined)
        : undefined;
    const controlChecks = job.inspect
      ? await abortable(
          () => checkControls(page, png, local?.scale),
          AbortSignal.any([signal, AbortSignal.timeout(1500)]),
        ).catch(() => ({ tested: {}, unmeasured: {}, findings: [], unavailable: true }))
      : undefined;
    signal.throwIfAborted();
    return { png, capture, preview, controlChecks };
  } catch (caught) {
    const error = caught as Error;
    if (batch.controller.signal.aborted) throw batch.controller.signal.reason;
    if (stage === 'measure' && error instanceof CliError) throw error;
    const timedOut = signal.aborted || error.name === 'TimeoutError';
    if (recording || !('scene' in source)) {
      const label = 'scene' in source ? 'Scene ' + source.scene.id : 'Task capture';
      const detail = timedOut ? 'Timed out.' : stage === 'record' ? 'Check Playwright FFmpeg.' : 'Failed.';
      throw new CliError('RENDER_FAILED', label + ' (' + stage + '): ' + detail);
    }
    const detail = timedOut ? 'Timed out.' : String(error.message ?? error).split('\n')[0];
    throw new Error('Scene ' + source.scene.id + ' (' + stage + '): ' + detail, { cause: error });
  } finally {
    if (context)
      await abortable(() => context!.close(), AbortSignal.timeout(5000)).catch(error => {
        batch.cleanupFailures.push(error);
        throw error;
      });
  }
}
