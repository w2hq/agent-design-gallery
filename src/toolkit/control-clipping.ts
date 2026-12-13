import type { FrameBox } from './frame-primitives.ts';
import type { Rect } from './task-contract.ts';

export type ClippingFinding = { kind: 'control-clipping'; rect: Rect; box: Rect; visibleBox: Rect };

// Run once per capture. Let the browser resolve nested clips, transforms and containing blocks.
export async function inspectControlClipping(root: Element, capture?: FrameBox) {
  const bounds = capture
    ? new DOMRect(capture.x - scrollX, capture.y - scrollY, capture.width, capture.height)
    : root === document.documentElement
      ? new DOMRect(0, 0, innerWidth, innerHeight)
      : root.getBoundingClientRect();
  const { x, y } = bounds;
  const controls =
    'button,input,select,textarea,a[href],[role=button],[role=link],[role=combobox],[role=textbox],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=menuitem]';
  const candidates: Element[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let limited = false;
  let visited = 0;
  for (let node: Node | null = root; node; node = walker.nextNode()) {
    if (++visited > 4000 || candidates.length >= 192) {
      limited = true;
      break;
    }
    if (
      !(node instanceof HTMLElement) ||
      !node.matches(controls) ||
      node.closest('[hidden],[inert],[aria-hidden=true i]') ||
      !node.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })
    )
      continue;
    const rects = node.getClientRects();
    if (rects.length === 1 && inside(rects[0])) candidates.push(node);
  }
  const findings: ClippingFinding[] = [];
  let tested = 0;
  let unmeasured = 0;
  const round = (n: number) => Math.round(n * 100) / 100;
  const box = (r: DOMRectReadOnly): Rect => [round(r.left - x), round(r.top - y), round(r.width), round(r.height)];
  // Exclude deliberate capture cuts and controls crossing the viewport edge.
  function inside(r: DOMRectReadOnly) {
    return (
      r.width > 1 &&
      r.height > 1 &&
      r.left >= Math.max(x, 0) &&
      r.top >= Math.max(y, 0) &&
      r.right <= Math.min(bounds.right, innerWidth) &&
      r.bottom <= Math.min(bounds.bottom, innerHeight)
    );
  }
  function layoutClip(entry: IntersectionObserverEntry, horizontal: boolean, vertical: boolean) {
    const { target, boundingClientRect: r, intersectionRect: visible } = entry;
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2;
    if (
      cx < visible.left ||
      cx >= visible.right ||
      cy < visible.top ||
      cy >= visible.bottom ||
      !target.contains(document.elementFromPoint(cx, cy))
    )
      return false;
    let clipped = false;
    for (let node: Element | null = target; node; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (
        css.textOverflow === 'ellipsis' ||
        css.webkitLineClamp !== 'none' ||
        css.clipPath !== 'none' ||
        css.maskImage !== 'none'
      )
        return false;
      if (node === target) continue;
      // A vertical scroller can still contain a horizontally clipped button.
      if (horizontal && (node.scrollLeft || (/auto|scroll/.test(css.overflowX) && node.scrollWidth > node.clientWidth)))
        return false;
      if (vertical && (node.scrollTop || (/auto|scroll/.test(css.overflowY) && node.scrollHeight > node.clientHeight)))
        return false;
      if ((horizontal && /hidden|clip/.test(css.overflowX)) || (vertical && /hidden|clip/.test(css.overflowY)))
        clipped = true;
    }
    return clipped;
  }
  function assess(entry: IntersectionObserverEntry) {
    const { boundingClientRect: r, intersectionRect: visible } = entry;
    if (!visible.width || !visible.height || !inside(r)) return;
    const horizontal = r.width - visible.width > 2;
    const vertical = r.height - visible.height > 2;
    if ((horizontal || vertical) && !layoutClip(entry, horizontal, vertical)) {
      unmeasured++;
      return;
    }
    tested++;
    if (!horizontal && !vertical) return;
    const left = Math.floor(r.left - x),
      top = Math.floor(r.top - y);
    findings.push({
      kind: 'control-clipping',
      rect: [left, top, Math.ceil(r.right - x) - left, Math.ceil(r.bottom - y) - top],
      box: box(r),
      visibleBox: box(visible),
    });
  }
  if (candidates.length) {
    const entries = await new Promise<IntersectionObserverEntry[]>(resolve => {
      const observer = new IntersectionObserver(rows => {
        clearTimeout(timer);
        observer.disconnect();
        resolve(rows);
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        resolve([]);
      }, 250);
      for (const node of candidates) observer.observe(node);
    });
    if (entries.length < candidates.length) {
      limited = true;
      unmeasured += candidates.length - entries.length;
    }
    for (const entry of entries) {
      if (findings.length >= 32) {
        limited = true;
        break;
      }
      assess(entry);
    }
  }
  return {
    tested: { 'control-clipping': tested },
    unmeasured: unmeasured ? { 'control-clipping': unmeasured } : {},
    findings,
    limited: limited || undefined,
  };
}
