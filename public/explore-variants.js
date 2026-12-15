import { backdrop } from './explore-frame.js';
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
    const scale = Math.min(2.6, host.clientWidth / (box.width + pad * 2), host.clientHeight / (box.height + pad * 2));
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

export function createVariants({ index, parts = {}, getTitle, getEntry, ref, mount, openFrame, original }) {
  const all = new Map();
  const references = new Map();
  for (const frame of [...index.frames, ...index.variants]) {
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

  function show({
    key,
    node,
    sourceOnly,
    initialTab,
    initialUse,
    changed,
    cam,
    host,
    branch,
    close,
    activate,
    inspect,
    place,
    showAll,
    magnify,
    contextRef = ref,
  }) {
    const { examples, uses } = groups(key);
    let tab = sourceOnly ? 'source' : examples.length ? 'examples' : uses.length ? 'uses' : 'source';
    if (initialTab === 'uses' && uses.length) tab = initialTab;
    // Only materialize a small neighborhood, even for ubiquitous controls.
    const pageSize = 8;
    const buckets = new Map();
    if (uses.length > pageSize) {
      for (const item of uses) {
        const entry = getEntry(item.id);
        const name =
          entry?.title ??
          (item.id.startsWith('surfaces/') ? '其他界面' : item.id.startsWith('modules/') ? '模块' : '组件');
        if (!buckets.has(name)) buckets.set(name, []);
        const items = buckets.get(name);
        if (entry?.cover === item.id) items.unshift(item);
        else items.push(item);
      }
    }
    let bucket = getEntry(initialUse ?? ref)?.title;
    if (initialUse) bucket = [...buckets].find(([, items]) => items.some(item => item.id === initialUse))?.[0];
    if (!buckets.has(bucket))
      bucket = uses.map(item => getEntry(item.id)?.title).find(Boolean) ?? buckets.keys().next().value;
    let page = Math.max(
      0,
      Math.floor((buckets.get(bucket)?.findIndex(item => item.id === initialUse) ?? 0) / pageSize),
    );
    function positions() {
      if (tab !== 'uses' || !buckets.size) return;
      const select = element(footer, 'select', 'ev-bucket');
      select.setAttribute('aria-label', '使用场景');
      const options = [...buckets.keys()].sort(
        (a, b) => Number(['组件', '模块'].includes(a)) - Number(['组件', '模块'].includes(b)),
      );
      for (const name of options) {
        const option = element(select, 'option', '', name + ' · ' + buckets.get(name).length);
        option.value = name;
      }
      select.value = bucket;
      select.onchange = () => {
        bucket = select.value;
        page = 0;
        render();
      };
      const total = Math.ceil(buckets.get(bucket).length / pageSize);
      if (total > 1) {
        control(
          footer,
          '上一组位置',
          () => {
            page--;
            render();
          },
          'chevron-right',
        ).disabled = !page;
        element(footer, 'span', 'ev-count', page + 1 + ' / ' + total);
        control(
          footer,
          '下一组位置',
          () => {
            page++;
            render();
          },
          'chevron-right',
        ).disabled = page + 1 === total;
      }
    }
    let zoom = -1,
      cleanup = [],
      tiles = [],
      observer,
      active = true;
    const bar = element(host, 'div', 'ev-nav');
    const footer = element(host, 'div', 'ev-footer');
    const content = element(branch, 'div', 'ev-content');
    function reset() {
      observer?.disconnect();
      tiles[zoom]?.release?.();
      zoom = -1;
      for (const dispose of cleanup) dispose();
      cleanup = [];
      tiles = [];
      content.replaceChildren();
      branch.querySelector('.split-outline')?.remove();
      footer.replaceChildren();
    }
    function jump(id) {
      const link = element(footer, 'a', 'ev-legacy', '原始画布');
      link.href = original(id);
      link.target = '_blank';
      link.rel = 'noopener';
      link.insertAdjacentHTML('beforeend', icon('arrow-up-right', 14));
      if (id !== ref) control(footer, '打开此界面', () => openFrame(id, tab === 'uses' ? key : undefined));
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
        const choices = [];
        let initial = true;
        // A variant can live in a dormant slot. Activate it only in this preview.
        for (
          let slot = sample.closest('[data-adg-state]');
          slot;
          slot = slot.parentElement?.closest('[data-adg-state]')
        ) {
          const state = slot.dataset.adgState;
          initial &&= !slot.hidden;
          choices.push(state.split('='));
          for (const node of iframe.contentDocument.querySelectorAll('[data-adg-state]')) {
            if (node.dataset.adgState.split('=')[0] === state.split('=')[0])
              node.hidden = node.dataset.adgState !== state;
          }
        }
        result.fit();
        tile.hit.style.backgroundColor = backdrop(sample);
        // A compact trigger can own a whole sheet of open menus or popovers.
        // Measure that sheet once, before focusing the iframe on one example.
        if (active && zoom < 0 && tile === tiles[0] && item.total === tiles.length && item.total > 1) {
          const boxes = instances.map(bounds);
          const width = Math.max(...boxes.map(b => b.width));
          const height = Math.max(...boxes.map(b => b.height));
          if (width > tile.box.w * 2 && height > tile.box.h * 2) {
            branch.querySelector('.split-outline')?.remove();
            for (const t of tiles) t.group.querySelector(':scope > svg')?.remove();
            position({ width, height });
          }
        }
        let variant = sample.dataset.adgVariant?.trim();
        if (!variant && choices.length && item.total > 1) {
          const matches = Object.values(index.gallery.presets).filter(preset => {
            if (preset.frame !== item.id || !preset.title) return false;
            const params = new URLSearchParams(preset.state);
            return choices.every(([axis, value]) => params.get(axis) === value);
          });
          variant = initial ? getTitle(item.id) : matches.length === 1 && matches[0].title;
        }
        variant ||= item.total > 1 && sample.dataset.adgIcon;
        if (variant) {
          tile.title = variant;
          tile.name.textContent = tile.title;
          const detail = tile.tag.lastElementChild;
          detail.title = '放大查看 ' + tile.title;
          detail.setAttribute('aria-label', detail.title);
          tile.hit.setAttribute('aria-label', '放大查看 ' + tile.title + ' · ' + item.id);
        }
        const stop = focusInstance(pane, iframe, sample);
        if (stop) cleanup.push(stop);
        if (inspect(tile, sample)) {
          tile.name.insertAdjacentHTML('beforeend', icon('chevron-right', 12));
          tile.hit.setAttribute('aria-label', '展开 ' + tile.title);
          tile.hit.title = '展开 ' + tile.title;
        }
        if (
          !node ||
          (item.id === contextRef && owned(node.ownerDocument, key)[item.i] === node) ||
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
        current = await mount(context, contextRef);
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
      row('当前界面', [contextRef]);
      const files = index.implementations?.[key || contextRef];
      if (files?.length) row('实现文件', files);
      if (examples.length) {
        element(info, 'h3', '', '形态示例');
        control(info, examples[0].id, () => {
          tab = 'examples';
          render();
          focus(0);
        });
      }
      info.style.width = Math.min(445, host.clientWidth - 36) + 'px';
      tiles.push({ group: info, box: { x: 0, y: 0, w: info.offsetWidth, h: info.offsetHeight } });
      info.style.left = -info.offsetWidth / 2 + 'px';
      info.style.top = -info.offsetHeight / 2 + 'px';
      jump(contextRef);
    }
    function card(item, i) {
      const frame = all.get(item.id);
      const title =
        (frame.title || frame.variant || getTitle(item.id) || frame.name) +
        (item.total > 1 ? ' · ' + (item.i + 1) + '/' + item.total : '');
      const group = element(content, 'div', 'split-item ev-item');
      const hit = element(group, 'button', 'split-hit ev-card');
      hit.type = 'button';
      hit.setAttribute('aria-label', '放大查看 ' + title + ' · ' + item.id);
      hit.title = item.id;
      const art = element(hit, 'span', 'ev-art');
      art.setAttribute('aria-busy', 'true');
      const tag = element(group, 'div', 'split-label');
      const name = control(tag, '', () => hit.click());
      name.title = item.id;
      const text = element(name, 'span', '', title);
      const detail = control(
        tag,
        '放大查看 ' + title,
        () => {
          activate();
          focus(zoom === i ? -1 : i);
        },
        'maximize',
      );
      detail.innerHTML = icon('maximize', 12);
      const tile = { group, tag, name: text, title, hit, item, art, load: () => (tile.promise ??= preview(tile)) };
      hit.onclick = async () => {
        if (zoom === i) {
          activate();
          return focus(-1);
        }

        if (tab === 'examples') await tile.load();
        if (!hit.isConnected) return;
        if (tile.enter) tile.enter();
        else {
          activate();
          focus(i);
        }
      };
      tiles.push(tile);
    }
    function position(size) {
      if (tab !== 'source') {
        size ??= bounds(node);
        const compact = tab === 'examples' && size.height < 96 && size.width < 260;
        const wide = tab === 'examples' && size.width >= 420 && size.width >= 2.5 * size.height;
        for (const tile of tiles) {
          const frame = all.get(tile.item.id);
          const single = tile.item.total === 1;
          const w = compact
            ? Math.min(216, Math.max(54, ((single && frame.width) || size.width) + 18))
            : tab === 'uses'
              ? 250
              : wide
                ? 346
                : Math.min(264, Math.max(142, size.width * 0.75));
          const h = compact
            ? Math.min(112, Math.max(54, ((single && frame.height) || size.height) + 16))
            : tab === 'uses'
              ? 154
              : wide
                ? Math.max(single ? 128 : 68, Math.min(140, 24 + (w * size.height) / size.width))
                : Math.min(176, Math.max(128, size.height * 0.75));
          tile.box = { x: 0, y: 0, w, h };
          tile.label = { w: Math.min(226, Math.max(86, tile.tag.offsetWidth + 15)), h: 31 };
          if (tile.item.total > 1) tile.label.w = Math.min(tile.label.w, 171);
        }
      }
      place(tiles);
    }
    function present() {
      if (zoom >= 0) magnify(tiles[zoom]);
      else showAll();
    }
    function focus(i) {
      if (i >= tiles.length || i < -1) return;
      const before = tiles[zoom];
      before?.release?.();
      before?.hit.removeAttribute('aria-current');

      footer.replaceChildren();
      zoom = i;
      const current = tiles[i];
      if (current) {
        current.hit.setAttribute('aria-current', 'true');

        const overview = control(footer, '返回总览', () => focus(-1));
        overview.insertAdjacentHTML('afterbegin', icon('arrow-left', 14));
        const unit = tab === 'examples' ? '形态' : '位置';
        control(footer, '上一个' + unit, () => focus(i - 1), 'chevron-right').disabled = !i;
        element(footer, 'span', 'ev-count', i + 1 + ' / ' + tiles.length);
        control(footer, '下一个' + unit, () => focus(i + 1), 'chevron-right').disabled = i === tiles.length - 1;
        jump(current.item.id);
        void offerSwap(current);
        overview.focus({ preventScroll: true });
      } else {
        positions();
        before?.hit.focus({ preventScroll: true });
      }
      present();
      changed();
    }
    function render() {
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
        if (tab === id && document.activeElement?.matches(':focus-visible')) button.focus({ preventScroll: true });
      }
      control(bar, '收起预览', close, 'x');
      if (tab === 'source') sources();
      else if (tab === 'examples') examples.forEach(card);
      else {
        positions();
        (buckets.get(bucket) ?? uses).slice(page * pageSize, (page + 1) * pageSize).forEach(card);
      }
      position();
      changed();
      if (tab === 'source') return;
      observer = new IntersectionObserver(
        entries => {
          for (const { target, isIntersecting } of entries)
            if (isIntersecting) {
              const tile = tiles.find(t => t.hit === target);
              if (tile) {
                void tile.load();
                observer.unobserve(target);
              }
            }
        },
        { root: cam.viewport, rootMargin: '180px' },
      );
      for (const t of tiles) observer.observe(t.hit);
    }
    function arrows(event) {
      if (!active || zoom < 0 || !['ArrowLeft', 'ArrowRight'].includes(event.key) || event.target.closest('input'))
        return;
      event.preventDefault();
      const i = zoom + (event.key === 'ArrowLeft' ? -1 : 1);
      if (i >= 0 && i < tiles.length) focus(i);
    }
    window.addEventListener('keydown', arrows, true);
    render();
    return {
      present,
      tab: () => tab,
      selected: () => tiles[zoom],
      focus,
      detail: () => zoom >= 0,
      activate(on) {
        active = on;
        bar.hidden = footer.hidden = !on;
      },
      destroy() {
        active = false;
        window.removeEventListener('keydown', arrows, true);
        reset();
        bar.remove();
        footer.remove();
      },
      back() {
        if (zoom < 0) return false;
        focus(-1);
        return true;
      },
    };
  }
  return { count, show };
}
