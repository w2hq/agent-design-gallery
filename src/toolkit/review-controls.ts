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

export function pngButtons() {
  return `<button type="button" class="enlarge" data-png="copy" aria-label="Copy PNG" title="Copy PNG">${icons.copy}</button>
    <button type="button" class="enlarge" data-png="download" aria-label="Download PNG" title="Download PNG">${icons.download}</button>`;
}

export function zoomDialog(theme: string, toggle = true) {
  return `<dialog id="frame-zoom" aria-labelledby="zoom-title">
    <header class="zoom-header">
      <div id="zoom-title"></div>
      <div class="zoom-actions" role="group" aria-label="Frame actions">
        ${toggle ? themeButton(theme, 'data-zoom-theme') : ''}
        ${pngButtons()}
        <span class="zoom-divider" aria-hidden="true"></span>
        <button type="button" class="enlarge" data-zoom="close" aria-label="Close enlarged frame">${icons.close}</button>
      </div>
    </header>
    <div id="zoom-variants" class="variant-pills" role="toolbar" aria-label="Variants" hidden></div>
    <div id="zoom-modes" class="zoom-modes" role="group" aria-label="Frame comparison" hidden></div>
    <div id="zoom-panes" class="zoom-panes"></div>
    <footer class="zoom-footer">
      <span class="zoom-hint" data-zoom-hint hidden><kbd>←</kbd><kbd>→</kbd></span>
      <div class="zoom-navigation" role="group" aria-label="Frame navigation" data-zoom-navigation hidden>
        <button type="button" data-zoom="prev" aria-label="Previous frame" title="Previous frame (←)">${icon('<path d="m15 6-6 6 6 6"/>')}</button>
        <output id="zoom-position" aria-label="Frame position"></output>
        <button type="button" data-zoom="next" aria-label="Next frame" title="Next frame (→)">${icon('<path d="m9 6 6 6-6 6"/>')}</button>
      </div>
      <div class="zoom-scale-group" role="group" aria-label="Zoom scale">
        <button type="button" data-zoom="out" aria-label="Zoom out">−</button>
        <output id="zoom-scale"></output>
        <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
        <span class="zoom-divider" aria-hidden="true"></span>
        <button type="button" data-zoom="fit" aria-pressed="true">Fit</button>
        <button type="button" data-zoom="actual" aria-pressed="false">100%</button>
      </div>
    </footer>
    <p class="export-status" role="status" hidden></p>
  </dialog>`;
}

export const exportStatus = '<p class="export-status" role="status" hidden></p>';

