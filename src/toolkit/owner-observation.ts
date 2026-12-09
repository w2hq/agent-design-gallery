import type { Page } from 'playwright';
import type { Theme } from './theme.ts';
import type { IndexedBuild, IndexedFrameMetadata, openProjectIndex, tokenFacts } from './project-index.ts';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { indexDigest } from './index-store.ts';
import { CliError } from '../cli-output.ts';
import { loadFrame, browserTask, readyResources } from './browser.ts';
import { frameDocument } from './frame-document.ts';
import type { FrameBox, FrameOwner } from './frame-primitives.ts';
import type { FrameObservation } from './frame-observation.ts';
import { collectOwnerObservation, installFramePrimitives } from './frame-observation.ts';
import { elementIdentities } from './frame-identity.ts';
import { installColorResolver } from './owner-colors.ts';

export const normalizeOwnerText = (text: string) =>
  text
    .normalize('NFC')
    .replace(/\p{White_Space}+/gu, ' ')
    .trim();
type Index = Awaited<ReturnType<typeof openProjectIndex>>;
export type OwnerToken = ReturnType<typeof tokenFacts>[number];
export type OwnerBox = FrameBox;
export type OwnerComponent = FrameOwner & { distance?: number };
export interface OwnerOccurrence {
  path: string;
  ownerPath?: string;
  elementId?: string;
  ancestors?: string[];
  owners?: OwnerComponent[];
  box?: OwnerBox | null;
}
export type OwnerNode = OwnerOccurrence & FrameObservation['nodes'][number];
export type OwnerReference = OwnerOccurrence & FrameObservation['references'][number];
export type OwnerPaint = OwnerOccurrence & FrameObservation['paints'][number];
export type OwnerText = OwnerOccurrence & FrameObservation['texts'][number];
interface OwnerObservation {
  nodes: OwnerNode[];
  identities?: Parameters<typeof elementIdentities>[0];
  references: OwnerReference[];
  paints?: OwnerPaint[];
  texts?: OwnerText[];
}
const contexts = new WeakMap<OwnerObservation, Map<string | null, OwnerNode>>();
const preparedPages = new WeakSet<Page>();

export function occurrenceContext<Occurrence extends OwnerOccurrence>(
  observation: OwnerObservation,
  occurrence: Occurrence,
) {
  if (!contexts.has(observation)) contexts.set(observation, new Map(observation.nodes.map(node => [node.path, node])));
  const byPath = contexts.get(observation)!;
  const path = occurrence.ownerPath ?? occurrence.path?.replace(/::(?:before|after)$|\/text-\d+$/g, '');
  let node = byPath.get(path),
    distance = 0;
  const ancestors: string[] = [],
    owners: (OwnerComponent & { distance: number })[] = [];
  while (node) {
    ancestors.push(node.path);
    if (!owners.length && node.owners?.length) owners.push(...node.owners.map(owner => ({ ...owner, distance })));
    node = byPath.get(node.parentPath);
    distance++;
  }
  return {
    ...occurrence,
    ...(byPath.get(path)?.elementId ? { elementId: byPath.get(path)!.elementId } : {}),
    ancestors: occurrence.ancestors ?? ancestors,
    owners: occurrence.owners ?? owners,
    box: occurrence.box ?? byPath.get(path)?.box,
    distance: owners[0]?.distance ?? distance,
  };
}

