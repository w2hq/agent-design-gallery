import { icon } from './icons.js';

const pageSize = 8;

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
function focusInstance(host, iframe, instance, zoom) {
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
  if (!zoom && height <= 72 && !host.closest('.ev-single')) host.parentElement.classList.add('ev-small');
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
    const scale = Math.min(
      zoom ? 2 : 1,
      host.clientWidth / (box.width + pad * 2),
      host.clientHeight / (box.height + pad * 2),
    );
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

export function createVariants({ index, parts = {}, ref, mount, openFrame, original }) {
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

  let dismiss;
  function show(key = '', node, sourceOnly = false) {
    dismiss?.();
    const { examples, uses } = groups(key);
    let tab = sourceOnly ? 'source' : examples.length ? 'examples' : uses.length ? 'uses' : 'source';
    let zoom = -1;
    let page = 0;
    let cleanup = [];
    const dialog = element(document.body, 'dialog', 'explore-variants');
    const head = element(dialog, 'header', 'ev-head');
    const heading = element(head, 'div', 'ev-heading');
    const [path, name] = (key || ref).split('#');
    element(heading, 'div', 'ev-path', path);
    element(heading, 'h2', 'ev-name', parts[key]?.title || name);
    dialog.setAttribute('aria-label', (parts[key]?.title || name) + ' · 组件预览');
    control(head, '关闭预览', () => dismiss(), 'x');
    const bar = element(dialog, 'div', 'ev-nav');
    const content = element(dialog, 'div', 'ev-content');
    const footer = element(dialog, 'footer', 'ev-footer');

    function reset() {
      cleanup.forEach(fn => fn());
      cleanup = [];
      for (const el of [bar, content, footer]) el.replaceChildren();
      content.scrollTop = 0;
    }
    dismiss = () => {
      dialog.close();
      reset();
      dialog.remove();
      dismiss = null;
    };

    function jump(id) {
      const link = element(footer, 'a', 'ev-legacy', '原始画布');
      link.href = original(id);
      link.target = '_blank';
      link.rel = 'noopener';
      link.insertAdjacentHTML('beforeend', icon('arrow-up-right', 14));
      if (id === ref) return;
      const open = control(footer, '打开此界面', () => {
        dismiss();
        openFrame(id);
      });
      open.insertAdjacentHTML('beforeend', icon('chevron-right', 14));
    }

    async function preview(host, item, detail) {
      const pane = element(host, 'div', 'ev-pane');
      pane.inert = true;
      const result = await mount(pane, item.id);
      if (!pane.isConnected) return result.dispose();
      cleanup.push(() => result.dispose());
      const { iframe } = result;
      const instances = owned(iframe.contentDocument, key);
      if (item.i === undefined) {
        for (const owner of instances) mark(owner);
        return;
      }
      const sample = instances[item.i];
      if (!sample) return;
      const stop = focusInstance(pane, iframe, sample, detail);
      if (stop) cleanup.push(stop);
      if (
        !detail ||
        !node ||
        (item.id === ref && owned(node.ownerDocument, key)[item.i] === node) ||
        node.tagName !== sample.tagName ||
        node.dataset.adgKeys !== sample.dataset.adgKeys ||
        node.getAttribute('data-slot') !== sample.getAttribute('data-slot')
      )
        return;

      const context = element(host, 'div', 'ev-pane');
      context.inert = true;
      context.style.visibility = 'hidden';
      const current = await mount(context, ref);
      if (!context.isConnected || !previewSlot(current.iframe, node, sample)) {
        current.dispose();
        context.remove();
        return;
      }
      cleanup.push(() => current.dispose());
      const swap = control(footer, '在当前界面中查看', () => {
        const full = context.style.visibility === 'hidden';
        context.style.visibility = full ? 'visible' : 'hidden';
        pane.style.visibility = full ? 'hidden' : 'visible';
        swap.textContent = full ? '仅看组件' : '在当前界面中查看';
        swap.setAttribute('aria-pressed', String(full));
      });
      footer.prepend(swap);
    }

    function card(item, position, detail) {
      const frame = all.get(item.id);
      const label = (frame.variant || frame.name) + (item.total > 1 ? ' · ' + (item.i + 1) + '/' + item.total : '');
      const tile = element(content, detail ? 'article' : 'button', 'ev-card');
      const title = element(tile, 'span', 'ev-title');
      element(title, 'strong', '', label);
      if (!detail) {
        tile.type = 'button';
        tile.setAttribute('aria-label', '放大查看 ' + label + ' · ' + frame.source);
        tile.onclick = () => render(position);
        title.insertAdjacentHTML('beforeend', icon('maximize', 15));
      }
      const host = element(tile, 'span', 'ev-art');
      if (detail || tab === 'uses' || frame.variant)
        element(tile, 'code', 'ev-path', frame.variant ? item.id : frame.source);
      void preview(host, item, detail).catch(() => {
        if (host.isConnected && !host.querySelector('iframe')) host.textContent = '预览加载失败';
      });
      return tile;
    }

    function sources() {
      function row(title, values) {
        const section = element(content, 'section', 'ev-files');
        element(section, 'h3', '', title);
        for (const value of values) element(section, 'code', '', value);
      }
      if (key) row('设计组件', [key]);
      row('当前界面', [ref]);
      const files = index.implementations?.[key || ref];
      if (files?.length) row('实现文件', files);
      if (examples.length) {
        const id = examples[0].id;
        const section = element(content, 'section', 'ev-files');
        element(section, 'h3', '', '形态示例');
        const anchor = control(section, id, () => {
          tab = 'examples';
          render(0);
        });
        anchor.insertAdjacentHTML('beforeend', icon('chevron-right', 14));
      }
      jump(ref);
    }

    function pager(at, total, go, unit) {
      const block = element(bar, 'div', 'ev-pager');
      const prev = control(block, '上一' + unit, () => go(at - 1), 'chevron-right');
      prev.disabled = !at;
      const counter = element(block, 'span', '', `${at + 1} / ${total}`);
      counter.setAttribute('aria-live', 'polite');
      const next = control(block, '下一' + unit, () => go(at + 1), 'chevron-right');
      next.disabled = at === total - 1;
      return block;
    }

    function items() {
      return tab === 'examples' ? examples : uses;
    }
    function render(position = -1, restore = false) {
      const previous = zoom;
      zoom = position;
      const detail = zoom >= 0;
      reset();
      content.className = 'ev-content';
      const list = items();
      if (detail) {
        content.classList.add('ev-detail');
        const back = control(bar, '返回总览', () => render(-1, true));
        back.insertAdjacentHTML('afterbegin', icon('arrow-left'));
        pager(zoom, list.length, i => render(i), tab === 'examples' ? '个形态' : '个位置');
        card(list[zoom], zoom, true);
        jump(list[zoom].id);
        back.focus();
        return;
      }

      for (const [id, label, total] of [
        ['examples', '形态', examples.length],
        ['uses', '使用位置', uses.length],
        ['source', '来源'],
      ]) {
        if (total === 0) continue;
        const button = control(bar, label, () => {
          if (tab === id) return;
          tab = id;
          page = 0;
          render();
        });
        button.className = 'ev-tab';
        button.setAttribute('aria-pressed', String(tab === id));
        if (total) element(button, 'span', '', total);
        if (tab === id && !restore) button.focus();
      }
      if (tab === 'source') return sources();
      page = previous >= 0 ? Math.floor(previous / pageSize) : page;
      if (list.length > pageSize)
        pager(
          page,
          Math.ceil(list.length / pageSize),
          i => {
            page = i;
            render();
          },
          '页',
        );
      content.classList.add('ev-grid');
      if (list.length === 1) content.classList.add('ev-single');
      for (let i = page * pageSize; i < Math.min(list.length, (page + 1) * pageSize); i++) {
        const tile = card(list[i], i, false);
        if (restore && previous === i) tile.focus();
      }
      element(footer, 'span', 'ev-note', tab === 'examples' ? '形态预览' : '组件所在的设计画面');
      control(footer, '查看来源', () => {
        tab = 'source';
        render();
      }).insertAdjacentHTML('beforeend', icon('chevron-right', 14));
    }

    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (zoom >= 0) render(-1, true);
      else dismiss();
    });
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (zoom < 0 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const i = zoom + (event.key === 'ArrowLeft' ? -1 : 1);
      if (i >= 0 && i < items().length) render(i);
    });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (
        event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom
      )
        dismiss();
    });
    dialog.showModal();
    render();
    dialog.focus();
  }

  return { count, show, source: (key, node) => show(key, node, true), destroy: () => dismiss?.() };
}
