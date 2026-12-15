import { icon } from './icons.js';

const styleOf = node => node.ownerDocument.defaultView.getComputedStyle(node);
const px = value => value + 'px';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
const semantic = 'header, footer, nav, article, fieldset, table, [role=toolbar], [data-slot=card]';

function region(node, style) {
  if (node.localName === 'a') return 'Link';
  if (node.localName === 'p' && !node.querySelector('[data-adg-owners]')) return 'Text';
  if (
    style.flexDirection === 'column' &&
    style.alignItems === 'center' &&
    node.querySelector(':scope > span:has(svg) + p')
  )
    return 'EmptyState';
  if (
    style.display === 'grid' &&
    node.childElementCount > 1 &&
    node.querySelector(':scope > :is(article, a, [data-slot=card])')
  )
    return 'Grid';
  if (node.querySelector(':scope > :is(h1,h2,h3)') && node.querySelector(':scope > button')) return 'HeadingActions';
}

function owner(node, parts) {
  const keys = JSON.parse(node.dataset.adgOwners || '[]').map(o => o.source + '#' + o.export);
  return keys.reverse().find(key => !parts[key]?.transparent);
}

function clipBox(node, root) {
  const box = node.getBoundingClientRect();
  let { left, right, top, bottom } = box;
  // Include anchored badges and expanding controls outside a small layout box.
  if (styleOf(node).overflow === 'visible') {
    for (const child of node.children) {
      const rect = child.getBoundingClientRect();
      if (!rect.width || !rect.height || styleOf(child).visibility === 'hidden') continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  for (let p = node.parentElement; p; p = p.parentElement) {
    const style = styleOf(p),
      rect = p.getBoundingClientRect();
    if (style.opacity === '0') return null;
    if (style.display === 'contents') continue;
    if (p === root || style.overflowX !== 'visible') {
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
    }
    if (p === root || style.overflowY !== 'visible') {
      top = Math.max(top, rect.top);
      bottom = Math.min(bottom, rect.bottom);
    }
    if (p === root) break;
  }
  if (right - left < 2 || bottom - top < 2) return null;
  return { box, left, top, w: right - left, h: bottom - top, cx: (left + right) / 2, cy: (top + bottom) / 2 };
}

function groups(parent, root, parts) {
  const result = [];
  const walk = node => {
    const style = styleOf(node);
    if (style.display === 'none' || style.opacity === '0' || style.visibility === 'hidden') return;
    const key = owner(node, parts);
    const section = !key && region(node, style);
    // Keep semantic regions together when shared UI primitives have no design owner.
    if (
      key ||
      section ||
      node.matches(semantic) ||
      (!node.querySelector('[data-adg-owners]') &&
        node.matches('section, article, h1, h2, h3, button, label, [data-slot], [role=group]'))
    ) {
      const box = clipBox(node, root);
      if (box) {
        const title =
          parts[key]?.title ||
          key?.split('#').at(-1) ||
          section ||
          node.getAttribute('aria-label') ||
          (node.dataset.slot || node.localName)
            .replace(/^h[1-6]$/, 'Heading')
            .replace(/(?:^|-)([a-z])/g, (_, letter) => letter.toUpperCase());
        result.push({ node, key, title, ...box });
        return;
      }
    }
    if (node.localName !== 'svg') for (const child of node.children) walk(child);
  };
  for (const child of parent.children) walk(child);
  return result;
}

function firstLevel(root, parts) {
  const rows = groups(root, root, parts);
  if (rows.length === 1) {
    const nested = groups(rows[0].node, root, parts);
    if (nested.length > 1) return { rows: nested, wrapper: rows[0] };
  }
  if (rows.length) return { rows };
  const node = root.firstElementChild || root;
  const box = clipBox(node, root) || clipBox(root, root);
  return { rows: box ? [{ node, title: root.dataset.adgFrame, ...box }] : [] };
}

// Impose a gap on the axis that already separates each pair most clearly. Solving
// in both directions keeps centered controls centered even in uneven rows.
function pack(rows, available, height) {
  const horizontal = [...rows].sort((a, b) => a.cx - b.cx);
  const vertical = [...rows].sort((a, b) => a.cy - b.cy);
  const gap = clamp((Math.min(available, height) * 0.13) / Math.sqrt(rows.length), 16, 48);
  function axis(order, k, x, c, w) {
    const forward = new Map();
    for (const sign of [1, -1]) {
      for (const item of rows) item[x] = item[c] * k;
      const sorted = sign === 1 ? order : [...order].reverse();
      sorted.forEach((a, i) => {
        for (let j = 0; j < i; j++) {
          const b = sorted[j];
          const dx = Math.abs(a.cx - b.cx) / (a.w + b.w),
            dy = Math.abs(a.cy - b.cy) / (a.h + b.h);
          const horizontal = dx > dy;
          if (horizontal !== (x === 'x')) continue;
          const min = ((a[w] + b[w]) * k) / 2 + gap;
          const distance = (a[x] - b[x]) * sign;
          if (distance < min) a[x] += (min - distance) * sign;
        }
      });
      if (sign === 1) for (const a of rows) forward.set(a, a[x]);
    }
    for (const a of rows) a[x] = (a[x] + forward.get(a)) / 2;
    const lo = Math.min(...rows.map(a => a[x] - (a[w] * k) / 2)),
      hi = Math.max(...rows.map(a => a[x] + (a[w] * k) / 2));
    for (const a of rows) a[x] -= (lo + hi) / 2;
    return hi - lo;
  }
  let lo = 0,
    hi = 2.25;
  for (let pass = 0; pass < 14; pass++) {
    const k = (lo + hi) / 2;
    const width = axis(horizontal, k, 'x', 'cx', 'w'),
      h = axis(vertical, k, 'y', 'cy', 'h');
    if (width > available || h > height) hi = k;
    else lo = k;
  }
  return (lo + hi) / 2;
}

function placeLabels(rows, width, height, margin, k) {
  const sides = [[], []];
  const vertical = [];
  for (const a of [...rows].sort((a, b) => a.y - b.y)) {
    let side = a.x < 0 ? 0 : 1;
    const blocked = direction => rows.some(b => (b.x - a.x) * direction > 0 && Math.abs(b.y - a.y) < (b.h * k) / 2 + 8);
    if (Math.abs(a.x) < 12) side = sides[0].length <= sides[1].length ? 0 : 1;
    if (blocked(side ? 1 : -1)) side = 1 - side;
    a.pole = 0;
    // In a grid, route interior labels to a free edge, away from adjacent cells.
    if (blocked(side ? 1 : -1)) {
      for (const pole of a.y > 0 ? [1, -1] : [-1, 1]) {
        const ty = a.y + pole * ((a.h * k) / 2 + 55);
        const extent = Math.min(margin - 8, a.desired) / 2;
        if (Math.abs(ty) + 20 > height / 2 || Math.abs(a.x) + extent > width / 2 - margin) continue;
        if (vertical.some(b => Math.abs(b.ty - ty) < 38 && Math.abs(b.tx - a.x) < extent + b.desired / 2 + 8)) continue;
        if (
          rows.some(
            b =>
              b !== a && Math.abs(b.x - a.x) < extent + (b.w * k) / 2 + 10 && Math.abs(ty - b.y) < (b.h * k) / 2 + 24,
          )
        )
          continue;
        a.ty = ty;
        a.tx = a.x;
        a.pole = pole;
        vertical.push(a);
        break;
      }
      if (a.pole) continue;
    }
    if (sides[side].length >= Math.max(1, Math.floor(height / 40))) side = 1 - side;
    sides[side].push(a);
  }
  for (const [side, items] of sides.entries()) {
    const direction = side ? 1 : -1;
    let y = -height / 2 - 16;
    for (const a of items) {
      y = a.ty = Math.max(a.y, y + 40);
      a.direction = direction;
      a.tx = direction * (width / 2 - margin);
    }
    y = height / 2 + 16;
    for (const a of items.reverse()) y = a.ty = Math.min(y - 40, a.ty);
  }
}

// A narrow portrait viewport has more room between stacked parts than beside them.
function portraitStack(items, width, viewport) {
  const rows = [...items].sort((a, b) => a.cy - b.cy);
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i];
    if (Math.abs(a.cx - b.cx) / (a.w + b.w) > (b.cy - a.cy) / (a.h + b.h)) return;
  }
  const left = Math.min(...rows.map(a => a.left)),
    right = Math.max(...rows.map(a => a.left + a.w));
  const k = Math.min(2, (width - 44) / (right - left));
  const total = rows.reduce((n, a) => n + a.h * k + 72, 0);
  const height = Math.max(total + 32, viewport);
  let y = -total / 2;
  for (const a of rows) {
    a.x = k * (a.cx - (left + right) / 2);
    a.tx = clamp(a.x, -width / 2 + Math.min(width, a.desired) / 2 + 8, width / 2 - Math.min(width, a.desired) / 2 - 8);
    a.ty = y + 20;
    a.pole = -1;
    a.y = y + 56 + (a.h * k) / 2;
    y += a.h * k + 72;
  }
  return { height, k };
}

