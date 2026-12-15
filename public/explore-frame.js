import { fetchSource, formShell } from './assets.js';

const recent = new Map();
function load(ref) {
  if (!recent.has(ref)) {
    const [path, onlyFrame] = ref.split('#');
    const request = fetchSource({ path, onlyFrame, version: '' }, 'light').then(JSON.parse);
    recent.set(ref, request);
    request.catch(() => recent.delete(ref));
    if (recent.size > 20) recent.delete(recent.keys().next().value);
  }
  return recent.get(ref);
}

export async function mount(container, ref) {
  const built = await load(ref);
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
    const box = shell.getBoundingClientRect();
    const width = Math.ceil(form.width || box.width || shell.scrollWidth || 1);
    const height = Math.ceil(form.height || box.height || shell.scrollHeight || 1);
    iframe.width = width;
    iframe.height = height;
    doc.documentElement.style.overflow = 'hidden';
    function fit() {
      const scale = Math.min(
        container.clientWidth / width,
        container.clientHeight / height,
        Number(container.dataset.maxScale || 1),
      );
      iframe.style.transform = 'translate(-50%,-50%) scale(' + scale + ')';
    }
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    fit();
    iframe.style.opacity = '1';
    const dispose = () => {
      observer.disconnect();
      iframe.remove();
    };
    return { iframe, width, height, dispose, fit };
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

export function bindActions(iframe, ref, actions, navigate, keydown) {
  const doc = iframe.contentDocument;
  const [path] = ref.split('#');
  const targets = new Map();
  for (const action of actions) {
    if (action.from !== '*' && action.from !== ref && action.from !== path + '#*') continue;
    for (const node of doc.querySelectorAll(action.selector)) {
      if (node.closest('[inert],[aria-hidden=true],:disabled,[aria-disabled=true]')) continue;
      if (targets.has(node) && action.from !== ref) continue;
      targets.set(node, action);
      node.dataset.adgAction = '';
      node.title = action.title;
      if (!node.matches('button,input,select,textarea')) {
        node.tabIndex = 0;
        if (!node.hasAttribute('role')) node.setAttribute('role', 'button');
      }
      if (!node.getAttribute('aria-label')) node.setAttribute('aria-label', action.title);
    }
  }
  // Native popovers keep their own activation and dismissal inside the design frame.
  for (const button of doc.querySelectorAll('button[popovertarget]:enabled')) {
    if (button.popoverTargetElement?.hasAttribute('popover')) button.dataset.adgAction = '';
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
    navigate(targets.get(node).to);
  }
  doc.addEventListener('click', activate);
  doc.addEventListener('submit', event => event.preventDefault());
  doc.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-adg-action]')) activate(event);
    else keydown(event);
  });
  return targets;
}
