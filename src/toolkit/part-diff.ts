import type { Browser, Page } from 'playwright';
import type { BrowserFrame } from './browser.ts';
import type { ProjectConfig } from './config.ts';
import type { Theme } from './theme.ts';
import { installFramePrimitives } from './frame-observation.ts';
import { loadTokens } from './project.ts';
import { loadFrame, readyResources } from './browser.ts';
import { collectPartSnapshot, normalizeSnapshot, snapshotFindings, settlePart } from './part-snapshot.ts';
import { CliError } from '../cli-output.ts';
import { cleanup } from './results.ts';

interface FrameIdentity {
  source: string;
  frame: string;
}
interface PartRow extends FrameIdentity {
  parentRow: FrameIdentity & { before: BrowserFrame };
  after: BrowserFrame & { parent: FrameIdentity & { selector: string } };
}
type Side = 'before' | 'after';
type Evidence = { png: Buffer; targets: Map<string | null, import('./part-snapshot.ts').PartSnapshot> };
type PartContext = NonNullable<ReturnType<typeof partContext>>;
declare global {
  interface Window {
    __adgIsolation?: [HTMLElement | SVGElement, string | null][];
  }
}

export const frameIdentity = (row: FrameIdentity) => JSON.stringify([row.source, row.frame]);
export const comparisonIdentity = (row: FrameIdentity, theme?: string) =>
  JSON.stringify([row.source, row.frame, theme]);

export function partContext(
  built: { frames: FrameIdentity[] },
  inputs: Record<Side, { config: Pick<ProjectConfig, 'design'> }>,
  scale: number,
  themes: string[],
  clock?: { now?: () => number; wait?: () => Promise<unknown> },
) {
  const parts = (built.frames as PartRow[]).filter(row => row.parentRow);
  if (!parts.length) return null;
  const targets = new Map<string, string[]>();
  for (const row of parts) {
    const key = frameIdentity(row.parentRow),
      values = targets.get(key) ?? [];
    if (!values.includes(row.after.parent.selector)) values.push(row.after.parent.selector);
    targets.set(key, values);
  }
  const tokens = {} as Record<Side, Record<string, [string, string][]>>;
  for (const [side, config] of [
    ['before', inputs.before.config],
    ['after', inputs.after.config],
  ] as const) {
    const parsed = loadTokens(config);
    tokens[side] = Object.fromEntries(
      themes.map((theme: string) => [
        theme,
        [...new Map([...parsed.light, ...(theme === 'dark' ? parsed.dark : [])])].sort(([a], [b]) =>
          a.localeCompare(b),
        ),
      ]),
    );
  }
  return {
    targets,
    tokens,
    scale,
    themes,
    clock,
    parents: new Map<string, Record<Side, Evidence>>(),
    comparisons: new Map<string, { id: string; verdict: string }>(),
    isolation: new Map<string, Promise<Buffer>>(),
  };
}

async function readSnapshot(page: Page, args: Parameters<typeof collectPartSnapshot>[0]) {
  await page.evaluate(installFramePrimitives);
  const snapshot = await page.evaluate(collectPartSnapshot, args);
  if ('referenceError' in snapshot) throw new CliError('DIFF_REFERENCE_INVALID', snapshot.referenceError!);
  if (snapshot.unsupported.length) {
    const first = snapshot.unsupported[0];
    throw new CliError('DIFF_SNAPSHOT_UNSUPPORTED', `${first.path}: ${first.property}: ${first.value}`);
  }
  return normalizeSnapshot(snapshot);
}

export async function captureEvidence(
  page: Page,
  selectors: (string | null)[],
  row: FrameIdentity,
  side: Side,
  theme: Theme | undefined,
  context: Pick<PartContext, 'tokens' | 'scale' | 'clock'>,
  capture: () => Promise<Buffer>,
) {
  const read = () =>
    Promise.all(
      selectors.map(selector =>
        readSnapshot(page, {
          selector,
          tokens: context.tokens[side][theme!],
          scale: context.scale,
          ref: { source: row.source, frame: row.frame },
          theme,
        }),
      ),
    );
  const { snapshot, png } = await settlePart(read, capture, {
    now: context.clock?.now,
    wait: context.clock?.wait ?? (() => page.evaluate(() => new Promise(requestAnimationFrame))),
  });
  return { png, targets: new Map(selectors.map((selector, index) => [selector, snapshot[index]])) };
}

