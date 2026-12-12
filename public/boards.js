import { icon } from './icons.js';

const escape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const sourceIcon =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 13l-2 2 2 2m6-4 2 2-2 2"/></svg>';
const copyTimers = new WeakMap();

function markCopied(node, duration = 1200) {
  node.dataset.copied = 'true';
  clearTimeout(copyTimers.get(node));
  copyTimers.set(
    node,
    setTimeout(() => {
      delete node.dataset.copied;
    }, duration),
  );
}

export function createBoardLayer(viewport, onSource, { onSelectFrame, onFocusFrame, onCopyError } = {}) {
  const root = document.createElement('div');
  root.id = 'board-chrome';
  viewport.append(root);
  root.addEventListener('pointerdown', event => {
    if (event.target.closest('button, [data-frame-name], [data-adg-token] code')) event.stopPropagation();
  });
  root.addEventListener('dblclick', event => {
    if (event.target.closest('[data-adg-token] code')) {
      event.stopPropagation();
      return;
    }
    const caption = event.target.closest('[data-frame-name]');
    if (caption) {
      event.stopPropagation();
      onFocusFrame?.(caption.dataset.frameSource, caption.dataset.frameName);
    }
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-source]');
    if (button) {
      event.stopPropagation();
      onSource(button.dataset.source, button.dataset.title ?? button.textContent, button);
      return;
    }
    const caption = event.target.closest('[data-frame-name]');
    if (caption) {
      event.stopPropagation();
      onSelectFrame?.(caption.dataset.frameSource, caption.dataset.frameName);
      return;
    }
    const tokenCode = event.target.closest('[data-adg-token] code');
    if (tokenCode) {
      event.stopPropagation();
      const text = tokenCode.textContent.trim();
      navigator.clipboard.writeText(text).then(
        () => {
          markCopied(tokenCode);
          onCopyError?.(null);
        },
        failure => onCopyError?.(failure),
      );
    }
  });
  let tokenNode;
  let measurement;
  const themeStyle = document.createElement('style');
  root.before(themeStyle);
  return {
    update(groups, items, data) {
      cancelAnimationFrame(measurement);
      themeStyle.textContent = data.boardCss ?? '';
      root.replaceChildren(
        ...groups.map((group, index) => {
          const node = document.createElement('article');
          node.className = 'chapter-board';
          node.style.cssText = `left:${group.x}px;top:${group.y}px;width:${group.width}px;height:${group.height}px`;
          const sources = group.assets ?? [];
          const frames = sources.reduce((n, asset) => n + asset.parts.length, 0);
          node.innerHTML = `<header>
            <div>
              <p class="board-eyebrow"><b>${String(group.chapter ?? index + 1).padStart(2, '0')}</b><span>${escape(data.label)} · ${escape(group.layer)}</span></p>
              <h1>${escape(group.title)}</h1>
            </div>
            <p class="board-counts">
              <span>${icon('file', 15)}${sources.length} ${sources.length === 1 ? 'source' : 'sources'}</span>
              <span>${icon('layout-grid', 15)}${frames} ${frames === 1 ? 'frame' : 'frames'}</span>
            </p>
          </header>`;
          for (const block of group.blocks ?? []) {
            const asset = sources.find(a => a.path === block.asset);
            if (!asset) continue;
            const row = document.createElement('section');
            row.className = 'board-source';
            row.style.cssText = `left:80px;top:${block.y}px;width:${group.width - 160}px`;
            const title = asset.path.endsWith('/index.tsx') ? asset.path.split('/').at(-2) : block.title;
            row.innerHTML = `<button type="button" data-source="${escape(asset.path)}" data-title="${escape(title)}">${escape(title)}<span class="board-copy-icon" data-icon="copy" data-size="14">${icon('copy', 14)}</span></button><p class="board-path">${sourceIcon}<span>${escape(asset.projectSource ?? asset.path)}</span></p><p class="board-modified">${escape(asset.modified?.text)}</p>`;
            node.append(row);
          }
          for (const section of group.blocks ?? [])
            for (const specimen of section.frames) {
              const caption = document.createElement('div');
              caption.className = 'board-caption';
              caption.dataset.frameName = specimen.name;
              caption.dataset.frameSource = section.asset;
              caption.style.cssText = `left:${section.x + specimen.caption.x}px;top:${section.y + specimen.caption.y}px;width:${specimen.caption.w}px`;
              const kindTag = specimen.kind === 'specimen' ? 'Specimen' : specimen.kind === 'host' ? 'Host' : '';
              const meta = [kindTag, specimen.note, specimen.proposal && `Proposed: ${specimen.proposal}`]
                .filter(Boolean)
                .join(' · ');
              caption.innerHTML = `<span>${escape(specimen.name)}</span><small>${escape(meta)}</small>`;
              node.append(caption);
            }
          return node;
        }),
      );
    },
    tokens(board, onMeasure) {
      cancelAnimationFrame(measurement);
      tokenNode?.remove();
      tokenNode = null;
      if (!board) return;
      tokenNode = document.createElement('div');
      tokenNode.className = 'token-board-drawing';
      tokenNode.innerHTML = `<style>${board.css}</style>${board.body}`;
      root.prepend(tokenNode);
      const node = tokenNode;
      const measure = () => {
        if (node.isConnected) onMeasure(node.offsetHeight);
      };
      measurement = requestAnimationFrame(measure);
      node.querySelector('[data-motion-unadopted]')?.addEventListener('toggle', measure);
      node.addEventListener('motion-layout-change', measure);
    },
    tokenSection(slug) {
      if (!tokenNode?.isConnected) return null;
      const section = tokenNode.querySelector(`[data-adg-section$="#${CSS.escape(slug)}"]`);
      if (!section) return null;
      const base = tokenNode.getBoundingClientRect(),
        box = section.getBoundingClientRect();
      const scale = Number(root.dataset.scale) || 1;
      return {
        x: 0,
        y: (box.top - base.top) / scale,
        width: base.width / scale || tokenNode.offsetWidth,
        height: box.height / scale || section.offsetHeight,
      };
    },
    palette() {
      const css = getComputedStyle(root);
      return Object.fromEntries(
        ['surface', 'canvas', 'border', 'radius-card'].map(name => [name, css.getPropertyValue('--' + name).trim()]),
      );
    },
    camera(view, hidden) {
      root.hidden = hidden;
      root.dataset.scale = view.scale;
      root.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.scale})`;
    },
  };
}
