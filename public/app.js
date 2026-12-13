import { createPreviews } from './view-previews.js';
import { createCanvasPainter } from './view-canvas.js';
import {
  assetTitle,
  displayName,
  makeRow,
  scopedUI,
  scopeLabel,
  renderNavigation,
  renderScopeTabs,
  renderRelationships,
} from './view-navigation.js';
import { recordVisit, createHistoryFilter } from './recent-updates.js';
import { createContextMenu } from './context-menu.js';
import { createComments } from './comments.js';
import { attachComment, commentElement, commentLabel, placeComment } from './comment-anchors.js';
import { initSwitcher, updateSwitcherLabels } from './switcher.js';
import { dataFetch, keyURL, isUnauthorized } from './auth.js';
import { blockForAsset, fitArea, fitView, specimenPaintCrop } from './layout.js';
import { icon, hydrateIcons } from './icons.js';
hydrateIcons();
import {
  fetchSource,
  prepare,
  arrange,
  groupAssets,
  metadataContext,
  measuredMetadata,
  scopeKind,
  scopeTarget,
} from './assets.js';
import { sourceRelationships } from './relationships.js';
import { contains, hitSelection, frameBox, exportFrames } from './selection.js';
import { groupTokens, tokenBoardSection } from './token-catalog.js';
import { readViewRoute, viewURL } from './view-route.js';
import { createBoardLayer } from './boards.js';
import { installMotionSpecimens } from './motion-specimens.js';
import {
  boardElement,
  createFrameCards,
  frameKey,
  placePlayButton,
  playButton,
  prototypeFlows,
  renderPrototype,
} from './view-boards.js';
import { createArranger } from './arrangement.js';
const arranger = createArranger();
window.addEventListener('pagehide', () => arranger.close());
// License: Adapted from ARC's MIT License gallery layout and camera model.
const $ = selector => document.querySelector(selector);
const copyTimers = new WeakMap();
function flashCopied(button) {
  if (!button) return;
  const holder = button.querySelector('[data-icon]');
  button.dataset.copied = 'true';
  if (holder) holder.innerHTML = icon('check', Number(holder.dataset.size) || 12);
  clearTimeout(copyTimers.get(button));
  copyTimers.set(
    button,
    setTimeout(() => {
      delete button.dataset.copied;
      if (holder) holder.innerHTML = icon(holder.dataset.icon || 'copy', Number(holder.dataset.size) || 12);
    }, 1200),
  );
}
const viewport = $('.gallery-viewport');
const painter = createCanvasPainter($('#drawings'), $('#canvas-background'));
const boardLayer = createBoardLayer(
  viewport,
  (path, title, button) => {
    const asset = assets.find(a => a.path === path);
    if (asset) selectSource(asset);
    navigator.clipboard.writeText(title).then(
      () => {
        flashCopied(button);
        if ($('#error').textContent.startsWith('Cannot copy name:')) error('');
      },
      failure => error(`Cannot copy name: ${failure.message}`),
    );
  },
  {
    onSelectFrame(source, frameName) {
      const item = assets.find(a => a.path === source && (a.component || a.shown[0]?.name === frameName));
      const part = item?.parts.find(p => p.name === frameName);
      if (item && part) selectFrame(item, part);
      else if (item) selectSource(item);
    },
    onFocusFrame: locateFrame,
    onCopyError(failure) {
      if (failure) error(`Cannot copy token name: ${failure.message}`);
      else if ($('#error').textContent.startsWith('Cannot copy token name:')) error('');
    },
  },
);
installMotionSpecimens($('#board-chrome'));
function locateFrame(source, frameName) {
  const item = assets.find(a => a.path === source && (a.component || a.shown[0]?.name === frameName));
  const part = item?.parts.find(p => p.name === frameName);
  if (item && part) inspectForm(item, part);
}
let manifest,
  catalog = null,
  derivedLanding = false,
  tokenManifest = null,
  tokenCategory = null,
  tokenList = false,
  tokenSearchWasBoard = false,
  tokenHeight = 0,
  pendingNavigation = null,
  commentUI = null,
  groups = [],
  assets = [],
  world = { x: 0, y: 0, width: 1, height: 1 },
  view = { x: 0, y: 0, scale: 1 };
const media = matchMedia('(prefers-color-scheme: dark)');
const readStoredTheme = () => {
  try {
    const saved = localStorage.getItem('adg-theme');
    return saved === 'system' || saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
};
const writeStoredTheme = value => {
  try {
    localStorage.setItem('adg-theme', value);
  } catch {}
};
let width = viewport.clientWidth,
  height = viewport.clientHeight,
  dpr = devicePixelRatio,
  theme = readStoredTheme() ?? 'system',
  effectiveTheme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme,
  selected = null,
  active = null;
let raf = 0,
  idleTimer,
  saveTimer,
  moving = false,
  palette = {};
const zoomValue = $('#zoom-value'),
  zoomSlider = $('#zoom-slider'),
  zoomOutput = $('output');
const pointers = new Map();
let gesture = {};
let sidebar = false,
  inspector = false,
  fittedView,
  selectedId = null,
  selectedForm = null,
  selectedElement = null,
  hoveredElement = null,
  inspection = null;
let backgroundChoice = 'theme',
  backgroundColors = {};
let history = [],
  searchReturn = null;
const expanded = new Set(),
  metadataCache = new Map();
let initializedDirectory;
const previews = createPreviews({
  readState: () => ({
    directory: manifest?.directory ?? catalog?.directory,
    effectiveTheme,
    moving,
    frameFilter,
    view,
    width,
    height,
    viewGeneration,
    manifest,
    loadingSelection: manifest?.loading ? selected : null,
  }),
  visible,
  requestDraw,
  error,
});
const { ensureImage, pump, sourceKey, keepSource, decorateMetadata, readSourceMetadata, persistSource, sourceFor } =
  previews;

const fixtureName = new URL(location.href).searchParams.get('fixture');
let fixtureState = null,
  fixtureApplied = false;
let route = {},
  routeError;
try {
  route = readViewRoute(new URL(location.href));
} catch (error) {
  routeError = error;
}
let initialLink = route.target,
  strictRoute = route.strict,
  queryView = !!route.isolated;
const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
let scopeRequest = fixtureName ? 'all' : (route.scope ?? 'default'),
  onlyFrame = route.onlyFrame ?? null;
let initializedScope, initializedFrame, scopeEntry;
const currentItem = () => inspection || assets.find(a => a.id === selectedId);
function sameView(a, b) {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.scale === b.scale;
}
function anchoredView(camera, anchor, item) {
  if (!anchor || !item) return camera;
  return {
    ...camera,
    x: camera.x + (anchor.x - item.x) * camera.scale,
    y: camera.y + (anchor.y - item.y) * camera.scale,
  };
}
function remember() {
  const prev = history.at(-1);
  const scope = catalog?.scope ?? initializedScope;
  if (
    prev &&
    prev.scope === scope &&
    (prev.onlyFrame ?? null) === (onlyFrame ?? null) &&
    prev.active === active &&
    prev.selected === selected &&
    prev.selectedForm === selectedForm &&
    (prev.selectedElement?.id ?? null) === (selectedElement?.id ?? null) &&
    sameView(prev.view, view)
  ) {
    return;
  }
  const anchor = catalog && currentItem();
  history.push({
    view: { ...view },
    anchor: anchor && { x: anchor.x, y: anchor.y },
    scope,
    onlyFrame,
    queryView,
    target: selectionTarget(),
    active,
    selected,
    selectedId,
    selectedForm,
    selectedElement,
    inspection,
    inspector,
  });
  if (history.length > 40) history.shift();
}
function exitIsolation(record = true) {
  const data = catalog ?? manifest;
  const asset = data?.assets?.[0];
  const seg = asset?.layer ?? asset?.path?.split('/')[0];
  const next =
    data?.layers?.length === 1
      ? `layer:${data.layers[0]}`
      : seg &&
          ['components', 'modules', 'surfaces', 'arch'].includes(seg) &&
          (!data?.layers || data.layers.includes(seg))
        ? `layer:${seg}`
        : 'all';
  changeScope(next, null, record);
}
function back() {
  if (catalog && !history.at(-1)?.anchor) return;
  const old = history.pop();
  if (!old && onlyFrame) {
    changeScope(initializedScope, null, false);
    return;
  }
  if (!old && ['group', 'asset'].includes(scopeKind(initializedScope))) {
    exitIsolation(false);
    return;
  }
  if (old) {
    if (old.scope && (old.scope !== (catalog?.scope ?? initializedScope) || (old.onlyFrame ?? null) !== onlyFrame)) {
      changeScope(old.scope, old, false);
      return;
    }
    ({ active, selected, selectedId, selectedForm, selectedElement = null, inspection } = old);
    const item = old.anchor && currentItem();
    if (item) active = item.group;
    selection();
    commit(anchoredView(old.view, old.anchor, item));
  }
}
function changeScope(next, entry = null, record = true) {
  const nextFrame = entry?.onlyFrame ?? null;
  if (next === scopeRequest && nextFrame === onlyFrame) return;
  if (frameFilter !== 'all') setFrameFilter('all', false, false);
  const wasOverlay = scopeRequest === 'tokens' || !!tokenManifest;
  const nextOverlay = next === 'tokens';
  const preserveSearch =
    !fixtureState &&
    !wasOverlay &&
    !nextOverlay &&
    ['all', 'layer'].includes(scopeKind(next)) &&
    !!$('#search').value.trim();
  if ((initializedScope || tokenManifest) && !catalog) {
    if (next === 'tokens' && manifest && !tokenManifest) manifest.view = { ...view };
    if (record && !tokenManifest && next !== 'tokens') remember();
    void persistPreferences();
  }
  scopeRequest = next;
  onlyFrame = nextFrame;
  queryView = entry?.queryView ?? !['all', 'layer'].includes(scopeKind(next));
  strictRoute = false;
  scopeEntry = entry;
  initialLink = null;
  pendingNavigation = null;
  tokenSearchWasBoard = false;
  if (!preserveSearch) {
    if (searchReturn) sidebar = searchReturn.sidebar;
    searchReturn = null;
    $('#search').value = '';
  }
  void refresh(true);
}
function setTokenList(next) {
  if (next === tokenList) return;
  if (!next && !tokenManifest?.tokenBoard) return;
  tokenList = next;
  tokenSearchWasBoard = false;
  updateChrome();
  renderNav();
  if (!tokenList && tokenHeight && world.height <= 1) {
    world = { x: 0, y: 0, width: tokenManifest.tokenBoard.width, height: tokenHeight };
    frame(world);
  }
  requestDraw();
}
function toggleSidebar(value = !sidebar) {
  sidebar = value;
  if (value && width < 960) {
    inspector = false;
    commentUI?.closePanel?.();
  }
  updateChrome();
  adjustFittedView();
}
function updateChrome() {
  updateSwitcherLabels();
  const data = tokenManifest ?? catalog ?? manifest;
  const opened = !!data?.directory;
  $('#app-bar').hidden = !opened;
  $('#frame-filter').hidden = !!tokenManifest || !opened;
  const derived = !tokenManifest && frameFilter !== 'all';
  $('#view-board').hidden = !opened || !derived;
  $('.gallery').classList.toggle('derived-mode', derived);
  const showTokens = !!tokenManifest && tokenList;
  $('#token-list-toggle').hidden = !tokenManifest;
  $('#token-list-toggle').disabled = !tokenManifest?.tokenBoard;

  const tokenToggle = $('#token-view-toggle');
  tokenToggle.hidden = !tokenManifest || !!fixtureState;
  tokenToggle.disabled = !tokenManifest?.tokenBoard;
  const tokenMode = tokenList ? 'board' : 'list';
  if (tokenToggle.dataset.mode !== tokenMode) {
    tokenToggle.dataset.mode = tokenMode;
    tokenToggle.innerHTML = `${icon(tokenList ? 'layout-grid' : 'list', 15)}<span>${tokenList ? 'Board view' : 'List view'}</span>`;
    $('#token-list-toggle').innerHTML = tokenToggle.innerHTML;
  }
  $('#token-board-button').hidden = !tokenManifest?.tokenBoard || !!fixtureState;
  const isolation = $('#scope-isolation');
  const showIsolation =
    !fixtureState &&
    !tokenManifest &&
    !!data?.scope &&
    (['group', 'asset'].includes(scopeKind(data.scope)) || !!onlyFrame);
  isolation.hidden = !showIsolation;
  if (showIsolation) {
    const label = onlyFrame ? `${scopeLabel(data.scope)} · ${onlyFrame}` : scopeLabel(data.scope);
    if (isolation.dataset.label !== label) {
      isolation.dataset.label = label;
      isolation.innerHTML = `${icon('square-dashed', 12)}<span></span>${icon('x', 12)}`;
      isolation.querySelector('span').textContent = label;
      isolation.setAttribute('aria-label', `Exit isolated scope: ${label}`);
      isolation.dataset.tooltip = 'Show full layer';
    }
  }
  const canInspect = opened && !tokenManifest && !derived && !!selected;
  if (width < 960 && ((canInspect && inspector) || !$('#comments-panel').hidden)) sidebar = false;
  $('.gallery').classList.toggle('tokens-mode', showTokens);
  $('#token-catalog').hidden = !showTokens;
  viewport.inert = showTokens || derived;
  viewport.setAttribute('aria-hidden', String(derived));
  $('#sidebar').hidden = !opened || !sidebar || derived;
  $('#sidebar-toggle').hidden = derived;
  $('.search-field').hidden = derived;
  $('.search-divider').hidden = derived;
  $('#scope-isolation').hidden ||= derived;
  const allArch = assets.length > 0 && assets.every(a => a.path.endsWith('.mmd'));
  const canComment = opened && !tokenManifest && !derived && scopeRequest !== 'layer:arch' && !allArch;
  const unavailableReason = canComment
    ? ''
    : tokenManifest
      ? 'Tokens take no comments.'
      : scopeRequest === 'layer:arch' || assets.some(a => a.path.endsWith('.mmd'))
        ? 'Architecture diagrams take no comments.'
        : '';
  $('#comment-tool').hidden = !!tokenManifest && !!fixtureState;
  $('#comment-tool').disabled = !canComment;
  $('#comment-tool').dataset.tooltip = canComment || !unavailableReason ? 'Comment (C)' : unavailableReason;
  commentUI?.setAvailable?.(canComment, unavailableReason);
  if (fixtureState) $('#app-directory .switcher-chevron').hidden = false;
  $('#tools').hidden = !opened;
  $('#comments-toggle').hidden = derived;
  $('#inspect').hidden = derived;
  $('.zoom').hidden = !opened || showTokens || derived;
  $('#source').hidden = !canInspect || !inspector;
  $('#selection-tools').hidden = !canInspect;
  $('#selection-details').setAttribute('aria-expanded', String(canInspect && inspector));
  $('#inspect').disabled = !canInspect;
  $('#inspect').setAttribute('aria-expanded', String(canInspect && inspector));
  $('#arrange').hidden = !!tokenManifest || derived;
  $('#zoom-fit-group').disabled = !!tokenManifest || active === null || !groups[active];
  $('#zoom-fit-selection').disabled = !!tokenManifest || !selected;
  if (!opened) $('#minimap').hidden = true;
  $('#sidebar-toggle').setAttribute('aria-expanded', String(!$('#sidebar').hidden));
  if (derived) positionViewBoard();
  positionZoomMenu();
}
function positionViewBoard() {
  $('.gallery').style.setProperty('--view-board-top', $('#app-bar').getBoundingClientRect().bottom + 10 + 'px');
}
new ResizeObserver(() => {
  if (!$('#view-board').hidden) positionViewBoard();
}).observe($('#app-bar'));
function positionZoomMenu() {
  const r = $('#zoom-options').getBoundingClientRect();
  $('#zoom-menu').style.left = `${Math.max(108, Math.min(width - 108, r.x + r.width / 2))}px`;
  $('#zoom-menu').style.bottom = `${height - $('.zoom').getBoundingClientRect().top + 8}px`;
}

let viewerReady = false;
window.__adg = {
  get ready() {
    return viewerReady;
  },
  set ready(value) {
    if (viewerReady === value) return;
    viewerReady = value;
    viewport.setAttribute('aria-busy', String(!value));
  },
  get metadataComplete() {
    return !!tokenManifest || (!!manifest && !manifest.loading && !derivedLanding);
  },
  get scope() {
    return tokenManifest?.scope ?? initializedScope;
  },
  get cachePending() {
    return previews.pending;
  },
  get cacheFlush() {
    return previews.flush();
  },
  get cacheFailures() {
    return previews.failures;
  },
  get view() {
    return { ...view };
  },
  get assets() {
    return tokenManifest ? 0 : assets.length;
  },
  get previews() {
    return previews.stats;
  },
  get selection() {
    return {
      path: selected,
      frame: currentItem()?.parts.find(p => p.id === selectedForm)?.name ?? null,
      element: selectedElement?.owner ?? null,
    };
  },
  get items() {
    return assets.map(({ id, path, x, y, width, height, group }) => ({
      id,
      path,
      x,
      y,
      width,
      height,
      group,
    }));
  },
};
const minZoom = 0.025,
  maxZoom = 32;
const clamp = s => Math.max(minZoom, Math.min(maxZoom, s));
function error(message) {
  if (isUnauthorized()) return;
  if (fixtureState && message) document.documentElement.dataset.fixtureError = message;
  $('#error').textContent = message;
  $('#error').hidden = !message;
}
async function api(url, data, keepalive = false, signal) {
  if (fixtureName && url.startsWith('manifest'))
    url += `${url.includes('?') ? '&' : '?'}fixture=${encodeURIComponent(fixtureName)}`;
  const response = await dataFetch(
    url,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
          keepalive,
        }
      : { signal },
  );
  const result = await response.json();
  if (signal && response.status === 409) throw new DOMException(result.error, 'AbortError');
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}
function preferences() {
  if (tokenManifest || onlyFrame) return { theme };
  const { x, y, scale } = view;
  const fitAll = fittedView?.view === view && fittedView.box === world;
  return {
    view: fitAll ? { x, y, scale, fit: 'all' } : { x, y, scale },
    scope: initializedScope,
    selection: selectionTarget(),
    theme,
  };
}
function selectionTarget() {
  return {
    path: selected,
    form: currentItem()?.parts.find(p => p.id === selectedForm)?.name ?? null,
    element: selectedElement ? { id: selectedElement.id, owner: selectedElement.owner } : null,
    group: groups[active]?.title ?? null,
  };
}
function syncSelectionURL() {
  if (fixtureState || (catalog && !initialLink?.path) || !manifest?.directory) return;
  const scope = catalog?.scope ?? initializedScope;
  const target = selectionTarget();
  if (!['layer', 'all'].includes(scopeKind(scope))) target.group = null;
  if (onlyFrame) target.path = scopeTarget(scope);
  const url = viewURL(location.href, scope, target, { isolated: queryView, onlyFrame });
  if (url.href !== location.href) window.history.replaceState(window.history.state, '', url);
}
function elementOwner(element, fallbackSource) {
  return element?.owner ?? element?.owners?.at(-1) ?? { source: fallbackSource, export: null };
}
function shouldFocusLink(link, data) {
  if (!link) return false;
  const saved = data.selection;
  if (onlyFrame || !saved || !data.view || !reload) return true;
  return link.path
    ? link.path !== saved.path || link.form !== saved.form || link.element?.id !== saved.element?.id
    : !!saved.path || link.group !== saved.group;
}
function restoreSelection(target) {
  if (!target) return;
  const source = manifest.assets.find(a => a.path === target.path);
  const form = source?.parts.find(p => p.name === target.form);
  const item = assets.find(a => a.path === target.path && (a.component || !form || a.shown[0].id === form.id));
  if (item) {
    selected = item.path;
    selectedId = item.id;
    selectedForm = form?.id ?? null;
    const element = target.element && form?.elements?.find(e => e.id === target.element.id);
    const owner = target.element?.owner;
    const resolvedOwner = element ? elementOwner(element, item.path) : null;
    if (
      element &&
      (!owner ||
        (resolvedOwner.source === owner.source && resolvedOwner.export === owner.export) ||
        (element.owners ?? []).some(o => o.source === owner.source && o.export === owner.export))
    )
      selectedElement = { ...element, owner: owner ?? resolvedOwner };
    active = item.group;
  } else {
    const group = groups.findIndex(g => g.title === target.group);
    active = group >= 0 ? group : null;
  }
  if (active !== null)
    expanded.add(catalog ? groupAssets(catalog).findIndex(group => group.key === groups[active].key) : active);
}
function persistPreferences(keepalive = false) {
  clearTimeout(saveTimer);
  if (fixtureState || catalog || !(tokenManifest ?? manifest)?.directory) return;
  return api('preferences', preferences(), keepalive).catch(e => error(e.message));
}
function save() {
  if (fixtureState || catalog || !(tokenManifest ?? manifest)?.directory) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistPreferences, 220);
}
window.addEventListener('pagehide', () => void persistPreferences(true));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) void persistPreferences(true);
});
const layoutData = data =>
  onlyFrame
    ? {
        ...data,
        assets: data.assets.map(asset => ({
          ...asset,
          sourceComponent: !!asset.component,
          component: false,
          parts: asset.parts.filter(part => part.name === onlyFrame),
        })),
      }
    : data;
