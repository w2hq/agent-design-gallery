import { dataFetch } from './auth.js';
import { fetchSource, formShell } from './assets.js';

// Detached parts lose the opaque background underneath their transparent pixels.
export function backdrop(node) {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = parent.ownerDocument.defaultView.getComputedStyle(parent);
    const color = style.backgroundColor;
    if (style.display !== 'contents' && !color.startsWith('rgba(') && !color.includes(' / ')) return color;
  }
  return '';
}

// Leave room in the shared capture worker for other open viewers.
const captures = new Set();
async function captureScene(id) {
  while (captures.size >= 2) await Promise.race(captures);
  const request = dataFetch('scene-preview/' + encodeURIComponent(id) + '?theme=light', { cache: 'no-store' });
  const pending = request.catch(() => {});
  captures.add(pending);
  try {
    const response = await request;
    if (!response.ok) throw Error((await response.json().catch(() => null))?.error ?? '场景加载失败');
    return response.blob();
  } finally {
    captures.delete(pending);
  }
}

const recent = new Map();
function load(ref) {
  if (!recent.has(ref)) {
    const [path, onlyFrame] = ref.split('#');
    const request = path.endsWith('.scene')
      ? captureScene(onlyFrame)
      : fetchSource({ path, onlyFrame, version: '' }, 'light').then(JSON.parse);
    recent.set(ref, request);
    request.catch(() => recent.delete(ref));
    if (recent.size > 20) recent.delete(recent.keys().next().value);
  }
  return recent.get(ref);
}

// Several mutually exclusive slots may render the same product IDs. Keep label and
// control references stable by letting only the active instance claim a shared ID.
function slotIds(shell) {
  const ids = new Map();
  for (const node of shell.querySelectorAll('[data-adg-state] [id], [data-adg-state][id]')) {
    if (!ids.has(node.id)) ids.set(node.id, []);
    ids.get(node.id).push(node);
  }
  const shared = [...ids].filter(([, nodes]) => nodes.length > 1);
  return (restore = false) => {
    for (const [id, nodes] of shared) {
      for (const node of nodes) {
        if (!restore && node.closest('[data-adg-state][hidden]')) node.removeAttribute('id');
        else if (!node.id) node.id = id;
      }
    }
  };
}

export async function mount(container, ref) {
  const built = await load(ref);
  if (built instanceof Blob) {
    const image = new Image();
    image.alt = ref;
    image.className = 'ex-capture';
    image.src = URL.createObjectURL(built);
    try {
      await image.decode();
      if (!container.isConnected) throw new DOMException('Preview closed', 'AbortError');
      container.append(image);
      return { image, dispose: () => image.remove() };
    } finally {
      URL.revokeObjectURL(image.src);
    }
  }
  const form = built.frames[0];
  const iframe = document.createElement('iframe');
  iframe.title = ref;
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.style.cssText = 'position:absolute;border:0;left:50%;top:50%;opacity:0;transform-origin:center';
  iframe.width = form.width ?? 1600;
  iframe.height = form.height ?? 1200;
  if (!container.isConnected) throw new DOMException('Preview closed', 'AbortError');
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('预览加载超时')), 15000);
    iframe.onload = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  const css = built.css.replace(/<\/style/gi, '<\\/style');
  iframe.srcdoc =
    form.document ??
    `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><meta name="darkreader-lock"><style data-adg-style>${css}</style>${form.kitResources ?? ''}</head><body>${formShell(form)}</body></html>`;
  container.append(iframe);
  try {
    await ready;
    const doc = iframe.contentDocument;
    if (!doc) throw new DOMException('Preview closed', 'AbortError');
    await doc.fonts.ready;
    const shell = doc.querySelector('[data-adg-frame]');
    const syncIds = slotIds(shell);
    doc.documentElement.style.overflow = 'hidden';
    function fit() {
      if (!iframe.isConnected || iframe.hasAttribute('data-sample')) return;
      syncIds();
      const box = shell.getBoundingClientRect();
      const width = Math.ceil(form.width || box.width || shell.scrollWidth || 1);
      const height = Math.ceil(form.height || box.height || shell.scrollHeight || 1);
      if (+iframe.width !== width) iframe.width = width;
      if (+iframe.height !== height) iframe.height = height;
      const scale = Math.min(
        container.clientWidth / width,
        container.clientHeight / height,
        Number(container.dataset.maxScale || 1),
      );
      iframe.style.transform = 'translate(-50%,-50%) scale(' + scale + ')';
    }
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    if ((!form.height || !form.width) && shell.querySelector('[data-adg-state]')) observer.observe(shell);
    fit();
    iframe.style.opacity = '1';
    const dispose = () => {
      observer.disconnect();
      iframe.remove();
    };
    return { iframe, dispose, fit, syncIds };
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

// A state can drive several slots (e.g. both a trigger and its menu).
// Only choices present in this frame can be selected or restored from a link.
function localChoices(doc) {
  const groups = new Map();
  const selected = new URLSearchParams(location.hash.slice(1));
  for (const el of doc.querySelectorAll('[data-adg-state]')) {
    const [key, value] = el.dataset.adgState.split('=');
    if (!key || !value) continue;
    if (!groups.has(key)) groups.set(key, new Map());
    const group = groups.get(key);
    if (!group.has(value)) group.set(value, []);
    group.get(value).push(el);
  }
  function apply(key, value) {
    const group = groups.get(key);
    if (!group?.has(value)) return false;
    for (const [choice, nodes] of group) for (const el of nodes) el.hidden = choice !== value;
    return true;
  }
  const defaults = new Map();
  for (const [key, group] of groups) {
    for (const [value, nodes] of group) if (nodes.some(el => !el.hidden)) defaults.set(key, value);
    apply(key, selected.get(key));
  }
  // A search result may exist only in a different draft (e.g. staged files).
  // Prefer the current draft, and never activate a menu to reveal an instance.
  const locate = selected.get('locate');
  if (locate && groups.size && !selected.has('trail')) {
    const matches = [...doc.querySelectorAll('[data-adg-owners]')].filter(node =>
      JSON.parse(node.dataset.adgOwners).some(o => o.source + '#' + o.export === locate),
    );
    if (!matches.some(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) {
      const hidden = '[data-adg-state][hidden]';
      const target = matches.find(
        node => node.closest(hidden) && !node.closest('[popover],[hidden]:not([data-adg-state])'),
      );
      if (target) {
        for (let el = target.closest(hidden); el; el = el.parentElement?.closest(hidden)) {
          const [key, value] = el.dataset.adgState.split('=');
          if (apply(key, value)) selected.set(key, value);
        }
        const url = new URL(location.href);
        url.hash = selected.toString();
        history.replaceState(history.state, '', url);
      }
    }
  }
  return (node, change) => {
    const menu = node.closest(':popover-open');

    if (menu?.matches(':popover-open')) menu.hidePopover();
    const url = new URL(location.href);
    // Split navigation can change the trail while the live frame stays mounted.
    const current = new URLSearchParams(url.hash.slice(1));
    for (const [key, value] of new URLSearchParams(change)) {
      if (apply(key, value || defaults.get(key))) {
        if (value) current.set(key, value);
        else current.delete(key);
      }
    }
    url.hash = current.toString();
    history.replaceState(history.state, '', url);
  };
}

function hoverPopover(button, popup) {
  let close,
    opened = false;
  const cancel = () => clearTimeout(close);
  const leave = () => {
    cancel();
    close = setTimeout(() => {
      if (opened && !popup.matches(':focus-within')) popup.hidePopover();
    }, 180);
  };
  button.addEventListener('pointerenter', event => {
    cancel();
    if (event.pointerType === 'mouse' && !popup.matches(':popover-open')) {
      popup.showPopover({ source: button });
      opened = true;
    }
  });
  button.addEventListener('pointerleave', leave);
  popup.addEventListener('pointerenter', cancel);
  popup.addEventListener('pointerleave', leave);
  popup.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') {
      cancel();
      opened = false;
    }
  });
  button.addEventListener('click', event => {
    if (opened) {
      event.preventDefault();
      opened = false;
      cancel();
    }
  });
}

