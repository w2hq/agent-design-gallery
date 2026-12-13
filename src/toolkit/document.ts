import type { FrameBox, RectEdges } from './frame-primitives.ts';
import { withPaintOcclusion } from './paint-occlusion.ts';

type TextRow = FrameBox & {
  text: string;
  order: number;
  space: number;
  leadingSpace: boolean;
  anchor: string;
  fill: string;
  size: string;
  weight: string;
  family: string;
};
type MeasuredText = { box: RectEdges; owner: Element; row: TextRow };
type PaintReader = (style: (node: Element) => CSSStyleDeclaration) => {
  addCover(el: Element, box: RectEdges): void;
  read<T>(
    root: Element,
    elements: Iterable<HTMLElement | SVGElement>,
    inspect: (occluded: (owner: Element, box: RectEdges) => boolean) => T,
  ): T;
};
type ImplementationTexts = (root: Element, clip?: FrameBox | null) => { box: FrameBox; texts: TextRow[] };
type Field = HTMLInputElement | HTMLTextAreaElement;

export const implementationTexts = withPaintOcclusion(function implementationTexts(
  paintOcclusion: PaintReader,
  root: Element,
  clip?: FrameBox | null,
) {
  const bounds = root.getBoundingClientRect();
  const origin = clip
    ? {
        left: clip.x - scrollX,
        top: clip.y - scrollY,
        right: clip.x - scrollX + clip.width,
        bottom: clip.y - scrollY + clip.height,
      }
    : bounds;
  const measured: MeasuredText[] = [];
  const styles = new Map<Element, CSSStyleDeclaration>();
  const computed = (el: Element) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el)!;
  };
  const measure = document.createElement('canvas').getContext('2d')!;
  const visible = (owner: Element) => {
    for (let el: Element | null = owner, child: Element | null = null; el; child = el, el = el.parentElement) {
      const style = computed(el);
      if (
        el.hasAttribute('hidden') ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.opacity === '0'
      )
        return false;
      if (
        el.localName === 'details' &&
        !(el as HTMLDetailsElement).open &&
        (!child || child !== el.querySelector(':scope > summary'))
      )
        return false;
    }
    const hidden = owner.closest('[aria-hidden="true"]');
    return (!hidden || hidden === root || !root.contains(hidden)) && !owner.closest('script, style, .sr-only');
  };
  const inside = (box: RectEdges, owner: Element) => {
    let left = origin.left,
      right = origin.right,
      top = origin.top,
      bottom = origin.bottom;
    for (let el: Element | null = owner; el; el = el.parentElement) {
      const style = computed(el);
      if (style.display === 'contents' || (style.overflowX === 'visible' && style.overflowY === 'visible')) continue;
      const bounds = el.getBoundingClientRect();
      if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (/(hidden|clip|auto|scroll)/.test(style.overflowY)) {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
      if (right <= left || bottom <= top) return false;
    }
    return (
      box.left >= left - 0.5 &&
      box.right <= right + 0.5 &&
      (box.top + box.bottom) / 2 >= top &&
      (box.top + box.bottom) / 2 <= bottom
    );
  };
  const push = (
    text: string,
    box: RectEdges,
    owner: Element,
    style = computed(owner),
    leadingSpace = false,
    order: number,
  ) => {
    if (!inside(box, owner)) return;
    measured.push({
      box,
      owner,
      row: {
        text,
        order,
        x: box.left - origin.left,
        y: box.top - origin.top,
        width: box.right - box.left,
        height: box.bottom - box.top,
        space:
          ((measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`),
          measure.measureText(' ').width),
        leadingSpace,
        anchor: style.textAlign === 'center' ? 'middle' : style.textAlign === 'right' ? 'end' : 'start',
        fill: style.color,
        size: style.fontSize,
        weight: style.fontWeight,
        family: style.fontFamily,
      },
    });
  };
  const linesFor = (node: Text) => {
    const result = [];
    const range = document.createRange(),
      lines: {
        text: string;
        top: number;
        bottom: number;
        chars: { index: number; rect: DOMRect }[];
        leadingSpace: boolean;
      }[] = [];
    for (let index = 0; index < node.length; index++) {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = [...range.getClientRects()].find(r => r.width > 0 && r.height > 1);
      if (!rect) continue;
      let line = lines.at(-1);
      if (!line || Math.abs(line.top - rect.top) >= rect.height / 2) {
        line = { text: '', top: rect.top, bottom: rect.bottom, chars: [], leadingSpace: /^\s/.test(node.data) };
        lines.push(line);
      }
      line.text += node.data[index];
      line.chars.push({ index, rect });
      line.bottom = Math.max(line.bottom, rect.bottom);
    }
    for (const line of lines) {
      const content = line.text.replace(/\s+/g, ' ').trim();
      if (!content) continue;
      const chars = line.chars.filter(({ index }) => !/\s/.test(node.data[index]));
      const box = {
        left: Math.min(...chars.map(c => c.rect.left)),
        right: Math.max(...chars.map(c => c.rect.right)),
        top: line.top,
        bottom: line.bottom,
      };
      result.push({ content, box, leadingSpace: line.leadingSpace });
    }
    return result;
  };
  const fields =
    'input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=tel], input[type=number], textarea';
  const fieldOrder = new Map([...root.querySelectorAll<Field>(fields)].map(field => [field, 0]));
  if (root.matches(fields)) fieldOrder.set(root as Field, 0);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let order = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    order++;
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (fieldOrder.has(node as Field)) fieldOrder.set(node as Field, order);
      continue;
    }
    const owner = node.parentElement;
    if (!node.textContent!.trim() || !owner || owner.closest('input,textarea') || !visible(owner)) continue;
    for (const { content, box, leadingSpace } of linesFor(node as Text))
      push(content, box, owner, undefined, leadingSpace, order);
  }
  const canvas = document.createElement('canvas').getContext('2d')!;
  for (const [input, order] of fieldOrder) {
    if (!visible(input)) continue;
    const raw = input.value || input.placeholder || '';
    const content = raw.replace(/\s+/g, ' ').trim();
    if (!content) continue;
    const rect = input.getBoundingClientRect(),
      style = getComputedStyle(input, input.value ? null : '::placeholder');
    if (rect.width < 1 || rect.height <= 0) continue;
    if (input.tagName === 'TEXTAREA') {
      const box = getComputedStyle(input),
        mirror = document.createElement('div');
      Object.assign(mirror.style, {
        position: 'fixed',
        visibility: 'hidden',
        left: rect.left + parseFloat(box.borderLeftWidth) + parseFloat(box.paddingLeft) - input.scrollLeft + 'px',
        top: rect.top + parseFloat(box.borderTopWidth) + parseFloat(box.paddingTop) - input.scrollTop + 'px',
        width: input.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight) + 'px',
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        whiteSpace: (input as HTMLTextAreaElement).wrap === 'off' ? 'pre' : 'pre-wrap',
        overflowWrap: 'break-word',
      });
      mirror.textContent = raw;
      document.body.append(mirror);
      for (const { content, box } of linesFor(mirror.firstChild as Text))
        push(content, box, input, style, false, order);
      mirror.remove();
      continue;
    }
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const box = getComputedStyle(input),
      height = parseFloat(style.fontSize) * 1.2;
    const left = rect.left + parseFloat(box.borderLeftWidth) + parseFloat(box.paddingLeft);
    const top =
      input.tagName === 'TEXTAREA'
        ? rect.top + parseFloat(box.borderTopWidth) + parseFloat(box.paddingTop)
        : rect.top + rect.height / 2 - height / 2;
    push(
      content,
      { left, right: left + canvas.measureText(content).width, top, bottom: top + height },
      input,
      style,
      false,
      order,
    );
  }
  const paint = paintOcclusion(computed),
    layers = new Set<Element>();
  for (const el of document.body.querySelectorAll('*')) {
    const { position } = computed(el);
    if (position !== 'sticky' && position !== 'fixed') continue;
    layers.add(el);
    for (const child of el.querySelectorAll('*')) layers.add(child);
  }
  for (const el of layers) {
    const box = el.getBoundingClientRect();
    if (box.right > origin.left && box.left < origin.right && box.bottom > origin.top && box.top < origin.bottom)
      paint.addCover(el, box);
  }
  const texts = paint.read(
    document.body,
    measured.map(item => item.owner as HTMLElement | SVGElement),
    occluded => measured.filter(({ owner, box }) => !occluded(owner, box)).map(({ row }) => row),
  );
  const merged: TextRow[] = [];
  for (const item of texts.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const previous = merged.findLast(
      p =>
        Math.abs(p.y + p.height / 2 - item.y - item.height / 2) < 1 &&
        item.x >= p.x + p.width - 0.5 &&
        item.x - p.x - p.width <= Math.max(p.space, item.space, item.leadingSpace ? 6 : 0) + 0.1,
    );
    if (previous) {
      const gap = item.x - previous.x - previous.width;
      previous.text += (gap > 0.5 ? ' ' : '') + item.text;
      previous.width = item.x + item.width - previous.x;
      previous.order = Math.min(previous.order, item.order);
    } else merged.push({ ...item });
  }
  return {
    box: {
      x: origin.left + scrollX,
      y: origin.top + scrollY,
      width: origin.right - origin.left,
      height: origin.bottom - origin.top,
    },
    texts: merged,
  };
}) as ImplementationTexts;
