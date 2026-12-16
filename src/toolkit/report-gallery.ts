import type { reviewDirectory } from './review-directory.ts';
import { reportMark } from './report-styles.ts';
import { appearances, glyph, sprite, tool } from './review-icons.ts';
import { pngButtons, type ReviewControls, type ZoomView } from './review-controls.ts';
import { taskStyles } from './task-styles.ts';

// The summary and zoom dialog keep their own document layout.
export const galleryStyles = `
@scope (:root:has(#gallery:not([hidden]))) to (#overview, #frame-zoom) {
  ${taskStyles.replaceAll(':root', ':scope')}
  #gallery{display:flex;flex-direction:column;height:100dvh}
  #gallery main{gap:0;padding:0}
  .segment:before{display:none}
  .segment button[aria-pressed=true]{background:var(--primary);box-shadow:var(--shadow-lift)}
  #gallery .plane{pointer-events:none}
  #gallery .desk{min-height:196px}
  #gallery #actions:empty{display:none}
  #gallery .thumb .plane{position:absolute}
  #views figcaption{margin:0;justify-content:flex-start}
  #views .overlay figcaption{justify-content:space-between}
  #views .overlay .plane{position:absolute;inset:0}
  #views .overlay .plane:first-child{z-index:1;clip-path:inset(0 calc(100% - var(--split)) 0 0)}
  #show-overview{font-size:13px;display:flex;align-items:center;gap:6px;padding:6px 9px;color:var(--muted);border-radius:9px}
  #show-overview:hover{background:var(--touch)}
  #show-overview.attention{color:var(--coral)}
  @media(max-width:720px){#show-overview span{display:none}}
}
`;

export function reportGallery() {
  return `<div id="gallery" lang="zh-CN" hidden>
    <svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs>${sprite()}</defs></svg>
    <header class="bar">
      <div class="brand">${reportMark}<b>ADG</b>${tool('directory', 'PanelLeft', '评审目录', '显示或隐藏目录 (B)', 'aria-controls="outline"')}</div>
      <div class="item-title"><h1 id="subject" aria-live="polite"></h1><span id="media-info"></span></div>
      <a id="show-overview" href="#overview" title="报告总览" aria-label="报告总览">${glyph('List')}<span>报告总览</span></a>
      <div id="png-tools"></div>
      ${tool('enlarge', 'ZoomIn', '放大预览')}
      ${tool('studio', 'Maximize2', '专注模式', '专注模式 (F)')}
      ${tool('settings', 'Settings2', '查看设置', '查看设置', 'popovertarget="preferences"')}
      <button id="copy-link" class="pill" aria-label="复制链接">${glyph('Link2')}<span>复制链接</span></button>
    </header>
    <section id="preferences" popover aria-label="查看设置"><h3>评审外观</h3>${appearances()}</section>
    <div class="workspace">
      <aside id="rail"><nav id="outline" aria-label="评审目录"><div class="rail-head"><b>评审目录</b>${tool('hide-rail', 'X', '关闭目录')}</div><div id="entries"></div></nav></aside>
      <main><div class="item-head"><p id="note"></p><p id="gap"></p></div>
        <div class="desk"><div id="views"></div></div>
        <div class="tools"><div class="dock"><div id="modes" class="segment" role="group" aria-label="查看版本"></div><div id="actions" class="secondary" role="group" aria-label="对照方式"></div></div></div>
      </main>
    </div>
    <nav id="strip" aria-label="评审目录" hidden></nav><dialog id="drawer" aria-label="评审目录"></dialog>
    <template id="exports">${pngButtons(true)}</template>
    <template id="slider"><span class="split-handle">${glyph('ChevronsLeftRight')}</span><input class="wipe" type="range" aria-label="滑动对照" value="50"></template>
  </div>`;
}