function add(parent, tag, cls) {
  const element = parent.ownerDocument.createElement(tag);
  if (cls) element.className = cls;
  parent.append(element);
  return element;
}

// Mirror only the current layer in a scriptless document. Original nodes keep
// their event handlers, editor values, scroll positions and component state.
function mirror(host, frame) {
  const preview = host.ownerDocument.createElement('iframe');
  preview.className = 'split-mirror';
  preview.setAttribute('sandbox', 'allow-same-origin');
  preview.inert = true;
  preview.setAttribute('aria-hidden', 'true');
  host.append(preview);
  const doc = preview.contentDocument,
    source = frame.contentDocument;
  for (const attr of source.documentElement.attributes) doc.documentElement.setAttribute(attr.name, attr.value);
  for (const style of source.querySelectorAll('style')) doc.head.append(doc.importNode(style, true));
  add(doc.head, 'style').textContent =
    'html,body{margin:0!important;padding:0!important;overflow:hidden!important;background:transparent!important} *{animation:none!important;transition:none!important}';
  return doc.body;
}

function replica(body, item) {
  const { node, box, left, top, w, h } = item;
  const clip = add(body, 'div');
  Object.assign(clip.style, {
    position: 'absolute',
    overflow: 'hidden',
    width: px(w),
    height: px(h),
    transformOrigin: '0 0',
  });
  const copy = body.ownerDocument.importNode(node, true);
  const style = styleOf(node);
  const width = node.offsetWidth || box.width,
    height = node.offsetHeight || box.height;
  Object.assign(copy.style, {
    position: 'absolute',
    inset: 'auto',
    left: px(box.left - left),
    top: px(box.top - top),
    margin: '0',
    width: px(width),
    height: px(height),
    maxWidth: 'none',
    maxHeight: 'none',
    transformOrigin: '0 0',
    transform: 'scale(' + box.width / width + ',' + box.height / height + ')',
    translate: 'none',
    scale: 'none',
    color: style.color,
    font: style.font,
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
  });
  clip.append(copy);
  const all = [copy, ...copy.querySelectorAll('*')];
  [node, ...node.querySelectorAll('*')].forEach((el, i) => {
    if (el.scrollTop) all[i].scrollTop = el.scrollTop;
    if (el.scrollLeft) all[i].scrollLeft = el.scrollLeft;
  });
  return clip;
}

