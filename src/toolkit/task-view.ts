import type { shareView } from './task-share-view.ts';
import type { reviewDirectory } from './review-directory.ts';
import type { taskNavigation } from './task-navigation.ts';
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
  navigation: typeof taskNavigation,
  rail: typeof reviewDirectory,
  sharing?: typeof shareView,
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
    approved: '设计稿',
    proposal: '设计稿',
    implemented: '实际实现',
    difference: '像素差异',
    compare: '并排',
    split: '滑动',
  };
  const root = document.documentElement;
  let live: Role | undefined;
  const state: StageState = { mode: '', film: false, crop: false, split: 50, pair: '' };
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

  resize.observe(el('modes'));
  const { drawer, panel, directory, studio } = rail(links, () => index);
  matchMedia('(max-width:720px)').addEventListener('change', () => {
    if (!live && el('actions').childElementCount) render();
  });
  function roles(item: TaskItem) {
    return (['proposal', 'implemented', 'approved', 'before'] as Role[]).filter(role => item.sides[role]?.prototype);
  }
  function destination(item: TaskItem) {
    const available = roles(item);
    const role = live && available.includes(live) ? live : undefined;
    if (role) return '#' + item.id + '?try=' + role;
    const view = live ?? state.mode;
    const keep =
      (live || Object.keys(items[index].sides).length > 1) &&
      Object.hasOwn(item.sides, view) &&
      Object.keys(item.sides).length > 1;
    return '#' + item.id + (keep ? '?view=' + view : '');
  }
  function select(mode: string, role?: Role) {
    const target = items[index].sides[mode as Role];
    state.mode = mode;
    live = role;
    if (target && !role) state.film = !!target.video && (!target.image || state.film);
    if (mode === 'compare' && !Object.values(items[index].sides).some(m => m.image && m.video)) state.film = false;
    render();
    reflect();
    const control = el('modes').querySelector<HTMLElement>('[aria-pressed=true]');
    const group = el('actions').querySelector<HTMLElement>('[aria-pressed=true]');
    (group ?? control)?.focus({ preventScroll: true });
  }
  function selectPrototype(role: Role) {
    select(role, role);
  }
  function render() {
    const item = items[index];
    const headings: Record<string, string> = { ...labels, ...item.labels };
    stage?.close();
    player?.close();
    if (!state.film) clock.playing = false;
    const media = Object.values(item.sides);
    stage = undefined;
    player = undefined;
    for (const [i, link] of links.entries()) link.setAttribute('href', destination(items[i]));
    const visible = navigation(item, state, live, headings, button, select);
    indicator(el('modes'));
    el('focus-tools').replaceChildren();
    el('png-tools').replaceChildren();
    el('prototype-tools').hidden = !live;
    el('feedback').hidden = true;
    el('empty').hidden = !!media.length;
    el('views').hidden = !!live || !media.length;

    preview(item, live, live ? item.title + ' · ' + headings[live] : '');
    if (live) {
      el('views').replaceChildren();
      el('player').hidden = btn('copy-view').hidden = true;
      el('media-info').textContent = item.sides[live]?.capture?.viewport.replace('x', ' × ') ?? '';
      clock.playing = false;
      loupe.reset(false);
      return;
    }
    if (item.focus && media.length) {
      const b = button(state.crop ? '查看全图' : '聚焦细节', state.crop ? 'Scan' : 'Focus', () => {
        state.crop = !state.crop;
        render();
        el('focus-tools').querySelector('button')?.focus({ preventScroll: true });
      });
      b.setAttribute('aria-pressed', String(state.crop));
      b.className = 'tool';
      el('focus-tools').append(b);
    }
    const next = makeStage(item, visible, state, controls, headings, glyph, selectPrototype, feedback);
    stage = next;
    btn('copy-view').hidden =
      (!state.crop && !!el('png-tools').childElementCount) ||
      !el('views').querySelector('.layer :is(img,video)') ||
      !!el('views').querySelector('.prototype-only');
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
    if (live) state.mode = live;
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

    document.querySelectorAll<HTMLElement>('.export-status').forEach(status => {
      status.hidden = true;
    });
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
    player?.close();
    player = undefined;
    links.forEach((a, i) => (i === index ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')));
    links[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el('subject').textContent = row.title;
    el('subject').title = row.title;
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
    const media = Object.values(row.sides);
    el('gap').textContent = media.length ? warning : '';
    el('empty').querySelector('p')!.textContent = media.length ? '' : warning;
    const demos = roles(row);
    const requested = query.get('try');
    const single = media.length === 1 && demos.length === 1;
    const primary =
      single &&
      ((!media[0].image && !media[0].video) ||
        (root.hasAttribute('data-start-prototype') &&
          !query.has('media') &&
          !query.has('view') &&
          !row.focus &&
          !media[0].video));
    live = demos.find(role => role === requested) ?? (start || primary ? demos[0] : undefined);
    state.pair = media.length > 2 && ['before', 'all'].includes(query.get('pair') ?? '') ? query.get('pair')! : '';
    state.crop = !!row.focus && query.get('full') !== '1';
    state.split = Math.max(0, Math.min(100, Number(query.get('split') ?? 50) || 0));
    state.film =
      media.some(m => m.video) &&
      (!media.some(m => m.image) ||
        (query.has('time') && query.get('media') !== 'still') ||
        query.get('media') === 'video');
    state.mode = live ?? query.get('view') ?? '';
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
    if (state.pair && ['compare', 'split'].includes(state.mode)) q.set('pair', state.pair);
    if (Object.values(items[index].sides).length === 1 && roles(items[index]).length && !state.film)
      q.set('media', 'still');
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
  for (const id of ['modes', 'actions', 'focus-tools', 'format', 'player', 'loupe', 'views'])
    el(id).addEventListener('click', reflect);
  for (const id of ['views', 'player']) el(id).addEventListener('change', reflect);
  el('views').addEventListener('pointerup', () => {
    if (loupe.enabled()) reflect();
  });
  el('views').addEventListener('keyup', e => {
    if (loupe.enabled() && e.key.startsWith('Arrow')) reflect();
  });
  const guest = document.getElementById('guest');
  if (sharing) {
    const cover =
      items.find(item => item.thumbnail)?.thumbnail ??
      items.flatMap(item => Object.values(item.sides)).find(side => side.image)?.image;
    if (cover) {
      const image = new Image();
      image.alt = '';
      image.src = cover;
      el('sharing').querySelector('.scope > .glyph')!.replaceWith(image);
    }
    sharing(cleanUrl, position, glyph);
  } else if (guest) {
    const expires = Number(guest.dataset.expires);
    guest.querySelector('time')!.textContent =
      new Date(expires).toLocaleString('zh-CN', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }) + ' 到期';
    const check = async () => {
      try {
        const response = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store', redirect: 'error' });
        if (response.status === 410 || response.status === 404) location.reload();
      } catch {
        // A temporary connection failure does not change the server-side expiry.
      }
    };
    setInterval(check, 30000);
    window.addEventListener('pageshow', e => {
      if (e.persisted) void check();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void check();
    });
    setTimeout(check, Math.max(0, Math.min(expires - Date.now() + 500, 604801000)));
  } else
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
      setFilm(!items[index].sides[live]?.image);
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
