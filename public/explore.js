import { dataFetch, keyURL } from './auth.js';
import { icon } from './icons.js';
import { initSwitcher } from './switcher.js';
import { mount, bindActions } from './explore-frame.js';
import { splitView } from './explore-split.js';
import { createVariants } from './explore-variants.js';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function glyph(name, size = 16) {
  const node = el('span', 'ex-icon');
  node.innerHTML = icon(name, size);
  return node;
}
function button(title, name, click, caption = '') {
  const node = el('button', 'ex-button');
  node.title = title;
  node.setAttribute('aria-label', title);
  if (name) node.append(glyph(name));
  if (caption) node.append(el('span', '', caption));
  node.onclick = click;
  return node;
}
function href(ref, split = false) {
  const url = new URL(document.baseURI);
  if (ref) url.searchParams.set('show', ref);
  if (split) url.searchParams.set('mode', 'split');
  return url;
}
function original(ref) {
  const url = href();
  if (ref) {
    const [path, form] = ref.split('#');
    url.searchParams.set('asset', path);
    url.searchParams.set('frame', form);
  } else url.searchParams.set('scope', 'all');
  return url.href;
}
function canvas(ref) {
  const title = ref ? '在画布中查看原始 frame' : '全部画布';
  const link = el('a', 'ex-button');
  link.href = original(ref);
  link.title = title;
  link.setAttribute('aria-label', title);
  link.append(glyph(ref ? 'app-window' : 'map'));
  if (!ref) link.append(el('span', '', title));
  return link;
}
function placeholder(host) {
  const status = el('div', 'ex-loading');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-label', '加载中');
  host.append(status);
  return error => {
    if (error?.name === 'AbortError' || !error) status.remove();
    else {
      status.className = 'ex-failure';
      status.textContent = error.message;
    }
  };
}