function layout(data, preserve = false, options = {}) {
  const keepFit = preserve && fittedView?.view === view && fittedView.box === world;
  const endArrangement = globalThis.__adgTiming?.span('arrangement', undefined, {
    sources: data.assets.length,
    provisional: !!options.provisional,
  });
  const activeKey = groups[active]?.key;
  const previousGroups = groups,
    result = arrange(layoutData(data), { ...options, previousGroups: preserve ? previousGroups : undefined });
  groups = result.groups;
  if (activeKey) {
    const index = groups.findIndex(group => group.key === activeKey);
    active = index < 0 ? null : index;
  }
  assets = result.items;
  hoveredPlay = null;
  world = result.world;
  fittedView = keepFit ? { view, box: world, padding: 0 } : null;
  if (data.scope === 'all' && data.tokenBoard && tokenHeight) {
    const offset = tokenHeight + 480;
    for (const group of groups) group.y += offset;
    for (const asset of assets) {
      asset.y += offset;
      if (asset.well) asset.well.y += offset;
    }
    world.height += offset;
    world.width = Math.max(world.width, 1680);
  }
  if (motionProjection !== data.motionFrames) setMotionProjection(data.motionFrames);
  boardLayer.update(groups, assets, data);
  if (frameFilter !== 'all') renderFrameView();
  boardLayer.tokens(data.scope === 'all' ? data.tokenBoard : null, h => {
    if (Math.abs(tokenHeight - h) > 1) {
      const firstMeasurement = !tokenHeight;
      const previousSelection = firstMeasurement ? selectedBox() : null;
      tokenHeight = h;
      layout(data, preserve, options);
      const nextSelection = previousSelection ? selectedBox() : null;
      if (nextSelection) {
        commit({
          ...view,
          x: view.x - (nextSelection.x - previousSelection.x) * view.scale,
          y: view.y - (nextSelection.y - previousSelection.y) * view.scale,
        });
      } else if (firstMeasurement && !preserve && (!data.view || data.view.fit === 'all')) frame(world);
      requestDraw();
    }
  });
  renderNav();
  $('#asset-access').replaceChildren(
    ...assets.map(a => {
      const b = document.createElement('button');
      b.textContent = `View ${a.name}${a.kind === 'flow' ? ' / ' + a.shown[0].name : ''}`;
      b.onclick = () => focusAsset(a);
      return b;
    }),
  );
  $('#empty').hidden = !!assets.length || !!data.tokenBoard || !data.directory;
  if (!assets.length)
    $('#empty').textContent = scopedUI(data) ? 'No assets in this scope.' : 'No design sources in this directory.';
  endArrangement?.({ items: assets.length });
  if (assets.length) globalThis.__adgTiming?.mark('first-layout');
}
function navigate(action) {
  if (catalog) pendingNavigation = action;
  else action();
}
function renderNav() {
  const rendered = renderNavigation(
    { tokenManifest, catalog, manifest, tokenCategory, tokenList, selected, selectedForm, expanded, groups },
    {
      changeScope,
      bindTooltip,
      renderNav,
      chooseCategory(category) {
        tokenCategory = category;
        if (!tokenList) {
          if (!category) {
            frame(world);
          } else {
            const slug = tokenBoardSection(category);
            const box = slug && boardLayer.tokenSection(slug);
            if (box)
              commit(
                fitView(slug === 'motion' ? { ...box, height: Math.min(box.height, 650) } : box, cameraArea(), 24),
              );
            else setTokenList(true);
          }
        }
        $('.token-scroll').scrollTop = 0;
        renderNav();
      },
      focusFile: path => navigate(() => focusAsset(assets.find(asset => asset.path === path))),
      focusForm: (asset, part) => navigate(() => inspectForm(asset, part)),
      focusAll: () => navigate(fit),
      focusGroup: index =>
        navigate(() => {
          remember();
          inspection = null;
          active = index;
          selected = selectedId = selectedForm = selectedElement = null;
          expanded.add(index);
          selection();
          frame(groups[index]);
        }),
      copyError(failure) {
        if (failure) error(`Cannot copy token name: ${failure.message}`);
        else if ($('#error').textContent.startsWith('Cannot copy token name:')) error('');
      },
    },
  );
  if (rendered) requestDraw();
}
function focusRelated(path) {
  navigate(() => {
    const item = assets.find(asset => asset.path === path);
    if (item) focusAsset(item);
    else changeScope(`asset:${path}`, { target: { path } });
  });
}
const playableFrames = new Map();
let motionProjection;
const frameViews = { recent: 'Recently updated', playable: 'Playable' };
const frameViewParams = new URLSearchParams(location.search);
const requestedFrameView = frameViewParams.get('view');
let pendingFlow = requestedFrameView === 'playable' ? frameViewParams.get('flow') : null;
let frameFilter =
  Object.hasOwn(frameViews, requestedFrameView) && scopeRequest !== 'tokens' ? requestedFrameView : 'all';
let viewGeneration = 0,
  historyContext,
  lastIndexedAssets,
  references,
  sourcePaths;
const derivedBoard = $('#view-board'),
  viewContent = $('#view-board-content');
const cards = createFrameCards(derivedBoard, {
  preview: drawCardPreview,
  show(source, frame) {
    setFrameFilter('all', false);
    navigate(() => {
      locateFrame(source, frame);
      viewport.focus({ preventScroll: true });
    });
  },
  play: startFramePlayer,
  playable: (source, frame) => playableFrames.get(source)?.has(frame),
});
const recentFilter = createHistoryFilter(() => {
  if (frameFilter === 'recent') renderFrameView();
});
function openRecentHistory(data) {
  if (!data?.directory) return false;
  const identity = JSON.stringify([data.directory, data.scope, onlyFrame]);
  if (identity === historyContext) return false;
  historyContext = identity;
  void recentFilter.open(data.directory, data.scope, onlyFrame);
  return true;
}
window.addEventListener('pagehide', () => recentFilter.close());
let playerInvoker, deferredView;
async function startFramePlayer(source, frame, invoker) {
  if (playerInvoker) return;
  playerInvoker = invoker;
  updateFramePlay();
  try {
    const { openPlayer } = await import('./player.js');
    const opening = openPlayer({ source, frame, theme: effectiveTheme, invoker });
    const dialog = $('#motion-player');
    if (dialog) {
      dialog.addEventListener(
        'close',
        () => {
          playerInvoker = null;
          if (deferredView) renderFrameView();
          updateFramePlay();
        },
        { once: true },
      );
    }
    await opening;
  } catch (failure) {
    error(failure.message);
  } finally {
    if (!$('#motion-player')) {
      playerInvoker = null;
      updateFramePlay();
    }
  }
}

