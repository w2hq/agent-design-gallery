import type { ReviewControls } from './review-controls.ts';
import type { Task, TaskItem, Role, recordedMarkers, standaloneUrl } from './task-contract.ts';
import type { taskStage, StageState } from './task-stage.ts';
import type { taskPlayback, PlaybackState } from './task-playback.ts';
import type { prototypeExport } from './prototype-export.ts';
import type { taskOptions } from './task-options.ts';
import type { taskLoupe } from './task-loupe.ts';
import type { taskImage } from './task-image.ts';

export function mountTask(
  controls: ReviewControls,
  makeStage: typeof taskStage,
  playback: typeof taskPlayback,
  options: typeof taskOptions,
  magnifier: typeof taskLoupe,
  snapshot: typeof taskImage,
  timeline: typeof recordedMarkers,
  standalone: typeof standaloneUrl,
  exporter: typeof prototypeExport,
) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const btn = (id: string) => el<HTMLButtonElement>(id);
  const modal = (id: string) => el<HTMLDialogElement>(id);
  const glyph = (name: string) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('glyph');
    svg.setAttribute('aria-hidden', 'true');
    const icon = document.createElementNS(svg.namespaceURI, 'use');
    icon.setAttribute('href', '#i-' + name);
    svg.append(icon);
    return svg;
  };
  const button = (label: string, name: string, action: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    if (name) b.append(glyph(name));
    const text = document.createElement('span');
    text.textContent = label;
    b.append(text);
    b.onclick = action;
    return b;
  };
  const { items, reference } = JSON.parse(el('adg-task-v1').textContent!) as Task;
  const links = [...document.querySelectorAll<HTMLAnchorElement>('#entries a')];
  const labels: Record<string, string> = {
    before: '改动前',
    approved: '已选设计',
    proposal: '设计方案',
    implemented: '实际实现',
    difference: '像素差异',
    compare: '并排',
    split: '滑动对照',
  };
  const narrow = matchMedia('(max-width: 880px)');
  const root = document.documentElement,
    drawer = modal('drawer');
  let live: Role | undefined;
  const state: StageState = { mode: '', film: false, crop: false, split: 50 };
  const clock: PlaybackState = { time: 0, rate: 1, playing: false };
  let stage: ReturnType<typeof makeStage> | undefined;
  let player: ReturnType<typeof playback> | undefined;
  let index = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function feedback(text: string) {
    clearTimeout(timer);
    el('feedback').hidden = false;
    el('feedback').textContent = text;
    timer = setTimeout(() => {
      el('feedback').hidden = true;
    }, 3000);
  }
  const preview = options(standalone, controls, exporter);
  if (items.length === 1 && !narrow.matches) root.classList.add('collapsed');
  btn('scale')?.addEventListener('click', () => stage?.fit());
  const loupe = magnifier();
  matchMedia('(prefers-reduced-motion:reduce)').addEventListener('change', change => {
    if (change.matches)
      for (const motion of document.getAnimations())
        if (motion instanceof CSSTransition || motion instanceof CSSAnimation) motion.cancel();
  });
  btn('close-guide').onclick = () => modal('guide').close();
  btn('keys').onclick = () => {
    el('preferences').hidePopover();
    modal('guide').showModal();
  };
  function indicator(track: HTMLElement) {
    const active = track.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!active || !active.offsetWidth) return;
    track.style.setProperty('--left', active.offsetLeft + 'px');
    track.style.setProperty('--width', active.offsetWidth + 'px');
  }
  const resize = new ResizeObserver(entries => entries.forEach(entry => indicator(entry.target as HTMLElement)));

  resize.observe(el('format'));
  resize.observe(el('modes'));
  function panel() {
    if (!narrow.matches && drawer.open) drawer.close();
    if (el('outline').parentElement !== (narrow.matches ? drawer : el('rail')))
      (narrow.matches ? drawer : el('rail')).append(el('outline'));
    btn('directory').setAttribute(
      'aria-expanded',
      String(narrow.matches ? drawer.open : !root.classList.contains('collapsed')),
    );
    const collapsed = narrow.matches ? !drawer.open : root.classList.contains('collapsed');
    el('rail').inert = !narrow.matches && collapsed;
    const strip = el('strip');
    strip.hidden = !collapsed || items.length < 2;
    const entries = el('entries');
    const parent = strip.hidden ? el('outline') : strip;
    if (entries.parentElement !== parent) {
      parent.insertBefore(entries, parent.querySelector('.rail-foot'));
      links[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  function directory() {
    if (root.classList.contains('studio')) studio();
    if (narrow.matches) {
      if (drawer.open) drawer.close();
      else {
        drawer.showModal();
        panel();
        links[index].focus();
      }
    } else {
      root.classList.add('moving-rail');
      root.classList.toggle('collapsed');
    }
    panel();
  }
  narrow.addEventListener('change', panel);
  el('rail').ontransitionend = event => {
    if (event.target === el('rail')) root.classList.remove('moving-rail');
  };
  drawer.onclose = panel;
  drawer.onclick = e => {
    if (e.target === drawer) drawer.close();
  };
  btn('directory').onclick = directory;
  btn('hide-rail').onclick = () => drawer.close();
  function studio() {
    const on = root.classList.toggle('studio');
    btn('studio').setAttribute('aria-pressed', String(on));
    const label = on ? '退出专注模式' : '专注模式';
    btn('studio').setAttribute('aria-label', label);
    btn('studio').title = label + ' (F)';
    btn('studio').replaceChildren(glyph(on ? 'Minimize2' : 'Maximize2'));
  }
  btn('studio').onclick = studio;
  const mediaIcon: Record<string, string> = {
    compare: 'Columns2',
    split: 'SquareSplitHorizontal',
    difference: 'Blend',
  };
  function roles(item: TaskItem) {
    return (['proposal', 'implemented', 'approved', 'before'] as Role[]).filter(role => item.sides[role]?.prototype);
  }
  function destination(item: TaskItem) {
    const available = roles(item);
    const role = live && (available.includes(live) ? live : available[0]);
    return '#' + item.id + (role ? '?try=' + role : '');
  }
  function selectPrototype(role: Role | undefined) {
    if (live === role) return;
    live = role;
    render();
    reflect();
  }
  function render() {
    const item = items[index];
    const headings: Record<string, string> = { ...labels, ...item.labels };
    stage?.close();
    player?.close();
    if (!state.film) clock.playing = false;
    const media = Object.values(item.sides);
    const videos = media.some(m => m.video);
    const pictures = media.some(m => m.image);
    stage = undefined;
    player = undefined;
    for (const [i, link] of links.entries()) link.setAttribute('href', destination(items[i]));
    const replay = media.some(m => m.image && m.video);
    const format = el('format');
    btn('still').hidden = !pictures;
    btn('movie').hidden = !videos || (!replay && pictures);
    format.hidden = format.hasAttribute('data-live-only') || format.querySelectorAll('button:not([hidden])').length < 2;
    btn('movie').setAttribute('aria-pressed', String(!live && state.film));
    btn('still').setAttribute('aria-pressed', String(!live && !state.film));
    for (const b of format.querySelectorAll<HTMLButtonElement>('[data-demo]'))
      b.setAttribute('aria-pressed', String(b.dataset.demo === live));
    indicator(format);
    el('png-tools').replaceChildren();
    el('prototype-tools').hidden = !live;
    el('feedback').hidden = true;
    el('empty').hidden = !!media.length;
    el('views').hidden = !!live || !media.length;
    el('actions').replaceChildren();
    preview(item, live, live ? item.title + ' · ' + headings[live] : '');
    if (live) {
      el('views').replaceChildren();
      el('player').hidden = el('modes').hidden = btn('copy-view').hidden = true;
      el('media-info').textContent = item.sides[live]?.capture?.viewport.replace('x', ' × ') ?? '';
      clock.playing = false;
      loupe.reset(false);
      return;
    }
    const modes = el('modes');
    const sides = Object.keys(item.sides);
    const compare = sides.length > 1;
    const aligned = !state.crop || Array.isArray(item.focus);
    const wipe =
      aligned &&
      !state.film &&
      sides.slice(-2).every(role => item.sides[role as keyof TaskItem['sides']]?.image) &&
      !item.attention?.includes('size-mismatch');
    const names = compare
      ? [
          'compare',
          ...(wipe ? ['split'] : []),
          ...sides,
          ...(item.difference && aligned && !state.film ? ['difference'] : []),
        ]
      : sides;
    if (!names.includes(state.mode)) state.mode = names[0] ?? '';
    const identity = JSON.stringify([names, item.labels]);
    if (modes.dataset.names !== identity) {
      modes.dataset.names = identity;
      modes.replaceChildren();
      if (compare)
        for (const role of names) {
          const b = button(headings[role], mediaIcon[role], () => {
            if (state.mode !== role) {
              state.mode = role;
              render();
            }
          });
          b.dataset.mode = role;
          modes.append(b);
        }
    }
    modes.hidden = !compare;
    for (const b of modes.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(state.mode === b.dataset.mode));
    indicator(modes);
    if (item.focus && (pictures || videos)) {
      const b = button(state.crop ? '查看全图' : '聚焦细节', state.crop ? 'Scan' : 'Focus', () => {
        state.crop = !state.crop;
        render();
        el('actions').querySelector('button')?.focus({ preventScroll: true });
      });
      b.setAttribute('aria-pressed', String(state.crop));
      el('actions').append(b);
    }
    const next = makeStage(item, state, controls, headings, glyph, selectPrototype, feedback);
    stage = next;
    btn('copy-view').hidden =
      !el('views').querySelector('.layer :is(img,video)') || !!el('views').querySelector('.prototype-only');
    loupe.reset(state.mode !== 'split' && !!el('views').querySelector('img,video'));
    const markers =
      item.markers ??
      timeline(
        item,
        next.videos.map(v => v.dataset.role!),
      ).points;
    player = playback(next.videos, markers, clock, feedback, loupe.update);
    loupe.update();
  }
  function setFilm(on: boolean) {
    if (!live && on === state.film) return;
    live = undefined;
    state.film = on;
    render();
  }
  btn('movie').onclick = () => setFilm(true);
  btn('still').onclick = () => setFilm(false);
  const show = () => {
    const [id, params] = location.hash.slice(1).split('?');
    const query = new URLSearchParams(params);
    const start = !id && root.hasAttribute('data-start-prototype');
    index = Math.max(
      0,
      items.findIndex(item => (start ? roles(item).length > 0 : item.id === id)),
    );
    const row = items[index];
    const headings: Record<string, string> = { ...labels, ...row.labels };
    document.querySelectorAll<HTMLElement>('.export-status').forEach(status => {
      status.hidden = true;
    });
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
    player?.close();
    player = undefined;
    links.forEach((a, i) => (i === index ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')));
    links[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el('subject').textContent = row.title;
    if (reference && root.hasAttribute('data-linked-source')) {
      const url = cleanUrl();
      const route = url.searchParams.get('review') ?? url.pathname;
      const source = row.selectedFrom ?? items.find(entry => entry.selectedFrom)?.selectedFrom;
      if (source && /^\/(?:p\/[\w-]+\/review|local-review\/[a-f0-9]{20})\/task-[a-f0-9]{64}\.html$/.test(route)) {
        const target = route.replace(/task-[a-f0-9]{64}\.html$/, 'task-' + reference + '.html');
        if (url.searchParams.has('review')) url.searchParams.set('review', target);
        else url.pathname = target;
        url.hash = source;
        for (const link of document.querySelectorAll<HTMLAnchorElement>('a.original')) {
          link.href = url.href;
          link.title = '查看选稿 · ' + source;
          link.hidden = false;
        }
      }
    }
    el('note').textContent = row.note ?? '';
    const messages: Record<string, string | undefined> = {
      gap: row.gap,
      issue: row.issue,
      'missing-implementation': '还没有对应的实现。',
      'missing-recording': '实现缺少动效录屏。',
      'missing-image': '实现缺少对应截图。',
      'size-mismatch': '截图尺寸不同，已跳过滑动和像素对照。',
      'environment-mismatch': '两侧的语言或主题不一致。',
      'actions-mismatch': '两侧执行的操作不同，请核对比较条件。',
      'timing-mismatch': '录屏中的操作时间相差超过两帧。请分别查看动作标记，再比较响应速度。',
    };
    const warning = (row.attention ?? [])
      .map(item => messages[item])
      .filter(Boolean)
      .join(' ');
    el('format')
      .querySelectorAll('[data-demo]')
      .forEach(b => b.remove());
    const media = Object.values(row.sides);
    el('gap').textContent = media.length ? warning : '';
    el('empty').querySelector('p')!.textContent = media.length ? '' : warning;
    const demos = roles(row);
    const requested = query.get('try');
    const simple = demos.length === 1 && media.length === 1 && !media[0].video && !row.focus;
    const primary = simple && (root.hasAttribute('data-start-prototype') || !media[0].image);
    live = demos.find(role => role === requested) ?? (start || primary ? demos[0] : undefined);
    el('format').toggleAttribute('data-live-only', primary);
    for (const role of demos) {
      const b = button(demos.length > 1 ? headings[role] + ' · 原型' : '交互原型', 'MousePointer2', () =>
        selectPrototype(role),
      );
      b.dataset.demo = role;
      el('format').append(b);
    }
    state.crop = !!row.focus && query.get('full') !== '1';
    state.split = Math.max(0, Math.min(100, Number(query.get('split') ?? 50) || 0));
    state.film =
      media.some(m => m.video) &&
      (!media.some(m => m.image) ||
        (query.has('time') && query.get('media') !== 'still') ||
        query.get('media') === 'video');
    state.mode = query.get('view') ?? '';
    clock.rate = query.get('rate') === '0.5' ? 0.5 : 1;
    clock.time = Math.max(0, Number(query.get('time')) || 0);
    clock.playing = false;
    render();
    loupe.restore(query.get('lens'));
    if (start) reflect();
    document.querySelector('main')!.scrollTop = 0;
  };
  const step = (d: number) => {
    if (items[index + d]) location.hash = destination(items[index + d]);
  };
  if (el('pending'))
    btn('pending').onclick = () => {
      for (let i = 1; i <= items.length; i++) {
        const at = (index + i) % items.length;
        if (items[at].attention?.length) {
          if (at === index && drawer.open) drawer.close();
          else location.hash = destination(items[at]);
          break;
        }
      }
    };
  const previews = new IntersectionObserver(
    entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        previews.unobserve(target);
        const link = target as HTMLAnchorElement;
        const row = items[Number(link.dataset.index)];
        const sides = [row.sides.implemented, row.sides.proposal, row.sides.approved, row.sides.before];
        const media = sides.find(side => side?.image) ?? sides.find(side => side?.video);
        const thumb = link.querySelector<HTMLElement>('.thumb')!;
        if (row.thumbnail || media?.image) {
          const image = new Image();
          image.alt = '';
          image.decoding = 'async';
          image.src = row.thumbnail ?? media!.image!;
          thumb.replaceChildren(image);
        } else if (media?.video) {
          const video = document.createElement('video');
          video.muted = true;
          video.playsInline = true;
          video.preload = 'metadata';
          video.src = media.video;
          thumb.classList.add('clip');
          thumb.prepend(video);
        }
      }
    },
    { rootMargin: '100px' },
  );
  links.forEach(link => {
    link.onclick = () => {
      if (drawer.open) drawer.close();
    };
    previews.observe(link);
  });
  btn('copy-view').onclick = event => {
    const b = btn('copy-view');
    player?.pause();
    b.dataset.png = event.altKey || !navigator.clipboard?.write ? 'download' : 'copy';
    controls.exportPng(b, () => snapshot(el('views'), state.split), items[index].id + '-review.png');
  };
  function cleanUrl() {
    const url = new URL(location.href);
    // A link can carry a Hub access key. Only preserve the keyless report route.
    const review = url.searchParams.get('review') ?? (url.searchParams.has('key') ? url.pathname : null);
    url.search = '';
    url.username = '';
    url.password = '';
    if (review && /^\/p\/[\w-]+\/review\/task-[0-9a-f]{64}\.html$/.test(review)) {
      url.pathname = '/';
      url.searchParams.set('review', review);
    }
    return url;
  }
  function position() {
    if (live) return destination(items[index]);
    const q = new URLSearchParams();
    if (state.mode && state.mode !== 'compare' && Object.keys(items[index].sides).length > 1) q.set('view', state.mode);
    if (state.mode === 'split') q.set('split', String(state.split));
    if (loupe.enabled()) q.set('lens', loupe.position());
    if (items[index].focus && !state.crop) q.set('full', '1');
    if (stage?.videos.length) {
      if (!state.film) q.set('media', 'still');
      q.set('time', (player?.now() ?? clock.time).toFixed(3));
      if (clock.rate !== 1) q.set('rate', String(clock.rate));
    } else if (state.film) q.set('media', 'video');
    return '#' + items[index].id + (q.size ? '?' + q : '');
  }
  // Keep annotations and reloads on the same evidence without adding a history entry per adjustment.
  function reflect() {
    if (location.hash && location.hash.slice(1).split('?')[0] !== items[index].id) return;
    const hash = position();
    if (hash !== location.hash) history.replaceState(null, '', hash);
  }
  for (const id of ['modes', 'actions', 'format', 'player', 'loupe', 'views'])
    el(id).addEventListener('click', reflect);
  for (const id of ['views', 'player']) el(id).addEventListener('change', reflect);
  el('views').addEventListener('pointerup', () => {
    if (loupe.enabled()) reflect();
  });
  el('views').addEventListener('keyup', e => {
    if (loupe.enabled() && e.key.startsWith('Arrow')) reflect();
  });
  btn('copy-link').onclick = async () => {
    const url = cleanUrl();
    url.hash = position();
    try {
      await navigator.clipboard.writeText(url.href);
      feedback('已复制当前画面链接');
    } catch {
      feedback('无法写入剪贴板，可在地址栏复制当前链接。');
      history.replaceState(null, '', url.href);
    }
  };
  window.addEventListener('keydown', e => {
    if (
      e.defaultPrevented ||
      document.querySelector('dialog[open],:popover-open') ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.target instanceof HTMLInputElement
    )
      return;
    const key = e.key.toLowerCase();
    if (key === 'arrowleft' || key === 'arrowright') step(key === 'arrowleft' ? -1 : 1);
    else if ((key === 'z' || (key === 'escape' && loupe.enabled())) && !btn('loupe').hidden) btn('loupe').click();
    else if (key === 'b') directory();
    else if (key === 'f' || (key === 'escape' && root.classList.contains('studio'))) studio();
    else if (
      key === 'escape' &&
      live &&
      !el('format').hidden &&
      Object.values(items[index].sides).some(side => side.image || side.video)
    )
      selectPrototype(undefined);
    else if (key === '?') modal('guide').showModal();
    else if (!el('player').hidden && (key === ',' || key === '.')) player?.step(key === ',' ? -1 : 1);
    else if (
      key === ' ' &&
      !el('player').hidden &&
      (!(e.target instanceof HTMLButtonElement) || el('player').contains(e.target))
    ) {
      if (!e.repeat) player?.toggle();
    } else return;
    e.preventDefault();
  });
  window.addEventListener('hashchange', show);
  panel();
  show();
}
