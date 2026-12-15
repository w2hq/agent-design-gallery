import { backdrop } from './explore-frame.js';
import { cluster, offset, place, union } from './explore-space.js';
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
  // A scroll viewport determines visibility, not the extracted component's size.
  // Keep actual masks (carousels, overflow:hidden) and large scroll content clipped.
  let visibleTop = top,
    visibleBottom = bottom;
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
      visibleTop = Math.max(visibleTop, rect.top);
      visibleBottom = Math.min(visibleBottom, rect.bottom);
      if (visibleBottom - visibleTop < 2) return null;
      if (p !== root && ['auto', 'scroll'].includes(style.overflowY) && box.height <= p.clientHeight) continue;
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

// Use one annotation style for both a component and its example frames.
function annotate(item) {
  const { box, label, group, hit, tag } = item;
  const { x, y, w, p, q } = label;
  group.style.transformOrigin = px(box.x) + ' ' + px(box.y);
  Object.assign(hit.style, {
    left: px(box.x - box.w / 2),
    top: px(box.y - box.h / 2),
    width: px(box.w),
    height: px(box.h),
  });
  Object.assign(tag.style, { left: px(x), top: px(y), maxWidth: px(w), transform: 'translate(-50%,-50%)' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<path d="M' + q.x + ' ' + q.y + 'L' + p.x + ' ' + p.y + '"/><circle cx="' + p.x + '" cy="' + p.y + '" r="3.5"/>';
  group.append(svg);
}

export function splitView({ host, frame, parts = {}, model, onDepth, onTrail, route, saved }) {
  const root = frame.contentDocument.querySelector('[data-adg-frame]');
  const cam = camera(host),
    levels = [];
  const size = () => host.clientWidth + 'x' + host.clientHeight;
  let restoring = true,
    located;
  // Name parts within their parent, and samples by frame + occurrence, so a
  // change in the order of unrelated siblings doesn't invalidate shared links.
  function step(a) {
    if (a.item) return '@' + a.item.id + '~' + (a.item.i ?? 0);
    return a.step ?? (a.node === root ? '$' : '^');
  }
  function publish() {
    if (restoring) return;
    const path = levels.slice(1).map(l => {
      const tab = l.preview?.tab();
      const page = tab === 'uses' ? l.nodes[0]?.item?.id : null;
      return step(l.anchor) + (tab ? ':' + tab : '') + (page ? ':' + page : '');
    });
    const detail = levels.at(-1).preview?.selected();
    if (detail) path.push(step(detail) + ':detail');
    onTrail(path, located && route.locate);
  }
  function begin(name, anchor, from) {
    const el = add(cam.world, 'section', 'split-scene');
    el.style.setProperty('--tone-angle', String([0, -28, -93, 122][levels.length % 4]));
    el.setAttribute('aria-label', name);
    const level = {
      el,
      name,
      anchor,
      from,
      nodes: [],
      depth: levels.length,
      prior: cam.save(),
      size: size(),
      focus: document.activeElement,
    };
    levels.push(level);
    return level;
  }
  function whole() {
    return union(
      levels.map(l => l.rect),
      8,
    );
  }
  function present(animate = true) {
    const last = levels.at(-1),
      all = whole();
    if (last.preview?.detail()) return last.preview.present();
    let box = all;
    if (last.anchor && cam.fitted(all, 1).k < 0.73) {
      const previous = levels.at(-2);
      box = union([previous.rect, last.rect], 12);
      if (cam.fitted(box, 1).k < 0.76)
        box = union(
          [
            last.rect,
            offset(last.anchor.box, previous.pos),
            ...(last.anchor.label ? [offset(last.anchor.label, previous.pos)] : []),
          ],
          18,
        );
      // Keep the near edge of a large parent in view without shrinking every label.
      if (cam.fitted(box, 1).k < 0.74) {
        const active = last.rect;
        const context = { ...box };
        for (const [axis, span] of [
          ['x', 'w'],
          ['y', 'h'],
        ]) {
          const excess = Math.max(0, box[span] - active[span] - 230);
          context[span] -= excess;
          context[axis] += (Math.sign(active[axis] - box[axis]) * excess) / 2;
        }
        box = union([context, active], 8);
      }
    }
    cam.fit(box, animate && !restoring, last.depth ? 1.18 : 1, all);
  }
  function refresh() {
    const last = levels.at(-1);
    for (const l of levels) {
      l.el.classList.toggle('upstream', l !== last);
      l.preview?.activate(l === last);
    }
    const wrapper = last.wrapper;
    onDepth(
      levels.slice(1).map(l => l.name),
      go,
      { node: wrapper?.node, key: wrapper?.key, count: wrapper?.key ? model.count(wrapper.key) : 0 },
    );
    publish();
  }
  function prune(depth) {
    located?.group.classList.remove('chosen');
    located = null;
    for (const l of levels.splice(depth + 1).reverse()) {
      l.preview?.destroy();
      l.el.remove();
      l.anchor?.group?.classList.remove('chosen');
      l.trigger?.removeAttribute('aria-expanded');
    }
  }
  function go(depth) {
    const removed = levels[depth + 1];
    if (!removed) return present();
    prune(depth);
    refresh();
    if (removed.focus?.isConnected) removed.focus.focus({ preventScroll: true });
    if (removed.size !== size()) present();
    else cam.restore(removed.prior);
  }
  function select(l, a, type, trigger, build) {
    const next = levels[l.depth + 1];
    if (next?.anchor === a && next.type === type) return go(l.depth);
    const prior = next?.prior ?? cam.save();
    prune(l.depth);
    const child = begin(a.title, a, l);
    child.type = type;
    child.trigger = trigger;
    child.prior = prior;
    a.group?.classList.add('chosen');
    trigger?.setAttribute('aria-expanded', 'true');
    build(child);
    refresh();
    present();
  }
  function finish(l, nodes, scatter = false) {
    l.nodes = nodes;
    if (scatter) cluster(nodes);
    for (const item of nodes) if (item.label) annotate(item);
    place(l, levels.slice(0, l.depth), cam);
  }
  function preview(l, a, sourceOnly = false, initialTab, initialUse) {
    const trigger = a.tag?.lastElementChild;
    select(l, a, sourceOnly ? 'source' : 'examples', trigger, child => {
      if (l.name === a.title) child.name = sourceOnly ? '来源' : '形态';
      child.preview = model.show({
        key: a.key || '',
        node: a.node,
        sourceOnly,
        initialTab,
        initialUse,
        changed: () => child.preview && publish(),
        cam,
        host,
        branch: child.el,
        contextRef: a.ref,
        close: () => go(l.depth),
        activate: () => {
          if (child !== levels.at(-1)) {
            prune(child.depth);
            refresh();
          }
        },
        inspect: (tile, sample) => {
          const nodes = groups(sample, sample.closest('[data-adg-frame]'), parts);
          if (!nodes.length) return false;
          tile.enter = () => select(child, tile, 'parts', tile.hit, sub => split(sub, nodes));
          return true;
        },
        place: tiles => {
          finish(child, tiles, tiles.length > 1 || !!tiles[0].label);
          if (child.preview) present();
        },
        showAll: () => present(),
        magnify: tile => cam.fit(offset(tile.box, child.pos), true, 3.1, whole()),
      });
    });
  }
  function expand(key, node, sourceOnly = false, initialTab, initialUse) {
    const l = key ? levels.at(-1) : levels[0];
    if (!l) return;
    const a = l.nodes.find(a => a.node === node);
    if (a) return preview(l, a, sourceOnly, initialTab, initialUse);
    // A breadcrumb refers to the composition itself. Anchor its branch to
    // the outside of the whole composition instead of duplicating the frame.
    if (!key && levels[1]?.anchor?.node === node && levels[1]?.type === 'source') return go(0);
    const wrapper = l.wrapper?.node === node ? l.wrapper : { node, key, title: root.dataset.adgFrame };
    wrapper.box = offset(l.rect, { x: -l.pos.x, y: -l.pos.y });
    preview(l, wrapper, sourceOnly, initialTab, initialUse);
  }
  function split(l, nodes) {
    if (l.anchor?.key) l.wrapper = { node: l.anchor.node, key: l.anchor.key, title: l.anchor.title, ref: l.anchor.ref };
    const source = nodes[0].node.ownerDocument.defaultView.frameElement;
    const body = mirror(l.el, source);
    const layer = add(l.el, 'div', 'split-layer');
    const duplicates = new Map();
    const occurrences = new Map();
    for (const a of nodes) if (a.key) duplicates.set(a.key, (duplicates.get(a.key) || 0) + 1);
    for (const a of nodes) {
      const { node, title, key } = a;
      const name = key?.split('#').at(-1) || encodeURIComponent(title);
      const occurrence = (occurrences.get(name) ?? 0) + 1;
      occurrences.set(name, occurrence);
      a.step = occurrence === 1 ? name : name + '~' + occurrence;
      const root = node.closest('[data-adg-frame]');
      const children = groups(node, root, parts),
        count = key ? model.count(key) : 0;
      a.ref = l.anchor?.item?.id ?? l.anchor?.ref;
      const source = () => preview(l, a, true);
      if (children.length) a.enter = () => select(l, a, 'parts', button, sub => split(sub, children));
      const enter = a.enter ?? source;
      const group = (a.group = add(layer, 'div', 'split-item'));
      a.copy = replica(body, a);
      a.hit = add(group, 'div', 'split-hit');
      a.hit.style.backgroundColor = backdrop(node);
      a.hit.onclick = count && (!children.length || duplicates.get(key) > 3) ? () => preview(l, a) : enter;
      a.hit.setAttribute('aria-hidden', 'true');
      a.tag = add(group, 'div', 'split-label');
      const button = control(a.tag, (children.length ? '进入 ' : '查看来源 ') + title, enter);
      add(button, 'span').textContent = title;
      if (children.length) button.insertAdjacentHTML('beforeend', icon('chevron-right', 12));
      if (count) {
        const more = control(a.tag, '浏览 ' + title + ' 的 ' + count + ' 种形态', () => preview(l, a));
        more.innerHTML = icon('layout-grid', 12);
        more.append(String(count));
      } else if (children.length && key) control(a.tag, '查看来源 ' + title, source).innerHTML = icon('file', 12);
    }
    for (const a of nodes) a.desired = a.tag.offsetWidth + 1;
    const small = l.depth && nodes.length <= 6 && nodes.every(a => a.h <= 90 && a.w <= 245);
    const width = l.depth
      ? Math.min(838, Math.max(710, host.clientWidth * 0.71))
      : Math.max(390, host.clientWidth - 50);
    const height = l.depth ? 600 : Math.max(440, host.clientHeight - 160);
    const margin = Math.min(Math.max(...nodes.map(a => a.desired)), width * 0.19);
    const k = small ? 1 : pack(nodes, width - 2 * margin - 42, height - 110);
    if (!small) {
      if ((width < 580 || (duplicates.size && Math.max(...duplicates.values()) > 3)) && nodes.length > 4) {
        const span = Math.max(...nodes.map(a => Math.abs(a.y) * 2 + a.h * k));
        for (const a of nodes) a.y *= clamp((height - 115) / span, 1, 3);
      }
      placeLabels(nodes, width, height, k);
    }
    const labeled = new Set();
    const leftmost = Math.min(...nodes.map(a => a.x));
    for (const a of nodes) {
      a.scale = small ? clamp(52 / Math.max(a.h, 1), 1, 2.65) : k;
      a.box = { x: a.x || 0, y: a.y || 0, w: a.w * a.scale + 14, h: a.h * a.scale + 14 };
      if (small) a.label = { w: Math.min(238, a.desired), h: 31 };
      if (duplicates.get(a.key) > 3) {
        const region = a.key + Math.sign(a.x) + Math.sign(a.y);
        if (labeled.has(region) && a.x !== leftmost) a.group.classList.add('minor');
        labeled.add(region);
      }
    }
    finish(l, nodes, small);
    const bounds = union(
      nodes.map(a => a.box),
      2,
    );
    const left = bounds.x - bounds.w / 2,
      top = bounds.y - bounds.h / 2;
    // Preserve viewport media queries even when the separated pieces span a larger area.
    const w = source.clientWidth || bounds.w,
      h = source.clientHeight || bounds.h;
    const scale = Math.max(1, bounds.w / w, bounds.h / h);
    Object.assign(body.ownerDocument.defaultView.frameElement.style, {
      left: px(left),
      top: px(top),
      width: px(w),
      height: px(h),
      transformOrigin: '0 0',
      transform: 'scale(' + scale + ')',
    });
    body.style.transformOrigin = '0 0';
    body.style.transform = 'scale(' + 1 / scale + ')';
    for (const a of nodes) {
      const x = a.box.x - (a.w * a.scale) / 2 - left,
        y = a.box.y - (a.h * a.scale) / 2 - top;
      a.copy.style.transform = 'translate(' + px(x) + ',' + px(y) + ') scale(' + a.scale + ')';
      if (l.anchor && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const o = offset(l.anchor.box, l.from.pos);
        const dx = o.x - a.box.x - l.pos.x,
          dy = o.y - a.box.y - l.pos.y;
        a.copy.animate(
          [
            { translate: px(dx) + ' ' + px(dy), opacity: 0 },
            { translate: '0px 0px', opacity: 1 },
          ],
          {
            duration: 490,
            delay: Math.min(135, Math.hypot(dx, dy) * 0.15),
            easing: 'cubic-bezier(.2,.76,.2,1)',
            fill: 'backwards',
          },
        );
      }
    }
  }
  function locate(target) {
    for (;;) {
      const l = levels.at(-1);
      const part = l.nodes.find(a => a.node?.contains(target));
      if (!part) break;
      if (part.node === target) {
        located = part;
        part.group.classList.add('chosen');
        const focus = cam.fitted(l.rect, 1.45).k >= 1 ? l.rect : offset(union([part.box, part.label], 90), l.pos);
        cam.fit(focus, false, 1.45, whole());
        break;
      }
      if (!part.enter) break;
      part.enter();
    }
  }
  async function restore(target) {
    if (target) locate(target);
    else {
      for (const entry of route.path.slice(0, 32)) {
        const l = levels.at(-1);
        const [id, tab, page] = entry.split(':');
        if (id === '$' && !l.depth && tab === 'source') {
          expand('', root, true);
        } else if (id === '^' && l.wrapper && tab) {
          expand(l.wrapper.key, l.wrapper.node, tab === 'source', tab, page);
        } else {
          const part = l.nodes.find(a => step(a) === id);
          if (!part) break;
          if (tab === 'detail' && part.item) {
            l.preview.focus(l.nodes.indexOf(part));
            break;
          }
          if (tab) {
            if (!part.node || !['examples', 'uses', 'source'].includes(tab)) break;
            preview(l, part, tab === 'source', tab, page);
          } else {
            if (part.item) {
              await part.load();
              if (levels.at(-1) !== l || !part.hit.isConnected) break;
            }
            if (!part.enter) break;
            part.enter();
          }
        }
        // The first item can resize the entire sheet once its sample is measured.
        // Let that settle before restoring a camera or opening a nested detail.
        const current = levels.at(-1);
        if (current.preview && (saved || current.depth < route.path.length)) {
          const first = current.nodes[0];
          if (first?.item?.total > 1 && first.item.total === current.nodes.length) {
            await first.load();
            if (levels.at(-1) !== current || !first.hit.isConnected) break;
          }
        }
      }
    }
    if (!levels.length) return;
    restoring = false;
    if (saved?.size === size()) cam.restore(saved.camera, false);
    publish();
  }
  const target =
    !!route.locate &&
    [...root.querySelectorAll('[data-adg-owners]')].find(
      node =>
        owner(node, parts) === route.locate &&
        node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    );
  if (target) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const initial = firstLevel(root, parts);
  if (!initial.rows.length) {
    cam.destroy();
    throw Error('没有可拆解的可见内容');
  }
  const base = begin(root.dataset.adgFrame);
  base.wrapper = initial.wrapper;
  split(base, initial.rows);
  refresh();
  present(false);
  void restore(target);
  let lastSize = size();
  const resize = new ResizeObserver(() => {
    if (lastSize !== size()) {
      lastSize = size();
      present(false);
    }
  });
  resize.observe(host);
  return {
    expand,
    save: () => ({ size: size(), camera: cam.save() }),
    back() {
      if (levels.at(-1).preview?.back()) return true;
      if (levels.length === 1) return false;
      go(levels.length - 2);
      return true;
    },
    destroy() {
      resize.disconnect();
      prune(-1);
      cam.destroy();
    },
  };
}
