import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import type { Rect } from './task-contract.ts';
import { CliError } from '../cli-output.ts';

type Shift = { dx: number; dy: number };
export interface SpatialOptions {
  a: string;
  b: string;
  aHide?: string;
  bHide?: string;
  threshold?: number;
  shifts?: Shift[];
}

interface Measurement extends Shift {
  aPixels: number;
  bPixels: number;
  overlapPixels: number | null;
  aCoveredByB: number | null;
  bCoveredByA: number | null;
  gapPx: number | null;
  relation: 'overlap' | 'touching' | 'separate' | 'unmeasured';
  clipped: boolean;
}
export interface SpatialResult extends Omit<SpatialOptions, 'shifts'> {
  threshold: number;
  fingerprint: string;
  bounds: { a: Rect | null; b: Rect | null; overlap: Rect | null };
  baseline: Measurement;
  trials: Measurement[];
  limitations: string[];
}

// Generate structural selectors in the source page. Never splice a caller's selector into CSS.
// Keeping the actual subtree in place preserves inherited styles, clips and SVG use instances.
function isolationStyles({ a, b, aHide, bHide }: SpatialOptions) {
  function resolve(selector: string, name: string, unique: boolean) {
    let nodes;
    try {
      nodes = document.querySelectorAll(selector);
    } catch {
      throw Error('Invalid CSS selector for ' + name + '.');
    }
    if (!unique && nodes.length > 512) throw Error(name + ' matched more than 512 elements. Narrow the selector.');
    if (!nodes.length || (unique && nodes.length > 1))
      throw Error(
        name + ' matched ' + nodes.length + ' elements. Choose ' + (unique ? 'one element.' : 'at least one element.'),
      );
    return [...nodes];
  }
  function path(node: Element): string {
    if (node.id) {
      const id = '#' + CSS.escape(node.id);
      if (document.querySelectorAll(id).length === 1) return id;
    }
    const parent = node.parentElement;
    return parent ? path(parent) + '>:nth-child(' + ([...parent.children].indexOf(node) + 1) + ')' : ':root';
  }
  function isolate(target: Element, hide: string | undefined, name: string) {
    const style = ['*,*::after,*::before{transition:none!important}'];
    const targetPath = path(target);
    let node = target;
    while (node.parentElement) {
      const parent = node.parentElement;
      const selector = path(parent);
      const index = [...parent.children].indexOf(node) + 1;
      style.push(selector + '>:not(:nth-child(' + index + '),defs){opacity:0!important}');
      style.push(
        selector +
          '{background:transparent!important;border-color:transparent!important;outline:none!important;box-shadow:none!important}',
      );
      style.push(selector + '::before,' + selector + '::after{opacity:0!important}');
      if ([...parent.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
        style.push(selector + '{visibility:hidden!important}');
      node = parent;
    }
    style.push(targetPath + '{visibility:' + getComputedStyle(target).visibility + '!important}');
    if (hide !== undefined)
      for (const hidden of resolve(hide, name, false)) style.push(path(hidden) + '{opacity:0!important}');
    return { style: style.join('\n'), hideTarget: targetPath + '{opacity:0!important;visibility:hidden!important}' };
  }
  try {
    const [first] = resolve(a, 'A', true),
      [second] = resolve(b, 'B', true);
    if (first.contains(second) || second.contains(first)) throw Error('Choose distinct elements in separate subtrees.');
    const bounds = second.getBoundingClientRect();
    const clipped = bounds.left < 0 || bounds.top < 0 || bounds.right > innerWidth || bounds.bottom > innerHeight;
    return { clipped, styles: [isolate(first, aHide, 'aHide'), isolate(second, bHide, 'bHide')] };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

// Decode the masks in a blank page, keeping screenshot bytes out of the source document.
async function compareMasks({ images, threshold, shifts }: { images: string[]; threshold: number; shifts: Shift[] }) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  async function alpha(src: string) {
    const image = new Image();
    image.src = src;
    await image.decode();
    canvas.width = image.width;
    canvas.height = image.height;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    const result = new Uint8Array(pixels.length / 4);
    for (let i = 0; i < result.length; i++) result[i] = pixels[4 * i + 3];
    return result;
  }
  for (const check of images.slice(2)) {
    if ((await alpha(check)).some(value => value >= threshold)) return null;
  }
  const a = await alpha(images[0]),
    b = await alpha(images[1]);
  const { width: w, height: h } = canvas;
  function extent() {
    let left = w,
      top = h,
      right = -1,
      bottom = -1;
    return {
      include(x: number, y: number) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      },
      rect(): Rect | null {
        return right < 0 ? null : [left, top, right - left + 1, bottom - top + 1];
      },
    };
  }
  const first = extent(),
    second = extent(),
    overlapBox = extent();
  // Two passes give exact 8-neighbour distance to A. Reuse the result for every translation.
  const stride = w + 2;
  const distance = new Uint16Array(stride * (h + 2)).fill(16384);
  const indices = new Int32Array(b.length);
  let aPixels = 0,
    count = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        j = (y + 1) * stride + x + 1;
      if (b[i] >= threshold) {
        indices[count++] = i;
        second.include(x, y);
      }
      if (a[i] >= threshold) {
        first.include(x, y);
        aPixels++;
        distance[j] = 0;
      } else
        distance[j] =
          1 + Math.min(distance[j - 1], distance[j - stride - 1], distance[j - stride], distance[j - stride + 1]);
    }
  for (let y = h; y > 0; y--)
    for (let j = y * stride + w; j > y * stride; j--)
      distance[j] = Math.min(
        distance[j],
        1 + Math.min(distance[j + 1], distance[j + stride - 1], distance[j + stride], distance[j + stride + 1]),
      );

  const samples: number[][] = [];
  function measure({ dx, dy }: Shift, sample = false) {
    let nearest = Infinity,
      overlap = 0,
      covered = 0,
      bPixels = 0;
    const points = new Int32Array(128);
    for (let k = 0; k < count; k++) {
      const i = indices[k],
        x = (i % w) + dx,
        y = Math.floor(i / w) + dy;
      if (x < 0 || x >= w || y < 0 || y >= h) continue;
      bPixels++;
      const d = distance[(y + 1) * stride + x + 1];
      nearest = Math.min(nearest, d);
      if (d) continue;
      if (a[y * w + x] * b[i] >= threshold * 255) covered++;
      if (sample) {
        overlapBox.include(x, y);
        // Deterministic reservoir for paint-order probes, bounded even for full-screen images.
        const slot = overlap < points.length ? overlap : (Math.imul(overlap, 2654435761) >>> 0) % (overlap + 1);
        if (slot < points.length) points[slot] = i;
      }
      overlap++;
    }
    if (sample) for (const i of points.subarray(0, overlap)) samples.push([(i % w) + 0.5, Math.floor(i / w) + 0.5]);
    const measured = !!(aPixels && bPixels);
    const relation: Measurement['relation'] = !measured
      ? 'unmeasured'
      : overlap
        ? 'overlap'
        : nearest === 1
          ? 'touching'
          : 'separate';
    return {
      dx,
      dy,
      aPixels,
      bPixels,
      clipped: bPixels < count,
      relation,
      overlapPixels: measured ? overlap : null,
      covered: measured ? covered : null,
      gapPx: measured ? Math.max(0, nearest - 1) : null,
    };
  }
  const baseline = measure({ dx: 0, dy: 0 }, true);
  return {
    baseline,
    trials: shifts.map(shift => measure(shift)),
    samples,
    bounds: { a: first.rect(), b: second.rect(), overlap: overlapBox.rect() },
  };
}

function paintOrder({ a, b, samples }: { a: string; b: string; samples: number[][] }) {
  const first = document.querySelector(a)!,
    second = document.querySelector(b)!;
  let aOnTop = 0,
    bOnTop = 0;
  const pointer = document.createElement('style');
  pointer.textContent = '*{pointer-events:all!important}';
  document.head.append(pointer);
  try {
    if (!pointer.sheet) throw Error('Page policy blocked the temporary styles required for measurement.');
    for (const [x, y] of samples) {
      const stack = document.elementsFromPoint(x, y);
      const x1 = stack.findIndex(el => first.contains(el)),
        x2 = stack.findIndex(el => second.contains(el));
      if (x1 < 0 || x2 < 0) continue;
      if (x1 < x2) aOnTop++;
      else bOnTop++;
    }
    return { aOnTop, bOnTop };
  } finally {
    pointer.remove();
  }
}

export function validateSpatialOptions({ threshold = 32, shifts = [] }: SpatialOptions) {
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 255)
    throw new CliError('USAGE_INVALID', 'Choose an integer alpha threshold from 1 to 255.');
  if (shifts.length > 64 || shifts.some(({ dx, dy }) => [dx, dy].some(n => !Number.isInteger(n) || Math.abs(n) > 8192)))
    throw new CliError('USAGE_INVALID', 'Choose up to 64 shifts of at most 8192 integer pixels per axis.');
}

