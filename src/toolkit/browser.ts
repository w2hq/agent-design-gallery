import type { Browser, Page } from 'playwright';
import { UPDATE } from './config.ts';
import { CliError } from '../cli-output.ts';

export type FrameTheme = 'light' | 'dark';

export interface BrowserFrame {
  width?: number | null;
  height?: number | null;
  document(theme: FrameTheme): string;
}

export type BrowserJobResult<T> = { value: T; error?: never } | { error: unknown; value?: never };

export async function launch() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (error) {
    throw new CliError('PLAYWRIGHT_UNAVAILABLE', `Playwright is missing; run ${UPDATE}`, { cause: error });
  }
  try {
    return await chromium.launch();
  } catch (error) {
    if (/Executable doesn't exist|playwright install/i.test((error as Error).message))
      throw new CliError('CHROMIUM_UNAVAILABLE', 'Chromium is missing; run npx playwright@1.64.1 install chromium', {
        cause: error,
      });
    throw new CliError(
      'BROWSER_FAILED',
      `Cannot launch Chromium: ${(error as Error).message.split('\n')[0]}; check your Playwright installation (npx playwright@1.64.1 install chromium)`,
      { cause: error },
    );
  }
}
export async function loadFrame(page: Page, frame: BrowserFrame, theme: FrameTheme = 'light') {
  return browserTask(page.context().browser(), async () => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: Math.ceil(frame.width ?? 1600), height: Math.ceil(frame.height ?? 1200) });
    await page.setContent(frame.document(theme));
    await page.evaluate(() => document.fonts.ready);
    const box = (await page.locator('[data-adg-frame]').boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.setViewportSize({
      width: Math.max(1, Math.ceil(box.width)),
      height: Math.max(1, Math.ceil(box.height)),
    });
    return box;
  });
}

const motionSceneModule = '../../public/motion-scene.js';
const { readySceneResources: readyResources } = (await import(motionSceneModule)) as {
  readySceneResources: (doc?: Document) => Promise<void>;
};
export { readyResources };

export async function browserTask<T>(
  browser: Pick<Browser, 'isConnected'> | null | undefined,
  work: () => T | Promise<T>,
) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      browser?.isConnected() === false ? 'BROWSER_FAILED' : 'RENDER_FAILED',
      (error as Error).message,
      {
        cause: error,
      },
    );
  }
}

export async function runBrowserJobs<Job, Value>(
  jobs: readonly Job[],
  concurrency: number,
  work: (job: Job, worker: number) => Value | Promise<Value>,
  commit?: (job: Job, result: BrowserJobResult<Value>) => void,
  { stopOnError = false } = {},
) {
  const ready = new Map<number, BrowserJobResult<Value>>();
  let next = 0,
    publish = 0,
    stopped = false;
  const failures: unknown[] = [];
  let publicationFailure: unknown;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, async (_, worker) => {
      while (!stopped && next < jobs.length) {
        const index = next++;
        let result: BrowserJobResult<Value>;
        try {
          result = { value: await work(jobs[index], worker) };
        } catch (error) {
          result = { error };
          if (stopOnError) stopped = true;
        }
        ready.set(index, result);
        while (ready.has(publish)) {
          const settled = ready.get(publish)!;
          ready.delete(publish);
          const position = publish++;
          if (settled.error) failures.push(settled.error);
          if (!publicationFailure)
            try {
              commit?.(jobs[position], settled);
            } catch (error) {
              publicationFailure = error;
              stopped = true;
            }
        }
      }
    }),
  );
  if (publicationFailure) throw publicationFailure;
  return failures;
}

const analysisThemes = new WeakMap<Page, FrameTheme>();

export async function loadAnalysisFrame(
  page: Page,
  frame: BrowserFrame,
  theme: FrameTheme,
  { reuseDocument = false } = {},
) {
  return browserTask(page.context().browser(), async () => {
    const viewport = async (width: number, height: number) => {
      const current = page.viewportSize();
      if (current?.width !== width || current?.height !== height) await page.setViewportSize({ width, height });
    };
    const media = async () => {
      if (analysisThemes.get(page) !== theme) {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        analysisThemes.set(page, theme);
      }
    };
    await Promise.all([media(), viewport(Math.ceil(frame.width ?? 1600), Math.ceil(frame.height ?? 1200))]);
    const finish = async (theme?: FrameTheme) => {
      const host = document.querySelector('[data-adg-frame]');
      if (theme) {
        document.documentElement.setAttribute('data-theme', theme);
        // Why: Force style/layout flush after flipping data-theme so Chromium discovers fonts introduced by the second theme before document.fonts.ready.
        host?.getBoundingClientRect();
      }
      await document.fonts.ready;
      return host?.getClientRects().length
        ? (host.getBoundingClientRect().toJSON() as { width: number; height: number })
        : null;
    };
    if (!reuseDocument) await page.setContent(frame.document(theme));
    const box = await page.evaluate(finish, reuseDocument ? theme : undefined);
    if (!box) throw new Error('Frame has no visible bounds.');
    await viewport(Math.max(1, Math.ceil(box.width)), Math.max(1, Math.ceil(box.height)));
  });
}
