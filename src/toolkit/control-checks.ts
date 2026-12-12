import type { Page } from 'playwright';
import type { Rect } from './task-contract.ts';
import { measurePixels } from './task-pixels.ts';

type Kind = 'icon-alignment' | 'select-clearance' | 'tab-alignment' | 'icon-size' | 'field-spacing';
type Probe = { kind: Kind; boxes: Rect[]; offsetIndicator?: boolean };
type Finding = { kind: Kind; rect: Rect; deltaY?: number; gap?: number; sizes?: number[] };
export type ControlChecks = {
  tested: Partial<Record<Kind, number>>;
  unmeasured: Partial<Record<Kind, number>>;
  findings: Finding[];
  limited?: boolean;
  unavailable?: boolean;
};

// Runs against the rendered document. Only geometry leaves the page.
function locateControls() {
  const probes: Probe[] = [];
  const range = document.createRange();
  const inside = (r: DOMRect) =>
    r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  const box = (r: DOMRect): Rect => {
    const left = Math.max(0, Math.floor(r.left) - 1),
      top = Math.max(0, Math.floor(r.top) - 1);
    return [
      left,
      top,
      Math.min(innerWidth, Math.ceil(r.right) + 1) - left,
      Math.min(innerHeight, Math.ceil(r.bottom) + 1) - top,
    ];
  };
  function label(el: Element) {
    if (el.childElementCount > 1 || !el.textContent?.trim() || el.querySelector('svg,img')) return;
    range.selectNodeContents(el.firstElementChild ?? el);
    const rects = range.getClientRects();
    if (rects.length === 1 && inside(rects[0]) && rects[0].height <= 48 && rects[0].width <= 420) return rects[0];
  }
  function marker(el: Element) {
    if (el.matches('svg,img')) return el.getBoundingClientRect();
    if (
      el.matches('span,i') &&
      el.childElementCount === 1 &&
      el.firstElementChild?.matches('svg,img') &&
      !el.textContent?.trim()
    )
      return el.firstElementChild.getBoundingClientRect();
    if (/^\p{S}\uFE0F?$/u.test(el.textContent?.trim() ?? '')) return label(el);
  }
  function iconButton(el: Element) {
    if (!(el instanceof HTMLElement) || !el.matches('button,[role=button],a[href]')) return;
    const artwork = el.querySelector('svg,img');
    return artwork && !el.innerText?.trim() ? artwork.getBoundingClientRect() : marker(el);
  }
  function pair(kind: Kind, a?: DOMRect, b?: DOMRect, offsetIndicator?: boolean, maxGap = 36) {
    if (!a || !b || !inside(a) || !inside(b) || Math.abs(a.top + a.height / 2 - b.top - b.height / 2) > 12) return;
    if (Math.max(a.width, b.width) > 420 || Math.max(a.height, b.height) > 52) return;
    if (
      kind === 'icon-alignment' &&
      (a.height > 30 || (Math.abs(a.right - b.left) > maxGap && Math.abs(b.right - a.left) > maxGap))
    )
      return;
    probes.push({ kind, boxes: [box(a), box(b)], offsetIndicator });
  }
  const elements = document.body?.querySelectorAll('*') ?? [];
  let limited = false;
  for (let i = 0; i < elements.length; i++) {
    if (i >= 4000 || probes.length >= 192) {
      limited = true;
      break;
    }
    const el = elements[i];
    if (!(el instanceof HTMLElement) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.top >= innerHeight || r.bottom < 0 || r.right < 0 || r.left >= innerWidth) continue;
    const css = getComputedStyle(el);
    const nativeSelect = el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && css.appearance !== 'none';
    const dropdown =
      el.matches('[role=combobox],[aria-haspopup]:not([aria-haspopup=false])') &&
      parseFloat(css.borderRightWidth) > 0 &&
      el.querySelector('svg,img');
    if ((nativeSelect || dropdown) && inside(r) && r.width >= 32 && r.height >= 18) {
      const mid = Math.round(r.top + r.height / 2);
      const right = Math.round(r.right);
      if (css.direction === 'ltr')
        probes.push({
          kind: 'select-clearance',
          boxes: [[right - 25, mid - 7, Math.min(innerWidth, right + 1) - (right - 25), 14]],
        });
    }
    // A symbol sharing a text run inherits the font baseline even in a centered flex box.
    const last = el.lastChild;
    if (last instanceof Text && last.length < 96 && r.height <= 64) {
      const text = last.data.trimEnd(),
        sym = text.match(/\p{S}\uFE0F?$/u);
      if (sym && sym.index && text.slice(0, sym.index).trim()) {
        range.setStart(last, 0);
        range.setEnd(last, text.slice(0, sym.index).trimEnd().length);
        const words = range.getBoundingClientRect();
        range.setStart(last, sym.index);
        range.setEnd(last, text.length);
        pair('icon-alignment', words, range.getBoundingClientRect());
      }
    }
    if (el.childElementCount < 1 || el.childElementCount > 48) continue;
    const nav =
      el.matches('nav,[role=tablist],[role=navigation]') ||
      (el.parentElement?.matches('nav,[role=navigation]') && el.childElementCount > 1);
    const row = /flex|grid/.test(css.display);
    if (!nav && !row && r.height > 64) continue;
    const children = Array.from(el.children).filter(
      c =>
        c.getBoundingClientRect().width > 0 && c.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    );
    for (const [j, child] of children.entries()) {
      const next = children[j + 1];
      const icon = marker(child);
      if (icon && icon.width <= 32 && icon.height <= 32) {
        const peer = [
          child.previousSibling,
          child.nextSibling,
          child.previousElementSibling,
          child.nextElementSibling,
        ].find(s => s?.textContent?.trim());
        const maxGap = el.matches('button,[role=button],[role=combobox],[aria-haspopup]') ? 320 : 36;
        if (peer instanceof Text && peer.data.trim()) {
          range.selectNodeContents(peer);
          pair('icon-alignment', range.getBoundingClientRect(), icon, false, maxGap);
        } else if (peer instanceof HTMLElement && peer.textContent?.trim() && !marker(peer)) {
          pair('icon-alignment', label(peer), icon, false, maxGap);
        }
      }
      if (!next) continue;
      const a = label(child),
        b = label(next);
      if (
        nav &&
        a &&
        b &&
        !icon &&
        !marker(next) &&
        Math.abs(parseFloat(getComputedStyle(child).fontSize) - parseFloat(getComputedStyle(next).fontSize)) < 1
      ) {
        const indicator = (node: Element) => {
          const style = getComputedStyle(node);
          return (
            parseFloat(style.borderBottomWidth) -
            parseFloat(style.borderTopWidth) +
            parseFloat(style.paddingBottom) -
            parseFloat(style.paddingTop)
          );
        };
        pair('tab-alignment', a, b, Math.abs(indicator(child) - indicator(next)) >= 2);
      }
      const left = iconButton(child),
        right = iconButton(next);
      if (left && right && right.left - left.right <= 48) pair('icon-size', left, right);
      if (
        row &&
        a &&
        b &&
        a.width >= 16 &&
        b.width >= 16 &&
        b.left >= a.left &&
        b.left - a.right < 40 &&
        b.left - a.right >= -4
      ) {
        pair('field-spacing', a, b);
      }
    }
  }
  return { probes, limited };
}