// Serialized into both scene and Git reports. Use their native planes and exporters.
export function browseReport(
  controls: ReviewControls,
  rail: typeof reviewDirectory,
  cards: HTMLElement[],
  getView: (card: HTMLElement) => ZoomView,
  prepareZoom?: (card: HTMLElement) => void,
) {
  if (!cards.length) return;
  const el = (id: string) => document.getElementById(id)!;
  const root = document.documentElement,
    gallery = el('gallery'),
    overview = el('overview'),
    entries = el('entries'),
    views = el('views');
  const phone = matchMedia('(max-width:720px)');
  const labels: Record<string, string> = {
    before: '改动前',
    after: '改动后',
    difference: '像素差异',
    compare: '对照',
    split: '滑动',
  };
  const open = document.createElement('a');
  open.className = 'review-choice';
  open.textContent = '逐项评审';
  overview.querySelector('.masthead-inner')!.append(open);
  if (overview.querySelector('.failures,.preview-limit,[data-complete=false]')) {
    el('show-overview').classList.add('attention');
    el('gap').textContent = '此报告有未展示的内容，请查看报告总览。';
  }
  let index = 0,
    mode = 'compare',
    split = 50;
  const title = (card: HTMLElement) =>
    (
      (card.querySelector('.origin strong, [data-scene-title] a') ?? card.querySelector('[data-scene-title]'))
        ?.textContent ?? ''
    ).trim();
  const href = (i: number) => '#frame-' + (i + 1);
  function scale(container: HTMLElement, size: { width: number; height: number }, ratio: number) {
    container.style.setProperty('--preview-scale', String(ratio));
    container.style.setProperty('--plane-width', size.width * ratio + 'px');
    container.style.setProperty('--plane-height', size.height * ratio + 'px');
  }
  const thumbnails = new ResizeObserver(rows => {
    for (const { target, contentRect: box } of rows) {
      const thumb = target as HTMLElement;
      if (!box.width || !box.height) continue;
      const view = getView(cards[Number(thumb.dataset.index)]);
      const side = view.sides.includes('after') ? 'after' : view.sides[0];
      if (!side) continue;
      const size = view.size(side);
      scale(thumb, size, Math.min(box.width / size.width, box.height / size.height));
      if (!thumb.childElementCount) thumb.append(view.plane(side));
    }
  });
  const near = new IntersectionObserver(rows => {
    for (const row of rows)
      if (row.isIntersecting) thumbnails.observe(row.target);
      else {
        thumbnails.unobserve(row.target);
        row.target.replaceChildren();
      }
  });
  const links = cards.map((card, i) => {
    const link = document.createElement('a');
    link.href = href(i);
    link.innerHTML =
      '<span class="ordinal"></span><span class="thumb" inert></span><span class="entry"><strong></strong></span>';
    link.firstElementChild!.textContent = String(i + 1);
    link.querySelector('strong')!.textContent = link.title = title(card);
    const thumb = link.querySelector<HTMLElement>('.thumb')!;
    thumb.dataset.index = String(i);
    near.observe(thumb);
    link.onclick = () => drawer.close();
    entries.append(link);
    return link;
  });
  const { drawer, panel } = rail(links, () => index);
  const fit = new ResizeObserver(() => resize());
  let resize = () => {};
  const template = (id: string) => (el(id) as HTMLTemplateElement).content.cloneNode(true);

  function render() {
    if (gallery.hidden) return;
    const card = cards[index],
      view = getView(card);
    const sides = view.sides.filter(s => s !== 'difference');
    const pair = sides.length === 2;
    const sizes = sides.map(side => view.size(side));
    const aligned = pair && sizes[0].width === sizes[1].width && sizes[0].height === sizes[1].height;

    if (!view.sides.includes(mode) && !(mode === 'split' && aligned)) mode = pair ? 'compare' : sides[0];
    const compared = pair && !sides.includes(mode);
    const selected = mode === 'compare' || mode === 'split' ? sides : mode ? [mode] : [];
    el('subject').textContent = title(card);
    el('media-info').textContent = [
      ...new Set(
        selected.map(side => {
          const size = view.size(side);
          return size.width + ' × ' + size.height;
        }),
      ),
    ].join(' / ');
    el('note').textContent = card.querySelector('.card-note')?.textContent?.trim() ?? '';
    views.replaceChildren();
    fit.disconnect();
    for (const id of ['actions', 'modes', 'png-tools']) el(id).replaceChildren();
    gallery.querySelector<HTMLElement>('.tools')!.hidden = !pair;
    el('enlarge').hidden = !selected.length;
    if (!selected.length) {
      el('note').textContent = '当前外观没有可用画面，请在报告总览中查看详情。';
      return;
    }
    function choice(id: string, value: string, text: string, active: boolean) {
      const b = document.createElement('button');
      b.textContent = text;
      b.dataset.mode = value;
      b.setAttribute('aria-pressed', String(active));
      b.onclick = () => {
        mode = value;
        render();
        reflect();
        el(id)
          .querySelector<HTMLElement>('[data-mode="' + value + '"]')
          ?.focus({ preventScroll: true });
      };
      el(id).append(b);
    }
    if (pair) {
      for (const side of sides) choice('modes', side, labels[side], mode === side);
      choice('modes', 'compare', compared ? '改动前后' : '对照', compared);
      if (compared && (aligned || view.sides.includes('difference'))) {
        choice('actions', 'compare', phone.matches ? '上下' : '并排', mode === 'compare');
        if (aligned) choice('actions', 'split', '滑动', mode === 'split');
        if (view.sides.includes('difference'))
          choice('actions', 'difference', labels.difference, mode === 'difference');
      }
    }
    const zoom = (target: HTMLElement, side: string) => {
      prepareZoom?.(card);
      controls.openZoom(view, target, { mode: side });
    };
    el('enlarge').onclick = () => zoom(el('enlarge'), mode === 'split' ? 'compare' : mode);
    const overlay = mode === 'split';
    views.dataset.count = String(overlay ? 1 : selected.length);
    const frames = (overlay ? [selected[0]] : selected).map(side => {
      const figure = document.createElement('figure');
      figure.innerHTML =
        '<div class="frame"><figcaption><span class="side"></span></figcaption><div class="art"></div></div>';
      const caption = figure.querySelector('figcaption')!,
        art = figure.querySelector<HTMLElement>('.art')!;
      caption.firstElementChild!.textContent = labels[side];
      caption.hidden = !pair;
      art.append(view.plane(side));
      if (overlay) {
        art.classList.add('overlay');
        const right = document.createElement('span');
        right.textContent = labels.after;
        caption.append(right);
        art.append(view.plane('after'), template('slider'));
        const range = art.querySelector('input')!;
        range.value = String(split);
        range.onchange = reflect;
        range.oninput = () => {
          split = range.valueAsNumber;
          art.style.setProperty('--split', split + '%');
        };
        art.style.setProperty('--split', split + '%');
      } else {
        const trigger = document.createElement('button');
        trigger.className = 'open-image';
        trigger.setAttribute('aria-label', '放大预览 · ' + labels[side]);
        trigger.onclick = () => zoom(trigger, side);
        art.append(trigger);
        const host = selected.length === 1 ? el('png-tools') : caption;
        host.append(template('exports'));
        for (const button of host.querySelectorAll<HTMLButtonElement>('[data-png]'))
          button.onclick = () => controls.exportPng(button, () => view.png(side, art), view.filename(side));
        const note = view.note?.(side);
        if (note instanceof HTMLElement && !note.hidden) {
          note.textContent = note.textContent?.includes('Dark') ? '深色差异图' : '浅色差异图';
          caption.append(note);
        }
      }
      views.append(figure);
      fit.observe(figure);
      return { figure, art, size: view.size(side) };
    });
    resize = () => {
      const ratio = Math.min(
        2,
        ...frames.map(({ figure, size }) =>
          Math.min(figure.clientWidth / size.width, Math.max(1, figure.clientHeight - (pair ? 38 : 0)) / size.height),
        ),
      );
      for (const { art, size } of frames) {
        scale(art, size, ratio);
        art.parentElement!.style.width = Math.max(pair ? 158 : 0, size.width * ratio) + 'px';
        art.style.marginInline = 'auto';
        art.style.width = size.width * ratio + 'px';
        art.style.height = size.height * ratio + 'px';
      }
    };
    resize();
  }
  phone.onchange = render;
  const choices = overview.querySelectorAll<HTMLButtonElement>('[data-theme-choice]');
  el('settings').hidden = choices.length < 2;
  const menu = el('preferences');
  menu.querySelector<HTMLElement>('.appearances')!.style.gridTemplateColumns = 'repeat(' + choices.length + ',1fr)';
  const looks = menu.querySelectorAll<HTMLButtonElement>('[data-appearance]');
  for (const b of looks) {
    const choice = Array.from(choices).find(it => it.dataset.themeChoice === b.dataset.appearance);
    b.hidden = !choice;
    b.onclick = () => {
      choice?.click();
      menu.hidePopover();
    };
  }
  menu.ontoggle = () => {
    el('settings').setAttribute('aria-expanded', String(menu.matches(':popover-open')));
    for (const b of looks)
      b.setAttribute(
        'aria-pressed',
        String(b.dataset.appearance === (root.dataset.themePreference ?? root.dataset.theme)),
      );
  };
  new MutationObserver(() => {
    for (const thumb of entries.querySelectorAll('.thumb')) {
      thumb.replaceChildren();
      thumbnails.unobserve(thumb);
      near.unobserve(thumb);
      near.observe(thumb);
    }
    render();
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  el('copy-link').onclick = async () => {
    const url = new URL(location.href);
    url.hash = position();
    url.search = '';
    url.username = '';
    url.password = '';
    try {
      await navigator.clipboard.writeText(url.href);
      el('copy-link').querySelector('span')!.textContent = '已复制';
      setTimeout(() => (el('copy-link').querySelector('span')!.textContent = '复制链接'), 1500);
    } catch {
      window.prompt('复制链接', url.href);
    }
  };
  function position() {
    const q = new URLSearchParams();
    if (mode && mode !== 'compare') q.set('view', mode);
    if (mode === 'split') q.set('split', String(split));
    return href(index) + (q.size ? '?' + q : '');
  }
  function reflect() {
    open.href = position();
    history.replaceState(null, '', open.hash);
  }
  function route() {
    const [id, params] = location.hash.split('?');
    const match = id.match(/^#frame-(\d+)$/);
    if (match) index = Number(match[1]) - 1;
    if (!cards[index]) index = 0;
    gallery.hidden = !!location.hash && !match;
    overview.hidden = !gallery.hidden;

    if (gallery.hidden) {
      if (root.classList.contains('studio')) el('studio').click();
      document.querySelector(':target')?.scrollIntoView();
      return;
    }
    const query = new URLSearchParams(params);
    mode = query.get('view') ?? 'compare';
    split = Math.max(0, Math.min(100, Number(query.get('split') ?? 50) || 0));
    links.forEach((link, i) => {
      if (i === index) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    panel();
    links[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    render();
    open.href = position();
  }
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', event => {
    if (
      gallery.hidden ||
      drawer.open ||
      controls.zoom.open ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target instanceof HTMLInputElement ||
      el('preferences').matches(':popover-open')
    )
      return;
    const delta = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (delta && cards[index + delta]) {
      event.preventDefault();
      location.hash = href(index + delta);
    }
    if (event.key === 'b') el('directory').click();
    if (event.key === 'f' || (event.key === 'Escape' && root.classList.contains('studio'))) el('studio').click();
  });
  route();
}