function frameReferences() {
  const inventory = derivedLanding ? catalog.assets : assets;
  if (inventory !== lastIndexedAssets) {
    lastIndexedAssets = inventory;
    references = new Map();
    sourcePaths = new Set();
    if (derivedLanding) {
      const byPath = new Map(inventory.map(asset => [asset.path, asset]));
      sourcePaths = new Set(byPath.keys());
      const get = key => {
        const [source, name] = JSON.parse(key);
        const asset = byPath.get(source);
        if (!asset || (onlyFrame && name !== onlyFrame)) return;
        return { asset, part: { name } };
      };
      references = { get, has: key => !!get(key) };
    } else {
      for (const asset of assets) {
        sourcePaths.add(asset.path);
        for (const part of asset.shown ?? []) references.set(frameKey(asset.path, part.name), { asset, part });
      }
    }
  }
  return references;
}

function renderFrameView() {
  if (playerInvoker) {
    deferredView = true;
    return;
  }
  deferredView = false;
  const title = frameViews[frameFilter];
  $('#filter-label').textContent = title ?? 'Filter frames';
  $('#filter-toggle').dataset.tooltip = title ? `Filter frames: ${title}` : 'Filter frames';
  $('#filter-toggle').classList.toggle('active', !!title);
  $('#view-board-title').textContent = title ?? '';
  cards.reset();
  delete viewContent.dataset.historyReady;
  if (!title) {
    viewContent.replaceChildren();
    return;
  }
  const focus = viewContent.contains(document.activeElement)
    ? {
        label: document.activeElement.getAttribute('aria-label'),
        frame: document.activeElement.closest('.view-frame')?.dataset,
        flow: document.activeElement.closest('[data-flow-key]')?.dataset.flowKey,
      }
    : null;
  const frames = frameReferences();
  const card = cards.card.bind(cards);
  if (frameFilter === 'recent') {
    const scope = manifest?.scope;
    const inScope = (source, frame, chapter) =>
      (!onlyFrame || onlyFrame === frame) &&
      (scope === 'all' ||
        sourcePaths.has(source) ||
        (scopeKind(scope) === 'group' &&
          (chapter ?? source.split('/').slice(0, -1).join('/')) === scopeTarget(scope)) ||
        (scopeKind(scope) === 'layer' && source.split('/')[0] === scopeTarget(scope)));
    recentFilter.render(viewContent, { relative: designSource, frames, inScope, card });
  } else {
    const flows = prototypeFlows(manifest?.motionEdges ?? [], frames, designSource);
    if (flows.length) {
      renderPrototype(viewContent, flows, frames, { card, play: startFramePlayer, title: assetTitle });
      const target = pendingFlow && viewContent.querySelector('[data-flow-key="' + CSS.escape(pendingFlow) + '"]');
      if (target)
        requestAnimationFrame(() => {
          if (!pendingFlow || frameFilter !== 'playable' || !target.isConnected) return;
          pendingFlow = null;
          target.scrollIntoView({ block: 'start', inline: 'nearest' });
          target.querySelector('.view-board-action').focus({ preventScroll: true });
        });
    } else {
      const status = boardElement(
        'p',
        'view-board-status',
        manifest?.loading ? 'Loading frames…' : 'No playable frames in this scope.',
      );
      status.setAttribute('role', 'status');
      viewContent.replaceChildren(status);
      if (!manifest?.loading)
        for (const layer of manifest?.playableLayers ?? []) {
          const scope = 'layer:' + layer;
          const link = boardElement('a', 'view-board-action', 'Open playable flows in ' + scopeLabel(scope));
          link.href = viewURL(location.href, scope);
          viewContent.append(link);
        }
    }
  }
  if (focus?.label && document.activeElement === document.body) {
    const replacement = [...viewContent.querySelectorAll('button[aria-label="' + CSS.escape(focus.label) + '"]')].find(
      button => {
        const frame = button.closest('.view-frame')?.dataset;
        return (
          frame?.frameName === focus.frame?.frameName &&
          frame?.frameSource === focus.frame?.frameSource &&
          button.closest('[data-flow-key]')?.dataset.flowKey === focus.flow
        );
      },
    );
    (replacement ?? derivedBoard).focus({ preventScroll: true });
  }
}
function setFrameFilter(value, focus = true, loadCanvas = true) {
  closeFilterMenu();
  if (value !== frameFilter) {
    viewGeneration++;
    previews.cancelDerived();
    frameFilter = value;
    const url = new URL(location.href);
    if (value !== 'playable') {
      pendingFlow = null;
      url.searchParams.delete('flow');
    }
    if (value === 'all') url.searchParams.delete('view');
    else url.searchParams.set('view', value);
    window.history.replaceState(window.history.state, '', url);
    if (value === 'recent') {
      if (!openRecentHistory(manifest)) renderFrameView();
    } else {
      recentFilter.close();
      historyContext = null;
      renderFrameView();
    }
    derivedBoard.scrollTop = 0;
    updateChrome();
    if (value === 'all') {
      requestDraw(false, false);
      if (derivedLanding && loadCanvas) void refresh(true);
    }
  }
  if (focus) (value === 'all' ? $('#filter-toggle') : derivedBoard).focus({ preventScroll: true });
}
function closeFilterMenu() {
  $('#filter-options').hidden = true;
  $('#filter-toggle').setAttribute('aria-expanded', 'false');
}
$('#filter-toggle').onclick = () => {
  const menu = $('#filter-options');
  menu.hidden = !menu.hidden;
  $('#filter-toggle').setAttribute('aria-expanded', String(!menu.hidden));
  for (const b of menu.children) b.setAttribute('aria-pressed', String(b.dataset.filter === frameFilter));
};
$('#filter-options').onclick = e => {
  const option = e.target.closest('[data-filter]');
  if (option) setFrameFilter(option.dataset.filter);
};
$('#all-frames').onclick = () => setFrameFilter('all');
$('#frame-filter').addEventListener('keydown', e => {
  const menu = $('#filter-options');
  if (e.key === 'Escape' && menu.hidden) return;
  if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  e.stopPropagation();
  e.preventDefault();
  if (e.key === 'Escape') {
    closeFilterMenu();
    $('#filter-toggle').focus();
    return;
  }
  if (menu.hidden) $('#filter-toggle').click();
  const buttons = [...menu.children];
  const index = buttons.indexOf(document.activeElement);
  if (e.key === 'Home') buttons[0].focus();
  else if (e.key === 'End') buttons.at(-1).focus();
  else if (index < 0) menu.querySelector('[aria-pressed="true"]').focus();
  else buttons[(index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
});
$('#frame-filter').addEventListener('focusout', event => {
  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeFilterMenu();
});
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#frame-filter')) closeFilterMenu();
});

const floatingPlays = new Map();
let hoveredPlay;
function playablePart(asset) {
  const part = asset?.shown[0];
  return playableFrames.get(asset?.path)?.has(part?.name) ? part : null;
}

function canvasPlayPosition(asset, part, toolbars) {
  const content = frameBox(asset, part),
    scale = view.scale;
  if (scale < 0.18 || content.width * scale < 64 || content.height * scale < 40) return;
  const screen = box => ({
    x: view.x + box.x * scale,
    y: view.y + box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  });
  const card = screen(asset.well ?? content);
  const size = Math.min(32, Math.max(20, 24 * Math.sqrt(scale)));
  const position = placePlayButton(card, screen(content), size, { width, height }, toolbars());
  if (position) return { ...position, size, card };
}

function playHoverAt(x, y) {
  if (inspection || !playableFrames.size) return;
  const item = hoveredElement?.asset;
  if (hoveredElement?.part) {
    const part = playablePart(item);
    return part ? { asset: item, part } : null;
  }
  if (hoveredPlay) {
    const position = floatingPlays.get(frameKey(hoveredPlay.asset.path, hoveredPlay.part.name))?.position;
    if (position?.outside) {
      const { card, size } = position;
      const edgeX = Math.max(card.x, Math.min(position.x + size / 2, card.x + card.width));
      const edgeY = Math.max(card.y, Math.min(position.y + size / 2, card.y + card.height));
      const bridge = {
        x: Math.min(position.x, edgeX),
        y: Math.min(position.y, edgeY),
        width: Math.max(position.x + size, edgeX) - Math.min(position.x, edgeX),
        height: Math.max(position.y + size, edgeY) - Math.min(position.y, edgeY),
      };
      if (contains(bridge, x, y)) return hoveredPlay;
    }
  }
  const worldX = (x - view.x) / view.scale,
    worldY = (y - view.y) / view.scale;
  const asset = assets.findLast(item => playablePart(item) && contains(item.well ?? item, worldX, worldY));
  if (asset) return { asset, part: playablePart(asset) };
}

function updateFramePlay() {
  const next = new Map();
  let toolbars;
  const visibleToolbars = () =>
    (toolbars ??= [...document.querySelectorAll('.floating:not([hidden])')]
      .map(element => element.getBoundingClientRect())
      .filter(rect => rect.width && rect.height));
  function add(asset, part) {
    if (!part || !playableFrames.get(asset?.path)?.has(part.name)) return;
    const position = canvasPlayPosition(asset, part, visibleToolbars);
    if (position) next.set(frameKey(asset.path, part.name), { asset, part, ...position });
  }
  if (frameFilter === 'all' && !tokenManifest && !inspection && !commentUI?.active()) {
    add(hoveredPlay?.asset, hoveredPlay?.part);
    const item = currentItem();
    add(
      item,
      item?.parts.find(p => p.id === selectedForm),
    );
    const focused = [...floatingPlays.values()].find(entry => entry.button === document.activeElement);
    if (focused) {
      const asset = assets.find(item => item.id === focused.asset.id);
      if (asset) add(asset, playablePart(asset));
    }
  }
  for (const [key, { button }] of floatingPlays) {
    if (next.has(key) || button === playerInvoker) continue;
    button.remove();
    floatingPlays.delete(key);
  }
  for (const [key, position] of next) {
    const { asset, part, x, y, size, outside } = position;
    let button = floatingPlays.get(key)?.button;
    if (!button) {
      button = playButton(part.name, event => startFramePlayer(asset.path, part.name, event.currentTarget));
      button.addEventListener('pointerdown', event => event.stopPropagation());
      button.addEventListener('dblclick', event => event.stopPropagation());
      button.addEventListener('blur', () => queueMicrotask(updateFramePlay));
      viewport.append(button);
    }
    floatingPlays.set(key, { button, asset, position });
    button.style.cssText = 'right:auto;left:' + x + 'px;top:' + y + 'px;--frame-play-size:' + size + 'px';
    button.toggleAttribute('data-outside', outside);
  }
}
function setMotionProjection(projection) {
  motionProjection = projection;
  playableFrames.clear();
  for (const [source, names] of Object.entries(projection ?? {})) playableFrames.set(source, new Set(names));
}
function selection() {
  hoveredElement = null;
  if (!selected) inspector = false;
  syncSelectionURL();
  renderNav();
  updateChrome();
  $('#back').disabled = !history.length && !onlyFrame && !['group', 'asset'].includes(scopeKind(initializedScope));
  const host = currentItem(),
    part = host?.parts.find(p => p.id === selectedForm);
  const owner = selectedElement?.owner;
  const hasExport = !!owner?.export;
  const a = hasExport
    ? (manifest?.assets.find(a => a.path === owner.source) ??
      manifest?.extraAssets?.find(a => a.path === owner.source) ?? { path: owner.source, parts: [] })
    : host;
  if (a) {
    const isComponent =
      a.sourceComponent ??
      a.component ??
      manifest?.assets.find(x => x.path === a.path)?.component ??
      a.path?.startsWith('components/');
    $('#source-name').textContent = hasExport ? owner.export : displayName(a);
    $('#source-path').textContent = a.path;
    $('#source-path').title = a.path;
    $('#frame-detail').hidden = !part;
    $('#frame-name').textContent = part?.name ?? '';
    const size = selectedElement ?? part;
    $('#frame-size').textContent = size ? `${Math.round(size.width)} × ${Math.round(size.height)}` : '';
    const name = [$('#source-name').textContent, part?.name].filter(Boolean).join(' / ');
    $('#selection-name').textContent = name;
    $('#selection-size').textContent = $('#frame-size').textContent;
    $('#selection-details').setAttribute('aria-label', `Inspect ${name}`);
    $('#selection-details').title = name;
    $('#frame-steps').hidden = !part || host.parts.length < 2;
    $('#forms-heading').textContent = hasExport ? 'Frames using this export' : isComponent ? 'Forms' : 'Frames';
    const forms = hasExport ? exportFrames(a, owner) : a.parts;
    $('#forms').replaceChildren(
      ...forms.map(p => {
        const button = makeRow(
          isComponent ? 'component' : 'app-window',
          p.name,
          `${Math.round(p.width)} × ${Math.round(p.height)}`,
        );
        button.classList.add('frame-row');
        button.title = p.name;
        button.dataset.frame = p.name;
        button.setAttribute('aria-current', String(!hasExport && selectedForm === p.id));
        button.onclick = () => inspectForm(a, p);
        if (p.note) {
          const row = document.createElement('div');
          row.append(button);
          const note = document.createElement('p');
          note.textContent = p.note;
          note.className = 'frame-note';
          row.append(note);
          return row;
        }
        return button;
      }),
    );
    if (!forms.length) {
      const empty = document.createElement('p');
      empty.className = 'relationship-empty';
      empty.textContent = 'No matching frames';
      $('#forms').append(empty);
    }
    renderRelationships(manifest?.relationships ?? {}, a.path, focusRelated);
  }
  updateOutlines();
  requestDraw();
  save();
}
function selectSource(a) {
  if (!a) return;
  const unchanged =
    !inspection &&
    selected === a.path &&
    selectedId === a.id &&
    selectedForm === null &&
    selectedElement === null &&
    active === a.group;
  if (!(unchanged && sameView(history.at(-1)?.view, view) && history.at(-1)?.scope === initializedScope)) remember();
  inspection = null;
  selected = a.path;
  selectedId = a.id;
  selectedForm = null;
  selectedElement = null;
  active = a.group;
  expanded.add(active);
  selection();
}
function selectFrame(a, p, element = null) {
  if (!a || !p) return;
  const nextElement = element ? { ...element, owner: elementOwner(element, a.path) } : null;
  const unchanged =
    selected === a.path &&
    selectedId === a.id &&
    selectedForm === p.id &&
    active === a.group &&
    (selectedElement?.id ?? null) === (nextElement?.id ?? null) &&
    (selectedElement?.owner?.source ?? null) === (nextElement?.owner?.source ?? null) &&
    (selectedElement?.owner?.export ?? null) === (nextElement?.owner?.export ?? null);
  if (!(unchanged && sameView(history.at(-1)?.view, view) && history.at(-1)?.scope === initializedScope)) remember();
  selected = a.path;
  selectedId = a.id;
  selectedForm = p.id;
  active = a.group;
  selectedElement = nextElement;
  expanded.add(active);
  selection();
}
function clearSelection() {
  selected = null;
  selectedId = null;
  selectedForm = null;
  selectedElement = null;
  inspection = null;
  selection();
}
function selectedBox() {
  const a = currentItem(),
    p = a?.parts.find(p => p.id === selectedForm);
  if (!p) return null;
  const box = frameBox(a, p);
  return selectedElement ? { ...selectedElement, x: box.x + selectedElement.x, y: box.y + selectedElement.y } : box;
}
function copyToClipboard(text) {
  navigator.clipboard.writeText(text).catch(e => error(e.message));
}
const contextMenu = createContextMenu($('#context-menu'), {
  viewport,
  onOverlayChange: () => {
    hideTooltip();
    requestDraw(true, false);
  },
});
const boardPoint = (x, y) => {
  const rect = viewport.getBoundingClientRect();
  return { x: (x - rect.left - view.x) / view.scale, y: (y - rect.top - view.y) / view.scale };
};
function asScreen(box) {
  const rect = viewport.getBoundingClientRect();
  return {
    x: rect.left + view.x + box.x * view.scale,
    y: rect.top + view.y + box.y * view.scale,
    width: box.width * view.scale,
    height: box.height * view.scale,
  };
}
const sourcePrefix = () => catalog?.sourcePrefix ?? manifest?.sourcePrefix ?? '';
const projectSource = source => {
  if (source.startsWith('scenes/') && source.endsWith('.scene')) return source;
  const prefix = sourcePrefix();
  return !prefix || source.startsWith(prefix + '/') ? source : prefix + '/' + source;
};
const designSource = source =>
  sourcePrefix() && source.startsWith(sourcePrefix() + '/') ? source.slice(sourcePrefix().length + 1) : source;
