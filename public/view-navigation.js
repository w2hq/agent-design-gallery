import { groupAssets, scopeKind, scopeTarget } from './assets.js';
import { icon } from './icons.js';
import { relatedSources } from './relationships.js';
import { renderTokenTable } from './token-catalog.js';
import { makeRow } from './ui-elements.js';
export { makeRow } from './ui-elements.js';

const $ = selector => document.querySelector(selector);

export function assetTitle(path = '') {
  const parts = path.split('/');
  const filename = parts.at(-1) ?? '';
  return filename === 'index.tsx' && parts.length > 1 ? parts.at(-2) : filename.replace(/\.(tsx|svg|mmd|scene)$/i, '');
}
export function displayName(a) {
  if (a?.format === 'scene') return a.name;
  return a?.path ? assetTitle(a.path) : (a?.name ?? '');
}
function searchResults(entries, query) {
  const files = entries.filter(a => displayName(a).toLowerCase().includes(query)).map(a => ({ a }));
  const forms = entries.flatMap(a =>
    displayName(a).toLowerCase().includes(query)
      ? []
      : (a.parts ?? []).filter(p => p.name.toLowerCase().includes(query)).map(p => ({ a, p })),
  );
  return [...files, ...forms];
}
export function scopedUI(data) {
  return !!data.layers && (!data.fixture || !!data.fixture.scope);
}
export function scopeLabel(scope) {
  const target = scopeTarget(scope);
  if (scope === 'all') return 'All designs';
  if (scope === 'tokens') return 'Tokens';
  if (scopeKind(scope) === 'layer') return target[0].toUpperCase() + target.slice(1);
  if (scopeKind(scope) === 'asset') return assetTitle(target);
  return target;
}
const scopeIcons = new Map([
  ['tokens', 'palette'],
  ['layer:components', 'component'],
  ['layer:modules', 'layers'],
  ['layer:surfaces', 'app-window'],
  ['layer:scenes', 'play'],
  ['layer:arch', 'route'],
  ['layer:studies', 'ruler'],
  ['all', 'layout-grid'],
]);
const scopeTabs = $('#scope-tabs');
const scopeWindow = $('.scope-window');
function updateScrollButtons() {
  $('#scope-before').disabled = scopeTabs.scrollLeft < 1;
  $('#scope-after').disabled = scopeTabs.scrollLeft + scopeTabs.clientWidth >= scopeTabs.scrollWidth - 1;
}
function positionScopeTabs() {
  const active = scopeTabs.querySelector('[aria-selected="true"]');
  const last = scopeTabs.lastElementChild;
  if (!last || !scopeWindow.clientWidth) return;
  scopeWindow.classList.toggle('overflowing', last.offsetLeft + last.offsetWidth > scopeWindow.clientWidth + 1);
  scopeTabs.classList.toggle('has-selection', !!active);
  if (active) {
    scopeTabs.style.setProperty('--scope-x', active.offsetLeft + 'px');
    scopeTabs.style.setProperty('--scope-width', active.offsetWidth + 'px');
    active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  updateScrollButtons();
}
new ResizeObserver(positionScopeTabs).observe(scopeWindow);
scopeTabs.addEventListener('scroll', updateScrollButtons);
for (const direction of [-1, 1]) {
  $(direction < 0 ? '#scope-before' : '#scope-after').onclick = () => {
    const tabs = [...scopeTabs.children];
    const left = scopeTabs.scrollLeft;
    const next =
      direction > 0
        ? tabs.find(tab => tab.offsetLeft + tab.offsetWidth > left + scopeTabs.clientWidth + 1)
        : tabs.findLast(tab => tab.offsetLeft < left - 1);
    next?.scrollIntoView({ block: 'nearest', inline: direction > 0 ? 'start' : 'end' });
  };
}
export function renderScopeTabs(data, changeScope) {
  const choices = [
    ...(data.tokenSource ? ['tokens'] : []),
    ...(data.layers ?? []).map(layer => 'layer:' + layer),
    'all',
  ];
  const signature = JSON.stringify(choices);
  $('#sidebar').classList.toggle('scoped', scopedUI(data));
  if (scopeTabs.dataset.signature === signature && scopeTabs.dataset.activeScope === data.scope) return;
  const focused = scopeTabs.contains(document.activeElement) ? document.activeElement.dataset.scope : null;
  const selected = choices.includes(data.scope) ? data.scope : null;
  if (scopeTabs.dataset.signature !== signature) {
    scopeTabs.dataset.signature = signature;
    scopeTabs.replaceChildren(
      ...choices.map(choice => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.dataset.scope = choice;
        const label = scopeLabel(choice);
        tab.title = label;
        tab.setAttribute('aria-label', label);
        const caption = document.createElement('span');
        caption.textContent = label;
        tab.append(caption);
        const symbol = scopeIcons.get(choice);
        if (symbol) tab.insertAdjacentHTML('afterbegin', icon(symbol, 15));
        tab.onclick = () => changeScope(choice);
        return tab;
      }),
    );
  }
  scopeTabs.dataset.activeScope = data.scope;
  for (const tab of scopeTabs.children) {
    tab.setAttribute('aria-selected', String(tab.dataset.scope === selected));
    tab.tabIndex = tab.dataset.scope === (selected ?? choices[0]) ? 0 : -1;
    if (tab.dataset.scope === focused) tab.focus({ preventScroll: true });
  }
  positionScopeTabs();
}
scopeTabs.addEventListener('keydown', event => {
  const tabs = [...event.currentTarget.children],
    index = tabs.indexOf(event.target);
  if (index < 0) return;
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  const target =
    event.key === 'Home'
      ? tabs[0]
      : event.key === 'End'
        ? tabs.at(-1)
        : step
          ? tabs[(index + step + tabs.length) % tabs.length]
          : null;
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  target.focus();
  target.click();
});
function scopeAction(kind, key, label, changeScope, bindTooltip) {
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'icon-button scope-only';
  action.innerHTML = icon('square-dashed');
  action.dataset.navkey = `only:${kind}:${key}`;
  const text = `Render only this ${kind}`;
  action.setAttribute('aria-label', `${text}: ${label}`);
  action.dataset.tooltip = text;
  bindTooltip(action, true);
  action.onclick = () => changeScope(`${kind}:${key}`);
  return action;
}
function navFile(a, { selected, changeScope, bindTooltip, focusFile, indent = false, isolate = false }) {
  const label = displayName(a);
  const item = makeRow(
    (a.component ?? a.path.startsWith('components/')) ? 'component' : 'app-window',
    label,
    undefined,
    'tree-row file',
  );
  item.dataset.navkey = `file:${a.path}`;
  item.setAttribute('aria-current', String(selected === a.path));
  item.onclick = () => focusFile(a.path);
  if (!isolate) return item;
  const row = document.createElement('div');
  row.className = 'scope-row';
  if (indent) row.classList.add('scope-row-indent');
  row.append(item, scopeAction('asset', a.path, label, changeScope, bindTooltip));
  return row;
}
export function renderNavigation(
  { tokenManifest, catalog, manifest, tokenCategory, tokenList, selected, selectedForm, expanded, groups },
  { changeScope, bindTooltip, chooseCategory, focusFile, focusForm, focusAll, focusGroup, renderNav, copyError },
) {
  const data = tokenManifest ?? catalog ?? manifest;
  if (!data) return;
  renderScopeTabs(data, changeScope);
  const scoped = scopedUI(data),
    kind = scoped ? scopeKind(data.scope) : null;
  const focusKey = document.activeElement?.dataset.navkey;
  const query = $('#search').value.trim().toLowerCase(),
    nodes = [];
  const searchLabel = tokenManifest ? 'Find tokens' : 'Find assets';
  $('#search').placeholder = `${searchLabel}…`;
  $('#search').setAttribute('aria-label', searchLabel);
  $('#modules').setAttribute('aria-label', tokenManifest ? 'Token categories' : 'Design modules');
  $('#contents-title').textContent =
    query && !tokenManifest ? 'Search results' : tokenManifest ? 'Token categories' : scopeLabel(data.scope ?? 'all');
  $('.gallery').classList.toggle('searching', !tokenManifest && !!query);
  $('#search-clear').hidden = !query;
  $('#search-key').hidden = !!query;
  if (tokenManifest) {
    const addCategory = (label, glyph, count, category) => {
      const button = makeRow(glyph, label, count, `tree-row ${category ? 'token-category' : 'token-all'}`);
      button.dataset.navkey = `token:${label}`;
      button.setAttribute('aria-current', String(tokenCategory === category));
      button.onclick = () => chooseCategory(category);
      nodes.push(button);
    };
    addCategory(
      'All tokens',
      'layout-grid',
      data.tokenGroups.reduce((total, group) => total + group.rows.length, 0),
      null,
    );
    const rule = document.createElement('div');
    rule.className = 'rule';
    nodes.push(rule);
    for (const { label, glyph, rows } of data.tokenGroups) addCategory(label, glyph, rows.length, label);
    if (!tokenList && data.motionPatternCount && !data.tokenGroups.some(group => group.label === 'Motion'))
      addCategory('Motion', 'timer', data.motionPatternCount, 'Motion');
    renderTokenTable($('#token-catalog'), data, tokenCategory, query, copyError);
  } else if (query) {
    const results = searchResults(data.assets, query),
      heading = document.createElement('h3');
    heading.className = 'search-count';
    heading.textContent =
      results.length === 0 && data.scope && data.scope !== 'all'
        ? `0 results in ${scopeLabel(data.scope)}`
        : `${results.length} ${results.length === 1 ? 'result' : 'results'}`;
    nodes.push(heading);
    if (results.length === 0 && data.scope && data.scope !== 'all') {
      const expand = makeRow('layout-grid', 'Search All designs', undefined, 'tree-row search-result');
      expand.dataset.navkey = 'search:all';
      expand.onclick = () => changeScope('all');
      nodes.push(expand);
    }
    for (const { a, p } of results) {
      const name = displayName(a);
      const component = a.component ?? a.path.startsWith('components/');
      const button = makeRow(
        component ? 'component' : 'app-window',
        p ? `${name} · ${p.name}` : name,
        p ? 'form' : a.parts ? `${a.parts.length} ${component ? 'forms' : 'frames'}` : undefined,
        'tree-row search-result',
      );
      button.dataset.navkey = `search:${a.path}:${p?.id ?? ''}`;
      button.setAttribute('aria-current', String(selected === a.path && (!p || selectedForm === p.id)));
      button.onclick = () => (p ? focusForm(a, p) : focusFile(a.path));
      if (scoped && kind !== 'asset' && !p) {
        const row = document.createElement('div');
        row.className = 'scope-row';
        row.append(button, scopeAction('asset', a.path, name, changeScope, bindTooltip));
        nodes.push(row);
      } else nodes.push(button);
    }
  } else if (kind === 'asset') {
    const a = manifest?.scope === data.scope ? manifest.assets[0] : null;
    for (const p of a?.parts ?? []) {
      const button = makeRow('app-window', p.name);
      button.dataset.navkey = `form:${p.name}`;
      button.setAttribute('aria-current', String(selectedForm === p.id));
      button.onclick = () => focusForm(a, p);
      nodes.push(button);
    }
  } else if (kind === 'group') {
    for (const a of data.assets)
      nodes.push(navFile(a, { selected, changeScope, bindTooltip, focusFile, isolate: true }));
  } else {
    if (!scoped) {
      const all = makeRow('layout-grid', 'All designs', data.assets.length);
      all.id = 'all';
      all.onclick = focusAll;
      nodes.push(all);
      const rule = document.createElement('div');
      rule.className = 'rule';
      nodes.push(rule);
    }
    (catalog ? groupAssets(catalog) : groups).forEach((g, i) => {
      const section = document.createElement('section'),
        row = document.createElement('div'),
        toggle = document.createElement('button'),
        button = document.createElement('button');
      row.className = scoped ? 'group-row scope-row' : 'group-row';
      toggle.innerHTML = icon(expanded.has(i) ? 'chevron-down' : 'chevron-right', 12);
      toggle.setAttribute('aria-label', `Toggle ${g.title}`);
      toggle.setAttribute('aria-expanded', String(expanded.has(i)));
      toggle.dataset.navkey = `toggle:${g.title}`;
      toggle.onclick = () => {
        if (expanded.has(i)) expanded.delete(i);
        else expanded.add(i);
        renderNav();
      };
      button.className = 'group-name';
      button.dataset.navkey = `group:${g.title}`;
      const title = document.createElement('span'),
        count = document.createElement('span');
      title.textContent = g.title;
      count.textContent = g.assets.length;
      count.className = 'count';
      button.append(title, count);
      button.onclick = () => focusGroup(i);
      row.append(toggle, button);
      section.append(row);
      if (scoped) row.append(scopeAction('group', g.title, g.title, changeScope, bindTooltip));
      if (expanded.has(i)) {
        const files = document.createElement('div');
        files.className = 'group-files';
        for (const a of g.assets)
          files.append(navFile(a, { selected, changeScope, bindTooltip, focusFile, indent: true, isolate: scoped }));
        section.append(files);
      }
      nodes.push(section);
    });
  }
  $('#modules').replaceChildren(...nodes);
  if (focusKey)
    $('#modules')
      .querySelector(`[data-navkey="${CSS.escape(focusKey)}"]`)
      ?.focus({ preventScroll: true });
  return true;
}
export function renderRelationships(relationships, source, focusRelated) {
  const basename = path => assetTitle(path);
  for (const [id, direction] of [
    ['uses', 'uses'],
    ['used-by', 'usedBy'],
  ]) {
    const entries = relatedSources(relationships, source, direction),
      directories = new Map();
    for (const entry of entries) {
      const directory = entry.path.split('/')[0];
      if (!directories.has(directory)) directories.set(directory, []);
      directories.get(directory).push(entry);
    }
    const nodes = [];
    for (const directory of [...directories.keys()].sort((a, b) => (b < a ? -1 : Number(b > a)))) {
      const group = document.createElement('section'),
        heading = document.createElement('h5');
      heading.className = 'relationship-directory';
      heading.textContent = directory;
      group.append(heading);
      for (const entry of directories.get(directory)) {
        const via = entry.via
          .map(path =>
            basename(path) === basename(entry.path) ? path.replace(/(\/index)?\.(tsx|mmd|svg)$/i, '') : basename(path),
          )
          .join(' → ');
        const button = makeRow(
          directory === 'surfaces' ? 'app-window' : 'component',
          basename(entry.path) + (via ? ` · via ${via}` : ''),
          undefined,
          'tree-row relationship-row' + (entry.direct ? '' : ' indirect'),
        );
        button.dataset.relatedPath = entry.path;
        button.dataset.direct = String(entry.direct);
        button.title = entry.path + (entry.via.length ? ` via ${entry.via.join(' → ')}` : '');
        button.setAttribute('aria-label', `Open ${entry.path}` + (via ? ` via ${via}` : ''));
        button.onclick = () => focusRelated(entry.path);
        group.append(button);
      }
      nodes.push(group);
    }
    if (!nodes.length) {
      const empty = document.createElement('p');
      empty.className = 'relationship-empty';
      empty.textContent = 'None';
      nodes.push(empty);
    }
    $('#' + id).replaceChildren(...nodes);
  }
}