export interface ZoomView {
  title: Node;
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
  const fitButton = zoom.querySelector('[data-zoom="fit"]')!;
  const actualButton = zoom.querySelector('[data-zoom="actual"]')!;
  const closeButton = zoom.querySelector<HTMLElement>('[data-zoom="close"]')!;
  const sideNames: Record<string, string> = {
    compare: 'Compare',
    approved: '已选设计',
    proposal: '设计方案',
    implemented: '实际实现',
    before: 'Before',
    after: 'After',
    difference: 'Difference',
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
    const status = (button.closest('dialog') ?? document.body).querySelector<HTMLElement>(':scope > .export-status')!;
    function feedback(message: string) {
      clearTimeout(statusTimers.get(status));
      status.hidden = false;
      status.textContent = message;
      statusTimers.set(
        status,
        setTimeout(() => {
          status.hidden = true;
        }, 3200),
      );
    }
    if (copy && (!navigator.clipboard?.write || !window.ClipboardItem)) {
      feedback('PNG clipboard is unavailable. Use Download PNG.');
      return;
    }
    const png = Promise.resolve().then(getBlob);
    if (copy) {
      feedback('Copying PNG…');
      // Why: Clipboard writes must start during the click, including when image encoding finishes asynchronously.
      void Promise.resolve()
        .then(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]))
        .then(
          () => feedback('Copied'),
          async () => {
            const rendered = await png.then(
              () => true,
              () => false,
            );
            feedback(rendered ? 'PNG clipboard is unavailable. Use Download PNG.' : 'Could not export this PNG.');
          },
        );
      return;
    }
    void png.then(
      blob => {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = filename;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      },
      () => feedback('Could not export this PNG.'),
    );
  }

  function fitZoom() {
    if (!zoom.open || !state) return;
    const stages = [...panes.querySelectorAll('.zoom-stage')];
    const { width, height } = state.size!;
    const fit = Math.max(
      0.02,
      Math.min(2, ...stages.flatMap(stage => [(stage.clientWidth - 18) / width, (stage.clientHeight - 18) / height])),
    );
    state.shown = state.scale ?? fit;
    output.value = Math.round(state.shown! * 100) + '%';
    fitButton.setAttribute('aria-pressed', String(state.scale === null));
    actualButton.setAttribute('aria-pressed', String(state.scale === 1));
    panes.style.setProperty('--preview-scale', String(state.shown));
    panes.style.setProperty('--plane-width', Math.ceil(width * state.shown) + 'px');
    panes.style.setProperty('--plane-height', Math.ceil(height * state.shown) + 'px');
  }

  function showMode(mode: string, scale = state!.scale) {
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
          label.textContent = sideNames[side];
          caption.append(label);
          if (note) caption.append(note);
          if (multiple) {
            const actions = document.createElement('div');
            actions.className = 'zoom-pane-actions';
            actions.innerHTML = pngMarkup;
            caption.append(actions);
          }
          pane.append(caption);
        }
        const stage = document.createElement('div'),
          surface = document.createElement('div');
        stage.className = 'zoom-stage';
        stage.tabIndex = 0;
        stage.setAttribute('aria-label', sideNames[side] + ' preview');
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
    title.replaceChildren(view.title.cloneNode(true));
    variants.replaceChildren(...(view.variants ?? []));
    variants.hidden = !variants.children.length;
    modes.replaceChildren(
      ...allowed.map(item => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.mode = item;
        button.textContent = sideNames[item];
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
  zoom.addEventListener('keydown', event => {
    if (event.defaultPrevented || !state || !state.view.navigate || !['ArrowLeft', 'ArrowRight'].includes(event.key))
      return;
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
    document.documentElement.classList.remove('zoom-open');
    panes.replaceChildren();
    const trigger = returnFocus?.closest('[hidden]') ? state!.view.trigger : returnFocus;
    trigger?.focus({ preventScroll: true });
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
  .card-head{position:relative;min-height:38px}
  .card-actions{position:absolute;top:50%;right:8px;transform:translateY(-50%);z-index:1;display:inline-flex;align-items:center;gap:4px;
    padding-left:18px;background:linear-gradient(90deg,transparent,var(--panel) 18px);opacity:0;pointer-events:none;transition:opacity 120ms ease}
  :is(.frame-card,.scene-card):is(:hover,:focus-within) .card-actions{opacity:1;pointer-events:auto}
  .frame-card .card-head .origin strong svg,.scene-card .card-head h2 a svg{opacity:0;transition:opacity 120ms ease}
  .frame-card:is(:hover,:focus-within) .card-head .origin strong svg,
  .scene-card:is(:hover,:focus-within) .card-head h2 a svg{opacity:1}
  @media(hover:none){
    .card-head{flex-wrap:wrap}
    .card-actions{position:static;transform:none;opacity:1;pointer-events:auto;padding-left:0;background:none}
    .frame-card .card-head .origin strong svg,.scene-card .card-head h2 a svg{opacity:1}
  }
`;

export const controlStyles = `
  [hidden]{display:none!important}
  [data-card-theme="light"]{--well:var(--light-well)}
  [data-card-theme="dark"]{--well:var(--dark-well)}
  button{font:inherit;color:inherit}
  .enlarge,.review-choice,.zoom-modes button,.variant-pills button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:28px;padding:4px 9px;
    border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--ink);cursor:pointer;font-size:12px;white-space:nowrap}
  .enlarge{width:28px;height:28px;padding:0;flex:none}
  :is(.enlarge,.review-choice,.zoom-modes button,.variant-pills button):hover,
  :is(.review-choice,.zoom-modes button,.variant-pills button)[aria-pressed="true"]{background:var(--nav-tint);color:var(--accent)}
  .pane-trigger{position:absolute;inset:0;border:0;background:transparent;color:var(--ink);cursor:zoom-in}
  .pane-trigger svg{position:absolute;top:7px;right:71px;box-sizing:content-box;border:1px solid var(--line);border-radius:6px;padding:5px;background:var(--panel);opacity:0}
  .pane-trigger:hover svg,.pane-trigger:focus-visible svg{opacity:1}
  .pane-trigger:focus-visible{outline-offset:-3px}
  .pane-actions{position:absolute;top:7px;right:7px;display:flex;gap:4px;opacity:0}
  .stage:hover .pane-actions,.stage:focus-within .pane-actions{opacity:1}
  @media(hover:none){.pane-actions{opacity:1}}
  .export-status{position:fixed;z-index:2;right:20px;bottom:20px;max-width:calc(100% - 40px);padding:8px 12px;border:1px solid var(--line);
    border-radius:7px;background:var(--panel);color:var(--ink);box-shadow:0 4px 16px rgb(0 0 0 / 18%);font-size:12px}
  .variant-pills{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
  .zoom-open{overflow:hidden}
  #frame-zoom{padding:0;color:var(--ink);background:var(--top);border:1px solid var(--line);border-radius:12px;width:min(1640px,calc(100% - 34px));
    height:calc(100% - 34px);max-width:none;max-height:none;overflow:hidden}
  #frame-zoom[open]{display:flex;flex-direction:column}
  #frame-zoom::backdrop{background:rgb(5 8 13 / 78%)}
  .zoom-header{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 15px;border-bottom:1px solid var(--line)}
  #zoom-title{min-width:0;overflow-wrap:anywhere}
  .zoom-actions{display:flex;align-items:center;gap:6px;flex:none}
  .zoom-actions button{border-color:transparent;background:transparent;color:var(--muted)}
  .zoom-divider{width:1px;height:16px;background:var(--line);flex:none}
  .zoom-footer{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;padding:8px 15px;border-top:1px solid var(--line);
    background:var(--top);flex:none}
  .zoom-hint{grid-column:1;grid-row:1;display:flex;gap:4px;color:var(--muted);font-size:12px}
  .zoom-hint kbd{font:inherit;padding:1px 5px;border:1px solid var(--line);border-radius:4px}
  .zoom-navigation,.zoom-scale-group{grid-row:1;display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--line);
    background:var(--group,var(--surface-sunken))}
  .zoom-navigation{grid-column:2;justify-self:center;border-radius:999px}
  .zoom-scale-group{grid-column:3;justify-self:end;border-radius:8px}
  .zoom-footer button{display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 8px;border:0;border-radius:5px;
    background:transparent;color:var(--muted);cursor:pointer;white-space:nowrap;font-size:12px}
  .zoom-navigation button{width:26px;border-radius:999px;padding:0;transition:background-color 120ms ease}
  .zoom-scale-group .zoom-divider{height:14px;margin-inline:2px}
  .zoom-actions button:hover,.zoom-footer button:hover{background:var(--nav-tint);color:var(--accent)}
  .zoom-scale-group button[aria-pressed="true"]{background:var(--panel);color:var(--accent)}
  #zoom-position,#zoom-scale{white-space:nowrap;text-align:center;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
  #zoom-position{min-width:48px;padding:0 8px;font-weight:500}
  #zoom-scale{min-width:38px}
  .zoom-modes,#zoom-variants{display:flex;gap:5px;flex-wrap:wrap;padding:9px 15px 0}
  .zoom-panes{min-height:0;flex:1;display:grid;grid-template-columns:repeat(var(--zoom-panes,1),minmax(0,1fr));gap:10px;padding:12px 15px 15px}
  .zoom-panes figure{display:flex;flex-direction:column;min-width:0;min-height:0;margin:0}
  .zoom-pane-actions{display:flex;gap:4px;margin-left:auto}
  .zoom-stage{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;background:var(--well);border-radius:7px}
  .zoom-surface{width:max(100%,calc(var(--plane-width) + 16px));min-height:max(100%,calc(var(--plane-height) + 16px));display:grid;place-items:center}
  @media(max-width:760px){.zoom-hint{display:none}}
  @media(max-width:680px){.zoom-footer{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}}
  @media(max-width:540px){.zoom-panes{grid-template-columns:1fr}}
`;
