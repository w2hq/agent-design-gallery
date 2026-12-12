// Use the same relative position on every visible, uncropped or focused plane.
export function taskLoupe() {
  const button = document.getElementById('loupe')!;
  const views = document.getElementById('views')!;
  const state = { x: 0.5, y: 0.5 };
  const sources = new Map<HTMLImageElement | HTMLVideoElement, HTMLCanvasElement>();
  const enabled = () => button.getAttribute('aria-pressed') === 'true' && !button.hidden;
  function clear() {
    for (const lens of sources.values()) lens.remove();
    sources.clear();
  }
  function paint(visual: HTMLImageElement | HTMLVideoElement, lens: HTMLCanvasElement) {
    if (!visual.isConnected || !enabled()) return;
    const container = visual.closest<HTMLElement>('.art')!;
    const w = container.clientWidth,
      h = container.clientHeight;
    if (!w || !h) return;
    const localX = w * state.x,
      localY = h * state.y;
    const radius = Math.min(88, w * 0.29, h * 0.4),
      diameter = radius * 2;
    const x = Math.min(w - radius, Math.max(radius, localX)),
      y = Math.min(h - radius, Math.max(radius, localY));
    lens.style.width = diameter + 'px';
    lens.style.transform = 'translate(' + (x - radius) + 'px,' + (y - radius) + 'px)';
    const size = Math.ceil(diameter * Math.min(devicePixelRatio, 3));
    if (lens.width !== size) lens.width = lens.height = size;
    const ctx = lens.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    const factor = size / diameter;
    const scale = 2.5;
    const left = localX + (x - localX) / scale;
    const top = localY + (y - localY) / scale;
    ctx.drawImage(
      visual,
      (radius + (visual.offsetLeft - left) * scale) * factor,
      (radius + (visual.offsetTop - top) * scale) * factor,
      visual.clientWidth * scale * factor,
      visual.clientHeight * scale * factor,
    );
  }
  function update() {
    if (!enabled()) return;
    for (const visual of views.querySelectorAll<HTMLImageElement | HTMLVideoElement>('.layer .ready')) {
      if (visual instanceof HTMLVideoElement && visual.readyState < 2) continue;
      let lens = sources.get(visual);
      if (!lens) {
        lens = document.createElement('canvas');
        lens.setAttribute('aria-hidden', 'true');
        lens.className = 'lens';
        visual.closest('.art')!.append(lens);
        sources.set(visual, lens);
      }
      paint(visual, lens);
    }
  }
  function set(active: boolean) {
    button.setAttribute('aria-pressed', String(active));
    views.classList.toggle('magnifying', active);
    if (active) update();
    else clear();
  }
  button.onclick = event => {
    set(!enabled());
    if (enabled() && !event.detail) views.focus({ preventScroll: true });
  };
  views.onpointermove = views.onpointerdown = e => {
    const art = (e.target as Element).closest('.art');
    if (!art || !enabled()) return;
    const { left, top, width, height } = art.getBoundingClientRect();
    state.x = (e.clientX - left) / width;
    state.y = (e.clientY - top) / height;
    update();
  };
  views.addEventListener(
    'click',
    event => {
      if (!enabled() || !(event.target as Element).closest('.art')) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  views.addEventListener('keydown', event => {
    if (!enabled() || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const move = (v: number, less: string, more: string) => {
      const delta = event.key === less ? -0.025 : event.key === more ? 0.025 : 0;
      return Math.min(1, Math.max(0, v + delta));
    };
    state.x = move(state.x, 'ArrowLeft', 'ArrowRight');
    state.y = move(state.y, 'ArrowUp', 'ArrowDown');
    update();
  });
  const observer = new ResizeObserver(update);
  return {
    enabled,
    update,
    position: () => [state.x.toFixed(4), state.y.toFixed(4)].join(','),
    restore(point: string | null) {
      const xy = point?.split(',').map(Number);
      if (!button.hidden && xy?.length === 2 && xy.every(n => n >= 0 && n <= 1)) {
        [state.x, state.y] = xy;
        set(true);
      } else {
        set(false);
        state.x = state.y = 0.5;
      }
    },
    reset(available: boolean) {
      clear();
      observer.disconnect();
      button.hidden = !available;
      views.tabIndex = available ? 0 : -1;
      for (const art of views.querySelectorAll('.art')) observer.observe(art);
      if (!available) set(false);
    },
  };
}
