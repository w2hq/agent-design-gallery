import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse as parseHtml } from 'parse5';
import { CliError } from '../cli-output.ts';
import { captureLocalPage } from './scene-capture.ts';
import { sceneTarget, sceneViewport } from './scene-provider.ts';
import type { Theme } from './theme.ts';
import type { ControlChecks } from './control-checks.ts';
import type { Task, Media } from './task-contract.ts';
import type { TaskCapture } from './scene-timing.ts';
export type { TaskCapture } from './scene-timing.ts';

type CaptureOptions = { prototypeUri?: string; dir: string; theme: Theme; record: boolean; signal?: AbortSignal };

function invalid(message: string): never {
  throw new CliError('USAGE_INVALID', 'Task capture: ' + message);
}

function density(viewport: { width: number; height: number }, scale?: unknown) {
  const large = viewport.width * viewport.height > (4096 * 4096) / 4;
  if (scale === undefined) return large ? 1 : 2;
  if (scale !== 1 && scale !== 2) invalid('Use scale 1 or 2.');
  if (scale === 2 && large) invalid('Use scale 1 for viewports exceeding 4194304 CSS pixels.');
  return scale;
}

function parse(input: unknown) {
  const fields = ['url', 'html', 'viewport', 'locale', 'actions', 'ready', 'scale'];
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !fields.includes(key))
  )
    invalid('Use only url or html, viewport, scale, locale, actions and ready.');
  const { url, html, viewport: size, scale, locale = 'en-US', actions, ready } = input as Record<string, unknown>;
  if ((url === undefined) === (html === undefined)) invalid('Provide exactly one of url or html.');
  if (html !== undefined && (typeof html !== 'string' || path.isAbsolute(html) || !/\.html?$/i.test(html)))
    invalid('Use a relative path to a standalone HTML file.');
  const viewport = sceneViewport(size);
  if (!viewport) invalid('Use WIDTHxHEIGHT with 1–4096 pixels per side.');
  if (typeof locale !== 'string' || !/^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?$/i.test(locale))
    invalid('Use a locale such as en-US or zh-CN.');
  if (url !== undefined && typeof url !== 'string') invalid('Use a loopback HTTP(S) URL.');
  let target;
  try {
    target = sceneTarget({ url: url ?? 'http://127.0.0.1/', actions, ready } as Parameters<typeof sceneTarget>[0]);
  } catch {
    invalid('Check the loopback HTTP(S) URL, actions and ready.selector.');
  }
  if (actions === null || (ready && Object.keys(ready).length !== 1)) invalid('Check actions and ready.selector.');
  for (const action of target.actions) {
    const value = Object.values(action)[0];
    if (typeof value === 'object' && Object.keys(value).length !== 2)
      invalid('Use only selector and value for fill, or selector and key for press.');
  }
  return { target, html, viewport, scale, locale: Intl.getCanonicalLocales(locale)[0] };
}

async function prototype(dir: string, file: string, signal?: AbortSignal) {
  try {
    const root = await realpath(dir);
    const resolved = await realpath(path.resolve(root, file));
    const relative = path.relative(root, resolved);
    if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) && /\.html?$/i.test(resolved)) {
      const info = await stat(resolved);
      if (info.isFile() && info.size) return await readFile(resolved, { signal });
    }
  } catch {
    // Paths are private task inputs.
  }
  invalid('Provide a readable, non-empty HTML file within the task directory.');
}

export async function prototypeTask(
  files: string[],
  root: string,
  options: { title?: string; labels?: string[]; viewport?: string; scale?: number; startPrototype?: boolean },
  theme: Theme,
  signal: AbortSignal,
) {
  const viewport = sceneViewport(options.viewport);
  if (!viewport) invalid('Use WIDTHxHEIGHT with 1–4096 pixels per side.');
  const previews = new Map<string, string>();
  const checks = new Map<Media, ControlChecks>();
  const items: Task['items'] = [];
  for (const [i, input] of files.entries()) {
    const file = path.resolve(root, input);
    const html = await prototype(path.dirname(file), path.basename(file), signal);
    const page = parseHtml(html.toString());
    const doc = page.childNodes.find(node => node.nodeName === 'html');
    const head = doc && 'childNodes' in doc && doc.childNodes.find(node => node.nodeName === 'head');
    const element = head && 'childNodes' in head && head.childNodes.find(node => node.nodeName === 'title');
    const label =
      element &&
      'childNodes' in element &&
      element.childNodes
        .map(node => ('value' in node ? node.value : ''))
        .join('')
        .trim();
    const title = options.labels?.[i]?.trim() || label || path.parse(file).name;
    const target = sceneTarget({ url: 'http://127.0.0.1/' });
    const { png, capture, preview, controlChecks } = await captureLocalPage(
      {
        target,
        viewport,
        html,
        signal,
        locale: 'en-US',
        preview: !options.startPrototype,
        scale: density(viewport, options.scale ?? (options.startPrototype ? 1 : undefined)),
      },
      theme,
    );
    const proposal = {
      image: 'data:image/png;base64,' + png.toString('base64'),
      prototype: 'data:text/html;base64,' + html.toString('base64'),
      capture,
    };
    const index = String(i + 1).padStart(2, '0');
    const id = 'option-' + index;
    if (preview) previews.set(id, preview);
    if (controlChecks) checks.set(proposal, controlChecks);
    items.push({ id, title, sides: { proposal } });
  }
  const task: Task = { title: options.title ?? (items.length === 1 ? items[0].title : '方案对比'), items };
  return { task, previews, checks, jobs: [], reference: undefined, files: undefined, pages: [], dir: root };
}

export async function captureTaskPage(
  input: unknown,
  { dir, theme, record, signal, prototypeUri }: CaptureOptions,
): Promise<{ image: string; preview?: string; video?: string; capture: TaskCapture; controlChecks?: ControlChecks }> {
  const source = parse(input);
  const { viewport, locale, target } = source;
  const scale = density(viewport, source.scale === undefined ? 1 : source.scale);
  let temporary: string | undefined;
  try {
    signal?.throwIfAborted();
    const html = source.html ? await prototype(dir, source.html, signal) : undefined;
    // Never embed a capture-only document or local application data in the shared report.
    const preview = !!html && !!prototypeUri && prototypeUri === 'data:text/html;base64,' + html.toString('base64');
    if (record) temporary = await mkdtemp(path.join(tmpdir(), 'adg-task-record-'));
    const recording = temporary && path.join(temporary, 'page.webm');
    const {
      png,
      capture,
      preview: snapshot,
      controlChecks,
    } = await captureLocalPage({ target, viewport, locale, html, signal, preview, scale }, theme, recording);
    signal?.throwIfAborted();
    const image = 'data:image/png;base64,' + png.toString('base64');
    if (!recording) return { image, capture, preview: snapshot, controlChecks };
    const video = await readFile(recording, { signal });
    if (video.subarray(0, 4).toString('hex') !== '1a45dfa3')
      throw new CliError('RENDER_FAILED', 'Task capture: missing WebM recording.');
    return { image, video: 'data:video/webm;base64,' + video.toString('base64'), capture, controlChecks };
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Task capture cancelled.', 'AbortError');
    if (error instanceof CliError) throw error;
    throw new CliError('RENDER_FAILED', 'Task capture failed while processing local media.');
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}
