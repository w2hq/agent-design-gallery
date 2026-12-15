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
function localState() {
  const params = new URLSearchParams(location.hash.slice(1));
  params.delete('trail');
  params.delete('locate');
  return params;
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
  const title = ref?.includes('.scene#') ? '在画布中查看场景' : ref ? '在画布中查看原始 frame' : '全部画布';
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
    for (const family of gallery.families) family.local = true;
    for (const entry of [...entries, ...gallery.families]) {
      for (const state of [...entry.states, ...entry.variants]) states.set(state.frame, { ...state, entry });
    }
  }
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
    const route = 'explore-index?gallery';
    pending ??= dataFetch(route)
      .then(response => (response.status === 409 ? dataFetch(route) : response))
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw Error(data.error || '资产索引加载失败');
        if (data.revision !== config.revision) {
          location.reload();
          throw new DOMException('Gallery changed', 'AbortError');
        }
        register(data.gallery);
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
  function resolvePreset(url, ref) {
    const preset = index?.gallery.presets[ref];
    if (!preset) return ref;
    const params = new URLSearchParams(url.hash.slice(1));
    for (const [key, value] of new URLSearchParams(preset.state)) params.set(key, value);
    url.searchParams.set('show', preset.frame);
    url.hash = params.toString();
    return preset.frame;
  }
  function selectedRefs() {
    const params = localState();
    const selected = new Set();
    for (const variant of states.get(active?.ref)?.entry.variants ?? []) {
      if (
        variant.stateOf === active?.ref &&
        variant.preset &&
        [...new URLSearchParams(variant.preset)].every(([k, value]) => params.get(k) === value)
      )
        selected.add(variant.frame);
    }
    if (!selected.size) selected.add(active?.ref);
    return selected;
  }
  function navigate(ref, split = false, ownerKey) {
    if (ref === 'back') {
      back();
      return;
    }
    if (!active) homeScroll = body.scrollTop;
    const url = href(ref, split);
    const same = ref && active && states.get(ref)?.entry && states.get(ref).entry === states.get(active.ref)?.entry;
    const params = same ? localState() : new URLSearchParams();
    if (!ownerKey) {
      for (const variant of states.get(ref)?.entry.variants ?? []) {
        if (variant.stateOf === ref && variant.preset)
          for (const key of new URLSearchParams(variant.preset).keys()) params.delete(key);
      }
    }
    if (ownerKey) params.set('locate', ownerKey);
    url.hash = params.toString();
    resolvePreset(url, ref);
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
    const heading = entry ? entry.title + (entry.local ? ' · 形态' : ' · 页面状态') : '全部设计资产';
    dialog.setAttribute('aria-label', heading);
    const search = el('input');
    search.type = 'search';
    search.placeholder = entry?.local ? '查找形态' : entry ? '查找页面状态' : '搜索界面、组件、文件或 frame';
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
            (result.image ?? result.iframe).inert = true;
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
      const labels = { scenes: '场景', surfaces: '界面', modules: '模块', components: '组件' };
      const layer = ref => ref.split('/')[0];
      const layers = new Set(rows.map(layer));
      const sections = new Map();
      const records = rows.map(ref => {
        const state = states.get(ref);
        const [source, frame] = ref.split('#');
        const title = state?.title || index?.gallery.presets[ref]?.title || frame;
        const keys = owners.get(ref) ?? [];
        const group = state?.group;
        const record = {
          ref,
          state,
          source,
          frame,
          title,
          keys,
          search: [ref, state?.entry.title, group, title, ...keys].join(' ').toLowerCase(),
        };
        if (entry && group && !state.stateOf) {
          if (!sections.has(group)) sections.set(group, []);
          sections.get(group).push(record);
        }
        return record;
      });
      const branches = new Map();
      for (const record of records) {
        const parent = record.state?.stateOf;
        if (!parent) continue;
        if (!branches.has(parent)) branches.set(parent, []);
        branches.get(parent).push(record);
      }
      const selectedIds = selectedRefs();
      const parent = states.get([...selectedIds][0])?.stateOf;
      const expanded = new Set([states.get(parent ?? active?.ref)?.group]);
      const opened = new Set([parent]);
      function filter() {
        current = null;
        list.replaceChildren();
        const query = search.value.toLowerCase().trim();
        const words = query.split(/\s+/);
        let selected;
        function append({ ref, state, source, frame, title, keys }) {
          const row = el('button', 'ex-row');
          const names = el('span', 'ex-name');
          const locate =
            !entry &&
            state &&
            !state.entry.local &&
            query &&
            keys.find(key => words.includes(key.split('#').pop().toLowerCase()) && !parts?.[key]?.transparent);
          const detail = locate
            ? '定位 ' + locate.split('#').pop() + ' · ' + state.entry.title
            : state
              ? [entry ? null : state.entry.title, state.group, frame].filter(Boolean).join(' / ')
              : source;
          names.append(el('strong', '', title));
          if (detail && detail !== title) names.append(el('small', '', detail));
          row.append(
            glyph(
              locate
                ? 'scan'
                : layer(ref) === 'surfaces'
                  ? 'app-window'
                  : layer(ref) === 'modules'
                    ? 'layers'
                    : 'component',
            ),
            names,
          );
          if (selectedIds.has(ref)) {
            row.append(glyph('check'));
            row.setAttribute('aria-current', 'true');
            selected = row;
          }
          row.dataset.ref = ref;
          row.onclick = () => {
            close();
            if (locate || !selectedIds.has(ref)) navigate(ref, !!locate || !!active?.split, locate);
          };
          row.onpointerenter = row.onfocus = () => focus(row, ref);
          list.append(row);
        }
        function branch(record) {
          append(record);
          const children = branches.get(record.ref);
          if (!children) return;
          const open = opened.has(record.ref);
          const toggle = button(
            record.title + '的形态',
            'chevron-right',
            () => {
              if (open) opened.delete(record.ref);
              else opened.add(record.ref);
              const y = list.scrollTop;
              filter();
              list.scrollTop = y;
              [...list.querySelectorAll('.ex-branch')]
                .find(b => b.dataset.parent === record.ref)
                ?.focus({ preventScroll: true });
            },
            String(children.length),
          );
          toggle.classList.add('ex-branch');
          toggle.dataset.parent = record.ref;
          toggle.setAttribute('aria-expanded', open);
          list.lastElementChild.classList.add('ex-has-branch');
          list.append(toggle);
          if (open)
            for (const child of children) {
              append(child);
              list.lastElementChild.classList.add('ex-child');
            }
        }
        if (entry?.local && !query) {
          for (const record of records) append(record);
        } else if (entry && !query) {
          for (const record of records) if (!record.state?.group && !record.state?.stateOf) branch(record);
          for (const [name, items] of sections) {
            if (items.length === 1 && entry.variants.length) {
              branch(items[0]);
              continue;
            }
            const header = el('button', 'ex-group');
            header.append(glyph('chevron-right', 14), el('strong', '', name), el('span', '', String(items.length)));
            header.setAttribute('aria-expanded', expanded.has(name));
            header.onclick = () => {
              if (expanded.has(name)) expanded.delete(name);
              else expanded.add(name);
              const y = list.scrollTop;
              filter();
              list.scrollTop = y;
              [...list.querySelectorAll('.ex-group')]
                .find(h => h.querySelector('strong').textContent === name)
                ?.focus({ preventScroll: true });
            };
            list.append(header);
            if (expanded.has(name)) for (const item of items) branch(item);
          }
        } else {
          const hits = records.filter(
            record =>
              (query || (!record.state?.stateOf && !index?.gallery.presets[record.ref])) &&
              (!category || layer(record.ref) === category) &&
              words.every(word => record.search.includes(word)),
          );
          const matched = new Set(hits.map(record => record.ref));
          const matches = entry ? hits : hits.filter(record => !matched.has(record.state?.stateOf));
          let start = 0;
          const more = el('button', 'ex-more', '显示更多');
          function batch() {
            more.remove();
            for (const item of matches.slice(start, start + 60)) (entry ? append : branch)(item);
            start += 60;
            if (start < matches.length) list.append(more);
          }
          more.onclick = batch;
          batch();
        }
        const initial = selected || list.querySelector('.ex-row');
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
      if (entry)
        tabs.append(
          el('strong', '', heading + ' · ' + (entry.states.length + (entry.local ? entry.variants.length : 0))),
        );
      else
        for (const k of ['', ...layers]) {
          const n = rows.filter(
            r => !states.get(r)?.stateOf && !index?.gallery.presets[r] && (!k || layer(r) === k),
          ).length;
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
          const from = e.target.closest('.ex-group,.ex-more,.ex-branch') ?? current;
          const next = e.key === 'ArrowDown' ? from.nextElementSibling : from.previousElementSibling;
          if (next) {
            if (!next.dataset.ref) return next.focus();
            focus(next, next.dataset.ref);
            next.scrollIntoView({ block: 'nearest' });
          }
        }
      };
      filter();
    }
    const owners = new Map();
    if (entry) draw([...entry.states, ...entry.variants].map(s => s.frame));
    else {
      const done = placeholder(list);
      ensureIndex()
        .then(data => {
          done();
          if (!dialog.isConnected) return;
          const refs = new Set(entries.flatMap(e => e.states.map(state => state.frame)));
          for (const frame of [...data.frames, ...data.variants]) {
            const ref = frame.source + '#' + frame.name;
            if (!states.get(ref)?.stateOf) refs.add(ref);
            owners.set(ref, frame.owners);
          }
          for (const e of [...entries, ...data.gallery.families])
            for (const variant of e.variants) refs.add(variant.frame);
          for (const [id, preset] of Object.entries(data.gallery.presets)) if (preset.title) refs.add(id);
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
    const mounted = new Map();
    const covers = new IntersectionObserver(
      changes => {
        for (const { target, isIntersecting } of changes) {
          if (!home.isConnected) break;
          if (!isIntersecting) {
            mounted.get(target)?.();
            mounted.delete(target);
            target.replaceChildren();
            continue;
          }
          const thumbnail = el('div', 'ex-thumb');
          thumbnail.inert = true;
          target.append(thumbnail);
          const done = placeholder(target);
          mount(thumbnail, target.dataset.ref)
            .then(result => {
              done();
              if (thumbnail.isConnected) mounted.set(target, result.dispose);
              else result.dispose();
            })
            .catch(done);
        }
      },
      { root: body, rootMargin: '120px' },
    );
    home.append(heading, grid);
    body.append(home);
    for (const entry of entries) {
      const card = el('a', 'ex-card');
      card.href = href(entry.cover);
      card.onclick = e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(entry.cover);
      };
      const cover = el('div', 'ex-cover');
      cover.dataset.ref = entry.cover;
      const description = el('div', 'ex-desc');
      const caption = el('div', 'ex-caption');
      caption.append(el('h2', '', entry.title), glyph('chevron-right', 15));
      description.append(caption, el('p', '', entry.description));
      card.append(cover, description);
      grid.append(card);
      covers.observe(cover);
    }
    body.scrollTop = homeScroll;
    dispose = () => {
      covers.disconnect();
      for (const remove of mounted.values()) remove();
    };
  }

  function scene(ref, initialSplit) {
    let entry = states.get(ref)?.entry;
    let name = states.get(ref)?.title ?? entries.find(e => e.cover === ref)?.title ?? ref.split('#').at(-1);
    document.title = name + ' · ' + title;
    const context = { ref, split: false };
    active = context;
    const home = button('功能入口', 'layout-grid', () => navigate());
    const previous = button('返回上一级', 'arrow-left', () => {
      if (!splitter?.back()) back();
    });
    const select = button('查找设计资产', '', () => choose(entry));
    select.classList.add('ex-current');
    const caption = el('strong', '', name);
    const progress = el('small', '', '索引中…');
    progress.setAttribute('role', 'status');
    select.append(caption, glyph('chevron-down', 14));
    if (!index) select.append(progress);
    left.replaceChildren(home);
    previous.hidden = !history.state?.explore;
    left.append(previous);
    left.append(select);
    const play = button('交互', 'play', () => toggle(false), '交互');
    const split = button('拆解', 'layers', () => toggle(true), '拆解');
    const captured = ref.includes('.scene#');
    if (!captured) modes.append(play, split);
    const hints = button('显示交互位置', 'scan', () => {
      const on = live.iframe.contentDocument.body.toggleAttribute('data-adg-hints');
      hints.setAttribute('aria-pressed', on);
    });
    hints.hidden = true;
    const source = button('当前设计来源', 'file', () => {
      if (context.split)
        return splitter?.expand('', live.iframe.contentDocument.querySelector('[data-adg-frame]'), true);
      const state = localState();
      state.set('trail', '$:source');
      const url = href(ref, true);
      url.hash = state.toString();
      history.pushState({ explore: true, fromPlay: true }, '', url);
      void toggle(true);
    });
    right.replaceChildren(
      hints,
      button('搜索全部设计资产', 'search', () => choose()),
      source,
      canvas(ref),
    );
    source.hidden = captured;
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
          getEntry: id => {
            const owner = states.get(id)?.entry;
            return owner?.local ? undefined : owner;
          },
          mount,
          openFrame: (r, key) => navigate(r, !!key, key),
          original,
          ref,
        });
      }
      return model;
    }
    let transition = 0,
      saved;
    async function toggle(on) {
      if (!live || context !== active || (context.split === on && play.hasAttribute('aria-pressed'))) return;
      if (!on && history.state?.fromPlay) return history.back();
      const version = ++transition;
      context.split = on;
      const url = href(ref, on);
      url.hash = location.hash;
      history.replaceState(history.state, '', url);
      play.setAttribute('aria-pressed', !on);
      split.setAttribute('aria-pressed', on);
      hints.hidden = on || !context.actions;
      if (splitter) saved = { ...splitter.save(), hash: location.hash };
      previous.hidden = !history.state?.explore;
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
      const params = new URLSearchParams(location.hash.slice(1));
      const route = { path: params.getAll('trail'), locate: params.get('locate') };
      let first = true;
      splitter = splitView({
        host,
        frame: live.iframe,
        parts,
        model: library,
        route,
        saved: saved?.hash === location.hash ? saved : null,
        onTrail(path, locate) {
          if (context !== active || version !== transition) return;
          const hash = localState();
          if (locate) hash.set('locate', locate);
          for (const part of path) hash.append('trail', part);
          const dest = new URL(location.href);
          dest.hash = hash.toString();
          previous.hidden = !history.state?.explore && !path.length;
          const initial = first;
          first = false;
          if (!initial && !path.length && history.state?.fromPlay) return history.back();
          if (dest.href === location.href) return;
          const parents = history.state?.parents ?? [];
          const ancestor = parents.lastIndexOf(dest.hash);
          if (!initial && ancestor >= 0) {
            // The breadcrumb/Escape already applied this step. Keep native Forward working.
            context.popped = dest.href;
            history.go(ancestor - parents.length);
          } else if (!initial && path.length > new URLSearchParams(location.hash.slice(1)).getAll('trail').length) {
            history.pushState({ ...history.state, parents: [...parents, location.hash] }, '', dest);
          } else history.replaceState(history.state, '', dest);
        },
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
    function updateCaption() {
      if (live.image) {
        live.image.alt = caption.textContent = name;
        document.title = name + ' · ' + title;
        return;
      }
      live.fit();
      const labels = [...selectedRefs()].map(id => index?.gallery.presets[id]?.title).filter(Boolean);
      const current = labels.join(' · ') || name;
      caption.textContent = live.iframe.title = current;
      document.title = current + ' · ' + title;
    }
    // Request the visible frame first, before the cold index starts its worker queue.
    const mounted = mount(view, ref).then(result => {
      if (active !== context) return result.dispose();
      live = result;
      done();
      if (live.image) return;
      const bind = bindActions(live.iframe, ref, navigate, keydown, updateCaption);
      updateCaption();
      return bind;
    });
    Promise.all([mounted, ensureIndex()])
      .then(([bindLinks]) => {
        if (active !== context) return;
        if (index.gallery.presets[ref]) {
          const url = new URL(location.href);
          resolvePreset(url, ref);
          history.replaceState(history.state, '', url);
          render();
          return;
        }
        const state = states.get(ref);
        entry = state?.entry;
        name = state?.title ?? name;
        progress.remove();
        updateCaption();
        if (entry) {
          select.title = entry.local ? '切换形态' : '切换页面状态';
          select.setAttribute('aria-label', select.title);
          select.prepend(el('span', 'ex-section', entry.title), glyph('chevron-right', 14));
        }
        if (live.image) {
          const list = entry?.states ?? [];
          const i = list.findIndex(state => state.frame === ref);
          if (i >= 0) {
            const step = delta => navigate(list[(i + delta + list.length) % list.length].frame);
            const count = el('span', 'ex-scene-count', '场景预览  ' + (i + 1) + ' / ' + list.length);
            if (list.length === 1) modes.append(count);
            else
              modes.append(
                button('上一个场景', 'chevron-right', () => step(-1)),
                count,
                button('下一个场景', 'chevron-right', () => step(1)),
              );
          }
          return;
        }
        // Resolve authored ID selectors across dormant slots before restoring active IDs.
        live.syncIds(true);
        try {
          context.actions = bindLinks(actions, index.gallery.presets);
        } finally {
          live.syncIds();
        }
        play.disabled = split.disabled = source.disabled = false;
        void toggle(initialSplit);
      })
      .catch(error => {
        done();
        progress.remove();
        if (active === context) placeholder(stage)(error);
      });
    dispose = () => {
      splitter?.destroy();
      live?.dispose();
    };
  }
  function render() {
    if (active?.popped === location.href) {
      active.popped = null;
      return;
    }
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
