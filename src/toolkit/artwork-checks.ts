import type { Rect } from './task-contract.ts';

export type ArtworkFinding =
  | { kind: 'missing-reference'; rect: Rect; occurrences: number }
  | { kind: 'mark-overlap'; rect: Rect; overlapPixels: number };

// Runs in the captured document. Keep SVG IDs, text and paths in the page.
export function inspectArtwork() {
  type Counts = Partial<Record<ArtworkFinding['kind'], number>>;
  const tested: Counts = {},
    unmeasured: Counts = {};
  const findings: ArtworkFinding[] = [];
  const missing = new Map<string, Extract<ArtworkFinding, { kind: 'missing-reference' }>>();
  let limited = false;
  let samples = 0;
  const visible = (node: Element) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  function region(bounds: DOMRect, pad: number): Rect {
    const x = Math.max(0, Math.floor(bounds.left) - pad);
    const y = Math.max(0, Math.floor(bounds.top) - pad);
    return [
      x,
      y,
      Math.min(innerWidth, Math.ceil(bounds.right) + pad) - x,
      Math.min(innerHeight, Math.ceil(bounds.bottom) + pad) - y,
    ];
  }
  function ink(shape: SVGGeometryElement) {
    const css = getComputedStyle(shape);
    const matrix = shape.getScreenCTM()?.inverse();
    const fill = css.fill !== 'none' && Number(css.fillOpacity) > 0;
    const stroke = css.stroke !== 'none' && Number(css.strokeOpacity) > 0;
    if (!matrix || !Number.isFinite(matrix.a) || !visible(shape) || (!fill && !stroke)) return;
    return (point: DOMPoint) => {
      const local = point.matrixTransform(matrix);
      return (fill && shape.isPointInFill(local)) || (stroke && shape.isPointInStroke(local));
    };
  }
  // A small raised outline and a letter can share a bounding box without touching.
  function wordmark(svg: SVGSVGElement, bounds: DOMRect) {
    if (bounds.width < 48 || bounds.width > 480 || bounds.height > 160 || bounds.width < 1.5 * bounds.height) return;
    const shapes = svg.querySelectorAll('path,circle,ellipse,rect,polygon');
    if (shapes.length > 64) {
      limited = true;
      return;
    }
    const paths = Array.from(shapes)
      .filter(
        (s): s is SVGGeometryElement =>
          s instanceof SVGGeometryElement && !s.closest('defs,clipPath,mask,pattern,symbol,marker') && visible(s),
      )
      .map(shape => ({ shape, r: shape.getBoundingClientRect() }));
    const flagged: DOMRect[] = [];
    for (const { shape, r } of paths.sort((a, b) => b.r.width - a.r.width)) {
      if (samples >= 50000 || findings.length >= 32) {
        limited = true;
        return;
      }
      if (
        r.width < 4 ||
        r.height < 4 ||
        r.width > 28 ||
        r.height > bounds.height * 0.45 ||
        r.left < bounds.left + bounds.width * 0.65 ||
        r.bottom > bounds.top + bounds.height * 0.55
      )
        continue;
      const css = getComputedStyle(shape);
      if (css.stroke === 'none' || css.fill !== 'none') continue;
      // Group nested contours of one raised mark under its outermost collision.
      if (flagged.some(b => b.left <= r.left && b.top <= r.top && b.right >= r.right && b.bottom >= r.bottom)) continue;
      const neighbors = paths.filter(
        p => p.r.height > r.height * 2 && p.r.left < r.left && p.r.right > r.left - 16 && p.r.top < r.bottom + 16,
      );
      if (!neighbors.length) continue;
      const rect = region(r, 4);
      const [x, y, w, h] = rect;
      if (w <= 0 || h <= 0) continue;
      const outline = ink(shape);
      const inked = neighbors.map(p => ink(p.shape)).filter(f => !!f);
      if (
        !outline ||
        !inked.length ||
        [shape, ...neighbors.map(p => p.shape)].some(node => node.closest('[clip-path],[mask]'))
      ) {
        unmeasured['mark-overlap'] = (unmeasured['mark-overlap'] ?? 0) + 1;
        continue;
      }
      samples += w * h * (inked.length + 1);
      if (samples > 50000) {
        limited = true;
        return;
      }
      let overlapPixels = 0;
      for (let j = y; j < y + h; j++)
        for (let i = x; i < x + w; i++) {
          const point = new DOMPoint(i + 0.5, j + 0.5);
          if (outline(point) && inked.some(hit => hit(point))) overlapPixels++;
        }
      tested['mark-overlap'] = (tested['mark-overlap'] ?? 0) + 1;
      if (overlapPixels >= 2) {
        findings.push({ kind: 'mark-overlap', rect, overlapPixels });
        flagged.push(r);
      }
    }
  }
  const roots = document.querySelectorAll('svg');
  let references = 0;
  for (let i = 0; i < roots.length; i++) {
    if (i >= 192 || references >= 512 || findings.length >= 32) {
      limited = true;
      break;
    }
    const svg = roots[i];
    const bounds = svg.getBoundingClientRect();
    const rect = region(bounds, 0);
    if (rect[2] <= 0 || rect[3] <= 0 || !visible(svg)) continue;
    for (const use of svg.querySelectorAll('use')) {
      if (references++ >= 512 || findings.length >= 32) {
        limited = true;
        break;
      }
      if (!(use instanceof SVGUseElement)) continue;
      const href = use.href.baseVal;
      if (
        !href.startsWith('#') ||
        use.ownerSVGElement !== svg ||
        use.closest('defs,clipPath,mask,pattern,symbol,marker') ||
        !visible(use)
      )
        continue;
      let id;
      try {
        id = decodeURIComponent(href.slice(1));
      } catch {
        unmeasured['missing-reference'] = (unmeasured['missing-reference'] ?? 0) + 1;
        continue;
      }
      tested['missing-reference'] = (tested['missing-reference'] ?? 0) + 1;
      if (document.getElementById(id)) continue;
      const previous = missing.get(id);
      if (previous) previous.occurrences++;
      else {
        const finding = { kind: 'missing-reference' as const, rect, occurrences: 1 };
        findings.push(finding);
        missing.set(id, finding);
      }
    }
    wordmark(svg, bounds);
  }
  return { tested, unmeasured, findings, limited: limited || undefined };
}
