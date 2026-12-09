import { runInThisContext } from 'node:vm';

type PaintRect = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>;
type OcclusionTest = (element: Element, rect: PaintRect) => boolean;

// Why: Playwright serializes page.evaluate callbacks without module scope, so inline paintOcclusion into each reader.
export function withPaintOcclusion<Args extends unknown[], Result>(
  reader: (paint: typeof paintOcclusion, ...args: Args) => Result,
) {
  return runInThisContext(`(function ${reader.name}(...args) {
    return (${String(reader)})((${String(paintOcclusion)}), ...args);
  })`) as (...args: Args) => Result;
}

function paintOcclusion(style: (element: Element) => CSSStyleDeclaration, backgroundAlpha?: (value: string) => number) {
  const covers: { el: HTMLElement; rect: PaintRect }[] = [],
    effects = new Map<Element, boolean>();
  let canvas: CanvasRenderingContext2D | null | undefined;
  const opaqueEffects = (el: Element | null): boolean => {
    if (!el) return true;
    if (!effects.has(el)) {
      const s = style(el);
      effects.set(
        el,
        Number(s.opacity) === 1 &&
          s.filter === 'none' &&
          s.clipPath === 'none' &&
          s.maskImage === 'none' &&
          s.mixBlendMode === 'normal' &&
          opaqueEffects(el.parentElement),
      );
    }
    return effects.get(el)!;
  };
  const opaqueColor = (value: string) => {
    // Why: 8-bit Canvas2D rounds near-opaque alpha to 255, so check explicit CSS alpha syntax before falling back to canvas.
    if (value.startsWith('rgba(') || value.includes('/')) {
      const alpha = value.match(/(?:,|\/)\s*([\d.e+-]+)(%)?\s*\)$/i);
      return !!alpha && Number(alpha[1]) === (alpha[2] ? 100 : 1);
    }
    if (backgroundAlpha) return backgroundAlpha(value) === 1;
    canvas ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    canvas.globalCompositeOperation = 'copy';
    canvas.fillStyle = value;
    canvas.fillRect(0, 0, 1, 1);
    return canvas.getImageData(0, 0, 1, 1).data[3] === 255;
  };
  function addCover(el: Element, rect: PaintRect) {
    const s = style(el);
    if (
      el instanceof HTMLElement &&
      s.backgroundClip === 'border-box' &&
      opaqueColor(s.backgroundColor) &&
      opaqueEffects(el)
    )
      covers.push({ el, rect });
  }
  function read<Result>(
    root: Element,
    subjects: Iterable<HTMLElement | SVGElement>,
    inspect: (occluded: OcclusionTest) => Result,
  ) {
    if (!covers.length) return inspect(() => false);
    // Why: DOM elementsFromPoint skips inert and pointer-events:none nodes even though they paint, so temporarily lift both.
    const restored: [HTMLElement | SVGElement, string | null][] = [],
      inert: [Element, string][] = [];
    for (let el: Element | null = root; el; el = el.parentElement)
      if (el.hasAttribute('inert')) inert.push([el, el.getAttribute('inert')!]);
    for (const el of root.querySelectorAll('[inert]')) inert.push([el, el.getAttribute('inert')!]);
    for (const [el] of inert) el.removeAttribute('inert');
    for (const el of new Set([...subjects, ...covers.map(cover => cover.el)])) {
      if (style(el).pointerEvents === 'none') {
        restored.push([el, el.getAttribute('style')]);
        el.style.setProperty('pointer-events', 'auto', 'important');
      }
    }
    const hits = new Map<string, Element[]>();
    const paintStack = (x: number, y: number) => {
      const key = `${x},${y}`;
      if (!hits.has(key)) hits.set(key, document.elementsFromPoint(x, y));
      return hits.get(key)!;
    };
    const occluded = (el: Element, rect: PaintRect) => {
      const dx = Math.min(0.01, (rect.right - rect.left) / 100),
        dy = Math.min(0.01, (rect.bottom - rect.top) / 100);
      const points = [
        [rect.left + dx, rect.top + dy],
        [rect.right - dx, rect.top + dy],
        [rect.left + dx, rect.bottom - dy],
        [rect.right - dx, rect.bottom - dy],
        [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2],
      ];
      return covers.some(cover => {
        if (
          cover.el.contains(el) ||
          cover.rect.left > rect.left ||
          cover.rect.right < rect.right ||
          cover.rect.top > rect.top ||
          cover.rect.bottom < rect.bottom
        )
          return false;
        const samples = points.map(([x, y]) => {
          const stack = paintStack(x, y);
          return [stack.indexOf(el), stack.indexOf(cover.el)];
        });
        return (
          samples.every(([subject, foreground]) => foreground >= 0 && (subject < 0 || foreground < subject)) &&
          samples.some(([subject, foreground]) => subject >= 0 && foreground < subject)
        );
      });
    };
    try {
      return inspect(occluded);
    } finally {
      for (const [el, authored] of restored) {
        // Why: Read the style attribute before removing it to flush Chromium's lazily materialized CSSOM attribute.
        el.getAttribute('style');
        if (authored === null) el.removeAttribute('style');
        else el.setAttribute('style', authored);
      }
      for (const [el, authored] of inert) el.setAttribute('inert', authored);
    }
  }
  return { addCover, read };
}
