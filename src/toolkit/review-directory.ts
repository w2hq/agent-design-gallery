// Serialized into standalone reports and the Hub task player.
export function reviewDirectory(links: HTMLAnchorElement[], current: () => number) {
  const el = (id: string) => document.getElementById(id)!;
  const btn = (id: string) => el(id) as HTMLButtonElement;
  const root = document.documentElement,
    drawer = el('drawer') as HTMLDialogElement;
  const narrow = matchMedia('(max-width: 880px)');
  if (links.length === 1 && !narrow.matches) root.classList.add('collapsed');
  function panel() {
    if (!narrow.matches && drawer.open) drawer.close();
    if (el('outline').parentElement !== (narrow.matches ? drawer : el('rail')))
      (narrow.matches ? drawer : el('rail')).append(el('outline'));
    btn('directory').setAttribute(
      'aria-expanded',
      String(narrow.matches ? drawer.open : !root.classList.contains('collapsed')),
    );
    const collapsed = narrow.matches ? !drawer.open : root.classList.contains('collapsed');
    el('rail').inert = !narrow.matches && collapsed;
    const strip = el('strip');
    strip.hidden = !collapsed || links.length < 2;
    const entries = el('entries');
    const parent = strip.hidden ? el('outline') : strip;
    if (entries.parentElement !== parent) {
      parent.insertBefore(entries, parent.querySelector('.rail-foot'));
      links[current()].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  function directory() {
    if (root.classList.contains('studio')) studio();
    if (narrow.matches) {
      if (drawer.open) drawer.close();
      else {
        drawer.showModal();
        panel();
        links[current()].focus();
      }
    } else {
      root.classList.add('moving-rail');
      root.classList.toggle('collapsed');
    }
    panel();
  }
  narrow.addEventListener('change', panel);
  el('rail').ontransitionend = event => {
    if (event.target === el('rail')) root.classList.remove('moving-rail');
  };
  drawer.onclose = panel;
  drawer.onclick = e => {
    if (e.target === drawer) drawer.close();
  };
  btn('directory').onclick = directory;
  btn('hide-rail').onclick = () => drawer.close();
  function studio() {
    const on = root.classList.toggle('studio');
    btn('studio').setAttribute('aria-pressed', String(on));
    const label = on ? '退出专注模式' : '专注模式';
    btn('studio').setAttribute('aria-label', label);
    btn('studio').title = label + ' (F)';
    btn('studio')
      .querySelector('use')!
      .setAttribute('href', on ? '#i-Minimize2' : '#i-Maximize2');
  }
  btn('studio').onclick = studio;
  return { drawer, panel, directory, studio };
}