const commentable = source => !source?.endsWith('.mmd');
const sectionBox = (board, block) => ({ x: board.x + block.x, y: board.y + block.y, width: block.w, height: block.h });
const boardGroup = (thread, board) => board.layer === thread.anchor.layer && board.title === thread.anchor.chapter;
let commentBoards = [];
let commentCatalogRun, commentCatalogLoaded;
function refreshCommentCatalog() {
  if (commentCatalogRun) return commentCatalogRun;
  const catalog = manifest?.scope === 'all' ? Promise.resolve(manifest) : api('manifest');
  commentCatalogRun = catalog
    .then(data => {
      commentBoards = groupAssets(data);
      commentCatalogLoaded = true;
      commentUI.render();
    })
    .catch(() => {})
    .finally(() => {
      commentCatalogRun = null;
    });
  return commentCatalogRun;
}
const commentOwner = (element, fallback) => {
  if (!element) return null;
  const owner = elementOwner(element, fallback);
  return owner.export ? projectSource(owner.source) + '#' + owner.export : null;
};
function targetOnBoard(x, y, deepest, point = boardPoint(x, y)) {
  if (tokenManifest || !manifest || manifest.renderTheme !== effectiveTheme) return null;
  const { x: wx, y: wy } = point;
  const hit = hitSelection(inspection ? [inspection] : assets, wx, wy, false);
  const group = hit ? groups[hit.asset.group] : groups.find(board => contains(board, wx, wy));
  if (!group || group.layer?.toLowerCase() === 'arch') return null;
  const block = group.blocks?.find(block => contains(sectionBox(group, block), wx, wy));
  const path = hit?.asset.path ?? block?.asset;
  if (!commentable(path) || (!path && group.assets?.every(asset => !commentable(asset.path)))) return null;
  const part = hit?.part;
  if (path?.endsWith('.scene') && !part) return null;
  const frameBounds = part ? frameBox(hit.asset, part) : null;
  const elementHit = part?.elements?.findLast(element => contains(element, wx - frameBounds.x, wy - frameBounds.y));
  const element = commentElement(part?.elements, elementHit, deepest);
  const box = element
    ? { ...element, x: frameBounds.x + element.x, y: frameBounds.y + element.y }
    : (frameBounds ?? (block ? sectionBox(group, block) : group));
  return {
    ...placeComment(
      {
        source: path ? projectSource(path) : null,
        frame: part?.name,
        layer: group.layer,
        chapter: group.title,
        box,
        frameBox: frameBounds,
        element,
        owner: commentOwner(element, path),
        label: path ? commentLabel(path, part?.name) : `${group.layer} / ${group.title}`,
      },
      point,
    ),
    x,
    y,
    box: asScreen(box),
  };
}
function boardAttachment(thread) {
  const { source, frame: frameName } = thread.anchor;
  const path = source && designSource(source);
  const board = groups.find(group =>
    path ? group.blocks?.some(block => block.asset === path) : boardGroup(thread, group),
  );
  if (!board) return null;
  const block = board.blocks?.find(block => block.asset === path);
  const item = (inspection ? [inspection] : assets).find(
    asset => asset.path === path && asset.shown[0]?.name === frameName,
  );
  const part = item?.parts.find(part => part.name === frameName);
  const attached = attachComment(thread, {
    chapter: board,
    source: block && sectionBox(board, block),
    frame: part && frameBox(item, part),
    elements: part?.elements,
  });
  return attached && { ...attached, chapter: board.title, layer: board.layer };
}

function locateComment(thread) {
  if (tokenManifest) return null;
  const point = boardAttachment(thread);
  return point && { ...point, ...asScreen({ x: point.x, y: point.y, width: 0, height: 0 }) };
}
function focusBoardComment(thread) {
  const point = boardAttachment(thread);
  if (!point) return false;
  const target = point.box;
  if (!contains(target, point.x, point.y)) return false;
  if (thread.anchor.kind === 'element' && !point.changed) {
    const scale = view.scale;
    commit({
      scale,
      x: cameraArea().x + cameraArea().width / 2 - point.x * scale,
      y: cameraArea().y + cameraArea().height / 2 - point.y * scale,
    });
  } else frame(target, 48);
  return true;
}
let commentNavigation;
async function navigateComment(thread) {
  if (!tokenManifest && focusBoardComment(thread)) return true;
  const { layer } = commentBoardPlace(thread);
  const next = layer ? `layer:${layer}` : 'all';
  if (scopeRequest === next && !manifest?.loading) return false;
  if (scopeRequest !== next) changeScope(next);
  commentNavigation?.resolve(false);
  return new Promise(resolve => {
    commentNavigation = { thread, scope: next, resolve };
  });
}
function commentBoardOrder(thread) {
  const { source, frame: frameName } = thread.anchor;
  const path = source && designSource(source);
  const boards = commentBoards.length ? commentBoards : groups;
  const board = boards.findIndex(group =>
    path ? group.assets?.some(asset => asset.path === path) : boardGroup(thread, group),
  );
  if (board < 0) return Number.MAX_SAFE_INTEGER;
  const block = boards[board].assets?.findIndex(asset => asset.path === path) ?? -1;
  const frameIndex =
    manifest?.assets.find(asset => asset.path === path)?.parts?.findIndex(part => part.name === frameName) ?? -1;
  return board * 1_000_000 + (block + 1) * 1_000 + frameIndex + 1;
}
function commentBoardPlace(thread) {
  const path = thread.anchor.source && designSource(thread.anchor.source);
  const board = commentBoards.find(group =>
    path ? group.assets.some(asset => asset.path === path) : boardGroup(thread, group),
  );
  return board ? { layer: board.layer, chapter: board.title } : { changed: commentBoards.length > 0 };
}
commentUI = createComments({
  toolButton: $('#comment-tool'),
  panelButton: $('#comments-toggle'),
  panel: $('#comments-panel'),
  layer: $('#comment-layer'),
  hitTest: targetOnBoard,
  locate: locateComment,
  navigate: navigateComment,
  boardOrder: commentBoardOrder,
  boardPlace: commentBoardPlace,
  request: api,
  onPanelToggle: open => {
    if (open && (inspector || (sidebar && width < 960))) {
      inspector = false;
      updateChrome();
    }
    adjustFittedView();
  },
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && searchReturn && event.target.closest('.search-field, #modules')) return;
  commentUI.key(event);
});
$('#comments-toggle').addEventListener('click', () => {
  if (!commentCatalogLoaded) void refreshCommentCatalog();
});
function updateOutlines() {
  viewport.dataset.hoverHit = String(!!hoveredElement && !commentUI.active());
  commentUI.reposition();
  updateFramePlay();
  const hover = hoveredElement,
    origin = hover?.part ? frameBox(hover.asset, hover.part) : null;
  const hoverBox = hover?.element
    ? { ...hover.element, x: origin.x + hover.element.x, y: origin.y + hover.element.y }
    : origin;
  for (const [id, box] of [
    ['selection-outline', selectedBox() ?? (selected ? currentItem() : null)],
    ['hover-outline', hoverBox],
  ]) {
    const el = $('#' + id);
    el.hidden = !box || (moving && id === 'hover-outline');
    if (box)
      Object.assign(el.style, {
        left: `${view.x + box.x * view.scale}px`,
        top: `${view.y + box.y * view.scale}px`,
        width: `${box.width * view.scale}px`,
        height: `${box.height * view.scale}px`,
      });
  }
}

function cameraArea() {
  const right = !$('#source').hidden || !$('#comments-panel').hidden;
  const sideBySide = width >= 720 || (width >= 540 && height < 520);
  const area = fitArea(width, height, sideBySide && sidebar, sideBySide && right);
  if (sideBySide && !$('#comments-panel').hidden) area.width = Math.max(1, area.width - 20);
  const stacked = !sideBySide && (right || sidebar);
  const offset = (width <= 1080 ? 24 : 0) + (stacked ? height * 0.32 + 8 : 0);
  area.y += offset;
  area.height = Math.max(1, area.height - offset);
  return area;
}
function adjustFittedView() {
  if (fittedView?.view === view) frame(fittedView.box, fittedView.padding);
  else requestDraw(true, false);
}
function fitWorld(area, data) {
  if (scopeKind(data?.scope) !== 'asset' || !assets.length) return fitView(world, area);
  const x = Math.min(...assets.map(a => a.x)),
    y = Math.min(...assets.map(a => a.y));
  const box = {
    x,
    y,
    width: Math.max(...assets.map(a => a.x + a.width)) - x,
    height: Math.max(...assets.map(a => a.y + a.height)) - y,
  };
  const fit = fitView(box, area, 24);
  return fit.scale <= 1
    ? fit
    : { scale: 1, x: area.x + (area.width - box.width) / 2 - x, y: area.y + (area.height - box.height) / 2 - y };
}
function frame(box, padding = 0) {
  const target = box === world ? 'all' : groups.includes(box) ? 'group' : 'selection';
  for (const name of ['all', 'group', 'selection'])
    $('#zoom-fit-' + name).setAttribute('aria-current', String(name === target));
  clearTimeout(idleTimer);
  moving = false;
  window.__adg.ready = false;
  view = box === world ? fitWorld(cameraArea(), manifest) : fitView(box, cameraArea(), padding);
  fittedView = { view, box, padding };
  requestDraw();
  save();
}
function fit() {
  if (tokenManifest) {
    frame(world);
    return;
  }
  remember();
  inspection = null;
  selected = null;
  selectedId = null;
  selectedForm = null;
  selectedElement = null;
  active = null;
  selection();
  frame(world);
}
function focusAsset(a) {
  if (!a) return;
  selectSource(a);
  frame(a, 24);
}
function inspectForm(a, p, minScale = 0) {
  if (!a || !p) return;
  const item = assets.find(item => item.path === a.path && (item.component || item.shown[0].id === p.id));
  if (!item) {
    if (initializedScope !== 'all') {
      changeScope(`asset:${a.path}`, { target: { path: a.path, form: p.name } });
    }
    return;
  }
  inspection = null;
  selectFrame(item, p);
  frame(frameBox(item, p), 24);
  if (minScale && view.scale < minScale) zoom(minScale);
}
function stepFrame(direction) {
  const item = currentItem();
  if (tokenManifest || frameFilter !== 'all' || !item || item.parts.length < 2) return false;
  const index = item.parts.findIndex(part => part.id === selectedForm);
  if (index < 0) return false;
  inspectForm(item, item.parts[(index + direction + item.parts.length) % item.parts.length]);
  return true;
}
$('#previous-frame').onclick = () => stepFrame(-1);
$('#next-frame').onclick = () => stepFrame(1);

