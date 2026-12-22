import type { TaskItem, Role, standaloneUrl } from './task-contract.ts';
import type { ReviewControls } from './review-controls.ts';
import type { prototypeExport } from './prototype-export.ts';

export function taskOptions(
  standalone: typeof standaloneUrl,
  controls: ReviewControls,
  exporter: typeof prototypeExport,
) {
  const root = document.documentElement,
    menu = document.getElementById('preferences')!;
  const system = matchMedia('(prefers-color-scheme:dark)');
  const looks = menu.querySelectorAll<HTMLButtonElement>('[data-appearance]');
  const opener = document.getElementById('settings')!;
  let preference = root.dataset.theme!;
  const theme = (value: string) => {
    preference = value;
    root.dataset.theme = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    for (const choice of looks) choice.setAttribute('aria-pressed', String(preference === choice.dataset.appearance));
  };
  for (const b of looks) b.onclick = () => theme(b.dataset.appearance!);
  system.addEventListener('change', () => theme(preference));
  theme(preference);
  menu.addEventListener('toggle', () => {
    const open = menu.matches(':popover-open');
    opener.setAttribute('aria-expanded', String(open));
    if (open && opener.matches(':focus-visible')) menu.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  });
  for (const toggle of menu.querySelectorAll<HTMLButtonElement>('[role=switch]')) {
    toggle.onclick = () => {
      const on = toggle.getAttribute('aria-checked') !== 'true';
      toggle.setAttribute('aria-checked', String(on));
      root.dataset[toggle.id] = String(on);
    };
  }
  const host = document.getElementById('experience')!;
  const link = document.getElementById('standalone') as HTMLAnchorElement;
  const reset = document.getElementById('reset')!;
  const frames = new Map<string, HTMLIFrameElement>();
  let current: HTMLIFrameElement | undefined;
  function fit() {
    if (!current || host.hidden) return;
    const width = Number(current.width),
      height = Number(current.height);
    if (width && height)
      current.style.transform =
        'translate(-50%,-50%) scale(' + Math.min(host.clientWidth / width, host.clientHeight / height) + ')';
  }
  new ResizeObserver(fit).observe(host);
  const menuPng = document.getElementById('export-options')!;
  const download = document.getElementById('export-current')!;
  let filename = '';
  const helper = '<script>(' + exporter.toString() + ')()<' + '/script>';
  function request(frame: HTMLIFrameElement, scale: number) {
    return new Promise<Blob>((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const timer = setTimeout(() => {
        port1.close();
        reject(new Error());
      }, 15000);
      port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        port1.close();
        if (data instanceof Blob && data.type === 'image/png') resolve(data);
        else reject(new Error());
      };
      frame.contentWindow!.postMessage({ type: 'adg-export', scale }, '*', [port2]);
    });
  }
  function placeMenu() {
    menuPng.style.right =
      Math.max(12, Math.min(innerWidth - 220, innerWidth - download.getBoundingClientRect().right)) + 'px';
  }
  menuPng.addEventListener('beforetoggle', event => {
    if (!current || (event as ToggleEvent).newState !== 'open') return;
    placeMenu();
    const width = current.clientWidth,
      height = current.clientHeight;
    for (const choice of menuPng.querySelectorAll('button')) {
      const scale = Number(choice.value);
      choice.querySelector('span')!.textContent = width * scale + ' × ' + height * scale;
      choice.disabled = width * height * scale ** 2 > 16777216 || Math.max(width, height) * scale > 8192;
      choice.title = choice.disabled ? '超出导出尺寸上限，请选择较小的倍数' : '';
      choice.onclick = () => {
        menuPng.hidePopover();
        const frame = current!;
        controls.exportPng(download, () => request(frame, scale), filename + '@' + scale + 'x.png');
      };
    }
  });
  return (item: TaskItem, role: Role | undefined, title: string) => {
    const media = role && item.sides[role];
    host.hidden = !media?.prototype;
    if (current) current.hidden = true;
    if (!role || !media?.prototype) return;
    const key = item.id + '.' + role;
    filename = key;
    let frame = frames.get(key);
    if (!frame) {
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.referrerPolicy = 'no-referrer';
      frame.title = title;
      if (media.capture) {
        const [w, h] = media.capture.viewport.split('x');
        frame.width = w;
        frame.height = h;
        frame.style.colorScheme = media.capture.theme;
      }
      const source = Uint8Array.from(atob(media.prototype.split(',')[1]), c => c.charCodeAt(0));
      frame.setAttribute('aria-busy', 'true');
      frame.onload = () => frame?.setAttribute('aria-busy', 'false');
      // A bundled UI can exceed the browser's navigation URL limit. Keep one URL per cached frame for reset.
      const parts: BlobPart[] = [source, helper];
      // The Hub player can contact its own origin for shares. Keep that permission out of prototype frames.
      if (document.getElementById('guest')) {
        const html = new TextDecoder().decode(source);
        const policy = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'">`;
        parts[0] = html.replace(/^(?:\s*<!doctype\s+html\s*>)?/i, prefix => prefix + policy);
      }
      frame.src = URL.createObjectURL(new Blob(parts, { type: 'text/html;charset=utf-8' }));
      frames.set(key, frame);
      host.append(frame);
    }
    current = frame;
    current.hidden = false;
    fit();
    const href = standalone(location.href, item.id, role);
    link.hidden = !href;
    if (href) link.href = href;
    reset.onclick = () => {
      frame.setAttribute('aria-busy', 'true');
      frame.src = frame.getAttribute('src')!;
    };
  };
}
