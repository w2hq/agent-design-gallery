import type { Task, standaloneUrl } from './task-contract.ts';

export function taskOptions(
  items: Task['items'],
  labels: Record<string, string>,
  indicator: (track: HTMLElement) => void,
  standalone: typeof standaloneUrl,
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
  const dialog = document.getElementById('experience') as HTMLDialogElement;
  const chooser = document.getElementById('demos')!;
  const link = document.getElementById('standalone') as HTMLAnchorElement;
  const reset = document.getElementById('reset')!;
  const title = document.getElementById('experience-name')!;
  const demos = items.flatMap(row =>
    Object.entries(row.sides).flatMap(([role, media]) =>
      media.prototype
        ? [
            {
              id: row.id,
              role,
              title: row.title + ' · ' + (row.labels?.[role as keyof typeof row.sides] ?? labels[role]),
              label: row.title,
              image: media.image,
              url: media.prototype,
            },
          ]
        : [],
    ),
  );
  const sources = [...new Map(demos.map(item => [item.url, item])).values()];
  const frames = new Map<string, HTMLIFrameElement>();
  chooser.hidden = sources.length < 2;
  let saved = '';
  let active = '';
  let origin = '';
  function show(item: (typeof demos)[number]) {
    const { url } = item;
    const src = url.replace('data:text/html;base64,', 'data:text/html;charset=utf-8;base64,');
    for (const existing of frames.values()) existing.hidden = true;
    let frame = frames.get(url);
    if (!frame) {
      frame = document.createElement('iframe');
      frame.title = item.title;
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.referrerPolicy = 'no-referrer';
      frame.src = src;
      frames.set(url, frame);
      dialog.append(frame);
    }
    frame.hidden = false;
    const href = standalone(location.href, item.id, item.role);
    link.hidden = !href;
    if (href) link.href = href;
    title.textContent = chooser.hidden ? item.title : '交互原型';
    for (const [i, child] of [...chooser.children].entries())
      child.setAttribute('aria-pressed', String(sources[i].url === url));
    reset.onclick = () => {
      frame.src = src;
    };
    if (!dialog.open) {
      origin = item.id;
      const q = new URLSearchParams(location.hash.split('?')[1]);
      saved = q.has('try') ? '#' + item.id : location.hash;
      dialog.showModal();
      chooser.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
    }
    active = '#' + item.id + '?try=' + item.role;
    history.replaceState(null, '', active);
    if (!chooser.hidden) {
      indicator(chooser);
      chooser.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  if (!chooser.hidden)
    for (const [i, item] of sources.entries()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.title = item.title;
      b.setAttribute('aria-label', item.title);
      if (item.image) {
        const image = new Image();
        image.src = item.image;
        image.alt = '';
        b.append(image);
      }
      const name = document.createElement('span');
      name.textContent = sources.filter(s => s.label === item.label).length > 1 ? item.title : item.label;
      const index = document.createElement('small');
      index.textContent = String(i + 1).padStart(2, '0');
      b.append(name, index);
      b.onclick = () => show(item);
      b.onkeydown = e => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
        const n = sources.length;
        const target = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + n) % n;
        e.preventDefault();
        (chooser.children[target] as HTMLButtonElement).focus();
        show(sources[target]);
      };
      chooser.append(b);
    }
  dialog.onclose = () => {
    if (dialog.open) return;
    if (location.hash === active) {
      const hash = active.split('?')[0];
      const changed = hash !== '#' + origin;
      history.replaceState(null, '', changed ? hash : saved || location.pathname + location.search);
      if (changed) window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
    for (const frame of frames.values()) frame.remove();
    frames.clear();
    reset.onclick = null;
  };
  return (url: string, title: string, id: string) => {
    const demo = demos.find(item => item.url === url && item.id === id && item.title === title);
    if (demo) show(demo);
  };
}