function zoom(scale, x, y) {
  if (x == null || y == null) {
    const area = cameraArea();
    x = area.x + area.width / 2;
    y = area.y + area.height / 2;
  }
  const next = clamp(scale);
  commit({
    scale: next,
    x: x - ((x - view.x) * next) / view.scale,
    y: y - ((y - view.y) * next) / view.scale,
  });
}
function updateZoom() {
  const percentage = `${Math.round(view.scale * 100)}%`;
  const stop = Math.round((100 * Math.log(view.scale)) / Math.log(view.scale < 1 ? 1 / minZoom : maxZoom));
  if (zoomSlider.valueAsNumber !== stop) zoomSlider.valueAsNumber = stop;
  const progress = (stop + 100) / 2 + '%';
  if (zoomSlider.style.getPropertyValue('--progress') !== progress)
    zoomSlider.style.setProperty('--progress', progress);
  if (zoomValue.textContent !== percentage) {
    zoomValue.textContent = percentage;
    zoomOutput.value = percentage;
    zoomSlider.setAttribute('aria-valuetext', percentage);
  }
}
zoomSlider.oninput = () => {
  const stop = zoomSlider.valueAsNumber;
  zoom((stop < 0 ? 1 / minZoom : maxZoom) ** (stop / 100));
};
zoomSlider.ondblclick = () => zoom(1);
function commit(next) {
  if (fittedView) {
    fittedView = null;
    for (const button of $('#zoom-menu').querySelectorAll('[aria-current="true"]'))
      button.removeAttribute('aria-current');
  }
  window.__adg.ready = false;
  view = next;
  moving = true;
  requestDraw(false, false);
  save();
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    moving = false;
    requestDraw();
  }, 150);
}
function requestDraw(_labelsChanged = true, drawingChanged = true) {
  if (drawingChanged) painter.invalidate();
  if (!raf) raf = requestAnimationFrame(draw);
}
function visible(a, margin = 0) {
  return (
    view.x + (a.x + a.width) * view.scale > -margin &&
    view.x + a.x * view.scale < width + margin &&
    view.y + (a.y + a.height) * view.scale > -margin &&
    view.y + a.y * view.scale < height + margin
  );
}
async function drawCardPreview({ asset, part }, canvas) {
  const unavailable = () => {
    canvas.dataset.preview = 'unavailable';
    canvas.after(boardElement('span', 'view-board-status', 'Preview unavailable'));
  };
  const theme = effectiveTheme,
    generation = viewGeneration;
  if (part.id === undefined) {
    try {
      const saved = asset.metadata?.[theme] ?? metadataCache.get(sourceKey(asset, theme));
      const measured = saved
        ? decorateMetadata(asset, saved)
        : ((await readSourceMetadata(asset, theme)) ?? (await sourceFor(asset, theme)));
      if (generation !== viewGeneration || !canvas.isConnected) return;
      metadataCache.set(sourceKey(measured, theme), measuredMetadata(measured));
      part = measured.parts.find(candidate => candidate.name === part.name);
      if (!part) {
        unavailable();
        return;
      }
      asset = { ...measured, previewCrop: blockForAsset(measured).previewCrop ?? specimenPaintCrop(measured, part) };
    } catch {
      if (canvas.isConnected) unavailable();
      return;
    }
  }
  const crop = asset.previewCrop ?? part;
  const entry = ensureImage(asset, crop);
  entry.derived = viewGeneration;
  queueMicrotask(pump);
  await entry.done;
  if (!canvas.isConnected) return;
  if (entry.state !== 'ready') {
    unavailable();
    return;
  }
  const scale = Math.min(1, 205 / part.width, 124 / part.height);
  canvas.width = Math.max(1, Math.round(part.width * scale * 2));
  canvas.height = Math.max(1, Math.round(part.height * scale * 2));
  canvas.style.width = canvas.width / 2 + 'px';
  canvas.style.height = canvas.height / 2 + 'px';
  canvas.style.aspectRatio = part.width + ' / ' + part.height;
  const sx = entry.image.width / crop.width,
    sy = entry.image.height / crop.height;
  canvas
    .getContext('2d')
    .drawImage(
      entry.image,
      (part.x - crop.x) * sx,
      (part.y - crop.y) * sy,
      part.width * sx,
      part.height * sy,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  canvas.dataset.preview = 'ready';
  previews.evictPending();
}

function draw() {
  const endDrawing = globalThis.__adgTiming?.span('drawing');
  raf = 0;
  painter.drawBackground(width, height, dpr, backgroundColor(), palette.dot);
  if (frameFilter !== 'all' && !tokenManifest) {
    window.__adg.ready = !!manifest && !manifest.loading && !arranger.pending;
    window.__adg.revision = manifest?.revision;
    if (window.__adg.ready && manifest?.directory) void recordVisit(manifest.directory);
    pump();
    endDrawing?.();
    return;
  }
  if (tokenManifest && tokenList) {
    window.__adg.ready = true;
    window.__adg.revision = tokenManifest.revision;
    if (fixtureState) document.documentElement.dataset.fixtureReady = fixtureState.name;
    endDrawing?.();
    return;
  }
  if (tokenManifest) {
    boardLayer.camera(view, false);
    updateZoom();
    window.__adg.ready = tokenHeight > 0;
    window.__adg.revision = tokenManifest.revision;
    if (fixtureState && window.__adg.ready) document.documentElement.dataset.fixtureReady = fixtureState.name;
    drawMap();
    endDrawing?.();
    return;
  }
  const displayed = manifest?.renderTheme === effectiveTheme ? (inspection ? [inspection] : assets) : [];
  const { drawingReady, drawingCount, drawingMargin } = painter.draw({
    view,
    width,
    height,
    dpr,
    moving,
    loading: manifest?.loading,
    displayed,
    inspection,
    groups,
    palette,
    readBoardPalette: () => boardLayer.palette(),
    visible,
    ensureImage,
  });
  updateOutlines();
  boardLayer.camera(view, !!inspection || !!tokenManifest);
  updateZoom();
  window.__adg.ready =
    !!manifest &&
    !manifest.loading &&
    manifest.renderTheme === effectiveTheme &&
    drawingReady === drawingCount &&
    !moving &&
    !arranger.pending;
  if (window.__adg.ready && manifest?.directory) void recordVisit(manifest.directory);
  if (fixtureState && fixtureApplied && window.__adg.ready)
    document.documentElement.dataset.fixtureReady = fixtureState.name;
  window.__adg.revision = manifest?.revision;
  window.__adg.visibleReady = drawingReady;
  window.__adg.visibleCount = drawingCount;
  if (window.__adg.ready && drawingCount > 0) globalThis.__adgTiming?.paint('visible-ready', { count: drawingCount });
  drawMap();
  pump();
  previews.evictAround(displayed, drawingMargin);
  endDrawing?.();
}
function backgroundColor() {
  return backgroundChoice === 'theme' ? palette.canvas : backgroundColors[backgroundChoice];
}

function mapGeometry() {
  const scale = Math.min(168 / world.width, 100 / world.height);
  return { scale, x: (200 - world.width * scale) / 2, y: (132 - world.height * scale) / 2 };
}
function drawMap() {
  const map = $('#minimap');
  if (map.hidden) return;
  if (map.width !== 200 * dpr || map.height !== 132 * dpr) {
    map.width = 200 * dpr;
    map.height = 132 * dpr;
  }
  const c = map.getContext('2d'),
    { scale: s, x, y } = mapGeometry();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, 200, 132);
  const boxes = tokenManifest
    ? [{ x: 0, y: 0, width: world.width, height: world.height }]
    : manifest?.scope === 'all' && manifest.tokenBoard && tokenHeight
      ? [{ x: 0, y: 0, width: manifest.tokenBoard.width, height: tokenHeight }, ...groups]
      : groups;
  c.lineWidth = 1;
  for (const g of boxes) {
    c.fillStyle = palette['surface-section'];
    c.strokeStyle = palette.border;
    c.beginPath();
    c.roundRect(x + g.x * s, y + g.y * s, g.width * s, g.height * s, 4);
    c.fill();
    c.stroke();
    if (g.width * s < 14) continue;
    for (const block of g.blocks ?? []) {
      for (const frame of block.frames) {
        const well = frame.well;
        c.fillStyle =
          selected === block.asset && (!selectedForm || selectedForm === frame.id)
            ? palette.iris
            : palette['text-tertiary'];
        c.fillRect(
          x + (g.x + block.x + well.x) * s,
          y + (g.y + block.y + well.y) * s,
          Math.max(1, well.w * s),
          Math.max(1, well.h * s),
        );
      }
    }
  }
  const area = cameraArea();
  const left = x + ((area.x - view.x) / view.scale) * s;
  const top = y + ((area.y - view.y) / view.scale) * s;
  const right = Math.min(196, left + Math.max(6, (area.width / view.scale) * s));
  const bottom = Math.min(128, top + Math.max(6, (area.height / view.scale) * s));
  if (right <= Math.max(4, left) || bottom <= Math.max(4, top)) return;
  c.strokeStyle = c.fillStyle = palette.iris;
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(Math.max(4, left), Math.max(4, top), right - Math.max(4, left), bottom - Math.max(4, top), 3);
  c.globalAlpha = 0.08;
  c.fill();
  c.globalAlpha = 1;
  c.stroke();
}

function applyTheme() {
  window.__adg.ready = false;
  effectiveTheme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.themePreference = theme;
  document.documentElement.dataset.theme = effectiveTheme;
  document.documentElement.style.colorScheme = effectiveTheme;
  const css = getComputedStyle(document.documentElement);
  palette = Object.fromEntries(
    [
      'canvas',
      'surface',
      'surface-section',
      'surface-sunken',
      'text',
      'text-secondary',
      'text-tertiary',
      'accent',
      'iris',
      'border',
      'dot',
      'font-ui',
      'text-caption',
      'text-meta',
      'text-section',
    ].map(k => [k, css.getPropertyValue('--' + k).trim()]),
  );
  palette.raised = css.getPropertyValue('--surface-sunken').trim();
  palette.muted = css.getPropertyValue('--text-secondary').trim();
  for (const sheet of document.styleSheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules ?? []) {
      if (rule.selectorText === ':root' && rule.style.getPropertyValue('--canvas')) {
        backgroundColors.light = rule.style.getPropertyValue('--canvas').trim();
        $('#more-menu').style.setProperty('--sample-paper', rule.style.getPropertyValue('--surface').trim());
      }
      if (rule.selectorText === ':root[data-theme="dark"]' && rule.style.getPropertyValue('--canvas')) {
        backgroundColors.dark = rule.style.getPropertyValue('--canvas').trim();
      }
    }
  }
  backgroundColors.neutral = `color-mix(in srgb, ${backgroundColors.light} 50%, ${backgroundColors.dark})`;
  for (const [key, color] of Object.entries(backgroundColors)) {
    $('#more-menu').style.setProperty('--sample-' + key, color);
  }
  updateChoices();
  requestDraw();
}
for (const b of $('#themes').children)
  b.onclick = () => {
    theme = b.dataset.theme;
    writeStoredTheme(theme);
    applyTheme();
    void refresh(true);
    save();
  };