export async function checkControls(page: Page, png: Buffer): Promise<ControlChecks> {
  const { probes, limited } = await page.evaluate(locateControls);
  const result: ControlChecks = { tested: {}, unmeasured: {}, findings: [], limited: limited || undefined };
  if (!probes.length) return result;
  const regions = probes.flatMap(p => p.boxes.map(rect => ({ rect, threshold: 64 })));
  const blank = await page.context().newPage();
  try {
    const measurements = await blank.evaluate(measurePixels, {
      image: 'data:image/png;base64,' + png.toString('base64'),
      regions,
      exportCrops: false,
    });
    let index = 0;
    for (const { kind, boxes, offsetIndicator } of probes) {
      const parts = measurements.slice(index, index + boxes.length);
      index += boxes.length;
      const marks = parts.map(p => {
        if (p.warning || !p.bands?.length) return;
        const top = Math.min(...p.bands.map(b => b.y)),
          end = Math.max(...p.bands.map(b => b.y + b.height));
        const left = p.bands[0].x,
          right = p.bands.at(-1)!.x + p.bands.at(-1)!.width;
        return { left, right, center: (top + end) / 2, size: Math.max(right - left, end - top) };
      });
      const x = Math.min(...boxes.map(b => b[0])),
        y = Math.min(...boxes.map(b => b[1]));
      const rect: Rect = [
        x,
        y,
        Math.max(...boxes.map(b => b[0] + b[2])) - x,
        Math.max(...boxes.map(b => b[1] + b[3])) - y,
      ];
      function count(measured: boolean) {
        const bucket = measured ? result.tested : result.unmeasured;
        bucket[kind] = (bucket[kind] ?? 0) + 1;
      }
      if (kind === 'select-clearance') {
        const bands = parts[0].bands,
          edge = bands?.at(-1),
          arrow = bands?.at(-2);
        const measured = !!(
          edge &&
          arrow &&
          edge.height >= 12 &&
          arrow.height < 12 &&
          arrow.width >= 4 &&
          edge.x >= x + rect[2] - 5
        );
        count(measured);
        if (measured && edge && edge.gapBefore < 4) result.findings.push({ kind, rect, gap: edge.gapBefore });
        continue;
      }
      const [a, b] = marks;
      count(!!(a && b));
      if (!a || !b) continue;
      if (kind === 'field-spacing') {
        const gap = Math.max(0, b.left - a.right);
        if (gap < 2) result.findings.push({ kind, rect, gap });
      } else if (kind === 'icon-size') {
        if (Math.max(a.size, b.size) > Math.min(a.size, b.size) * 1.3 && Math.abs(a.size - b.size) >= 4)
          result.findings.push({ kind, rect, sizes: [a.size, b.size] });
      } else {
        const deltaY = b.center - a.center;
        if (Math.abs(deltaY) >= (kind === 'tab-alignment' ? (offsetIndicator ? 1 : 1.5) : 3))
          result.findings.push({ kind, rect, deltaY });
      }
    }
    return result;
  } finally {
    await blank.close();
  }
}