export async function capturePart(browser: Browser, row: PartRow, theme: Theme | undefined, context: PartContext) {
  const parent = context.parents.get(comparisonIdentity(row.parentRow, theme))!;
  const selector = row.after.parent.selector;
  const beforeSnapshot = parent.before.targets.get(selector)!,
    parentCurrentSnapshot = parent.after.targets.get(selector)!;
  const page = await browser.newPage({ deviceScaleFactor: context.scale, locale: 'en-US', timezoneId: 'UTC' });
  try {
    await loadFrame(page, row.after, theme);
    await page.evaluate(readyResources as () => Promise<void>);
    const after = await captureEvidence(page, [null], row, 'after', theme, context, () =>
      page.locator('[data-adg-frame]').screenshot({ animations: 'disabled', caret: 'hide' }),
    );
    const afterSnapshot = after.targets.get(null)!,
      findings = [
        ...snapshotFindings(beforeSnapshot, afterSnapshot),
        ...snapshotFindings(beforeSnapshot, parentCurrentSnapshot, 'parent'),
      ];
    if (!afterSnapshot.frameAligned)
      findings.push({
        code: 'PART_FRAME_GEOMETRY_CHANGED',
        kind: 'layout',
        path: 'part',
        property: 'frameAlignment',
        before: true,
        after: false,
      });
    if (beforeSnapshot.frameClipped || parentCurrentSnapshot.frameClipped)
      findings.push({
        code: 'CLIPPING_CHANGED',
        kind: 'layout',
        path: 'parent',
        property: 'frameClipped',
        before: beforeSnapshot.frameClipped,
        after: parentCurrentSnapshot.frameClipped,
      });
    const beforeSize = beforeSnapshot.size;
    const afterSize = {
      width: afterSnapshot.size.width,
      height: afterSnapshot.size.height,
      pixelWidth: after.png.readUInt32BE(16),
      pixelHeight: after.png.readUInt32BE(20),
    };
    const currentRaster = new Set(afterSnapshot.rasterMask);
    const edgeBoxes = [beforeSnapshot, afterSnapshot].flatMap(snapshot =>
      snapshot.edgeBoxes.map(box => ({
        x: box.x * context.scale + snapshot.fractionalOrigin.x,
        y: box.y * context.scale + snapshot.fractionalOrigin.y,
        width: box.width * context.scale,
        height: box.height * context.scale,
      })),
    );
    const supportRows = context.themes.map(theme => context.comparisons.get(comparisonIdentity(row.parentRow, theme))!);
    return {
      row,
      theme,
      page,
      before: { png: parent.before.png, size: beforeSize },
      after: { png: after.png, size: afterSize },
      crop: beforeSnapshot.deviceCrop,
      parent: {
        ref: { source: row.after.parent.source, frame: row.after.parent.frame },
        selector,
        cssCrop: beforeSnapshot.cssCrop,
        deviceCrop: beforeSnapshot.deviceCrop,
        fractionalOrigin: beforeSnapshot.fractionalOrigin,
        clipping: {
          before: beforeSnapshot.contextEffects.clipping,
          current: parentCurrentSnapshot.contextEffects.clipping,
          after: afterSnapshot.contextEffects.clipping,
        },
        supportIds: supportRows.map(row => row.id),
      },
      snapshots: {
        elementEqual: !findings.some(item => item.kind === 'element' || item.kind === 'resource'),
        layoutEqual: !findings.some(item => item.kind === 'layout'),
        colorEqual: !findings.some(item => item.kind === 'color'),
        findings,
      },
      snapshotFiles: { beforeSnapshot, afterSnapshot, parentCurrentSnapshot },
      parentChanged: supportRows.some(row => row.verdict !== 'identical'),
      singleTheme: context.themes.length !== 2,
      evidence: {
        snapshotsMatch: !findings.length,
        rasterMask: beforeSnapshot.rasterMask.filter(pixel => currentRaster.has(pixel)),
        edgeBoxes,
      },
    };
  } catch (error) {
    await cleanup(() => page.close(), error);
    throw error;
  }
}

export async function isolateParent(pair: Awaited<ReturnType<typeof capturePart>>, context: PartContext) {
  const key = JSON.stringify([frameIdentity(pair.row.parentRow), pair.parent.selector, pair.theme]);
  if (!context.isolation.has(key))
    context.isolation.set(
      key,
      (async () => {
        const page = pair.page,
          row = pair.row.parentRow;
        await loadFrame(page, row.before, pair.theme);
        await page.evaluate(readyResources as () => Promise<void>);
        const args = {
          selector: pair.parent.selector,
          tokens: context.tokens.before[pair.theme!],
          scale: context.scale,
          ref: pair.parent.ref,
          theme: pair.theme,
        };
        const before = await readSnapshot(page, args);
        if (
          snapshotFindings(pair.snapshotFiles.beforeSnapshot, before).length ||
          JSON.stringify(before.deviceCrop) !== JSON.stringify(pair.crop)
        )
          throw new CliError('DIFF_UNSETTLED', 'The parent target changed before isolation.');
        await page.evaluate(selector => {
          const frame = document.querySelector('[data-adg-frame]')!,
            target = frame.querySelector(selector)!;
          window.__adgIsolation = [...frame.querySelectorAll<HTMLElement | SVGElement>('*')]
            .filter(node => !target.contains(node) && !node.contains(target))
            .map(node => [node, node.getAttribute('style')]);
          for (const [node] of window.__adgIsolation!) node.style.setProperty('visibility', 'hidden', 'important');
        }, pair.parent.selector);
        let primary;
        try {
          const after = await readSnapshot(page, args);
          if (snapshotFindings(before, after).length)
            throw new CliError('DIFF_UNSETTLED', 'Isolation changed the target snapshots.');
          const png = await page.locator('[data-adg-frame]').screenshot({ animations: 'disabled', caret: 'hide' });
          const captured = await readSnapshot(page, args);
          if (snapshotFindings(after, captured).length)
            throw new CliError('DIFF_UNSETTLED', 'The target changed during isolation capture.');
          return png;
        } catch (error) {
          primary = error;
          throw error;
        } finally {
          await cleanup(
            () =>
              page.evaluate(() => {
                for (const [node, style] of window.__adgIsolation!) {
                  if (style === null) node.removeAttribute('style');
                  else node.setAttribute('style', style);
                }
                delete window.__adgIsolation;
              }),
            primary,
          );
        }
      })(),
    );
  return context.isolation.get(key)!;
}
