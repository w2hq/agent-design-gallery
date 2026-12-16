export const escape = (value: string | number | boolean | null | undefined) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    char =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char as '&' | '<' | '>' | '"' | "'"],
  );

const icon = (paths: string) =>
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  paths +
  '</svg>';
export const icons = {
  expand: icon('<path d="M8 4H4v4m12-4h4v4m0 8v4h-4m-8 0H4v-4"/>'),
  external: icon('<path d="M7 17 17 7M7 7h10v10"/>'),
  close: icon('<path d="m6 6 12 12M6 18 18 6"/>'),
  monitor: icon('<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8m-4-4v4"/>'),
  sun: icon(
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  ),
  moon: icon('<path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/>'),
  check: icon('<path d="M20 6 9 17l-5-5"/>'),
  copy: icon(
    '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  ),
  download: icon('<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>'),
};

export function themeButton(theme: string, attribute = 'data-card-theme-toggle') {
  const light = theme === 'dark';
  const label = 'Switch to ' + (light ? 'Light' : 'Dark');
  return `<button type="button" class="enlarge" ${attribute} aria-label="${label}" title="${label}">${light ? icons.sun : icons.moon}</button>`;
}

export function pngButtons(zh = false) {
  return `<button type="button" class="enlarge" data-png="copy" aria-label="${zh ? '复制图片' : 'Copy PNG'}" title="${zh ? '复制图片' : 'Copy PNG'}">${icons.copy}</button>
    <button type="button" class="enlarge" data-png="download" aria-label="${zh ? '下载图片' : 'Download PNG'}" title="${zh ? '下载图片' : 'Download PNG'}">${icons.download}</button>`;
}

export function zoomDialog(theme: string, toggle = true, zh = false) {
  return `<dialog id="frame-zoom" aria-labelledby="zoom-title">
    <header class="zoom-header">
      <div id="zoom-title"></div>
      <div class="zoom-actions" role="group" aria-label="${zh ? '画面操作' : 'Frame actions'}">
        ${toggle ? themeButton(theme, 'data-zoom-theme') : ''}
        ${pngButtons(zh)}
        <span class="zoom-divider" aria-hidden="true"></span>
        <button type="button" class="enlarge" data-zoom="close" aria-label="${zh ? '关闭放大预览' : 'Close enlarged frame'}" title="${zh ? '关闭 (Esc)' : 'Close (Esc)'}">${icons.close}</button>
      </div>
    </header>
    <div id="zoom-variants" class="variant-pills" role="toolbar" aria-label="${zh ? '变体' : 'Variants'}" hidden></div>
    <div id="zoom-modes" class="zoom-modes" role="group" aria-label="${zh ? '画面对照' : 'Frame comparison'}" hidden></div>
    <div id="zoom-panes" class="zoom-panes"></div>
    <footer class="zoom-footer">
      <div class="zoom-details">
        <span id="zoom-size"></span>
        <span class="zoom-hint" data-zoom-hint hidden><kbd>←</kbd><kbd>→</kbd></span>
      </div>
      <div class="zoom-navigation" role="group" aria-label="${zh ? '画面导航' : 'Frame navigation'}" data-zoom-navigation hidden>
        <button type="button" data-zoom="prev" aria-label="${zh ? '上一项' : 'Previous frame'}" title="${zh ? '上一项' : 'Previous frame'} (←)">${icon('<path d="m15 6-6 6 6 6"/>')}</button>
        <output id="zoom-position" aria-label="${zh ? '当前位置' : 'Frame position'}"></output>
        <button type="button" data-zoom="next" aria-label="${zh ? '下一项' : 'Next frame'}" title="${zh ? '下一项' : 'Next frame'} (→)">${icon('<path d="m9 6 6 6-6 6"/>')}</button>
      </div>
      <div class="zoom-scale-group" role="group" aria-label="${zh ? '缩放比例' : 'Zoom scale'}">
        <button type="button" data-zoom="out" aria-label="${zh ? '缩小' : 'Zoom out'}" title="${zh ? '缩小' : 'Zoom out'} (−)">${icon('<path d="M5 12h14"/>')}</button>
        <output id="zoom-scale" aria-label="${zh ? '缩放比例' : 'Zoom scale'}"></output>
        <button type="button" data-zoom="in" aria-label="${zh ? '放大' : 'Zoom in'}" title="${zh ? '放大' : 'Zoom in'} (+)">${icon('<path d="M5 12h14M12 5v14"/>')}</button>
        <span class="zoom-divider" aria-hidden="true"></span>
        <span class="review-segmented zoom-presets">
          <button type="button" data-zoom="fit" aria-pressed="true" title="${zh ? '适应窗口' : 'Fit to view'} (0)">${zh ? '适应' : 'Fit'}</button>
          <button type="button" data-zoom="actual" aria-pressed="false" title="${zh ? '原始大小' : 'Actual size'} (1)">100%</button>
        </span>
      </div>
    </footer>
    <p class="export-status" role="status" hidden></p>
  </dialog>`;
}

export const exportStatus = '<p class="export-status" role="status" hidden></p>';

export interface ZoomView {
  title: Node;
  labels?: Record<string, string>;
  theme: string;
  sides: string[];
  size(mode: string): { width: number; height: number };
  plane(side: string): Node;
  png(side: string, pane: Element | null): Blob | Promise<Blob>;
  filename(side: string): string;
  note?(side: string): Node | string | null | undefined;
  variants?: Node[];
  toggle?: (() => void) | null;
  position?: { index: number; total: number };
  navigate?(direction: number): void;
  trigger?: HTMLElement | null;
}
interface ZoomState {
  view: ZoomView;
  scale: number | null;
  shown?: number;
  mode?: string;
  size?: { width: number; height: number };
}
export type ReviewControls = ReturnType<typeof reviewControls>;

export function reviewControls(pngMarkup: string, themeIcons: Record<'light' | 'dark', string>) {
  const zoom = document.getElementById('frame-zoom') as HTMLDialogElement;
  const panes = document.getElementById('zoom-panes')!;
  const modes = document.getElementById('zoom-modes')!;
  const variants = document.getElementById('zoom-variants')!;
  const output = document.getElementById('zoom-scale') as HTMLOutputElement;
  const title = document.getElementById('zoom-title')!;
  const navigation = zoom.querySelector<HTMLElement>('[data-zoom-navigation]')!;
  const position = document.getElementById('zoom-position') as HTMLOutputElement;
  const hint = zoom.querySelector<HTMLElement>('[data-zoom-hint]')!;
  const dimensions = zoom.querySelector<HTMLElement>('#zoom-size')!;
  const fitButton = zoom.querySelector('[data-zoom="fit"]')!;
  const actualButton = zoom.querySelector('[data-zoom="actual"]')!;
  const closeButton = zoom.querySelector<HTMLElement>('[data-zoom="close"]')!;
  const zh = document.documentElement.lang === 'zh-CN';
  const sideNames: Record<string, string> = {
    compare: zh ? '并排' : 'Compare',
    approved: '设计稿',
    proposal: '设计稿',
    implemented: '实际实现',
    before: zh ? '改动前' : 'Before',
    after: zh ? '改动后' : 'After',
    difference: zh ? '像素差异' : 'Difference',
  };
  const opposite = (theme: string) => (theme === 'dark' ? 'light' : 'dark');
  const statusTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  let state: ZoomState | null, returnFocus: HTMLElement | null;

  function updateThemeButton(button: HTMLElement | null, theme: string) {
    if (!button || button.dataset.theme === theme) return;
    const next = opposite(theme);
    const label = 'Switch to ' + (next === 'light' ? 'Light' : 'Dark');
    button.dataset.theme = theme;
    button.innerHTML = themeIcons[next];
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function embeddedPng(uri: string) {
    return new Blob([Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), char => char.charCodeAt(0))], {
      type: 'image/png',
    });
  }

  function exportPng(button: HTMLElement, getBlob: () => Blob | Promise<Blob>, filename: string) {
    const copy = button.dataset.png === 'copy';
    const unavailable = zh ? '无法写入剪贴板，请下载图片。' : 'PNG clipboard is unavailable. Use Download PNG.';
    const failed = zh ? '无法导出这张图片。' : 'Could not export this PNG.';
    const status = (button.closest('dialog') ?? document.body).querySelector<HTMLElement>(':scope > .export-status')!;
    if (button.hasAttribute('aria-busy')) return;
    function feedback(message: string, outcome: 'progress' | 'success' | 'error') {
      if (outcome === 'progress') button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
      status.dataset.outcome = outcome;
      clearTimeout(statusTimers.get(status));
      status.hidden = false;
      status.textContent = message;
      if (outcome === 'progress') return;
      statusTimers.set(
        status,
        setTimeout(() => {
          status.hidden = true;
        }, 3200),
      );
    }
    if (copy && (!navigator.clipboard?.write || !window.ClipboardItem)) {
      feedback(unavailable, 'error');
      return;
    }
    const png = Promise.resolve().then(getBlob);
    if (copy) {
      feedback(zh ? '正在复制…' : 'Copying PNG…', 'progress');
      // Why: Clipboard writes must start during the click, including when image encoding finishes asynchronously.
      void Promise.resolve()
        .then(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]))
        .then(
          () => feedback(zh ? '图片已复制' : 'Copied', 'success'),
          async () => {
            const rendered = await png.then(
              () => true,
              () => false,
            );
            feedback(rendered ? unavailable : failed, 'error');
          },
        );
      return;
    }
    feedback(zh ? '正在生成图片…' : 'Preparing PNG…', 'progress');
    void png.then(
      blob => {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = filename;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        feedback(zh ? '已开始下载' : 'Download started', 'success');
        setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      },
      () => feedback(failed, 'error'),
    );
  }

  function fitZoom() {
    if (!zoom.open || !state) return;
    const stages = [...panes.querySelectorAll<HTMLElement>('.zoom-stage')];
    const { width, height } = state.size!;
    const fit = Math.max(
      0.02,
      Math.min(2, ...stages.flatMap(stage => [(stage.clientWidth - 18) / width, (stage.clientHeight - 18) / height])),
    );
    const previousScale = state.shown;
    const centers = stages.map(
      stage =>
        [
          (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth,
          (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight,
        ] as const,
    );
    state.shown = state.scale ?? fit;
    dimensions.textContent = width + ' × ' + height;
    output.value = Math.round(state.shown! * 100) + '%';
    fitButton.setAttribute('aria-pressed', String(state.scale === null));
    actualButton.setAttribute('aria-pressed', String(state.scale === 1));
    panes.style.setProperty('--preview-scale', String(state.shown));
    panes.style.setProperty('--plane-width', Math.ceil(width * state.shown) + 'px');
    panes.style.setProperty('--plane-height', Math.ceil(height * state.shown) + 'px');
    stages.forEach((stage, index) => {
      const wide = stage.scrollWidth > stage.clientWidth + 1;
      const tall = stage.scrollHeight > stage.clientHeight + 1;
      stage.toggleAttribute('data-scrollable', wide || tall);
      if (previousScale && previousScale !== state!.shown) {
        stage.scrollLeft = wide ? centers[index][0] * stage.scrollWidth - stage.clientWidth / 2 : 0;
        stage.scrollTop = tall ? centers[index][1] * stage.scrollHeight - stage.clientHeight / 2 : 0;
      }
    });
  }

  function showMode(mode: string, scale = state!.scale) {
    state!.shown = undefined;
    state!.mode = mode;
    state!.scale = scale;
    state!.size = state!.view.size(mode);
    for (const button of modes.children)
      button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.mode === mode));
    const sides = mode === 'compare' ? state!.view.sides : [mode];
    panes.style.setProperty('--zoom-panes', String(sides.length));
    panes.replaceChildren(
      ...sides.map(side => {
        const pane = document.createElement('figure');
        pane.dataset.side = side;
        const note = state!.view.note?.(side);
        const multiple = state!.view.sides.length > 1;
        if (multiple || note) {
          const caption = document.createElement('figcaption');
          const label = document.createElement('span');
          label.textContent = state!.view.labels?.[side] ?? sideNames[side];
          caption.append(label);
          if (note) caption.append(note);
          if (multiple) {
            const actions = document.createElement('div');
            actions.className = 'zoom-pane-actions';
            actions.innerHTML = document.querySelector<HTMLTemplateElement>('#png-actions')?.innerHTML ?? pngMarkup;
            caption.append(actions);
          }
          pane.append(caption);
        }
        const stage = document.createElement('div'),
          surface = document.createElement('div');
        stage.className = 'zoom-stage';
        stage.tabIndex = 0;
        stage.setAttribute('role', 'region');
        stage.setAttribute('aria-label', (state!.view.labels?.[side] ?? sideNames[side]) + (zh ? '预览' : ' preview'));
        surface.className = 'zoom-surface';
        surface.append(state!.view.plane(side));
        stage.append(surface);
        pane.append(stage);
        return pane;
      }),
    );
    fitZoom();
  }

  function openZoom(
    view: ZoomView,
    control: HTMLElement | null,
    { mode = control?.dataset.enlarge, scale = null }: { mode?: string; scale?: number | null } = {},
  ) {
    const alreadyOpen = zoom.open;
    if (!alreadyOpen) returnFocus = control;
    const { sides } = view;
    const allowed = sides.length > 1 ? ['compare', ...sides] : sides;
    if (!allowed.length) return;
    const focused = document.activeElement;
    const hadFocus = zoom.contains(focused);
    const variantFocused = variants.contains(focused);
    const stageSide = focused?.closest<HTMLElement>('.zoom-stage')?.parentElement?.dataset.side;
    state = { view, scale };
    navigation.hidden = hint.hidden = !view.navigate;
    position.value = view.position ? `${view.position.index + 1} / ${view.position.total}` : '';
    const heading = view.title.cloneNode(true);
    if (heading instanceof Element) heading.removeAttribute('id');
    title.replaceChildren(heading);
    variants.replaceChildren(...(view.variants ?? []));
    variants.hidden = !variants.children.length;
    modes.replaceChildren(
      ...allowed.map(item => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.mode = item;
        button.textContent = view.labels?.[item] ?? sideNames[item];
        return button;
      }),
    );
    modes.hidden = allowed.length === 1;
    zoom.dataset.cardTheme = view.theme;
    const themeControl = zoom.querySelector<HTMLElement>('[data-zoom-theme]');
    if (themeControl) {
      themeControl.hidden = !view.toggle;
      updateThemeButton(themeControl, view.theme);
    }
    if (!alreadyOpen) {
      zoom.showModal();
      document.documentElement.classList.add('zoom-open');
      closeButton.focus();
    }
    showMode(allowed.includes(mode!) ? mode! : allowed[0]);
    variants.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    modes.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (alreadyOpen && hadFocus && !zoom.contains(document.activeElement)) {
      const target = variantFocused
        ? variants.querySelector<HTMLElement>('[aria-pressed="true"]')
        : stageSide
          ? panes.querySelector<HTMLElement>(`[data-side="${stageSide}"] .zoom-stage`)
          : null;
      (target ?? closeButton).focus({ preventScroll: true });
    }
  }

  function replaceZoom(view: ZoomView) {
    openZoom(view, null, { mode: state!.mode, scale: state!.scale });
  }

  zoom.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (!state || !button) return;
    if (button.dataset.mode) return showMode(button.dataset.mode, null);
    if (button.hasAttribute('data-zoom-theme')) return state.view.toggle?.();
    if (button.dataset.png) {
      const side =
        button.closest<HTMLElement>('[data-side]')?.dataset.side ??
        (state.mode === 'compare'
          ? (state.view.sides.find(side => side === 'after' || side === 'implemented') ?? state.view.sides[0])
          : state.mode!);
      const pane = panes.querySelector(`[data-side="${side}"]`);
      const view = state.view;
      return exportPng(button, () => view.png(side, pane), view.filename(side));
    }
    switch (button.dataset.zoom) {
      case 'close':
        zoom.close();
        return;
      case 'prev':
        return state.view.navigate?.(-1);
      case 'next':
        return state.view.navigate?.(1);
      case 'fit':
        state.scale = null;
        break;
      case 'actual':
        state.scale = 1;
        break;
      case 'in':
        state.scale = Math.min(4, state.shown! * 1.25);
        break;
      case 'out':
        state.scale = Math.max(0.02, state.shown! / 1.25);
        break;
      default:
        return;
    }
    fitZoom();
  });
  panes.addEventListener('dblclick', event => {
    const stage = (event.target as Element).closest<HTMLElement>('.zoom-stage');
    if (!stage || !state?.shown) return;
    const bounds = stage.querySelector('.zoom-surface')!.getBoundingClientRect();
    const x = (event.clientX - bounds.left - bounds.width / 2) / state.shown;
    const y = (event.clientY - bounds.top - bounds.height / 2) / state.shown;
    state.scale = state.scale === null ? 1 : null;
    fitZoom();
    const viewport = stage.getBoundingClientRect();
    stage.scrollLeft = stage.scrollWidth / 2 + x * state.shown - (event.clientX - viewport.left);
    stage.scrollTop = stage.scrollHeight / 2 + y * state.shown - (event.clientY - viewport.top);
  });
  panes.addEventListener('pointerdown', event => {
    const stage = (event.target as Element).closest<HTMLElement>('.zoom-stage[data-scrollable]');
    if (!stage || event.pointerType !== 'mouse' || event.button !== 0) return;
    const x = stage.scrollLeft + event.clientX;
    const y = stage.scrollTop + event.clientY;
    stage.setPointerCapture(event.pointerId);
    const pan = (move: PointerEvent) => stage.scrollTo(x - move.clientX, y - move.clientY);
    stage.addEventListener('pointermove', pan);
    stage.addEventListener('lostpointercapture', () => stage.removeEventListener('pointermove', pan), { once: true });
  });
  zoom.addEventListener('keydown', event => {
    if (event.defaultPrevented || !state || event.altKey || event.ctrlKey || event.metaKey) return;
    const shortcuts: Record<string, string> = { '+': 'in', '=': 'in', '-': 'out', '0': 'fit', '1': 'actual' };
    if (shortcuts[event.key]) {
      event.preventDefault();
      zoom.querySelector<HTMLButtonElement>(`[data-zoom="${shortcuts[event.key]}"]`)!.click();
      return;
    }
    if (!state.view.navigate || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const target = event.target as Element;
    if (
      state.scale !== null &&
      target.closest('.zoom-stage')?.matches(':focus') &&
      target.scrollWidth > target.clientWidth + 2
    )
      return;
    event.preventDefault();
    state.view.navigate(event.key === 'ArrowRight' ? 1 : -1);
  });
  zoom.addEventListener('close', () => {
    if (zoom.open) return;
    document.documentElement.classList.remove('zoom-open');
    panes.replaceChildren();
    zoom.querySelector<HTMLElement>('.export-status')!.hidden = true;
    if (document.activeElement === document.body || zoom.contains(document.activeElement)) {
      const trigger = returnFocus?.closest('[hidden]') ? state?.view.trigger : returnFocus;
      trigger?.focus({ preventScroll: true });
    }
    returnFocus = null;
    state = null;
  });
  new ResizeObserver(fitZoom).observe(panes);
  return { openZoom, replaceZoom, zoom, updateThemeButton, opposite, embeddedPng, exportPng };
}