media.addEventListener('change', () => {
  if (theme !== 'system') return;
  applyTheme();
  void refresh(true);
});
window.addEventListener('storage', event => {
  if (event.key !== 'adg-theme' || fixtureState) return;
  const next = readStoredTheme() ?? 'system';
  if (next === theme) return;
  theme = next;
  applyTheme();
  void refresh(true);
  save();
});
viewport.addEventListener(
  'wheel',
  e => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect(),
      unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
    if (e.ctrlKey || e.metaKey)
      zoom(
        view.scale * Math.exp(-Math.max(-300, Math.min(300, e.deltaY * unit)) * 0.008),
        e.clientX - r.left,
        e.clientY - r.top,
      );
    else
      commit({
        ...view,
        x: view.x - e.deltaX * unit,
        y: view.y - e.deltaY * unit,
      });
  },
  { passive: false },
);
viewport.addEventListener('pointerdown', e => {
  if (e.button !== 0 && e.button !== 1) return;
  e.preventDefault();
  viewport.focus({ preventScroll: true });
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) gesture = { x: e.clientX, y: e.clientY, button: e.button, moved: false };
  else gesture.moved = true;
  viewport.setPointerCapture(e.pointerId);
});
viewport.addEventListener('pointermove', e => {
  let old = pointers.get(e.pointerId);
  if (!old) {
    if (commentUI.active()) {
      hoveredElement = hoveredPlay = null;
      commentUI.hover(e.clientX, e.clientY, e.altKey);
      updateOutlines();
      return;
    }
    if (e.target.closest('.frame-play')) return;
    const rect = viewport.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    hoveredElement = hitSelection(
      inspection ? [inspection] : assets,
      (x - view.x) / view.scale,
      (y - view.y) / view.scale,
    );
    hoveredPlay = playHoverAt(x, y);
    updateOutlines();
    return;
  }
  if (!gesture.moved) {
    if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) <= 4) return;
    gesture.moved = true;
    old = gesture;
  }
  hoveredElement = hoveredPlay = null;
  commentUI.hover();
  updateOutlines();
  const before = [...pointers.values()];
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1)
    commit({
      ...view,
      x: view.x + e.clientX - old.x,
      y: view.y + e.clientY - old.y,
    });
  else if (pointers.size === 2) {
    const after = [...pointers.values()],
      distance = p => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y),
      d = distance(before);
    if (d < 1) return;
    const rect = viewport.getBoundingClientRect(),
      s = clamp((view.scale * distance(after)) / d),
      ox = (before[0].x + before[1].x) / 2 - rect.left,
      oy = (before[0].y + before[1].y) / 2 - rect.top,
      nx = (after[0].x + after[1].x) / 2 - rect.left,
      ny = (after[0].y + after[1].y) / 2 - rect.top;
    commit({
      scale: s,
      x: nx - ((ox - view.x) * s) / view.scale,
      y: ny - ((oy - view.y) * s) / view.scale,
    });
  }
});
viewport.addEventListener('pointerleave', () => {
  hoveredElement = hoveredPlay = null;
  commentUI.hover();
  updateOutlines();
});
function up(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (e.type === 'pointerup' && !gesture.moved && gesture.button === 0) {
    const rect = viewport.getBoundingClientRect(),
      x = (e.clientX - rect.left - view.x) / view.scale,
      y = (e.clientY - rect.top - view.y) / view.scale;
    const hit = hitSelection(inspection ? [inspection] : assets, x, y);
    if (commentUI.active()) commentUI.click(e.clientX, e.clientY, e.altKey);
    else {
      commentUI?.dismiss?.();
      if (hit?.part) selectFrame(hit.asset, hit.part, hit.element);
      else if (hit) selectSource(hit.asset);
      else clearSelection();
    }
  }
  if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
  if (!pointers.size && gesture.moved) requestDraw();
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) viewport.addEventListener(event, up);
function openSelectionContextMenu({ worldPoint = null, screenX, screenY, deepest, returnFocus = viewport }) {
  const a = currentItem(),
    p = a?.parts.find(part => part.id === selectedForm),
    el = selectedElement;
  const placement = targetOnBoard(screenX, screenY, deepest, worldPoint ?? undefined);
  const comment =
    placement && placement.anchor.kind !== 'chapter'
      ? [{ label: 'Comment', action: () => commentUI.place(placement) }]
      : [];
  if (a && p && el) {
    const owner = elementOwner(el, a.path);
    contextMenu.open(
      [
        ...comment,
        {
          label: 'Copy element reference',
          action: () =>
            copyToClipboard(
              `source=${projectSource(a.path)} export=${owner?.export ? (owner.source === a.path ? owner.export : `${projectSource(owner.source)}#${owner.export}`) : 'none'} frame=${JSON.stringify(p.name)} element=${el.id}`,
            ),
        },
        {
          label: 'Show in Inspector',
          action: () => {
            inspector = true;
            commentUI?.closePanel?.();
            selection();
            $('#copy-path')?.focus({ preventScroll: true });
          },
        },
        {
          label: 'Select owning component',
          disabled: !owner?.export,
          action: async () => {
            inspector = true;
            commentUI?.closePanel?.();
            if (
              owner?.source &&
              !manifest?.assets.some(item => item.path === owner.source) &&
              !manifest?.extraAssets?.some(item => item.path === owner.source)
            ) {
              try {
                const loaded = await sourceFor(
                  { path: owner.source, version: manifest?.revision ?? 0 },
                  effectiveTheme,
                );
                if (manifest) manifest.extraAssets = [...(manifest.extraAssets ?? []), loaded];
              } catch {}
            }
            selection();
            $('#forms-heading')?.scrollIntoView({ block: 'nearest' });
            ($('#forms button') ?? $('#copy-path'))?.focus({ preventScroll: true });
          },
        },
        {
          label: 'Show usages',
          action: () => {
            inspector = true;
            commentUI?.closePanel?.();
            selection();
            $('#used-by-heading')?.scrollIntoView({ block: 'nearest' });
            ($('#used-by button') ?? $('#copy-path'))?.focus({ preventScroll: true });
          },
        },
      ],
      { x: screenX, y: screenY, returnFocus },
    );
    return;
  }
  if (a && p) {
    contextMenu.open(
      [
        ...comment,
        { label: 'Copy frame name', action: () => copyToClipboard(p.name) },
        { label: 'Copy source path', action: () => copyToClipboard(a.path) },
        {
          label: 'Show in Inspector',
          action: () => {
            inspector = true;
            commentUI?.closePanel?.();
            selection();
            $('#copy-frame')?.focus({ preventScroll: true });
          },
        },
        { label: 'Fit frame', action: () => frame(frameBox(a, p), 24) },
      ],
      { x: screenX, y: screenY, returnFocus },
    );
    return;
  }
  contextMenu.open(
    [
      ...comment,
      { label: 'Fit all', action: () => fit() },
      { label: 'Arrange current group', action: () => $('#arrange').click() },
    ],
    { x: screenX, y: screenY, returnFocus },
  );
}
viewport.addEventListener('contextmenu', e => {
  if (tokenManifest || !manifest?.directory) return;
  e.preventDefault();
  viewport.focus({ preventScroll: true });
  const rect = viewport.getBoundingClientRect();
  const wx = (e.clientX - rect.left - view.x) / view.scale;
  const wy = (e.clientY - rect.top - view.y) / view.scale;
  const hit = hitSelection(inspection ? [inspection] : assets, wx, wy);
  if (hit?.part) selectFrame(hit.asset, hit.part, hit.element);
  else if (hit) selectSource(hit.asset);
  else clearSelection();
  openSelectionContextMenu({
    worldPoint: { x: wx, y: wy },
    screenX: e.clientX,
    screenY: e.clientY,
    deepest: e.altKey,
    returnFocus: viewport,
  });
});
document.addEventListener('keydown', e => {
  if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
  if (frameFilter !== 'all' || tokenManifest || !manifest?.directory || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  const activeEl = document.activeElement;
  const box = selectedBox();
  const vr = viewport.getBoundingClientRect();
  const sx = box ? vr.left + view.x + (box.x + box.width / 2) * view.scale : vr.left + width / 2;
  const sy = box ? vr.top + view.y + (box.y + box.height / 2) * view.scale : vr.top + height / 2;
  openSelectionContextMenu({
    worldPoint: null,
    screenX: sx,
    screenY: sy,
    returnFocus: activeEl instanceof HTMLElement ? activeEl : viewport,
  });
});
document.addEventListener('keydown', e => {
  if (
    e.defaultPrevented ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    (tokenManifest && tokenList) ||
    (e.target === zoomSlider
      ? e.key.startsWith('Arrow')
      : e.target.matches('input,textarea,select,[contenteditable]')) ||
    document.querySelector('dialog[open], :popover-open')
  )
    return;
  if (frameFilter !== 'all') return;
  if (e.key === '[' || e.key === ']') {
    if (stepFrame(e.key === '[' ? -1 : 1)) e.preventDefault();
    return;
  }
  if (!tokenManifest && !e.repeat && e.key.toLowerCase() === 'p') {
    const item = currentItem(),
      part = item?.parts.find(p => p.id === selectedForm);
    if (playableFrames.get(item?.path)?.has(part?.name)) {
      e.preventDefault();
      void startFramePlayer(item.path, part.name, document.activeElement);
    }
    return;
  }
  const inPanel = !!e.target.closest('#sidebar, #source, #comments-panel, #scope-tabs, #token-catalog');
  const v = view;
  if (e.key === 'Enter') {
    if (tokenManifest || inPanel || e.target.closest('button,a,[role="button"]')) return;
    const a = currentItem(),
      p = a?.parts.find(p => p.id === selectedForm);
    if (p) inspectForm(a, p);
    else focusAsset(a);
  } else if (inPanel) return;
  else if (e.key === '+' || e.key === '=') zoom(v.scale * 1.25);
  else if (e.key === '-') zoom(v.scale / 1.25);
  else if (e.key === '0') fit();
  else if (e.key === 'Escape') return;
  else if (e.key === '1') zoom(1);
  else if (e.key.startsWith('Arrow'))
    commit({
      ...v,
      x: v.x + (e.key === 'ArrowLeft' ? 80 : e.key === 'ArrowRight' ? -80 : 0),
      y: v.y + (e.key === 'ArrowUp' ? 80 : e.key === 'ArrowDown' ? -80 : 0),
    });
  else return;
  e.preventDefault();
});
viewport.addEventListener('dblclick', event => {
  if (commentUI.active()) return;
  const rect = viewport.getBoundingClientRect();
  const x = (event.clientX - rect.left - view.x) / view.scale;
  const y = (event.clientY - rect.top - view.y) / view.scale;
  const hit = hitSelection(inspection ? [inspection] : assets, x, y);
  if (hit?.part) inspectForm(hit.asset, hit.part);
  else if (hit) focusAsset(hit.asset);
});
for (const [id, action] of Object.entries({
  'zoom-fit-all': fit,
  'zoom-fit-group': () => frame(active === null ? world : groups[active]),
  'zoom-fit-selection': () =>
    frame(selectedBox() || currentItem() || (active === null ? world : groups[active]), currentItem() ? 24 : 0),
  'zoom-actual': () => zoom(1),
}))
  $('#' + id).onclick = () => {
    $('#zoom-menu').hidePopover();
    action();
  };
$('#back').onclick = back;
$('#scope-isolation').onclick = () => exitIsolation(true);
$('#token-view-toggle').onclick = () => setTokenList(!tokenList);
$('#token-board-button').onclick = () => setTokenList(false);
$('#sidebar-toggle').onclick = () => {
  if (frameFilter !== 'all' && !tokenManifest) {
    setFrameFilter('all');
    toggleSidebar(true);
    $('#sidebar-toggle').focus();
  } else toggleSidebar();
};
$('#inspect').onclick = () => {
  inspector = !inspector;
  if (inspector) commentUI?.closePanel?.();
  updateChrome();
  adjustFittedView();
};
$('#selection-details').onclick = () => $('#inspect').click();
$('#copy-path').onclick = () =>
  navigator.clipboard.writeText($('#source-path').textContent).then(
    () => flashCopied($('#copy-path')),
    e => error(e.message),
  );
$('#copy-frame').onclick = () =>
  navigator.clipboard.writeText($('#frame-name').textContent).then(
    () => flashCopied($('#copy-frame')),
    e => error(e.message),
  );
$('#fullscreen').onclick = () => {
  $('#more-menu').hidePopover();
  const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  p.catch(e => error(e.message));
};
document.addEventListener('fullscreenchange', () => {
  $('#fullscreen-label').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});
$('#fit-current').onclick = () =>
  frame(selectedBox() || currentItem() || (active !== null ? groups[active] : world), currentItem() ? 24 : 0);
$('#map-toggle').onclick = () => {
  $('#minimap').hidden = !$('#minimap').hidden;
  $('#map-toggle').setAttribute('aria-pressed', String(!$('#minimap').hidden));
  requestDraw();
};
let minimapDragging = false;
function scrubMinimap(e) {
  const map = $('#minimap');
  const { scale: s, x, y } = mapGeometry(),
    r = map.getBoundingClientRect(),
    pointX = ((e.clientX - r.left) * map.width) / (r.width * dpr),
    pointY = ((e.clientY - r.top) * map.height) / (r.height * dpr),
    area = cameraArea();
  commit({
    ...view,
    x: area.x + area.width / 2 - ((pointX - x) / s) * view.scale,
    y: area.y + area.height / 2 - ((pointY - y) / s) * view.scale,
  });
}
$('#minimap').addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault();
  minimapDragging = true;
  $('#minimap').setPointerCapture(e.pointerId);
  if (!tokenManifest) {
    remember();
    inspection = null;
    selection();
  }
  scrubMinimap(e);
});
$('#minimap').addEventListener('pointermove', e => {
  if (!minimapDragging) return;
  scrubMinimap(e);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  $('#minimap').addEventListener(event, e => {
    if (!minimapDragging) return;
    minimapDragging = false;
    if ($('#minimap').hasPointerCapture(e.pointerId)) $('#minimap').releasePointerCapture(e.pointerId);
    requestDraw();
  });
}
$('#shortcuts').onclick = () => {
  $('#more-menu').hidePopover();
  $('#keys').showModal();
};
$('#arrange').onclick = async () => {
  const data = manifest,
    previousCatalog = catalog;
  if (!data) return;
  window.__adg.ready = false;
  let placed;
  try {
    if (!data.loading) placed = await arranger.arrange(layoutData(data));
  } catch (failure) {
    if (failure.name !== 'AbortError') error(failure.message);
    requestDraw();
    return;
  }
  if (manifest !== data || catalog !== previousCatalog || tokenManifest) {
    requestDraw();
    return;
  }
  layout(manifest, false, { placed, provisional: !!data.loading });
  $('#more-menu').hidePopover();
  selection();
};
$('#search').oninput = () => {
  const hasQuery = !!$('#search').value.trim();
  if (tokenManifest) {
    if (hasQuery && !tokenList) {
      tokenSearchWasBoard = true;
      tokenList = true;
      updateChrome();
      requestDraw();
    } else if (!hasQuery && tokenSearchWasBoard) {
      tokenList = false;
      tokenSearchWasBoard = false;
      updateChrome();
      requestDraw();
    }
    $('.token-scroll').scrollTop = 0;
  } else if (hasQuery) {
    searchReturn ??= {
      scope: initializedScope,
      view: { ...view },
      fit: fittedView?.view === view ? fittedView : null,
      sidebar,
      inspector,
      commentsOpen: !$('#comments-panel').hidden,
      active,
      selected,
      selectedId,
      selectedForm,
      selectedElement,
      inspection,
    };
    if (!sidebar) toggleSidebar(true);
  } else if (searchReturn) {
    toggleSidebar(searchReturn.sidebar);
    searchReturn = null;
  }
  renderNav();
};
$('#search-clear').onclick = () => {
  $('#search').value = '';
  $('#search').oninput();
  $('#search').focus();
};
function moduleRows() {
  if ($('#sidebar').hidden) return [];
  return [...$('#modules').querySelectorAll('button:is(.tree-row, .group-name):not(:disabled)')].filter(
    el => el.offsetParent !== null,
  );
}
$('#search').onkeydown = e => {
  if (e.key === 'Enter') {
    $('#modules .search-result')?.click();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const rows = moduleRows();
    if (!rows.length) return;
    e.preventDefault();
    e.stopPropagation();
    (e.key === 'ArrowDown' ? rows[0] : rows.at(-1)).focus();
  }
};
$('#modules').addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = moduleRows();
  if (!rows.length) return;
  const current =
    e.target.closest('.scope-row, .group-row')?.querySelector('button:is(.tree-row, .group-name)') ?? e.target;
  const index = rows.indexOf(current);
  if (index < 0) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'ArrowDown') {
    if (index + 1 < rows.length) rows[index + 1].focus();
    else if (!$('.search-field').hidden) $('#search').focus();
  } else if (index > 0) {
    rows[index - 1].focus();
  } else if (!$('.search-field').hidden) {
    $('#search').focus();
  } else {
    rows.at(-1).focus();
  }
});
$('#minus').onclick = () => zoom(view.scale / 1.25);
$('#plus').onclick = () => zoom(view.scale * 1.25);
function resizeViewport() {
  window.__adg.ready = false;
  const oldW = width,
    oldH = height;
  width = viewport.clientWidth;
  height = viewport.clientHeight;
  dpr = devicePixelRatio;

  if (oldW && fittedView?.view !== view)
    view = {
      ...view,
      x: view.x + (width - oldW) / 2,
      y: view.y + (height - oldH) / 2,
    };
  updateChrome();
  if (fittedView?.view === view) adjustFittedView();
  requestDraw();
}
new ResizeObserver(resizeViewport).observe(viewport);
function relationshipGraph(data, measured) {
  const entries = new Map(Object.entries(data.sourceImports ?? {}));
  for (const asset of measured) entries.set(asset.path, asset.imports ?? []);
  for (const imports of entries.values()) for (const path of imports) if (!entries.has(path)) entries.set(path, []);
  return sourceRelationships([...entries].map(([path, imports]) => ({ path, imports })));
}
function applyTokenManifest(data) {
  const previous = tokenManifest ?? catalog ?? manifest;
  const entering = !tokenManifest || tokenManifest.directory !== data.directory;
  tokenManifest = { ...data, tokenGroups: groupTokens(data.tokens ?? []) };
  if (entering) {
    tokenList = false;
    tokenSearchWasBoard = false;
  }
  if (!data.tokenBoard) {
    tokenList = true;
    tokenSearchWasBoard = false;
    tokenHeight = 0;
  }
  painter.clear();
  boardLayer.update([], [], data);
  boardLayer.camera(view, false);
  let firstMeasurement = true;
  boardLayer.tokens(data.tokenBoard, boardHeight => {
    tokenHeight = boardHeight;
    world = { x: 0, y: 0, width: data.tokenBoard.width, height: boardHeight };
    if (entering && firstMeasurement) {
      const query = new URLSearchParams(location.search);
      const section = data.fixture?.section ?? (query.has('pattern') ? 'motion' : query.get('section'));
      const box = section === 'motion' && boardLayer.tokenSection(section);
      if (box) commit(fitView({ ...box, height: Math.min(box.height, 650) }, cameraArea(), 24));
      else frame(world);
    }
    firstMeasurement = false;
    requestDraw();
  });
  scopeRequest = data.scope;
  catalog = null;
  if (entering) {
    tokenCategory = null;
    $('.token-scroll').scrollTop = 0;
  }
  if (!tokenManifest.tokenGroups.some(group => group.label === tokenCategory)) tokenCategory = null;
  fixtureState = data.fixture ?? null;
  if (previous?.directory !== data.directory) {
    const stored = fixtureState ? null : readStoredTheme();
    theme = stored ?? data.theme ?? 'system';
    sidebar = !!fixtureState?.sidebar;
    applyTheme();
    if (stored && stored !== data.theme) save();
  }
  for (const element of document.querySelectorAll('.directory-name')) element.textContent = data.label;
  $('#app-directory').title = data.directory;
  document.title = `${data.label} — Agent Design Gallery`;
  if (!fixtureState) {
    const url = viewURL(location.href, 'tokens');
    if (url.href !== location.href) window.history.replaceState(window.history.state, '', url);
  }
  updateChrome();
  commentUI.render();
  renderNav();
  requestDraw();
}
async function applyManifest(data, force = false) {
  if (data.scope === 'tokens') {
    if (force || tokenManifest?.directory !== data.directory || tokenManifest?.revision !== data.revision)
      applyTokenManifest(data);
    return;
  }
  const leavingOverlayView = !!tokenManifest;
  const changedRoot = initializedDirectory !== data.directory,
    changedScope = initializedScope !== data.scope || initializedFrame !== onlyFrame;
  const first = changedRoot || changedScope;
  if (!force && !first && !leavingOverlayView && manifest.revision === data.revision) return;
  if (leavingOverlayView) {
    initialLink = null;
    $('#search').value = '';
  }
  if (changedRoot) {
    fixtureState = data.fixture ?? null;
    if (!derivedLanding || catalog?.directory !== data.directory) {
      const stored = fixtureState ? null : readStoredTheme();
      theme = stored ?? data.theme ?? 'system';
      applyTheme();
      if (stored && stored !== data.theme) save();
    }
    if (!leavingOverlayView) sidebar = !!fixtureState?.sidebar;
    inspector = !!fixtureState && data.inspector;
    history = [];
  }
  if (first && !fixtureState && frameFilter !== 'all' && !initializedDirectory && data.directory) {
    catalog = manifest = data;
    derivedLanding = true;
    scopeRequest = data.scope;
    setMotionProjection(data.motionFrames);
    for (const element of document.querySelectorAll('.directory-name')) element.textContent = data.label;
    $('#app-directory').title = data.directory;
    document.title = `${data.label} — Agent Design Gallery`;
    updateChrome();
    renderScopeTabs(data, changeScope);
    if (frameFilter !== 'recent' || !openRecentHistory(data)) renderFrameView();
    requestDraw();
    return;
  }
  if (first) {
    if (catalog?.directory !== data.directory || catalog?.scope !== data.scope) {
      expanded.clear();
      if (scopedUI(data) && scopeKind(data.scope) === 'layer') expanded.add(0);
    }
    catalog = data;
    for (const element of document.querySelectorAll('.directory-name')) element.textContent = data.label;
    $('#app-directory').title = data.directory || '';
    document.title = `${data.label} — Agent Design Gallery`;
    updateChrome();
    renderNav();
  }
  window.__adg.ready = false;
  if (first) {
    previews.clear();
    selected = null;
    selectedId = null;
    selectedForm = null;
    selectedElement = null;
    inspection = null;
    active = null;
    assets = [];
    groups = [];
  }
  const versionTheme = effectiveTheme;
  const link = initializedDirectory === undefined && !fixtureState ? initialLink : null;
  const entry = (!changedRoot || leavingOverlayView) && scopeRequest === data.scope ? scopeEntry : null;
  const groupTitle = groups[active]?.title;

  const previous = manifest,
    results = [],
    signal = refreshController?.signal;
  let next = 0,
    publishFrame = 0,
    streamView = null,
    streamMoved = false,
    publishedCount = 0,
    nextPublish = 1;
  const streaming = first && !leavingOverlayView;
  const focusLink = shouldFocusLink(link, data);
  const linkedIndex =
    streaming && focusLink && link.path && data.assets.length > 1
      ? data.assets.findIndex(asset => asset.path === link.path)
      : -1;
  let cachedPlacement;
  const order = data.assets.map((_, i) => i);
  if (linkedIndex >= 0) {
    order.splice(linkedIndex, 1);
    order.unshift(linkedIndex);
  } else if (
    streaming &&
    data.view &&
    data.metadataTheme === versionTheme &&
    data.assets.length &&
    data.assets.every(a => a.layout)
  ) {
    const outlines = data.assets.map(a => decorateMetadata(a, a.layout));
    if (data.scope === 'all' && data.tokenBoard && !tokenHeight)
      boardLayer.tokens(data.tokenBoard, height => {
        tokenHeight = height;
      });
    const panel = layoutData({ ...data, assets: outlines });
    cachedPlacement = await arranger.arrange(panel, { signal });
    const priority = new Map();
    const camera = entry?.view ?? data.view;
    const items = arrange(panel, { placed: cachedPlacement }).items;
    const offset = data.scope === 'all' && data.tokenBoard && tokenHeight ? tokenHeight + 480 : 0;
    const candidates = [];
    for (const item of items) {
      const x = camera.x + item.x * camera.scale,
        y = camera.y + (item.y + offset) * camera.scale;
      const w = item.width * camera.scale,
        h = item.height * camera.scale;
      const distance = Math.hypot(x + w / 2 - width / 2, y + h / 2 - height / 2);
      priority.set(item.path, Math.min(priority.get(item.path) ?? Infinity, distance));
      if (x < width && x + w > 0 && y < height && y + h > 0) candidates.push({ item, distance });
    }
    const primed = new Set();
    for (const { item } of candidates.sort((a, b) => a.distance - b.distance)) {
      const crop = item.previewCrop ?? item.shown[0];
      const key = previews.assetURL(item, crop);
      if (primed.has(key) || !item.previewIds?.[versionTheme]?.includes(crop.id)) continue;
      ensureImage(item, crop).visiblePriority = true;
      primed.add(key);
      if (primed.size === 3) break;
    }
    pump();
    order.sort((a, b) => priority.get(data.assets[a].path) - priority.get(data.assets[b].path));
  }
  let lastPublish = -Infinity;
  function place(placed, provisional = false) {
    if (streamView && view !== streamView) streamMoved = true;
    const anchor = linkedIndex >= 0 && streamMoved && currentItem();
    const preserve = !first && !!previous && JSON.stringify(previous.groups) === JSON.stringify(data.groups);
    layout(manifest, preserve, { provisional, placed });
    if (anchor) view = anchoredView(view, anchor, currentItem());
  }
  const publish = () => {
    publishFrame = 0;
    if (signal?.aborted || versionTheme !== effectiveTheme) return;
    if (linkedIndex >= 0 && !results[linkedIndex]) return;
    const available = results.filter(Boolean);
    if (!available.length) return;
    lastPublish = performance.now();
    publishedCount = available.length;
    nextPublish = Math.max(publishedCount + 1, publishedCount * 2);
    manifest = { ...data, assets: available, renderTheme: versionTheme, loading: true };
    let placed;
    if (cachedPlacement) {
      const paths = new Set(available.map(a => a.path));
      placed = cachedPlacement
        .map(board => ({ ...board, blocks: board.blocks.filter(b => paths.has(b.asset)) }))
        .filter(board => board.blocks.length);
    }
    place(placed, true);
    const selectLink = linkedIndex >= 0 && !streamView;
    if (selectLink) restoreSelection(link);
    if (streaming && !streamMoved) {
      const target = linkedIndex >= 0 && (selectedBox() ?? currentItem());
      view = target
        ? fitView(target, cameraArea(), 24)
        : (entry?.view ?? (data.view?.fit === 'all' ? null : data.view) ?? fitWorld(cameraArea(), data));
      streamView = view;
    }
    if (selectLink) selection();
    requestDraw();
  };
  for (let i = 0; i < data.assets.length; i++) {
    const a = data.assets[i],
      key = sourceKey(a, versionTheme, data.directory);
    const metadata =
      a.format === 'scene' ? measuredMetadata(a) : (a.metadata?.[versionTheme] ?? metadataCache.get(key));
    if (metadata) {
      results[i] = decorateMetadata(a, metadata);
      metadataCache.set(key, metadata);
    }
  }
  let completed = results.filter(Boolean).length;
  if (streaming && completed && completed < data.assets.length) publish();
  const prefetched = new Map();
  let fetchIndex = 0;
  function prefetch(limit = order.length) {
    while (fetchIndex < limit && prefetched.size < 4) {
      const i = order[fetchIndex++],
        asset = data.assets[i];
      if (results[i]) continue;
      const source = asset.metadataRefs?.[versionTheme]
        ? readSourceMetadata(asset, versionTheme, signal)
        : fetchSource(asset, versionTheme, signal);
      source.catch(() => {});
      prefetched.set(i, source);
    }
  }
  if (linkedIndex >= 0 && !results[linkedIndex]) {
    prefetch(1);
    await prefetched.get(linkedIndex);
    signal?.throwIfAborted();
  }
  prefetch();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < data.assets.length) {
        signal?.throwIfAborted();
        const i = order[next++],
          a = data.assets[i];
        if (results[i]) continue;
        const source = prefetched.get(i);
        prefetched.delete(i);
        prefetch();
        let entry = a.metadataRefs?.[versionTheme] ? await source : null;
        if (!entry) {
          entry = await prepare(a, versionTheme, {
            signal,
            source: a.metadataRefs?.[versionTheme] ? undefined : source,
          });
          if (a.onlyFrame && !entry.parts.some(part => part.name === a.onlyFrame))
            throw Error(`Frame ${a.onlyFrame} does not exist in ${a.path}.`);
          Object.assign(a, { hash: entry.hash, version: entry.version });
          void persistSource(entry, versionTheme);
          keepSource(sourceKey(entry, versionTheme, data.directory), entry);
        }
        const metadata = measuredMetadata(entry);
        metadataCache.set(sourceKey(entry, versionTheme, data.directory), metadata);
        results[i] = decorateMetadata(a, metadata);
        completed++;
        if (streaming && completed >= nextPublish && !publishFrame && performance.now() - lastPublish >= 100)
          publishFrame = requestAnimationFrame(publish);
      }
    }),
  );
  if (publishFrame) cancelAnimationFrame(publishFrame);
  if (versionTheme !== effectiveTheme) {
    pending = true;
    return;
  }
  signal?.throwIfAborted();
  const complete = { ...data, assets: results };
  const placed = await arranger.arrange(layoutData(complete), { signal });
  if (versionTheme !== effectiveTheme) {
    pending = true;
    return;
  }
  signal?.throwIfAborted();
  previews.pruneSources(data.assets, versionTheme, data.directory);
  const live = new Set(data.assets.flatMap(a => ['light', 'dark'].map(t => sourceKey(a, t, data.directory))));
  for (const key of metadataCache.keys()) if (!live.has(key)) metadataCache.delete(key);
  manifest = { ...data, assets: results, relationships: relationshipGraph(data, results), renderTheme: versionTheme };
  tokenManifest = null;
  if (streaming && publishedCount) previews.invalidateBitmaps();
  catalog = null;
  derivedLanding = false;
  place(placed);
  for (const element of document.querySelectorAll('.directory-name')) element.textContent = data.label;
  $('#app-directory').title = data.directory || '';
  document.title = `${data.label} — Agent Design Gallery`;
  if (first || leavingOverlayView) {
    const target = entry ? entry.target : (link ?? data.selection);
    if (!fixtureState && !(streaming && (selected || active !== null || (linkedIndex >= 0 && publishedCount))))
      restoreSelection(target);
    if (entry?.view && !streamMoved) view = anchoredView(entry.view, entry.anchor, currentItem());
    else if (entry?.target || (focusLink && !(linkedIndex >= 0 && streamMoved))) {
      const target = selectedBox() || currentItem() || groups[active] || world;
      frame(target, selected ? 24 : 0);
    } else if (
      leavingOverlayView &&
      previous?.directory === data.directory &&
      previous.scope === data.scope &&
      previous.view
    )
      view = previous.view;
    else if (!streamMoved) {
      if (data.view && data.view.fit !== 'all') view = data.view;
      else frame(world);
    }
  } else if (groupTitle) {
    const index = groups.findIndex(group => group.title === groupTitle);
    active = index < 0 ? null : index;
  }
  if (selected && !assets.some(a => a.path === selected)) {
    selected = null;
    selectedId = null;
    selectedForm = null;
    selectedElement = null;
    inspection = null;
  } else if (selected) {
    const a = currentItem(),
      p = a?.parts.find(p => p.id === selectedForm);
    if (!a) {
      selectedId = assets.find(a => a.path === selected)?.id;
      selectedForm = null;
      selectedElement = null;
    } else if (selectedForm !== null && !p) {
      selectedForm = null;
      selectedElement = null;
    } else if (selectedElement) {
      const next = p?.elements?.find(e => e.id === selectedElement.id);
      const nextOwner = next ? elementOwner(next, a.path) : null;
      selectedElement =
        next &&
        ((nextOwner.source === selectedElement.owner.source && nextOwner.export === selectedElement.owner.export) ||
          (next.owners ?? []).some(
            o => o.source === selectedElement.owner.source && o.export === selectedElement.owner.export,
          ))
          ? { ...next, owner: selectedElement.owner }
          : null;
    }
  }
  if (inspection) {
    const a = assets.find(a => a.path === selected),
      p = { ...a.full, id: 'full', name: 'Full sheet' };
    inspection = { ...a, id: a.id + '@full', x: 0, y: 0, width: p.width, height: p.height, shown: [p], kind: 'sheet' };
  }
  initializedDirectory = data.directory;
  initializedScope = scopeRequest = data.scope;
  initializedFrame = onlyFrame;
  initialLink = null;
  scopeEntry = null;
  selection();
  if (frameFilter === 'recent') openRecentHistory(data);
  if (pendingNavigation) {
    const action = pendingNavigation;
    pendingNavigation = null;
    action();
  }
  if (commentNavigation && (data.scope === commentNavigation.scope || !data.loading)) {
    const found = focusBoardComment(commentNavigation.thread);
    if (found || !data.loading) {
      commentNavigation.resolve(found);
      commentNavigation = null;
    }
  }
  commentUI.render();
  requestDraw();
}
function updateChoices() {
  for (const button of document.querySelectorAll('#themes button, #backgrounds button')) {
    const selected = button.dataset.theme
      ? button.dataset.theme === theme
      : button.dataset.background === backgroundChoice;
    button.setAttribute('aria-pressed', String(selected));
    button.querySelector('svg')?.remove();
    if (selected && button.dataset.background) button.insertAdjacentHTML('beforeend', icon('check', 14));
  }
}
for (const button of $('#backgrounds').children)
  button.onclick = () => {
    backgroundChoice = button.dataset.background;
    updateChoices();
    requestDraw();
  };