export function start(config) {
  const { title } = config;
  let { entries, actions, parts } = config;
  const states = new Map();
  function register(gallery) {
    ({ entries, actions, parts } = gallery);
    for (const entry of entries) for (const state of entry.states) states.set(state.frame, { ...state, entry });
  }
  if (entries[0].states) register(config);
  const root = document.querySelector('.gallery');
  root.id = 'explore';
  const top = el('header', 'ex-top'),
    left = el('div', 'ex-side'),
    right = el('div', 'ex-side ex-tools'),
    modes = el('div', 'ex-modes');
  top.append(left, modes, right);
  const body = el('main', 'ex-body');
  root.replaceChildren(top, body);
  const directory = el('button', 'picker');
  directory.id = 'app-directory';
  const mark = el('img');
  mark.src = 'favicon.svg';
  mark.width = 26;
  mark.height = 26;
  mark.alt = '';
  directory.append(mark, el('span', 'directory-name', title));
  left.append(directory);
  void initSwitcher();
  let pending,
    index,
    active,
    dispose = () => {},
    closeMenu = () => {},
    homeScroll = 0;
  function ensureIndex() {
    const route = actions ? 'explore-index' : 'explore-index?gallery';
    pending ??= dataFetch(route)
      .then(response => (response.status === 409 ? dataFetch(route) : response))
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw Error(data.error || '资产索引加载失败');
        if (data.revision !== config.revision) {
          location.reload();
          throw new DOMException('Gallery changed', 'AbortError');
        }
        if (data.gallery) register(data.gallery);
        index = data;
        return data;
      })
      .catch(error => {
        pending = null;
        throw error;
      });
    return pending;
  }
  const library = button('搜索全部设计资产', 'search', () => choose(), '全部资产');
  library.append(el('kbd', '', /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'));
  function navigate(ref, split = false) {
    if (ref === 'back') {
      back();
      return;
    }
    if (!active) homeScroll = body.scrollTop;
    const url = href(ref, split);
    if (ref && active && states.get(ref)?.entry && states.get(ref).entry === states.get(active.ref)?.entry)
      url.hash = location.hash;
    history.pushState({ explore: true }, '', url);
    render();
  }
  function back() {
    if (history.state?.explore) history.back();
    else navigate();
  }
  function choose(entry) {
    closeMenu();
    const dialog = el('aside', 'ex-dialog');
    const heading = entry ? entry.title + ' · 页面状态' : '全部设计资产';
    dialog.setAttribute('aria-label', heading);
    const search = el('input');
    search.type = 'search';
    search.placeholder = entry ? '查找页面状态' : '搜索界面、组件、文件或 frame';
    search.setAttribute('aria-label', search.placeholder);
    const head = el('div', 'ex-find');
    const trigger = document.activeElement;
    const outside = event => {
      if (!dialog.contains(event.target)) close();
    };
    const close = () => {
      document.removeEventListener('pointerdown', outside, true);
      teardown();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
    head.append(glyph('search', 19), search, button('关闭', 'x', close));
    const tabs = el('div', 'ex-filters');
    const content = el('div', 'ex-picker'),
      list = el('div', 'ex-results'),
      sample = el('div', 'ex-sample');
    const preview = el('div', 'ex-proof'),
      info = el('div', 'ex-info');
    sample.append(preview, info);
    content.append(list, sample);
    dialog.append(head, tabs, content);
    root.append(dialog);
    let current,
      cleanup = () => {},
      timer,
      category = '';
    function focus(row, ref) {
      if (current === row) return;
      current?.removeAttribute('data-selected');
      current = row;
      row.dataset.selected = 'true';
      info.textContent = ref;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        cleanup();
        preview.replaceChildren();
        const done = placeholder(preview);
        try {
          const result = await mount(preview, ref);
          if (row !== current || !dialog.isConnected) result.dispose();
          else {
            result.iframe.inert = true;
            cleanup = result.dispose;
          }
          done();
        } catch (error) {
          done(error);
        }
      }, 85);
    }
    const teardown = () => {
      clearTimeout(timer);
      cleanup();
      dialog.remove();
      current = null;
      if (closeMenu === close) closeMenu = () => {};
    };
    closeMenu = close;
    document.addEventListener('pointerdown', outside, true);
    dialog.dataset.dock = entry ? 'left' : 'right';
    search.focus();
    function draw(rows) {
      const labels = { surfaces: '界面', modules: '模块', components: '组件' };
      const layer = ref => ref.split('/')[0];
      const layers = new Set(rows.map(layer));
      function filter() {
        current = null;
        list.replaceChildren();
        const query = search.value.toLowerCase().trim().split(/\s+/);
        let selected;
        for (const ref of rows) {
          if (category && layer(ref) !== category) continue;
          const state = states.get(ref);
          const [source, frame] = ref.split('#');
          const text = state?.title || frame;
          const key = [ref, state?.entry.title, text, ...(owners.get(ref) ?? [])].join(' ').toLowerCase();
          if (!query.every(word => key.includes(word))) continue;
          const row = el('button', 'ex-row');
          const names = el('span', 'ex-name');
          names.append(el('strong', '', text), el('small', '', state ? state.entry.title + ' / ' + frame : source));
          row.append(
            glyph(layer(ref) === 'surfaces' ? 'app-window' : layer(ref) === 'modules' ? 'layers' : 'component'),
            names,
          );
          if (ref === active?.ref) {
            row.append(glyph('check'));
            row.setAttribute('aria-current', 'true');
            selected = row;
          }
          row.dataset.ref = ref;
          row.onclick = () => {
            close();
            if (ref !== active?.ref) navigate(ref, !!active?.split);
          };
          row.onpointerenter = row.onfocus = () => focus(row, ref);
          list.append(row);
        }
        const initial = selected || list.firstChild;
        if (initial) {
          focus(initial, initial.dataset.ref);
          initial.scrollIntoView({ block: 'nearest' });
        } else {
          list.append(el('p', 'ex-empty', '没有匹配的设计资产'));
          info.textContent = '';
          preview.replaceChildren();
          clearTimeout(timer);
          cleanup();
        }
      }
      if (entry) tabs.append(el('strong', '', heading + ' · ' + rows.length));
      else
        for (const k of ['', ...layers]) {
          const n = k ? rows.filter(r => layer(r) === k).length : rows.length;
          const b = el('button', '', (k ? labels[k] || k : '全部') + ' ' + n);
          b.setAttribute('aria-pressed', !k);
          b.onclick = () => {
            category = k;
            for (const tab of tabs.children) tab.setAttribute('aria-pressed', tab === b);
            filter();
          };
          tabs.append(b);
        }
      search.oninput = filter;
      dialog.onkeydown = e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
          return;
        }
        if (e.key === 'Enter' && e.target === search) {
          e.preventDefault();
          current?.click();
        }
        if (['ArrowUp', 'ArrowDown'].includes(e.key) && current) {
          e.preventDefault();
          const next = e.key === 'ArrowDown' ? current.nextElementSibling : current.previousElementSibling;
          if (next) {
            focus(next, next.dataset.ref);
            next.scrollIntoView({ block: 'nearest' });
          }
        }
      };
      filter();
    }
    const owners = new Map();
    if (entry) draw(entry.states.map(s => s.frame));
    else {
      const done = placeholder(list);
      ensureIndex()
        .then(data => {
          done();
          if (!dialog.isConnected) return;
          const refs = new Set(states.keys());
          for (const frame of data.frames) {
            const ref = frame.source + '#' + frame.name;
            refs.add(ref);
            owners.set(ref, frame.owners);
          }
          draw([...refs]);
        })
        .catch(done);
    }
  }

  function gallery() {
    document.title = title + ' · Gallery';
    left.replaceChildren(directory);
    right.replaceChildren(library, canvas());
    const home = el('div', 'ex-home');
    const heading = el('div', 'ex-heading');
    heading.append(el('h1', '', title + ' Gallery'));
    const grid = el('div', 'ex-grid');
    const removers = [];
    const counts = new Map();
    home.append(heading, grid);
    body.append(home);
    for (const entry of entries) {
      const card = el('a', 'ex-card');
      card.href = href(entry.cover);
      card.onclick = e => {
        if (!actions || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(entry.cover);
      };
      const cover = el('div', 'ex-cover'),
        thumbnail = el('div', 'ex-thumb');
      thumbnail.inert = true;
      cover.append(thumbnail);
      const description = el('div', 'ex-desc');
      const caption = el('div', 'ex-caption');
      const count = el('span', 'ex-badge');
      count.hidden = true;
      counts.set(entry.cover, count);
      caption.append(el('h2', '', entry.title), count);
      description.append(caption, el('p', '', entry.description));
      card.append(cover, description);
      grid.append(card);
      const done = placeholder(cover);
      mount(thumbnail, entry.cover)
        .then(result => {
          done();
          if (!home.isConnected) {
            result.dispose();
            return;
          }
          removers.push(result.dispose);
        })
        .catch(done);
    }
    body.scrollTop = homeScroll;
    dispose = () => {
      for (const remove of removers) remove();
    };
    ensureIndex()
      .then(() => {
        for (const entry of entries) {
          const count = counts.get(entry.cover);
          count.textContent = entry.states.length + ' 个状态';
          count.hidden = false;
        }
      })
      .catch(error => {
        if (error.name !== 'AbortError') heading.append(el('span', 'ex-failure', error.message));
      });
  }

  function scene(ref, initialSplit) {
    const state = states.get(ref);
    const name = state?.title ?? ref.split('#').at(-1);
    const entry = state?.entry;
    document.title = name + ' · ' + title;
    const context = { ref, split: false };
    active = context;
    const home = button('功能入口', 'layout-grid', () => navigate());
    const previous = button('返回上个界面', 'arrow-left', back);
    const select = button(entry ? '切换页面状态' : '查找设计资产', '', () => choose(entry));
    select.classList.add('ex-current');
    if (entry) select.append(el('span', 'ex-section', entry.title), glyph('chevron-right', 14));
    select.append(el('strong', '', name), glyph('chevron-down', 14));
    left.replaceChildren(home);
    if (history.state?.explore) left.append(previous);
    left.append(select);
    const play = button('交互', 'play', () => toggle(false), '交互');
    const split = button('拆解', 'layers', () => toggle(true), '拆解');
    modes.append(play, split);
    const hints = button('显示交互位置', 'scan', () => {
      const on = live.iframe.contentDocument.body.toggleAttribute('data-adg-hints');
      hints.setAttribute('aria-pressed', on);
    });
    hints.hidden = true;
    const source = button('当前设计来源', 'file', async () => {
      const playing = !context.split;
      if (playing) await toggle(true);
      if (active === context)
        splitter?.expand(
          '',
          live.iframe.contentDocument.querySelector('[data-adg-frame]'),
          true,
          playing ? () => toggle(false) : undefined,
        );
    });
    right.replaceChildren(
      hints,
      button('搜索全部设计资产', 'search', () => choose()),
      source,
      canvas(ref),
    );
    const stage = el('div', 'ex-stage'),
      view = el('div', 'ex-view'),
      trail = el('div', 'ex-trail'),
      host = el('div', 'ex-split');
    host.hidden = trail.hidden = true;
    stage.append(view, trail, host);
    body.append(stage);
    let live, model, splitter;
    const done = placeholder(stage);
    play.disabled = split.disabled = source.disabled = true;
    async function variants() {
      if (!model) {
        let data;
        try {
          data = index ?? (await ensureIndex());
        } catch (error) {
          placeholder(stage)(error);
          return;
        }
        if (context !== active) return;
        model ??= createVariants({
          index: data,
          parts,
          getTitle: id => states.get(id)?.title,
          mount,
          openFrame: r => navigate(r),
          original,
          ref,
        });
      }
      return model;
    }
    let transition = 0;
    async function toggle(on) {
      if (!live || context !== active || (context.split === on && play.hasAttribute('aria-pressed'))) return;
      const version = ++transition;
      context.split = on;
      const url = href(ref, on);
      url.hash = location.hash;
      history.replaceState(history.state, '', url);
      play.setAttribute('aria-pressed', !on);
      split.setAttribute('aria-pressed', on);
      hints.hidden = on || !context.actions;
      splitter?.destroy();
      splitter = null;
      view.inert = on;
      stage.classList.toggle('separated', on);
      host.hidden = trail.hidden = !on;
      if (!on) return;
      const finish = placeholder(host);
      const library = await variants();
      finish();
      if (version !== transition || !context.split || context !== active) return;
      if (!library) {
        void toggle(false);
        return;
      }
      splitter = splitView({
        host,
        frame: live.iframe,
        parts,
        model: library,
        onDepth(names, go, current) {
          trail.replaceChildren();
          for (const [level, label] of [entry?.title ?? name, ...names].entries()) {
            if (level) trail.append(glyph('chevron-right', 14));
            if (level === names.length) trail.append(el('strong', '', label));
            else trail.append(button(label, '', () => go(level), label));
          }
          if (current.count)
            trail.append(
              button(
                '查看当前组件的形态',
                'layout-grid',
                () => splitter.expand(current.key, current.node),
                '形态 ' + current.count,
              ),
            );
          else if (current.key)
            trail.append(button('查看当前组件的来源', 'file', () => splitter.expand(current.key, current.node, true)));
        },
      });
    }
    context.escape = () => {
      if (context.split) {
        if (!splitter?.back()) void toggle(false);
      } else back();
    };
    mount(view, ref)
      .then(result => {
        done();
        if (active !== context) {
          result.dispose();
          return;
        }
        live = result;
        live.iframe.title = name;
        context.actions = bindActions(live.iframe, ref, actions, navigate, keydown).size;
        play.disabled = split.disabled = source.disabled = false;
        void toggle(initialSplit);
      })
      .catch(done);
    dispose = () => {
      splitter?.destroy();
      live?.dispose();
    };
  }
  function render() {
    closeMenu();
    dispose();
    active = null;
    modes.replaceChildren();
    body.replaceChildren();
    body.scrollTop = 0;
    const query = new URLSearchParams(location.search);
    let ref = query.get('show');
    if (ref && !states.has(ref)) {
      const old = entries.find(entry => Object.hasOwn(entry.aliases ?? {}, ref));
      if (old) {
        const url = href(old.cover, query.get('mode') === 'split');
        url.hash = old.aliases[ref];
        ref = old.cover;
        history.replaceState(history.state, '', url);
      }
    }
    if (ref) scene(ref, query.get('mode') === 'split');
    else gallery();
  }
  function keydown(e) {
    if (e.defaultPrevented || document.querySelector('dialog[open],:popover-open')) return;
    if (e.key === 'Escape' && root.querySelector('.ex-dialog')) {
      e.preventDefault();
      closeMenu();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      choose();
    } else if (e.key === 'Escape' && active) {
      e.preventDefault();
      active.escape();
    }
  }
  window.addEventListener('keydown', keydown);
  window.addEventListener('popstate', render);
  render();
  const events = new EventSource(keyURL('events'));
  events.onmessage = e => {
    const data = JSON.parse(e.data);
    if (data.changed || (data.revision != null && data.revision !== config.revision)) location.reload();
  };
  window.addEventListener('pagehide', () => events.close(), { once: true });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
}
