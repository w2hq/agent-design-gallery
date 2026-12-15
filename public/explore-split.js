import { camera } from './explore-camera.js';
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
  let lo = 0.12,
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

// Labels and wires compete for the same free space. Try outward directions first,
// then revisit each choice once its neighbours have claimed their positions.
function placeLabels(rows, width, height, k) {
  const boxes = rows.map(a => ({ x: a.x, y: a.y, w: a.w * k + 12, h: a.h * k + 12 }));
  const overlaps = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 9 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 9;
  function cuts({ p, q }, box) {
    let lo = 0,
      hi = 1;
    for (const [axis, size] of [
      ['x', 'w'],
      ['y', 'h'],
    ]) {
      const d = q[axis] - p[axis],
        mid = box[axis] - p[axis],
        half = box[size] / 2 + 4;
      if (!d) {
        if (Math.abs(mid) > half) return false;
        continue;
      }
      lo = Math.max(lo, mid / d - half / Math.abs(d));
      hi = Math.min(hi, mid / d + half / Math.abs(d));
    }
    return hi >= lo;
  }
  function side({ p, q }, v) {
    return (q.x - p.x) * (v.y - p.y) - (q.y - p.y) * (v.x - p.x);
  }
  const crosses = (a, b) => side(a, b.p) * side(a, b.q) < 0 && side(b, a.p) * side(b, a.q) < 0;
  const choices = boxes.map((box, i) => {
    const w = Math.min(238, rows[i].desired),
      h = 31,
      options = [];
    for (const [dx, dy] of [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const diagonal = dx && dy;
      const outward = (dx * box.x) / width + (dy * box.y) / height;
      for (const gap of [32, 58, 96, 155, 230, 335]) {
        const p = {
          x: box.x + dx * (box.w / 2 - (diagonal ? 2 : 0)),
          y: box.y + dy * (box.h / 2 - (diagonal ? 2 : 0)),
        };
        const q = { x: p.x + dx * gap, y: p.y + dy * gap };
        const x = dx ? q.x + dx * (w / 2 - (diagonal ? 12 : 0)) : clamp(q.x, -(width - w) / 2, (width - w) / 2),
          y = q.y + (dy * h) / 2;
        const label = { x, y, w, h, p, q };
        if (boxes.some(b => overlaps(b, label))) continue;
        const over = Math.max(0, Math.abs(x) + (w - width) / 2) + Math.max(0, Math.abs(y) + (h - height) / 2);
        const blocks = boxes.some(b => b !== box && cuts(label, b));
        label.score = gap + (diagonal ? 10 : 0) - outward * 78 + over * 3 + (blocks ? 900 : 0);
        options.push(label);
      }
    }
    return options.sort((a, b) => a.score - b.score);
  });
  const assigned = new Map();
  const order = rows.map((_, i) => i).sort((a, b) => choices[a].length - choices[b].length);
  for (let pass = 0; pass < 3; pass++) {
    for (const i of order) {
      assigned.delete(i);
      let best,
        cost = Infinity;
      for (const label of choices[i]) {
        if (label.score >= cost) break;
        let value = label.score;
        for (const other of assigned.values()) {
          if (overlaps(label, other)) {
            value = Infinity;
            break;
          }
          if (cuts(label, other) || cuts(other, label)) value += 650;
          if (crosses(label, other)) value += 300;
        }
        if (value < cost) {
          best = label;
          cost = value;
        }
      }
      if (!best) {
        const b = boxes[i],
          w = Math.min(238, rows[i].desired);
        let y = b.y;
        const x = width / 2 + w / 2 + 40;
        while ([...assigned.values(), ...boxes].some(t => overlaps({ x, y, w, h: 31 }, t))) y += 44;
        best = { x, y, w, h: 31, p: { x: b.x + b.w / 2, y: b.y }, q: { x: x - w / 2, y } };
      }
      assigned.set(i, best);
      rows[i].label = best;
    }
  }
  const all = [...boxes, ...assigned.values()];
  const left = Math.min(...all.map(b => b.x - b.w / 2)),
    right = Math.max(...all.map(b => b.x + b.w / 2));
  const top = Math.min(...all.map(b => b.y - b.h / 2)),
    bottom = Math.max(...all.map(b => b.y + b.h / 2));
  return { left, top, w: right - left, h: bottom - top };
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

export function splitView({ host, frame, parts = {}, model, onDepth }) {
  const root = frame.contentDocument.querySelector('[data-adg-frame]');
  const path = [];
  const cam = camera(host);
  const board = add(cam.world, 'div', 'split-scene');
  const mirrorBody = mirror(board, frame);
  const layer = add(board, 'div', 'split-layer');
  let rows = [],
    selected,
    scene,
    k;
  function layout(animate) {
    if (!rows.length || !host.clientWidth) return;
    const width = Math.max(370, host.clientWidth - 44);
    const height = Math.max(440, host.clientHeight - 160);
    const margin = Math.min(Math.max(...rows.map(a => a.desired)), width * 0.19);
    k = pack(rows, width - 2 * margin - 42, height - 110);
    if (width < 580 && rows.length > 4) {
      const span = Math.max(...rows.map(a => Math.abs(a.y) * 2 + a.h * k));
      const stretch = clamp((height - 115) / span, 1, 3);
      for (const a of rows) a.y *= stretch;
    }
    const rect = placeLabels(rows, width, height, k);
    board.style.width = px(rect.w + 20);
    board.style.height = px(rect.h + 20);
    scene = { x: rect.w / 2 + 10, y: rect.h / 2 + 10, w: rect.w + 20, h: rect.h + 20 };
    for (const a of rows) {
      const ox = 10 - rect.left,
        oy = 10 - rect.top;
      const { x, y, w, p, q } = a.label;
      const cx = a.x + ox,
        cy = a.y + oy;
      a.center = { x: cx, y: cy };
      const l = cx - (a.w * k) / 2,
        t = cy - (a.h * k) / 2;
      a.copy.style.transform = 'translate(' + px(l) + ',' + px(t) + ') scale(' + k + ')';
      Object.assign(a.hit.style, {
        left: px(l - 5),
        top: px(t - 5),
        width: px(a.w * k + 10),
        height: px(a.h * k + 10),
      });
      Object.assign(a.tag.style, {
        left: px(x + ox),
        top: px(y + oy),
        maxWidth: px(w),
        transform: 'translate(-50%,-50%)',
      });
      a.wire.setAttribute('d', 'M' + (q.x + ox) + ' ' + (q.y + oy) + 'L' + (p.x + ox) + ' ' + (p.y + oy));
      a.point.setAttribute('cx', p.x + ox);
      a.point.setAttribute('cy', p.y + oy);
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
    cam.fit(scene, false);
  }

  function expand(key, node, sourceOnly = false, afterClose) {
    if (selected?.node === node) return model.dismiss();
    const initial = selected?.initial ?? cam.save();
    afterClose ??= selected?.afterClose;
    model.dismiss(false);
    const origin = rows.find(a => a.node === node);
    const focus = document.activeElement;
    const anchor = origin?.center ?? scene;
    const w = host.clientWidth,
      h = host.clientHeight;
    const box = origin ?? clipBox(node, root);
    if (!box || !anchor) return;
    const original = add(cam.world, 'div', 'ev-origin');
    const scale = Math.min(2, 248 / box.w, 166 / box.h);
    const art = add(original, 'div', 'ev-original');
    const copy = replica(mirror(art, frame), { ...box, node });
    copy.style.transform = 'scale(' + scale + ')';
    Object.assign(art.style, { width: px(box.w * scale), height: px(box.h * scale) });
    Object.assign(original.style, { left: px(anchor.x), top: px(anchor.y) });
    const title = parts[key]?.title || key.split('#').at(-1) || origin?.title || root.dataset.adgFrame;
    const collapse = control(original, '收起 ' + title, () => model.dismiss());
    collapse.innerHTML = icon('minus', 14);
    add(collapse, 'span').textContent = title;
    collapse.title = title;
    board.inert = true;
    board.classList.add('folded');
    if (origin) origin.tag.querySelector('button:last-child').setAttribute('aria-expanded', 'true');
    selected = { node, initial, afterClose };
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const ratio = origin ? k / scale : Math.min(scene.w / box.w, scene.h / box.h) / scale;
      original.animate([{ scale: String(ratio) }, { scale: '1' }], {
        duration: 350,
        easing: 'cubic-bezier(.2,.75,.25,1)',
      });
    }
    model.show({
      key,
      node,
      sourceOnly,
      cam,
      host,
      anchor,
      original,
      title,
      close(restore) {
        original.remove();
        board.inert = false;
        board.classList.remove('folded');
        origin?.tag.querySelector('button:last-child').removeAttribute('aria-expanded');
        selected = null;
        if (!restore) return;
        if (focus?.isConnected) focus.focus({ preventScroll: true });
        if (w !== host.clientWidth || h !== host.clientHeight) layout(false);
        else cam.restore(initial);
        afterClose?.();
      },
    });
  }
  function go(level) {
    const restore = path[level]?.node;
    const keyboard = layer.contains(document.activeElement) || document.activeElement?.matches(':focus-visible');
    path.length = level;
    model.dismiss(false);
    layer.replaceChildren();
    mirrorBody.replaceChildren();
    const active = path.at(-1);
    const current = active ? { rows: groups(active.node, root, parts), wrapper: active } : firstLevel(root, parts);
    rows = current.rows;
    for (const [index, a] of rows.entries()) {
      const { node, title, key } = a;
      const children = groups(node, root, parts);
      const count = key ? model.count(key) : 0;
      const source = () => expand(key || '', node, true);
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
        const more = control(a.tag, '浏览 ' + title + ' 的 ' + count + ' 种形态', () => expand(key, node));
        more.innerHTML = icon('layout-grid', 12);
        more.append(String(count));
      } else if (children.length && key) {
        control(a.tag, '查看来源 ' + title, source).innerHTML = icon('file', 12);
      }
    }
    for (const a of rows) a.desired = a.tag.offsetWidth + 1;
    layout(true);
    if (keyboard) (rows.find(a => a.node === restore) ?? rows[0])?.tag.querySelector('button').focus();
    onDepth(
      path.map(a => a.title),
      go,
      {
        key: current.wrapper?.key ?? '',
        node: current.wrapper?.node ?? root,
        count: current.wrapper?.key ? model.count(current.wrapper.key) : 0,
      },
    );
  }
  go(0);
  let size = host.clientWidth + 'x' + host.clientHeight;
  const resize = new ResizeObserver(() => {
    const next = host.clientWidth + 'x' + host.clientHeight;
    if (next === size) return;
    size = next;
    if (selected) model.resize();
    else layout(false);
  });
  resize.observe(host);
  return {
    expand,
    back() {
      if (model.back()) return true;
      if (!path.length) return false;
      go(path.length - 1);
      return true;
    },
    destroy() {
      resize.disconnect();
      model.dismiss(false);
      cam.destroy();
    },
  };
}