export async function observeOwnerFrame(
  index: Index,
  source: string,
  built: Pick<IndexedBuild, 'css'>,
  frame: IndexedFrameMetadata,
  theme: Theme,
  environment: string | null,
  getPage: () => Promise<Page>,
  tokens: OwnerToken[],
) {
  const observed = await index.observation(source, built, frame, theme, environment, async () => {
    const page = await getPage();
    const rendered = { ...frame, document: (value: Theme) => frameDocument(frame, value, built.css) };
    await loadFrame(page, rendered, theme);
    return browserTask(page.context().browser(), async () => {
      await page.evaluate(readyResources as () => Promise<void>);
      if (!preparedPages.has(page)) {
        await page.evaluate(installColorResolver);
        await page.evaluate(installFramePrimitives);
        preparedPages.add(page);
      }
      const observation = await settleOwnerObservation(
        () => page.evaluate(collectOwnerObservation, { tokens, theme }) as Promise<OwnerObservation>,
        () => page.evaluate(() => new Promise<number>(resolve => requestAnimationFrame(resolve))),
      );
      if (observation.identities) {
        const ids = new Map(
          elementIdentities(observation.identities, { source, frame: frame.name }, { metadata: false }).map(
            n => [n.path, n] as const,
          ),
        );
        for (const node of observation.nodes) {
          node.elementId = ids.get(node.path)!.id;
        }
        delete observation.identities;
      }
      return observation;
    });
  });
  if (observed.identities) {
    const ids = new Map(
      elementIdentities(observed.identities, { source, frame: frame.name }, { metadata: false }).map(
        n => [n.path, n.id] as const,
      ),
    );
    for (const node of observed.nodes) node.elementId = ids.get(node.path);
  }
  return observed;
}

function collectOwnerPalette({ tokens }: { tokens: readonly { name: string }[] }) {
  return tokens.map(token => {
    const resolved = getComputedStyle(document.documentElement).getPropertyValue(token.name).trim() || null;
    return {
      name: token.name,
      resolved,
      rgba:
        resolved && !/\b(?:currentcolor|inherit|initial|unset|revert(?:-layer)?)\b/i.test(resolved)
          ? globalThis.__adgOwnerColor!(resolved)
          : null,
    };
  });
}

export type OwnerPaletteValue = ReturnType<typeof collectOwnerPalette>[number];

export async function observeOwnerPalette(
  index: Index,
  tokens: readonly { name: string }[],
  theme: Theme,
  environment: string | null,
  getPage: () => Promise<Page>,
  tokenSource: string,
) {
  return index.palette(tokens, theme, environment, async () => {
    const page = await getPage();
    return browserTask(page.context().browser(), async () => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setContent(
        `<!doctype html><html data-theme="${theme}"><head><style>${tokenSource.replace(/<\/style/gi, '<\\/style')}</style></head><body></body></html>`,
      );
      await page.evaluate(installColorResolver);
      return page.evaluate(collectOwnerPalette, { tokens });
    });
  });
}

export async function observationEnvironment() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (cause) {
    throw new CliError(
      'PLAYWRIGHT_UNAVAILABLE',
      'Restore the packaged Playwright dependency before observing frames.',
      { cause },
    );
  }
  const roots =
    process.platform === 'darwin'
      ? ['/System/Library/Fonts', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts')]
      : process.platform === 'win32'
        ? [
            path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts'),
            path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'Microsoft/Windows/Fonts'),
          ]
        : [
            '/usr/share/fonts',
            '/usr/local/share/fonts',
            path.join(os.homedir(), '.local/share/fonts'),
            path.join(os.homedir(), '.fonts'),
          ];
  const files: [string, number, number, number][] = [],
    seen = new Set();
  async function visit(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    try {
      const info = await stat(file);
      if (info.isDirectory()) for (const name of await readdir(file)) await visit(path.join(file, name));
      else files.push([file, info.size, info.mtimeMs, info.ctimeMs]);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code!)) throw error;
    }
  }
  try {
    for (const root of roots) await visit(root);
    await visit(chromium.executablePath());
  } catch (error) {
    if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code!)) return null;
    throw error;
  }
  return indexDigest(
    JSON.stringify({
      platform: process.platform,
      release: os.release(),
      arch: process.arch,
      locale: 'en-US',
      timezone: 'UTC',
      deviceScaleFactor: 1,
      files: files.sort((a, b) => (String(a) < String(b) ? -1 : Number(String(a) > String(b)))),
    }),
  );
}

export async function settleOwnerObservation<Value>(
  read: () => Value | Promise<Value>,
  wait: () => unknown,
  now = () => performance.now(),
) {
  const start = now();
  let previous = JSON.stringify(await read());
  while (true) {
    await wait();
    const value = await read(),
      current = JSON.stringify(value);
    if (current === previous) return value;
    if (now() - start >= 5000)
      throw new CliError('OWNER_UNSETTLED', 'Ownership observations did not settle within five seconds.');
    previous = current;
  }
}