function menuItems(menu) {
  return [...menu.querySelectorAll('button:not(:disabled)')].filter(el => !el.hidden && el.offsetParent !== null);
}
for (const [id, trigger] of [
  ['zoom-menu', 'zoom-options'],
  ['more-menu', 'more'],
]) {
  const menu = $('#' + id),
    btn = $('#' + trigger);
  menu.addEventListener('toggle', event => {
    btn.setAttribute(id === 'more-menu' ? 'aria-expanded' : 'aria-pressed', String(event.newState === 'open'));
    if (event.newState === 'open') {
      for (const other of document.querySelectorAll(':popover-open')) if (other.id !== id) other.hidePopover();
      hideTooltip();
      positionZoomMenu();
    }
    requestDraw();
  });
  menu.addEventListener('keydown', event => {
    const items = menuItems(menu);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    const next =
      event.key === 'ArrowDown'
        ? items[index < 0 ? 0 : (index + 1) % items.length]
        : event.key === 'ArrowUp'
          ? items[index <= 0 ? items.length - 1 : index - 1]
          : event.key === 'Home'
            ? items[0]
            : event.key === 'End'
              ? items.at(-1)
              : null;
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  });
  btn.addEventListener('keydown', event => {
    if (!menu.matches(':popover-open')) return;
    const items = menuItems(menu);
    if (!items.length) return;
    if (event.key === 'ArrowDown' || event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      items[0].focus();
    } else if (event.key === 'ArrowUp' || event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      items.at(-1).focus();
    }
  });
}
let tooltipTimer;
function hideTooltip() {
  clearTimeout(tooltipTimer);
  if (!$('#tooltip').hidden) {
    $('#tooltip').hidden = true;
    requestDraw();
  }
}
function bindTooltip(button, trailing = false) {
  const show = () => {
    clearTimeout(tooltipTimer);
    tooltipTimer = setTimeout(() => {
      if (!button.isConnected || document.querySelector(':popover-open, dialog[open]')) return;
      const tip = $('#tooltip'),
        r = button.getBoundingClientRect();
      tip.textContent = button.dataset.tooltip;
      tip.hidden = false;
      const beside = trailing && r.right + 16 + tip.offsetWidth <= width - 4;
      const x = beside ? r.right + 16 : r.x + r.width / 2 - tip.offsetWidth / 2;
      const y = beside
        ? r.y + (r.height - tip.offsetHeight) / 2
        : r.y > height / 2
          ? r.top - tip.offsetHeight - 12
          : r.bottom + 12;
      tip.style.left = `${Math.max(4, Math.min(width - tip.offsetWidth - 4, x))}px`;
      tip.style.top = `${y}px`;
      requestDraw();
    }, 400);
  };
  button.addEventListener('pointerenter', show);
  button.addEventListener('focus', show);
  button.addEventListener('pointerleave', () => {
    hideTooltip();
    requestDraw();
  });
  button.addEventListener('blur', hideTooltip);
  button.addEventListener('click', hideTooltip);
}
for (const button of document.querySelectorAll('[data-tooltip]')) bindTooltip(button);
$('#keys-close').onclick = () => $('#keys').close();
$('#keys').addEventListener('click', event => {
  if (event.target !== $('#keys')) return;
  const r = $('#keys').getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
    $('#keys').close();
  }
});
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('toggle', () => requestDraw());
  dialog.addEventListener('close', () => {
    viewport.focus({ preventScroll: true });
    requestDraw();
  });
}
document.addEventListener('keydown', event => {
  if (
    event.key !== '?' ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.target.matches('input,textarea,select,[contenteditable]')
  )
    return;
  if ($('#keys').open) {
    event.preventDefault();
    $('#keys').close();
    return;
  }
  if (!document.querySelector('dialog[open]')) {
    event.preventDefault();
    hideTooltip();
    $('#keys').showModal();
  }
});
async function applyFixture() {
  const state = fixtureState;
  if (!state) return;
  if (tokenManifest) return;
  fixtureApplied = false;
  delete document.documentElement.dataset.fixtureReady;
  sidebar = state.sidebar;
  inspector = !!state.inspector;
  history = [];
  inspection = null;
  selected = null;
  selectedId = null;
  selectedForm = null;
  selectedElement = null;
  expanded.clear();
  active = state.group ? groups.findIndex(g => g.title === state.group) : null;
  if (active === -1) throw new Error(`Fixture group not found: ${state.group}`);
  if (active !== null) expanded.add(active);
  if (state.asset) {
    const source = manifest.assets.find(a => a.path === state.asset),
      form = state.form ? source?.parts.find(p => p.name === state.form) : null;
    const item = assets.find(a => a.path === state.asset && (!form || a.component || a.shown[0].id === form.id));
    if (!item) throw new Error(`Fixture asset/form not found: ${state.asset} ${state.form ?? ''}`);
    selected = item.path;
    selectedId = item.id;
    selectedForm = form?.id ?? (state.sourceOnly ? null : item.parts[0]?.id);
  }
  $('#search').value = state.query ?? '';
  $('#minimap').hidden = !state.minimap;
  $('#map-toggle').setAttribute('aria-pressed', String(!!state.minimap));
  selection();
  if (state.camera === 'origin')
    commit({
      scale: state.scale,
      x: state.origin[0] - groups[active].x * state.scale,
      y: state.origin[1] - groups[active].y * state.scale,
    });
  else if (state.camera === 'group') frame(groups[active]);
  else if (state.camera === 'selection') frame(currentItem(), 24);
  else frame(world);
  if (state.scale && state.camera !== 'origin') zoom(state.scale);
  if (state.asset) {
    history = [
      {
        view: fitView(world, fitArea(width, height, state.sidebar, false)),
        active: null,
        selected: null,
        selectedId: null,
        selectedForm: null,
        inspection: null,
        inspector: false,
      },
    ];
    $('#back').disabled = false;
  }
  if (state.menu) {
    positionZoomMenu();
    $('#' + state.menu).showPopover();
  }
  if (state.dialog) $('#' + state.dialog).showModal();
  fixtureApplied = true;
  requestDraw();
}
let fetching = false,
  pending = false,
  refreshController = null;
