import type { ReviewShare } from '../hub/review-shares.ts';

// Serialized only into the authenticated Hub player.
export function shareView(cleanUrl: () => URL, position: () => string, glyph: (name: string) => SVGSVGElement) {
  const el = (id: string) => document.getElementById(id)!;
  const panel = el('sharing'),
    status = el('share-status'),
    result = el('share-result'),
    list = el('share-manage');
  const input = el('share-note') as HTMLInputElement;
  const periods = [...panel.querySelectorAll<HTMLButtonElement>('[data-hours]')];
  const when = (ms: number) =>
    new Date(ms).toLocaleString('zh-CN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  const state = (link: ReviewShare) => (link.revokedAt ? 2 : link.expiresAt <= Date.now() ? 1 : 0);
  let hours = 24,
    origin = location.origin,
    links: ReviewShare[] = [],
    busy = false;
  let issued: ReviewShare | undefined;
  const page = cleanUrl();
  const review = page.searchParams.get('review') ?? page.pathname;
  const route = location.pathname === '/' ? review : location.pathname;
  const source = /^\/p\/([\w-]+)\/review\/task-([0-9a-f]{64})\.html$/.exec(route);
  const gallery = document.querySelector<HTMLAnchorElement>('#gallery-submit');
  const hint = document.getElementById('gallery-cli');
  if (source && gallery) {
    const url = new URL(gallery.href);
    url.searchParams.set('review', source[2]);
    url.searchParams.set('source', source[1]);
    gallery.href = url.href;
    gallery.hidden = false;
  }
  if (source && hint) {
    hint.querySelector('code span')!.textContent = source[2];
    hint.hidden = false;
  }
  const url = (link: ReviewShare) => origin + '/s/' + link.id + link.position;
  const active = () => links.filter(l => !state(l));
  function message(text: string) {
    status.textContent = text;
    status.hidden = !text;
  }
  function refresh() {
    el('share-until').textContent = when(Date.now() + hours * 3600000) + ' 到期';
    el('share-count').textContent = String(active().length);
    for (const b of periods) b.setAttribute('aria-pressed', String(Number(b.dataset.hours) === hours));
  }
  function show(view: 'create' | 'manage' | 'result') {
    for (const id of ['create', 'manage', 'result']) el('share-' + id).hidden = id !== view;
    el('new-share').setAttribute('aria-pressed', String(view !== 'manage'));
    el('manage-shares').setAttribute('aria-pressed', String(view === 'manage'));
    if (view === 'manage') renderList();
    message('');
    panel.scrollTop = 0;
    refresh();
  }
  async function update(action: 'create' | 'list' | 'revoke', id?: string) {
    if (busy) return;
    busy = true;
    const issue = el('issue') as HTMLButtonElement;
    issue.disabled = true;
    list.inert = true;
    message('');
    try {
      const key = new URLSearchParams(location.search).get('key') || localStorage.getItem('adg-key');
      const settings = action === 'create' ? { hours, note: input.value, position: position() } : { id };
      const response = await fetch('/api/review-shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ review, action, ...settings }),
        redirect: 'error',
      });
      if (!response.ok) {
        message(response.status === 401 ? '授权已失效，请刷新评审并重新输入 ADG key。' : '操作失败，请刷新后重试。');
        return;
      }
      const data: { links: ReviewShare[]; created?: string; origin?: string } = await response.json();
      origin = data.origin || location.origin;
      links = data.links;
      refresh();
      if (action === 'create') {
        issued = links.find(link => link.id === data.created);
        if (!issued) throw Error();
        input.value = '';
        if (!el('extra').hidden) el('add-note').click();
        show('result');
        const field = result.querySelector('input')!;
        field.value = url(issued);
        field.onclick = () => field.select();
        result.querySelector('p')!.textContent = when(issued.expiresAt) + ' 到期 · 仅限本批次';
        result.querySelector('h2')!.focus();
        await copy(issued);
      } else {
        if (!list.hidden) renderList();
        if (action === 'revoke') message('已撤销，其他链接不受影响。');
      }
    } catch {
      message(
        action === 'create' ? '未能确认创建结果，请在「管理链接」中查看。' : '暂时无法更新链接，请重新打开分享面板。',
      );
    } finally {
      busy = false;
      issue.disabled = false;
      list.inert = false;
    }
  }
  async function copy(link?: ReviewShare) {
    if (link && state(link)) {
      show('manage');
      message('链接已失效，请重新创建。');
      return;
    }
    page.hash = position();
    const href = link ? url(link) : page.href;
    try {
      await navigator.clipboard.writeText(href);
      message(link ? '已复制限时链接' : '已复制内部链接，访问时仍需 ADG key。');
    } catch {
      message('无法写入剪贴板，请手动复制。');
      const field = document.createElement('input');
      field.readOnly = true;
      field.setAttribute('aria-label', '手动复制链接');
      field.value = href;
      status.append(field);
      field.select();
    }
  }
  function renderList() {
    list.replaceChildren();
    function text(tag: string, cls: string, label: string) {
      const node = document.createElement(tag);
      node.className = cls;
      node.textContent = label;
      list.append(node);
      return node;
    }
    const live = active();
    text('p', 'sub', live.length ? '仅显示本批次的链接。再次复制不会延长有效期。' : '当前没有有效链接。');
    if (!live.length) text('button', 'pill', '新建限时链接').onclick = () => show('create');
    function row(link: ReviewShare) {
      const s = state(link);
      const r = text('div', 'rec' + (s ? ' stale' : ''), '');
      r.innerHTML =
        '<span class="cap"></span><div class="stretch"><strong></strong><div class="sub"></div></div><div class="lineup"></div>';
      r.firstElementChild!.append(glyph(['Link2', 'Clock3', 'Link2Off'][s]));
      const label = link.note || '分享链接 · ' + link.id.slice(-6);
      r.querySelector('strong')!.textContent = label;
      r.querySelector('.sub')!.textContent =
        s === 2
          ? '已撤销 · ' + when(link.revokedAt!)
          : s === 1
            ? '已过期 · ' + when(link.expiresAt)
            : when(link.expiresAt) + ' 到期';
      function action(name: string, icon: string, run: () => void) {
        const button = document.createElement('button');
        button.className = 'tool';
        button.title = name;
        button.setAttribute('aria-label', name + ' · ' + label);
        button.append(glyph(icon));
        button.onclick = run;
        r.lastElementChild!.append(button);
        return button;
      }
      action('访客预览', 'Eye', () => preview(link));
      if (s) return;
      action('复制链接', 'Copy', () => copy(link));
      const revoke = action('撤销链接', 'Link2Off', () => {
        list.querySelector('.confirm')?.remove();
        message('');
        const box = document.createElement('div');
        box.className = 'confirm';
        box.innerHTML =
          '<b>撤销这条链接？</b><p class="sub">这条链接将立即失效，撤销后无法恢复。</p><div class="lineup"><button class="pill">取消</button><button class="pill remove">确认撤销</button></div>';
        r.after(box);
        const [cancel, ok] = box.querySelectorAll('button');
        cancel.onclick = () => {
          box.remove();
          revoke.focus();
        };
        ok.onclick = () => update('revoke', link.id);
        cancel.focus();
        box.scrollIntoView({ block: 'nearest' });
      });
      revoke.classList.add('danger');
    }
    live.forEach(row);
    const past = links
      .filter(link => state(link))
      .sort((a, b) => (b.revokedAt || b.expiresAt) - (a.revokedAt || a.expiresAt));
    if (past.length) {
      text('div', 'sub sep', '已失效');
      past.forEach(row);
    }
  }
  const modes = [...document.querySelectorAll<HTMLButtonElement>('#visitor button:not(#return-share)')];
  const guest = el('guest'),
    empty = el('visitor-empty');
  let returning = false,
    previousPosition = '';
  function display(i: number) {
    empty.hidden = i === 0;
    empty.querySelector('h2')!.textContent = i === 2 ? '分享链接已撤销' : '分享链接已过期';
    modes.forEach((b, n) => b.setAttribute('aria-pressed', String(i === n)));
    for (const area of document.querySelectorAll<HTMLElement>('.bar,.workspace,#strip')) area.inert = i !== 0;
  }
  function preview(link?: ReviewShare) {
    panel.hidePopover();
    document.documentElement.classList.add('preview-share');
    el('visitor').hidden = guest.hidden = false;
    guest.querySelector('time')!.textContent = when(link?.expiresAt ?? Date.now() + hours * 3600000) + ' 到期';
    const i = link ? state(link) : 0;
    previousPosition = position();
    if (link) location.hash = link.position;
    display(i);
    modes[i].focus();
  }
  modes.forEach((b, i) => (b.onclick = () => display(i)));
  el('return-share').onclick = () => {
    display(0);
    document.documentElement.classList.remove('preview-share');
    el('visitor').hidden = guest.hidden = true;
    if (position() !== previousPosition) location.hash = previousPosition;
    returning = true;
    panel.showPopover();
  };
  for (const b of periods)
    b.onclick = () => {
      hours = Number(b.dataset.hours);
      refresh();
    };
  el('add-note').onclick = () => {
    const open = el('extra').hidden;
    el('extra').hidden = !open;
    el('add-note').setAttribute('aria-expanded', String(open));
    el('add-note').querySelector('span')!.textContent = open ? '收起备注' : '添加备注';
    if (open) input.focus();
    else input.value = '';
  };
  el('new-share').onclick = () => show('create');
  el('manage-shares').onclick = () => {
    show('manage');
    void update('list');
  };
  el('issue').onclick = () => update('create');
  el('copy-again').onclick = () => copy(issued);
  el('internal').onclick = () => copy();
  el('share-preview').onclick = () => preview();
  el('see-share').onclick = () => preview(issued);
  panel.addEventListener('beforetoggle', event => {
    const open = (event as ToggleEvent).newState === 'open';
    el('copy-link').setAttribute('aria-expanded', String(open));
    if (!open) return;
    if (!returning) show('create');
    returning = false;
    void update('list');
  });
  setInterval(() => {
    if (!panel.matches(':popover-open')) return;
    if (!result.hidden && issued && state(issued)) show('manage');
    if (!list.hidden && active().length !== Number(el('share-count').textContent)) renderList();
    refresh();
  }, 15000);
}