function control(parent, label, action) {
  const button = add(parent, 'button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.onclick = action;
  return button;
}

export function splitView({ host, frame, parts = {}, variants, onVariants, onSource, onDepth }) {
  const root = frame.contentDocument.querySelector('[data-adg-frame]');
  const path = [];
  const board = add(host, 'div', 'split-board');
  const mirrorBody = mirror(board, frame);
  const layer = add(board, 'div', 'split-layer');
  let rows = [];
  function layout(animate) {
    if (!rows.length) return;
    const width = board.clientWidth;
    if (!width) return;
    const stack = width < 640 && portraitStack(rows, width, board.clientHeight);
    const height = stack ? stack.height : Math.max(board.clientHeight, Math.ceil(rows.length / 2) * 42 + 34);
    const margin = Math.min(
      Math.max(...rows.map(a => a.desired), 120) + 14,
      width < 760 ? width * 0.3 : Math.min(width * 0.225, 265),
    );
    const k = stack ? stack.k : pack(rows, Math.max(70, width - 2 * margin - 52), height - 56);
    if (!stack) placeLabels(rows, width, height, margin, k);
    layer.style.height = px(height);
    mirrorBody.ownerDocument.defaultView.frameElement.style.height = px(height);
    for (const a of rows) {
      const dx = a.direction ?? 1;
      const x = a.x + width / 2,
        y = a.y + height / 2,
        w = a.w * k,
        h = a.h * k;
      const tx = a.tx + width / 2,
        ty = a.ty + height / 2;
      const l = x - w / 2,
        t = y - h / 2;
      a.copy.style.transform = 'translate(' + px(l) + ',' + px(t) + ') scale(' + k + ')';
      Object.assign(a.hit.style, { left: px(l - 5), top: px(t - 5), width: px(w + 10), height: px(h + 10) });
      Object.assign(a.tag.style, {
        left: px(tx),
        top: px(ty),
        maxWidth: px(stack ? width - 16 : margin - 8),
        transform: 'translate(' + (a.pole ? -50 : dx < 0 ? -100 : 0) + '%,-50%)',
      });
      const endX = a.pole ? x : x + dx * (w / 2 + 9);
      const endY = a.pole ? y + a.pole * (h / 2 + 9) : y;
      const elbow = endX + dx * Math.min(18, Math.abs(tx - endX) * 0.32);
      a.wire.setAttribute(
        'd',
        a.pole
          ? 'M' + tx + ' ' + ty + ' L' + endX + ' ' + endY
          : 'M' + tx + ' ' + ty + ' H' + (elbow + tx) / 2 + ' L' + elbow + ' ' + y + ' H' + endX,
      );
      a.point.setAttribute('cx', endX);
      a.point.setAttribute('cy', endY);
      if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const delta = px(-a.x * 0.12) + ' ' + px(-a.y * 0.12);
        for (const el of [a.hit, a.copy])
          el.animate(
            [
              { translate: delta, opacity: 0.3 },
              { translate: '0 0', opacity: 1 },
            ],
            { duration: 360, easing: 'cubic-bezier(.2,.75,.25,1)' },
          );
      }
    }
  }
  function go(level) {
    const restore = path[level]?.node;
    const keyboard = layer.contains(document.activeElement) || document.activeElement?.matches(':focus-visible');
    path.length = level;
    board.scrollTop = 0;
    layer.replaceChildren();
    mirrorBody.replaceChildren();
    const active = path.at(-1);
    const current = active ? { rows: groups(active.node, root, parts), wrapper: active } : firstLevel(root, parts);
    rows = current.rows;
    for (const [index, a] of rows.entries()) {
      const { node, title, key } = a;
      const children = groups(node, root, parts);
      const count = key ? variants(key) : 0;
      const source = () => onSource(key || '', node);
      const enter = children.length
        ? () => {
            path.push(a);
            go(path.length);
          }
        : source;
      const name = (children.length ? '进入 ' : '查看来源 ') + title;
      const group = add(layer, 'div', 'split-item');
      group.style.setProperty('--tone-angle', String(index * 137.5));
      a.copy = replica(mirrorBody, a);
      a.hit = add(group, 'div', 'split-hit');
      a.hit.onclick = enter;
      a.hit.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.innerHTML = '<path/><circle r="3.5"/>';
      a.wire = svg.firstElementChild;
      a.point = svg.lastElementChild;
      group.append(svg);
      a.tag = add(group, 'div', 'split-label');
      const button = control(a.tag, name, enter);
      add(button, 'span').textContent = title;
      if (children.length) button.insertAdjacentHTML('beforeend', icon('chevron-right', 12));
      if (count) {
        const more = control(a.tag, '浏览 ' + title + ' 的 ' + count + ' 种形态', () => onVariants(key, node));
        more.innerHTML = icon('layout-grid', 12);
        more.append(String(count));
      } else if (children.length && key) {
        control(a.tag, '查看来源 ' + title, source).innerHTML = icon('file', 12);
      }
    }
    for (const a of rows) a.desired = a.tag.offsetWidth;
    layout(true);
    if (keyboard) (rows.find(a => a.node === restore) ?? rows[0])?.tag.querySelector('button').focus();
    onDepth(
      path.map(a => a.title),
      go,
      {
        key: current.wrapper?.key ?? '',
        node: current.wrapper?.node ?? root,
        count: current.wrapper?.key ? variants(current.wrapper.key) : 0,
      },
    );
  }
  go(0);
  const resize = new ResizeObserver(() => layout(false));
  resize.observe(board);
  return {
    back() {
      if (!path.length) return false;
      go(path.length - 1);
      return true;
    },
    destroy() {
      resize.disconnect();
      board.remove();
    },
  };
}