export function reviewScript<Args extends { toString(): string }[]>(
  mount: (controls: ReviewControls, ...args: Args) => unknown,
  ...args: Args
) {
  return `(${mount.toString()})((${reviewControls.toString()})(${JSON.stringify(pngButtons())},${JSON.stringify({ dark: icons.moon, light: icons.sun })})${args.map(arg => ',(' + arg.toString() + ')').join('')});`;
}

export const cardActionStyles = `
  .card-head{position:relative}
  .card-actions,.pane-actions{display:inline-flex;align-items:center;gap:2px;margin-left:auto;opacity:0;pointer-events:none}
  .card-actions{position:absolute;top:50%;right:10px;transform:translateY(-50%);z-index:1;padding-left:22px;background:linear-gradient(90deg,transparent,var(--panel) 21px)}
  .pane-actions .enlarge{height:24px;min-height:24px;width:26px}
  :is(.frame-card,.scene-card):is(:hover,:focus-within) .card-actions,
  figure:is(:hover,:focus-within) .pane-actions{opacity:1;pointer-events:auto}
  .frame-card .card-head .origin strong svg,.scene-card .card-head h2 a svg{opacity:0}
  .frame-card:is(:hover,:focus-within) .card-head .origin strong svg,
  .scene-card:is(:hover,:focus-within) .card-head h2 a svg{opacity:1}
  @media(hover:none){
    .card-head{flex-wrap:wrap}
    .card-actions,.pane-actions{position:static;transform:none;opacity:1;pointer-events:auto;padding-left:0;background:none}
    .frame-card .card-head .origin strong svg,.scene-card .card-head h2 a svg{opacity:1}
  }
  @media(prefers-reduced-motion:no-preference){
    .card-actions,.pane-actions{transition:opacity var(--motion-fast,120ms) var(--ease-standard,ease)}
    .frame-card .card-head .origin strong svg,.scene-card .card-head h2 a svg{transition:opacity var(--motion-fast,120ms) var(--ease-standard,ease)}
  }
`;

