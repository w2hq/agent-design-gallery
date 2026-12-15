import type { TaskItem, Role, standaloneUrl } from './task-contract.ts';

export function taskOptions(standalone: typeof standaloneUrl) {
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
  return (item: TaskItem, role: Role | undefined, title: string) => {
    const media = role && item.sides[role];
    host.hidden = !media?.prototype;
    if (current) current.hidden = true;
    if (!role || !media?.prototype) return;
    const key = item.id + '.' + role;
    const src = media.prototype.replace('data:text/html;base64,', 'data:text/html;charset=utf-8;base64,');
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
      frame.src = src;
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
      frame.src = src;
    };
  };
}