export function bindActions(iframe, ref, navigate, keydown, onChange) {
  const doc = iframe.contentDocument;
  const [path] = ref.split('#');
  const targets = new Map();
  const choose = localChoices(doc);
  for (const node of doc.querySelectorAll('[data-adg-set]')) {
    const trigger = node.matches('button,[role=button],[role=menuitem]')
      ? node
      : (node.querySelector('button') ?? node);
    if (trigger.matches(':disabled,[aria-disabled=true]')) continue;
    trigger.dataset.adgAction = '';
    targets.set(trigger, { change: node.dataset.adgSet });
  }
  // Native popovers keep their own activation and dismissal inside the design frame.
  for (const button of doc.querySelectorAll('button[popovertarget]:enabled')) {
    const popup = button.popoverTargetElement;
    if (!popup?.hasAttribute('popover')) continue;
    button.dataset.adgAction = '';
    if (button.hasAttribute('data-adg-hover')) hoverPopover(button, popup);
  }
  for (const link of doc.querySelectorAll('a[href],area[href]')) link.removeAttribute('href');
  const style = doc.createElement('style');
  style.textContent = `
    [data-adg-action]{cursor:pointer!important}
    [data-adg-action]:hover,[data-adg-action]:focus-visible,[data-adg-hints] [data-adg-action]{outline:2px solid #7152e5!important;outline-offset:2px}
    [data-adg-hints] [data-adg-action]{box-shadow:0 0 0 5px #7052ed1a}
  `;
  doc.head.append(style);
  function activate(event) {
    const node = event.target.closest('[data-adg-action]');
    if (!targets.has(node) || event.target.closest(':disabled,[aria-disabled=true]')) return;
    event.preventDefault();
    const { to, change } = targets.get(node);
    if (change) {
      choose(node, change);
      onChange();
    } else navigate(to);
  }
  doc.addEventListener('click', activate);
  doc.addEventListener('submit', event => event.preventDefault());
  doc.addEventListener('keydown', event => {
    if (event.key === 'Escape' && doc.querySelector(':popover-open')) return;
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-adg-action]')) activate(event);
    else keydown(event);
  });
  // The project-wide index can arrive after local controls are already live.
  return (actions, presets = {}) => {
    const reset = new URLSearchParams();
    for (const preset of Object.values(presets)) {
      if (preset.frame === ref) for (const key of new URLSearchParams(preset.state).keys()) reset.set(key, '');
    }
    for (const action of actions) {
      if (action.from !== '*' && action.from !== ref && action.from !== path + '#*') continue;
      for (const node of doc.querySelectorAll(action.selector)) {
        if (node.closest('[inert],[aria-hidden=true],:disabled,[aria-disabled=true]')) continue;
        if (targets.has(node) && (targets.get(node).change || action.from !== ref)) continue;
        const preset = presets[action.to];
        const change = preset?.frame === ref ? preset.state : action.to === ref ? reset.toString() : '';
        targets.set(node, change ? { change } : action);
        node.dataset.adgAction = '';
        node.title = action.title;
        if (!node.matches('button,input,select,textarea')) {
          node.tabIndex = 0;
          if (!node.hasAttribute('role')) node.setAttribute('role', 'button');
        }
        if (!node.getAttribute('aria-label')) node.setAttribute('aria-label', action.title);
      }
    }
    return targets.size;
  };
}
