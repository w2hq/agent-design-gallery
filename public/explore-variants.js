import { icon } from './icons.js';

function element(parent, tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function control(parent, title, action, glyph) {
  const button = element(parent, 'button', glyph ? 'ev-icon' : 'ev-action');
  button.type = 'button';
  if (glyph) {
    button.title = title;
    button.setAttribute('aria-label', title);
    button.innerHTML = icon(glyph);
  } else button.textContent = title;
  button.onclick = action;
  return button;
}

function owned(doc, key) {
  return Array.from(doc.querySelectorAll('[data-adg-owners]')).filter(node =>
    JSON.parse(node.dataset.adgOwners).some(owner => owner.source + '#' + owner.export === key),
  );
}

function mark(node) {
  node.style.outline = '2px solid var(--ev-highlight)';
  node.style.outlineOffset = '1px';
  node.style.setProperty('--ev-highlight', getComputedStyle(document.documentElement).getPropertyValue('--iris'));
}

// Some controls have a small anchor with an absolutely positioned body on either side.
function bounds(node) {
  const { left, top, right, bottom } = node.getBoundingClientRect();
  const style = node.ownerDocument.defaultView.getComputedStyle(node);
  if (style.overflow !== 'visible') return node.getBoundingClientRect();
  const children = Array.from(node.children, child => child.getBoundingClientRect()).filter(r => r.width && r.height);
  const x = Math.min(left, ...children.map(r => r.left));
  const y = Math.min(top, ...children.map(r => r.top));
  return {
    x,
    y,
    width: Math.max(right, ...children.map(r => r.right)) - x,
    height: Math.max(bottom, ...children.map(r => r.bottom)) - y,
  };
}

// Keep the design frame's original styling and layout. Change only the camera over a disposable preview.
function focusInstance(host, iframe, instance) {
  const { x, y, width, height } = bounds(instance);
  if (
    width < 1 ||
    height < 1 ||
    x < -1 ||
    y < -1 ||
    x + width > iframe.clientWidth + 1 ||
    y + height > iframe.clientHeight + 1
  )
    return;

  // Reserve bleed for rings and shadows without exposing adjacent examples.
  const pad = 8;
  const doc = instance.ownerDocument;
  const frame = instance.closest('[data-adg-frame]');
  frame.style.margin = '0';
  frame.style.translate = pad + 'px ' + pad + 'px';
  doc.documentElement.style.background = doc.body.style.background = 'transparent';
  frame.style.visibility = 'hidden';
  instance.style.visibility = 'visible';
  iframe.width = iframe.clientWidth + 2 * pad;
  iframe.height = iframe.clientHeight + 2 * pad;
  const box = bounds(instance);
  const update = () => {
    const scale = Math.min(1.45, host.clientWidth / (box.width + pad * 2), host.clientHeight / (box.height + pad * 2));
    iframe.style.setProperty(
      '--ev-transform',
      `scale(${scale}) translate(${-box.x - box.width / 2}px,${-box.y - box.height / 2}px)`,
    );
  };
  iframe.dataset.sample = '';
  iframe.style.transformOrigin = '0 0';
  iframe.style.clipPath = `inset(${box.y - pad}px ${iframe.clientWidth - box.x - box.width - pad}px ${iframe.clientHeight - box.y - box.height - pad}px ${box.x - pad}px)`;
  const observer = new ResizeObserver(update);
  observer.observe(host);
  update();
  return () => observer.disconnect();
}

// Only offer a swap if the same component fits the same slot in a copy of the live page.
function previewSlot(iframe, node, sample) {
  const original = node.closest('[data-adg-frame]');
  const doc = iframe.contentDocument;
  const frame = doc.querySelector('[data-adg-frame]');
  if (!frame || !original || original === node || !original.contains(node)) return false;
  const copy = doc.importNode(original, true);
  const nodes = [...original.querySelectorAll('*')];
  const clones = [...copy.querySelectorAll('*')];
  const slot = clones[nodes.indexOf(node)];
  if (!slot) return false;
  for (const style of sample.ownerDocument.querySelectorAll('head style')) doc.head.append(doc.importNode(style, true));
  frame.replaceWith(copy);
  nodes.forEach((n, i) => {
    if (n.scrollTop) clones[i].scrollTop = n.scrollTop;
    if (n.scrollLeft) clones[i].scrollLeft = n.scrollLeft;
  });
  const replacement = doc.importNode(sample, true);
  slot.replaceWith(replacement);
  const slotBox = bounds(node),
    preview = bounds(replacement);
  if (
    !preview.width ||
    !preview.height ||
    preview.x < Math.max(-1, slotBox.x - 1) ||
    preview.y < Math.max(-1, slotBox.y - 1) ||
    preview.x + preview.width > Math.min(iframe.clientWidth, slotBox.x + slotBox.width) + 1 ||
    preview.y + preview.height > Math.min(iframe.clientHeight, slotBox.y + slotBox.height) + 1
  )
    return false;
  mark(replacement);
  return true;
}

export function createVariants({ index, parts = {}, getTitle, ref, mount, openFrame, original }) {
  const all = new Map();
  const references = new Map();
  for (const frame of index.frames) {
    const id = frame.source + '#' + frame.name;
    all.set(id, frame);
    for (const owner of frame.owners ?? []) {
      if (!references.has(owner)) references.set(owner, []);
      references.get(owner).push(id);
    }
  }
  const cache = new Map();
  function groups(key) {
    if (cache.has(key)) return cache.get(key);
    const ids = references.get(key) ?? [];
    const path = key.split('#')[0];
    const local = ids.filter(id => all.get(id).source === path);
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    const curated = parts[key]?.examples?.filter(id => all.has(id));
    const frames = curated ?? (local.length ? local : ids.filter(id => all.get(id).source === folder + 'index.tsx'));
    const examples = frames.flatMap(id => {
      const total = all.get(id).instances?.[key] ?? 1;
      return Array.from({ length: total }, (_, i) => ({ id, i, total }));
    });
    const uses = ids.filter(id => !frames.includes(id)).map(id => ({ id }));
    const result = { examples, uses };
    cache.set(key, result);
    return result;
  }
  function count(key) {
    return groups(key).examples.length;
  }

  let active;
  function show({ key, node, sourceOnly, cam, host, anchor, original: origin, title, close }) {
    const { examples, uses } = groups(key);
    let tab = sourceOnly ? 'source' : examples.length ? 'examples' : uses.length ? 'uses' : 'source';
    let zoom = -1,
      cleanup = [],
      tiles = [],
      overview,
      observer;
    const branch = element(cam.world, 'section', 'explore-variants');
    branch.setAttribute('aria-label', title + ' · 组件预览');
    Object.assign(branch.style, { left: anchor.x + 'px', top: anchor.y + 'px' });
    const bar = element(host, 'div', 'ev-nav');
    const footer = element(host, 'div', 'ev-footer');
    const content = element(branch, 'div', 'ev-content');
    const wires = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    wires.classList.add('ev-wires');
    wires.setAttribute('aria-hidden', 'true');
    branch.prepend(wires);

    function reset() {
      observer?.disconnect();
      for (const dispose of cleanup) dispose();
      cleanup = [];
      tiles = [];
      content.replaceChildren();
      wires.replaceChildren();
      footer.replaceChildren();
    }
    function dismiss(restore = true) {
      reset();
      branch.remove();
      bar.remove();
      footer.remove();
      active = null;
      close(restore);
    }
    function jump(id) {
      const link = element(footer, 'a', 'ev-legacy', '原始画布');
      link.href = original(id);
      link.target = '_blank';
      link.rel = 'noopener';
      link.insertAdjacentHTML('beforeend', icon('arrow-up-right', 14));
      if (id !== ref) control(footer, '打开此界面', () => openFrame(id));
    }
    async function preview(tile) {
      const { item, art } = tile;
      const pane = element(art, 'div', 'ev-pane');
      pane.inert = true;
      try {
        const result = await mount(pane, item.id);
        if (!pane.isConnected) return result.dispose();
        cleanup.push(result.dispose);
        const { iframe } = result;
        const instances = owned(iframe.contentDocument, key);
        if (item.i === undefined) {
          instances.forEach(mark);
          return;
        }
        const sample = instances[item.i];
        if (!sample) return;
        const stop = focusInstance(pane, iframe, sample);
        if (stop) cleanup.push(stop);
        if (
          !node ||
          (item.id === ref && owned(node.ownerDocument, key)[item.i] === node) ||
          node.tagName !== sample.tagName ||
          node.dataset.adgKeys !== sample.dataset.adgKeys ||
          node.getAttribute('data-slot') !== sample.getAttribute('data-slot')
        )
          return;
        tile.sample = sample;
      } catch {
        if (pane.isConnected) pane.textContent = '预览加载失败';
      } finally {
        art.removeAttribute('aria-busy');
      }
    }
    async function offerSwap(tile) {
      await tile.load();
      if (!tile.sample || !tile.art.isConnected || tiles[zoom] !== tile) return;
      const pane = tile.art.firstChild;
      const context = element(tile.art, 'div', 'ev-pane');
      context.inert = true;
      context.style.visibility = 'hidden';
      let current;
      tile.release = () => {
        current?.dispose();
        context.remove();
        pane.style.visibility = '';
      };
      try {
        current = await mount(context, ref);
        if (!context.isConnected || !previewSlot(current.iframe, node, tile.sample)) {
          current.dispose();
          context.remove();
          return;
        }
        const swap = control(footer, '在当前界面中查看', () => {
          const full = context.style.visibility === 'hidden';
          context.style.visibility = full ? 'visible' : 'hidden';
          pane.style.visibility = full ? 'hidden' : 'visible';
          swap.textContent = full ? '仅看组件' : '在当前界面中查看';
          swap.setAttribute('aria-pressed', String(full));
        });
        footer.prepend(swap);
      } catch {
        context.remove();
      }
    }
    function sources() {
      const info = element(content, 'article', 'ev-files');
      function row(label, values) {
        element(info, 'h3', '', label);
        for (const value of values) element(info, 'code', '', value);
      }
      if (key) row('设计组件', [key]);
      row('当前界面', [ref]);
      const files = index.implementations?.[key || ref];
      if (files?.length) row('实现文件', files);
      if (examples.length) {
        element(info, 'h3', '', '形态示例');
        control(info, examples[0].id, () => {
          tab = 'examples';
          render();
          focus(0);
        });
      }
      tiles.push({ el: info });
      jump(ref);
    }
    function card(item, i) {
      const frame = all.get(item.id);
      const label =
        (frame.variant || getTitle(item.id) || frame.name) +
        (item.total > 1 ? ' · ' + (item.i + 1) + '/' + item.total : '');
      const el = element(content, 'button', 'ev-card');
      el.type = 'button';
      el.setAttribute('aria-label', '放大查看 ' + label + ' · ' + frame.source);
      el.title = item.id;
      const art = element(el, 'span', 'ev-art');
      art.setAttribute('aria-busy', 'true');
      const caption = element(el, 'span', 'ev-title');
      element(caption, 'span', 'ev-no', String(i + 1).padStart(2, '0'));
      element(caption, 'strong', '', label);
      caption.insertAdjacentHTML('beforeend', icon('maximize', 13));
      if (tab === 'uses' || frame.variant) element(el, 'code', 'ev-path', frame.source);
      const tile = { el, item, art, load: () => (tile.promise ??= preview(tile)) };
      el.onclick = () => focus(zoom === i ? -1 : i);
      tiles.push(tile);
    }
    function position() {
      const mobile = host.clientWidth < 620;
      const source = tab === 'source';
      const compact =
        tab === 'examples' &&
        bounds(node).height < 95 &&
        !tiles.some(t => t.item.total === 1 && all.get(t.item.id)?.height > 300);
      const width = source ? Math.min(445, host.clientWidth - 36) : mobile ? 190 : compact ? 266 : 278;
      const height = source ? 0 : (compact ? 88 : mobile ? 130 : 158) + (tab === 'uses' ? 18 : 0);
      const step = height + (compact ? 14 : 20);
      const half = Math.ceil(tiles.length / 2);
      const gap = mobile ? 54 : 86;
      const ox = origin.offsetWidth / 2,
        oy = origin.offsetHeight / 2;
      let left = -ox,
        right = ox,
        top = -oy,
        bottom = oy;
      wires.replaceChildren();
      for (const [i, tile] of tiles.entries()) {
        const el = tile.el;
        el.style.width = width + 'px';
        if (!source) el.style.height = height + 'px';
        const h = el.offsetHeight;
        const sign = i < half ? -1 : 1;
        const n = i < half ? half : tiles.length - half;
        const j = i < half ? i : i - half;
        let x, y, startX, startY, endX, endY, trunk;
        const side = source ? 1 : sign;
        if (mobile) {
          // Keep a clear lane between columns for the branches to more distant rows.
          const rank = Math.floor((side < 0 ? n - 1 - j : j) / 2);
          const count = Math.min(2, n - rank * 2);
          const first = side < 0 ? n - rank * 2 - count : rank * 2;
          x = (j - first - (count - 1) / 2) * (width + 16);
          y = side * (oy + gap + h / 2 + rank * step);
          startX = 0;
          startY = side * oy;
          endX = x;
          endY = y - (side * h) / 2;
          if (rank) trunk = endY - (side * (step - h)) / 2;
        } else {
          // Even inner columns leave the horizontal centre line free.
          const perColumn = compact ? 8 : half > 5 ? 4 : 5;
          const col = Math.floor(j / perColumn);
          const count = Math.min(perColumn, n - col * perColumn);
          x = side * (ox + gap + width / 2 + col * (width + 28));
          y = ((j % perColumn) - (count - 1) / 2) * step;
          startX = side * ox;
          startY = 0;
          endX = x - (side * width) / 2;
          endY = y;
          if (col) trunk = endX - side * 14;
        }
        const wire = document.createElementNS(wires.namespaceURI, 'path');
        const mid = mobile ? (startY + endY) / 2 : (startX + endX) / 2;
        const curve = mobile ? [startX, mid, endX, mid] : [mid, startY, mid, endY];
        const path = !trunk
          ? 'C' + curve.join(' ') + ' ' + endX + ' ' + endY
          : mobile
            ? 'V' + trunk + ' H' + endX + ' V' + endY
            : 'H' + trunk + ' V' + endY + ' H' + endX;
        wire.setAttribute('d', 'M' + startX + ' ' + startY + path);
        wires.append(wire);
        tile.wire = wire;
        // Keep the adjacent samples in view when comparing compact controls.
        tile.box = { x: anchor.x + x, y: anchor.y + y, w: width, h: compact && !mobile ? h + 2 * step : h };
        el.style.left = x - width / 2 + 'px';
        el.style.top = y - h / 2 + 'px';
        el.style.setProperty('--from-x', -x + 'px');
        el.style.setProperty('--from-y', -y + 'px');
        el.style.setProperty('--delay', Math.min(140, j * 23) + 'ms');
        left = Math.min(left, x - width / 2);
        right = Math.max(right, x + width / 2);
        top = Math.min(top, y - h / 2);
        bottom = Math.max(bottom, y + h / 2);
      }
      overview = {
        x: anchor.x + (left + right) / 2,
        y: anchor.y + (top + bottom) / 2,
        w: right - left + 16,
        h: bottom - top + 16,
      };
      present();
    }
    function present() {
      const detail = zoom >= 0;
      cam.fit(detail ? tiles[zoom].box : overview, true, detail ? 3.15 : 1.16);
    }
    function focus(i) {
      if (i >= tiles.length || i < -1) return;
      const before = tiles[zoom];
      before?.release?.();
      before?.el.removeAttribute('aria-current');
      before?.wire.classList.remove('active');
      footer.replaceChildren();
      zoom = i;
      const current = tiles[i];
      if (current) {
        current.el.setAttribute('aria-current', 'true');
        current.wire.classList.add('active');
        const overview = control(footer, '返回总览', () => focus(-1));
        overview.insertAdjacentHTML('afterbegin', icon('arrow-left', 14));
        const unit = tab === 'examples' ? '形态' : '位置';
        control(footer, '上一个' + unit, () => focus(i - 1), 'chevron-right').disabled = !i;
        element(footer, 'span', 'ev-count', i + 1 + ' / ' + tiles.length);
        control(footer, '下一个' + unit, () => focus(i + 1), 'chevron-right').disabled = i === tiles.length - 1;
        jump(current.item.id);
        void offerSwap(current);
        overview.focus({ preventScroll: true });
      } else before?.el.focus({ preventScroll: true });
      present();
    }
    function render() {
      tiles[zoom]?.release?.();
      zoom = -1;
      reset();
      bar.replaceChildren();
      for (const [id, label, n] of [
        ['examples', '形态', examples.length],
        ['uses', '使用位置', uses.length],
        ['source', '来源'],
      ]) {
        if (n === 0) continue;
        const button = control(bar, label, () => {
          if (tab !== id) {
            tab = id;
            render();
          } else if (zoom >= 0) focus(-1);
          else present();
        });
        if (n) element(button, 'span', '', n);
        button.setAttribute('aria-pressed', String(tab === id));
        if (tab === id) button.focus({ preventScroll: true });
      }
      control(bar, '收起预览', () => active.dismiss(true), 'x');
      if (tab === 'source') sources();
      else (tab === 'examples' ? examples : uses).forEach(card);
      position();
      if (tab === 'source') return;
      observer = new IntersectionObserver(
        entries => {
          for (const { target, isIntersecting } of entries)
            if (isIntersecting) {
              const tile = tiles.find(t => t.el === target);
              if (tile) {
                void tile.load();
                observer.unobserve(target);
              }
            }
        },
        { root: cam.viewport, rootMargin: '180px' },
      );
      for (const t of tiles) observer.observe(t.el);
    }
    function arrows(event) {
      if (zoom < 0 || !['ArrowLeft', 'ArrowRight'].includes(event.key) || event.target.closest('input')) return;
      event.preventDefault();
      const i = zoom + (event.key === 'ArrowLeft' ? -1 : 1);
      if (i >= 0 && i < tiles.length) focus(i);
    }
    window.addEventListener('keydown', arrows, true);
    active = {
      position,
      dismiss(restore) {
        window.removeEventListener('keydown', arrows, true);
        tiles[zoom]?.release?.();
        dismiss(restore);
      },
      back() {
        if (zoom >= 0) focus(-1);
        else active.dismiss(true);
      },
    };
    render();
  }
  return {
    count,
    show,
    resize: () => active?.position(),
    dismiss: (restore = true) => active?.dismiss(restore),
    back() {
      if (!active) return false;
      active.back();
      return true;
    },
  };
}
