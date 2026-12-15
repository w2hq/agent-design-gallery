import { icon } from './icons.js';

export function camera(host) {
  const viewport = document.createElement('div');
  viewport.className = 'split-board';
  viewport.tabIndex = 0;
  viewport.setAttribute('aria-label', '拆解画布，拖动平移，滚轮缩放，按 0 适应画布');
  const world = document.createElement('div');
  world.className = 'split-world';
  viewport.append(world);
  const tools = document.createElement('div');
  tools.className = 'split-camera';
  host.append(viewport, tools);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let view = { x: 0, y: 0, k: 1 },
    target = view,
    home,
    animation;
  const center = () => ({ x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 });
  function button(name, glyph, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = name;
    b.setAttribute('aria-label', name);
    if (glyph) b.innerHTML = icon(glyph, glyph === 'scan' ? 14 : 18);
    b.onclick = onClick;
    tools.append(b);
    return b;
  }
  button('缩小画布', 'minus', () => zoom(1 / 1.2));
  const readout = button('恢复 100%', '', () => zoom(1 / view.k));
  button('放大画布', 'plus', () => zoom(1.2));
  button('全览 (0)', 'scan', () => move(home, true)).insertAdjacentText('beforeend', '全览');

  function paint({ x, y, k }) {
    view = { x, y, k };
    const c = center();
    const left = c.x - x * k,
      top = c.y - y * k;
    world.style.transform = 'translate(' + left + 'px,' + top + 'px) scale(' + k + ')';
    const period = 20 * 2 ** (Math.log2(k) - Math.round(Math.log2(k)));
    viewport.style.backgroundSize = period + 'px ' + period + 'px';
    viewport.style.backgroundPosition = left + 'px ' + top + 'px';
    readout.textContent = Math.round(k * 100) + '%';
  }
  function move(next, animate = false) {
    cancelAnimationFrame(animation);
    target = next;
    if (!animate || reduced.matches) return paint(next);
    const from = view,
      start = performance.now();
    function step(now) {
      const progress = Math.min(1, Math.max(0, (now - start) / 380));
      const t = 1 - (1 - progress) ** 4;
      const k = from.k + (next.k - from.k) * t;
      const mix = axis => (from[axis] * from.k * (1 - t) + next[axis] * next.k * t) / k;
      paint({ x: mix('x'), y: mix('y'), k });
      if (progress < 1) animation = requestAnimationFrame(step);
    }
    animation = requestAnimationFrame(step);
  }
  function fitted(box, limit) {
    const k = Math.min(
      limit,
      (viewport.clientWidth - 32) / Math.max(1, box.w),
      Math.max(90, viewport.clientHeight - 142) / Math.max(1, box.h),
    );
    return { x: box.x, y: box.y, k: Math.max(0.05, k) };
  }
  function fit(box, animate = true, limit = 1, all = box) {
    home = fitted(all, 1.15);
    move(fitted(box, limit), animate);
  }
  function zoom(factor, at = center(), dx = 0, dy = 0) {
    const k = Math.max(Math.min(0.12, home.k), Math.min(6, view.k * factor)),
      c = center();
    move({
      x: view.x + (at.x - c.x) * (1 / view.k - 1 / k) - dx / k,
      y: view.y + (at.y - c.y) * (1 / view.k - 1 / k) - dy / k,
      k,
    });
  }
  const local = e => {
    const rect = viewport.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  viewport.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      if (!e.ctrlKey && !e.metaKey && (e.shiftKey || e.deltaX))
        zoom(1, center(), -e.deltaX || -e.deltaY, e.shiftKey ? 0 : -e.deltaY);
      else zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.06 : e.ctrlKey ? 0.01 : 0.002)), local(e));
    },
    { passive: false },
  );
  const pointers = new Map();
  let dragged = false;
  viewport.onpointerdown = e => {
    if (e.button > 1 || e.target.closest('code,a')) return;
    if (!pointers.size) dragged = false;
    pointers.set(e.pointerId, local(e));
    e.target.setPointerCapture(e.pointerId);
  };
  function gesture() {
    const [a, b] = pointers.values();
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
      : { ...a, d: 1 };
  }
  viewport.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e),
      old = pointers.get(e.pointerId);
    if (!dragged && Math.hypot(old.x - p.x, old.y - p.y) < 4) return;
    dragged = true;
    viewport.classList.add('dragging');
    const before = gesture();
    pointers.set(e.pointerId, p);
    const after = gesture();
    zoom(after.d / before.d, before, after.x - before.x, after.y - before.y);
  };
  viewport.onlostpointercapture =
    viewport.onpointerup =
    viewport.onpointercancel =
      e => {
        pointers.delete(e.pointerId);
        if (!pointers.size) viewport.classList.remove('dragging');
      };
  viewport.addEventListener(
    'click',
    e => {
      if (dragged && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
      dragged = false;
    },
    true,
  );
  viewport.onfocusin = e => {
    if (!e.target.matches('button:focus-visible,a:focus-visible')) return;
    const b = e.target.getBoundingClientRect(),
      r = viewport.getBoundingClientRect();
    if (b.left < r.left || b.right > r.right || b.top < r.top + 60 || b.bottom > r.bottom - 60)
      zoom(1, center(), r.left + r.width / 2 - b.left - b.width / 2, r.top + r.height / 2 - b.top - b.height / 2);
  };
  function keydown(e) {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.defaultPrevented ||
      e.target.closest('input,textarea,select,[contenteditable],:popover-open')
    )
      return;
    if (['+', '='].includes(e.key)) zoom(1.2);
    else if (e.key === '-') zoom(1 / 1.2);
    else if (e.key === '0') move(home, true);
    else if (e.key.startsWith('Arrow'))
      zoom(1, center(), { ArrowLeft: 64, ArrowRight: -64 }[e.key] || 0, { ArrowUp: 64, ArrowDown: -64 }[e.key] || 0);
    else return;
    e.preventDefault();
  }
  window.addEventListener('keydown', keydown);
  return {
    viewport,
    world,
    tools,
    fit,
    fitted,
    save: () => ({ view: target, home }),
    restore(state, animate = true) {
      home = state.home;
      move(state.view, animate);
    },
    destroy() {
      cancelAnimationFrame(animation);
      window.removeEventListener('keydown', keydown);
      viewport.remove();
      tools.remove();
    },
  };
}