export const controlStyles = `
  [hidden]{display:none!important}
  [data-card-theme="light"]{--well:var(--light-well);--zoom-dot:rgb(28 25 52 / 8%)}
  [data-card-theme="dark"]{--well:var(--dark-well);--zoom-dot:rgb(242 238 255 / 8%)}
  button{font:inherit;color:inherit;-webkit-tap-highlight-color:transparent}
  .enlarge,.review-choice,.zoom-modes button,.variant-pills button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:28px;
    padding:4px 10px;border:0;border-radius:var(--radius-row,8px);background:transparent;color:var(--muted);cursor:pointer;font-size:12px;font-weight:530;white-space:nowrap}
  .enlarge{width:30px;height:30px;padding:0;flex:none}
  :is(.enlarge,.review-choice,.zoom-modes button,.variant-pills button):hover,
  .enlarge[aria-busy]{background:var(--nav-tint);color:var(--iris,var(--accent))}
  .enlarge[aria-busy]{cursor:progress}
  .review-segmented{position:relative;isolation:isolate;display:grid;grid-template-columns:1fr 1fr;flex:none;background:var(--group,var(--surface-sunken));padding:3px;border-radius:11px}
  .review-segmented::before{content:"";position:absolute;z-index:-1;inset:3px auto 3px 3px;width:calc(50% - 3px);background:var(--panel);
    box-shadow:0 0 0 1px color-mix(in srgb,var(--line) 50%,transparent),0 2px 4px rgb(20 18 45 / 7%);border-radius:8px}
  .review-segmented:has(:last-child[aria-pressed="true"])::before{transform:translateX(100%)}
  .review-segmented .review-choice{background:none}
  .review-segmented [aria-pressed="true"]{color:var(--ink)}
  .review-choice[aria-pressed="true"] svg{color:var(--iris)}
  .pane-trigger{position:absolute;inset:0;border:0;background:transparent;color:var(--ink);cursor:zoom-in}
  .pane-trigger:focus-visible{outline-offset:-3px;border-radius:inherit}
  .export-status{display:flex;align-items:center;gap:8px;position:fixed;z-index:2;right:20px;bottom:20px;max-width:calc(100% - 40px);
    margin:0;padding:10px 15px;border:1px solid var(--hairline,var(--line));border-radius:var(--radius-menu,12px);background:var(--glass,var(--panel));color:var(--ink);
    backdrop-filter:blur(24px);box-shadow:var(--shadow-menu);font-size:13px;font-weight:520;pointer-events:none}
  .export-status[data-outcome="success"]::before{content:"";width:10px;height:5px;transform:translateY(-2px) rotate(-45deg);border:solid var(--positive,var(--iris));border-width:0 0 2px 2px}
  .export-status[data-outcome="error"]{color:var(--danger)}
  .variant-pills{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
  .variant-pills button{white-space:normal;overflow-wrap:anywhere;text-align:left;background:var(--group,var(--surface-sunken));border-radius:999px}
  .variant-pills button[aria-pressed="true"]{color:var(--iris,var(--accent));background:var(--nav-tint);box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 26%,transparent)}
  .zoom-open{overflow:hidden}
  #frame-zoom{--frame-inset:16px;--frame-gutter:16px;--zoom-accent:var(--iris,var(--accent));--zoom-tint:var(--iris-soft,var(--nav-tint));
    padding:0;color:var(--ink);background:var(--top);border:0;border-radius:20px;box-shadow:var(--shadow-menu);overflow:hidden;
    width:min(1740px,calc(100% - 2 * var(--frame-inset)));height:calc(100% - 2 * var(--frame-inset));max-width:none;max-height:none}
  #frame-zoom[open]{display:flex;flex-direction:column}
  #frame-zoom::backdrop{background:rgb(15 14 23 / 58%);backdrop-filter:blur(12px)}
  #frame-zoom .export-status{position:absolute;bottom:14px;left:var(--frame-gutter);right:auto;min-height:36px;padding:6px 12px;max-width:calc(50% - 100px)}
  #frame-zoom:has(.export-status:not([hidden])) .zoom-details{visibility:hidden}
  .zoom-header{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px calc(var(--frame-gutter) + 3px)}
  #zoom-title{min-width:0;overflow-wrap:anywhere;font-size:16px;font-weight:620;line-height:1.4}
  #zoom-title :is(h1,h2,h3,strong){margin:0;font:inherit}
  #zoom-title .breadcrumbs{font-size:12px}
  .zoom-actions{display:flex;align-items:center;gap:4px;flex:none}
  .zoom-actions button{border:0;background:transparent;color:var(--muted)}
  .zoom-actions button svg,.zoom-footer button svg{width:17px;height:17px}
  .zoom-actions [data-zoom="close"]{background:var(--group,var(--surface-sunken));border-radius:50%;color:var(--ink)}
  .zoom-divider{width:1px;height:16px;background:var(--hairline,var(--line));margin-inline:6px;flex:none}
  #frame-zoom .zoom-footer{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;padding:12px var(--frame-gutter) 14px;
    background:var(--top);flex:none;margin:0}
  .zoom-details{grid-column:1;grid-row:1;display:flex;gap:14px;align-items:center;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
  .zoom-hint{display:flex;gap:4px}
  .zoom-hint kbd{font:inherit;padding:0 5px;border-radius:5px;line-height:19px;background:var(--group,var(--surface-sunken));box-shadow:0 1px 0 var(--hairline,var(--line))}
  .zoom-navigation,.zoom-scale-group{grid-row:1;display:inline-flex;align-items:center;gap:2px;padding:3px;
    border-radius:12px;background:var(--group,var(--surface-sunken));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 32%,transparent)}
  .zoom-navigation{grid-column:2;justify-self:center;border-radius:999px}
  .zoom-scale-group{grid-column:3;justify-self:end}
  #frame-zoom .zoom-footer button{display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 10px;border:0;border-radius:9px;
    background:transparent;color:var(--muted);cursor:pointer;white-space:nowrap;font-size:12px;font-weight:540}
  #frame-zoom .zoom-navigation button,#frame-zoom .zoom-scale-group button:is([data-zoom="out"],[data-zoom="in"]){width:30px;padding:0}
  #frame-zoom .zoom-navigation button{border-radius:999px;color:var(--ink)}
  .zoom-scale-group .zoom-divider{height:14px;margin-inline:3px}
  .zoom-actions button:hover,#frame-zoom .zoom-footer button:hover{background:var(--zoom-tint);color:var(--zoom-accent)}
  .zoom-presets{padding:0;background:transparent}
  .zoom-presets::before{inset:0 auto 0 0;width:50%}
  .zoom-presets:not(:has([aria-pressed="true"]))::before{visibility:hidden}
  #frame-zoom .zoom-presets button{padding-inline:8px}
  #frame-zoom .zoom-presets button[aria-pressed="true"]{color:var(--zoom-accent);background:none}
  .zoom-modes button[aria-pressed="true"]{background:var(--panel);color:var(--zoom-accent);box-shadow:var(--shadow-lift)}
  #zoom-position,#zoom-scale{white-space:nowrap;text-align:center;color:var(--ink);font-size:12px;font-weight:550;font-variant-numeric:tabular-nums}
  #zoom-position{min-width:54px;padding:0 6px}
  #zoom-scale{min-width:38px}
  .zoom-modes,#zoom-variants{display:flex;gap:4px;flex-wrap:nowrap;flex:none;overflow-x:auto;scrollbar-width:thin;align-self:center;
    margin:0 auto 12px;max-width:calc(100% - 2 * var(--frame-gutter));scroll-padding:4px}
  .zoom-modes{background:var(--group,var(--surface-sunken));border-radius:11px;padding:3px}
  #zoom-variants{padding:3px}
  #zoom-variants button{white-space:nowrap;flex:none}
  #frame-zoom :is(.zoom-stage,.zoom-modes button,#zoom-variants button):focus-visible{outline-offset:-2px}
  .zoom-panes{min-height:0;flex:1;display:grid;grid-template-columns:repeat(var(--zoom-panes,1),minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:10px;padding:0 var(--frame-gutter)}
  #frame-zoom .zoom-panes figure{display:flex;flex-direction:column;min-width:0;min-height:0;margin:0;padding:0;background:none;border:0;box-shadow:none}
  #frame-zoom figcaption{display:flex;align-items:center;gap:6px;padding:0 3px 6px;min-height:0;font-size:12px;font-weight:550;color:var(--muted)}
  .zoom-pane-actions{display:flex;gap:2px;margin-left:auto}
  .zoom-pane-actions .enlarge{height:26px;min-height:26px;width:28px}
  .zoom-stage{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;border-radius:12px;background-color:var(--well);
    background-image:radial-gradient(var(--zoom-dot) .7px,transparent .85px);background-size:18px 18px;background-position:center}
  .zoom-surface{width:max(100%,calc(var(--plane-width) + 16px));min-height:max(100%,calc(var(--plane-height) + 16px));display:grid;place-items:center;user-select:none}
  .zoom-surface>*{pointer-events:none}
  .zoom-surface>img{display:block;max-width:none;max-height:none}
  .zoom-stage[data-scrollable]{cursor:grab}
  .zoom-stage[data-scrollable]:active{cursor:grabbing}
  @media(max-width:780px){
    #frame-zoom{--frame-inset:8px;--frame-gutter:10px;border-radius:16px}
    .zoom-details{display:none}
    #frame-zoom .export-status{top:8px;bottom:auto;max-width:calc(100% - 170px);font-size:12px;line-height:1.3}
    #frame-zoom:has(.export-status:not([hidden])) #zoom-title{visibility:hidden}
    #frame-zoom .zoom-footer{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;padding-block:10px}
  }
  @media(max-width:640px){
    #frame-zoom{--frame-inset:0px;--frame-gutter:10px;border-radius:0}
    .zoom-panes{grid-template-columns:minmax(0,1fr)}
    .zoom-header{padding:10px var(--frame-gutter);gap:8px}
    #zoom-title{font-size:14px;max-height:4.2em;overflow:auto}
    #zoom-title .breadcrumbs,#zoom-title [data-scene-title] small{display:none}
    .zoom-actions{gap:2px}
    .zoom-actions .enlarge{width:33px;height:33px}
    .zoom-actions .zoom-divider{margin-inline:3px}
    #frame-zoom .zoom-footer button{padding-inline:6px}
    .zoom-modes,#zoom-variants{margin-bottom:8px}
    .zoom-modes button{padding-inline:8px}
  }
  @media(max-height:500px){
    #frame-zoom{--frame-inset:0px;--frame-gutter:8px;border-radius:0}
    .zoom-header,#frame-zoom .zoom-footer{padding-block:6px}
    #zoom-title .breadcrumbs,.zoom-details{display:none}
    .zoom-panes{grid-template-columns:repeat(var(--zoom-panes,1),minmax(0,1fr))}
    .zoom-modes,#zoom-variants{margin-bottom:6px}
  }
  @media(prefers-reduced-motion:no-preference){
    .zoom-navigation button{transition:background-color var(--motion-fast,120ms) var(--ease-standard,ease)}
    .review-segmented::before{transition:transform var(--motion-glide,260ms) var(--ease-glide,ease-out)}
    #frame-zoom[open],.export-status:not([hidden]){transition:opacity var(--motion-glide,260ms) var(--ease-glide,ease-out),transform var(--motion-glide,260ms) var(--ease-glide,ease-out)}
    @starting-style{#frame-zoom[open]{opacity:0;transform:translateY(5px) scale(.993)}.export-status:not([hidden]){opacity:0}}
    :is(.enlarge,.review-choice,.variant-pills button,.zoom-footer button,.zoom-modes button,.theme-trigger):active{transform:scale(.95)}
  }
`;