async function refresh(force = false) {
  if (fetching) {
    pending = true;
    refreshController?.abort();
    return;
  }
  fetching = true;
  refreshController = new AbortController();
  try {
    if (routeError) throw routeError;
    const query = new URLSearchParams({ context: metadataContext(), theme: effectiveTheme, scope: scopeRequest });
    if (frameFilter === 'playable') query.set('view', 'playable');
    if (strictRoute) query.set('strict', '1');
    if (onlyFrame) query.set('frame', onlyFrame);
    if (initialLink?.path) {
      query.set('target', initialLink.path);
      if (initialLink.form) query.set('target-frame', initialLink.form);
    }
    if (!manifest) query.set('initial', '1');
    if (
      !(frameFilter !== 'all' && (!manifest || derivedLanding)) &&
      (!manifest || manifest.renderTheme !== effectiveTheme || scopeRequest !== initializedScope)
    ) {
      if (manifest || onlyFrame) query.set('metadata', '1');
      else if (!initialLink?.path || reload) query.set('metadata', 'layout');
    }
    const signal = refreshController.signal,
      data = await api(`manifest?${query}`, null, false, signal);
    signal.throwIfAborted();
    data.scope ??= 'all';
    if (data.legacyTarget) {
      scopeRequest = 'asset:' + data.legacyTarget.asset;
      onlyFrame = data.legacyTarget.frame;
      initialLink = { path: data.legacyTarget.asset, form: onlyFrame };
      queryView = true;
    }
    if (strictRoute && initialLink?.path && !data.assets.some(asset => asset.path === initialLink.path))
      throw Error(`Design link target ${initialLink.path} is outside this scope.`);
    if (
      onlyFrame &&
      data.assets.some(asset => asset.format === 'scene' && !asset.parts.some(part => part.name === onlyFrame))
    )
      throw Error('Frame ' + onlyFrame + ' does not exist in ' + data.assets[0].path + '.');
    if (onlyFrame)
      data.assets = data.assets.map(asset => ({
        ...asset,
        onlyFrame,
        metadata: null,
        metadataRefs: null,
        previewIds: null,
      }));
    await applyManifest(data, force);
    error('');
  } catch (e) {
    if (e.name !== 'AbortError') error(e.message);
    else if (!refreshController.signal.aborted) pending = true;
  } finally {
    fetching = false;
    if (pending) {
      pending = false;
      await refresh(true);
    }
  }
}
await refresh();
if (fixtureState) {
  try {
    await applyFixture();
  } catch (e) {
    error(e.message);
  }
}
if ((tokenManifest || manifest) && !isUnauthorized()) {
  const events = new EventSource(keyURL('events'));
  const refreshComments = () => commentUI.refresh().catch(err => error(err.message));
  events.addEventListener('comments', refreshComments);
  let connectedOnce = false;
  events.addEventListener('open', () => {
    void refreshComments();
    if (connectedOnce) void refresh();
    connectedOnce = true;
  });
  window.addEventListener('adg-unauthorized', () => events.close(), { once: true });
  events.onmessage = async e => {
    const data = JSON.parse(e.data);
    if (data.changed || data.motionSources) recentFilter.invalidate();
    if (data.motionSources) {
      if (manifest) {
        manifest.motionFrames = data.motionFrames;
        manifest.motionEdges = data.motionEdges;
        manifest.playableLayers = data.playableLayers;
        manifest.revision = data.revision;
      }
      setMotionProjection(data.motionFrames);
      if (frameFilter === 'playable') renderFrameView();
      updateFramePlay();
      requestDraw();
      return;
    }
    if (data.error) error(data.error);
    else {
      void refresh();
      if (data.changed && commentCatalogLoaded) void refreshCommentCatalog();
    }
  };
  events.onerror = async () => {
    try {
      const response = await dataFetch('manifest');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      error('Local server disconnected. Reconnecting…');
    } catch (e) {
      error(e.message);
    }
  };
  void refreshComments().then(async () => {
    const number = new URL(location.href).searchParams.get('comment');
    if (number) {
      await refreshCommentCatalog();
      void commentUI.openLink(number);
    }
  });
}

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    if (frameFilter === 'all') $('#search').focus();
    return;
  }
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (document.querySelector(':popover-open')) return;
  if (e.defaultPrevented) return;
  if (frameFilter !== 'all') {
    e.preventDefault();
    setFrameFilter('all');
    return;
  }
  if (tokenManifest) {
    if ($('#search').value) {
      e.preventDefault();
      $('#search-clear').click();
    } else if (document.activeElement === $('#search')) {
      viewport.focus({ preventScroll: true });
    }
    return;
  }
  if (searchReturn) {
    e.preventDefault();
    const old = searchReturn;
    searchReturn = null;
    $('#search').value = '';
    if (old.scope === initializedScope) {
      ({ active, selected, selectedId, selectedForm, selectedElement = null, inspection, sidebar, inspector } = old);
      if (old.commentsOpen) {
        if ($('#comments-panel').hidden) $('#comments-toggle').click();
      } else commentUI.closePanel();
      selection();
      if (old.fit) frame(old.fit.box, old.fit.padding);
      else commit(old.view);
    } else {
      toggleSidebar(old.sidebar);
      renderNav();
    }
  } else if ($('#search').value) {
    $('#search').value = '';
    $('#search').oninput();
  } else if (selected) {
    clearSelection();
  } else if (!$('#back').disabled) {
    back();
  }
  viewport.focus({ preventScroll: true });
});

void initSwitcher();

$('#token-list-toggle').onclick = () => {
  $('#more-menu').hidePopover();
  setTokenList(!tokenList);
};