export async function measureSpatial(page: Page, options: SpatialOptions): Promise<SpatialResult> {
  const { a, b, aHide, bHide, threshold = 32, shifts = [] } = options;
  const viewport = page.viewportSize();
  if (!viewport || viewport.width > 8192 || viewport.height > 8192 || viewport.width * viewport.height > 4_000_000)
    throw new CliError('USAGE_INVALID', 'Choose a viewport up to 8192 per edge and 4 MP total.');
  const selection = { a, b, aHide, bHide, threshold };
  const layers = await page.evaluate(isolationStyles, selection);
  if (!layers.styles) throw new CliError('USAGE_INVALID', layers.error);
  const hash = createHash('sha256').update(JSON.stringify({ viewport, ...selection, clipped: layers.clipped }));
  const images: string[] = [];
  // A forced background or !important rule can defeat isolation. Check for residual paint under each target.
  for (const check of [false, true])
    for (const { style, hideTarget } of layers.styles) {
      const shot = await page.screenshot({
        style: check ? style + '\n' + hideTarget : style,
        omitBackground: true,
        animations: 'disabled',
        scale: 'css',
      });
      if (!check) hash.update(shot);
      images.push('data:image/png;base64,' + shot.toString('base64'));
    }
  const blank = await page.context().browser()!.newPage();
  try {
    const result = await blank.evaluate(compareMasks, { images, threshold, shifts });
    if (!result)
      throw new CliError(
        'RENDER_FAILED',
        'Unable to isolate these layers. Other paint remains visible when both targets are hidden.',
      );
    const order = await page.evaluate(paintOrder, { a, b, samples: result.samples });
    const fingerprint = hash.update(JSON.stringify(order)).digest('hex');
    const known = !!order.aOnTop !== !!order.bOnTop;
    const limitations = ['Viewport alpha masks include shadows and opaque image backgrounds.'];
    if (shifts.length)
      limitations.push(
        'Trials move the captured B mask without reflow or new paint, preserving the baseline layer order.',
      );
    if (!result.baseline.aPixels || !result.baseline.bPixels)
      limitations.push('An empty mask cannot establish clearance.');
    if (layers.clipped) limitations.push('B extends outside the viewport. Its full mask is unavailable.');
    if (result.trials.some(t => t.clipped)) limitations.push('Clipped shifts lose pixels outside the viewport.');
    if (result.baseline.overlapPixels || result.trials.some(t => t.overlapPixels))
      limitations.push(
        known
          ? 'Pairwise estimates use sampled paint order and multiplied alpha, excluding other layers and blending.'
          : 'Unknown or mixed paint order. Directional coverage is unavailable.',
      );
    function orient({ covered, ...row }: NonNullable<typeof result>['baseline']): Measurement {
      const loss = known || row.overlapPixels === 0 ? covered : null;
      return {
        ...row,
        clipped: layers.clipped || row.clipped,
        aCoveredByB: known && order.aOnTop && covered !== null ? 0 : loss,
        bCoveredByA: known && order.bOnTop && covered !== null ? 0 : loss,
      };
    }
    return {
      ...selection,
      fingerprint,
      bounds: result.bounds,
      limitations,
      baseline: orient(result.baseline),
      trials: result.trials.map(orient),
    };
  } finally {
    await blank.close();
  }
}
