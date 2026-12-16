import type { Role, TaskItem } from './task-contract.ts';
import type { StageState } from './task-stage.ts';

// Serialized with the offline player. Only compare the images that belong to the chosen versions.
export function taskNavigation(
  item: TaskItem,
  state: StageState,
  live: Role | undefined,
  labels: Record<string, string>,
  button: (label: string, icon: string, select: () => void) => HTMLButtonElement,
  select: (mode: string, live?: Role) => void,
) {
  const modes = document.getElementById('modes')!;
  const actions = document.getElementById('actions')!;
  const options = document.getElementById('pairs')!;
  const sides = Object.keys(item.sides) as Role[];
  const multiple = sides.length > 1;
  const last = sides.at(-1)!;
  const first = sides.at(-2)!;
  const all = state.pair === 'all' && sides.length > 2;
  const left = state.pair === 'before' && sides.length > 2 ? 'before' : first;
  const pair = all ? sides : [left, last];
  const aligned = !state.crop || Array.isArray(item.focus);
  const images = multiple ? pair.map(role => item.sides[role]?.image) : [];
  // The IHDR dimensions are also available in archived reports without capture metadata.
  const size = (image: string) => {
    const start = image.indexOf(',') + 1;
    return atob(image.slice(start, start + 32)).slice(16, 24);
  };
  const wipe =
    multiple && !all && aligned && !state.film && images[0] && images[1] && size(images[0]) === size(images[1]);
  const diff = !all && left === first && item.difference && aligned && !state.film;
  if (
    !sides.includes(state.mode as Role) &&
    !(state.mode === 'split' && wipe) &&
    !(state.mode === 'difference' && diff)
  )
    state.mode = multiple ? 'compare' : (sides[0] ?? '');
  const comparing = multiple && !live && !sides.includes(state.mode as Role);
  const active = live ?? (comparing ? undefined : (state.mode as Role));
  const visible = active ? [active] : multiple ? pair : [];
  const media = visible.map(role => item.sides[role]!);
  const still = document.getElementById('still')!;
  const movie = document.getElementById('movie')!;
  const format = document.getElementById('format')!;
  const canReplay = media.some(m => m.video && m.image);
  const canTry = active && item.sides[active]?.prototype;
  still.hidden = !media.some(m => m.image);
  movie.hidden = !canReplay && !(canTry && media.some(m => m.video));
  still.setAttribute('aria-pressed', String(!live && !state.film));
  movie.setAttribute('aria-pressed', String(!live && state.film));
  format.querySelector('[data-demo]')?.remove();
  if (active && canTry) {
    const start = button('交互原型', 'MousePointer2', () => select(active, active));
    start.dataset.demo = active;
    start.setAttribute('aria-pressed', String(!!live));
    format.prepend(start);
  }
  format.hidden = format.querySelectorAll('button:not([hidden])').length < 2 || state.mode === 'difference';
  const make = (id: string, text: string, icon: string, pressed: boolean, action: () => void) => {
    const b = button(text, icon, action);
    b.dataset.mode = id;
    b.setAttribute('aria-pressed', String(pressed));
    return b;
  };
  modes.hidden = !multiple;
  modes.replaceChildren();
  actions.replaceChildren();
  options.hidePopover();
  options.replaceChildren();
  if (!multiple) return visible;
  for (const role of sides) {
    const side = item.sides[role]!;
    modes.append(
      make(role, labels[role], '', active === role, () => {
        if (active === role) return;
        select(role, side.prototype ? role : undefined);
      }),
    );
  }
  const name =
    last !== 'implemented' || item.labels?.[left] || item.labels?.[last]
      ? '对照'
      : left === 'before'
        ? '改动前后'
        : '设计与实现';
  const choices = sides.length > 2;
  const compare = make(
    'compare',
    comparing ? (all ? '全部版本' : name) : '对照',
    comparing ? '' : 'Columns2',
    comparing,
    () => {
      if (!comparing) {
        state.pair = active === 'before' && choices ? 'before' : '';
        select(active === 'before' ? 'split' : 'compare');
      } else if (choices) options.togglePopover({ source: compare });
    },
  );
  if (choices && comparing) {
    compare.title = '选择对照版本';
    compare.setAttribute('aria-controls', 'pairs');
    compare.setAttribute('aria-expanded', 'false');
    compare.append(document.getElementById('chevron')!.firstElementChild!.cloneNode(true));
    options.ontoggle = () => compare.setAttribute('aria-expanded', String(options.matches(':popover-open')));
    options.onbeforetoggle = () => {
      const bounds = compare.getBoundingClientRect();
      options.style.left = Math.max(8, Math.min(innerWidth - 236, bounds.left + bounds.width / 2 - 114)) + 'px';
      options.style.bottom = innerHeight - bounds.top + 10 + 'px';
    };
    for (const [value, title] of [
      ['', labels[first] + ' → ' + labels[last]],
      ['before', labels.before + ' → ' + labels[last]],
      ['all', '全部版本'],
    ]) {
      const current = value === state.pair;
      const entry = button(title, current ? 'Check' : '', () => {
        state.pair = value;
        state.split = 50;
        select(value === 'before' ? 'split' : 'compare');
      });
      entry.setAttribute('aria-pressed', String(current));
      options.append(entry);
    }
  }
  modes.append(compare);
  if (comparing) {
    for (const mode of ['compare', ...(wipe ? ['split'] : []), ...(diff ? ['difference'] : [])]) {
      const icon = mode === 'compare' ? 'Columns2' : mode === 'split' ? 'SquareSplitHorizontal' : 'Blend';
      const stacked = mode === 'compare' && matchMedia('(max-width:720px)').matches;
      const b = make(
        mode === 'compare' ? 'parallel' : mode,
        stacked ? '上下' : labels[mode],
        stacked ? 'Rows2' : icon,
        state.mode === mode,
        () => select(mode),
      );
      if (mode === 'split') b.setAttribute('aria-label', '滑动对照');
      actions.append(b);
    }
    if (actions.children.length === 1) actions.replaceChildren();
  }
  return visible;
}
