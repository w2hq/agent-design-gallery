import { icon } from './icons.js';
import { dataFetch } from './auth.js';
import { viewURL } from './view-route.js';
import { candidates } from './motion-identity.js';
import { createStage, mountScene, observeScene } from './motion-scene.js';
import { flowLayout } from './motion-flow.js';
import { preparePaint, playTimeline } from './motion-paint.js';

let preference = 'system',
  hotspots = false;
try {
  preference = sessionStorage.getItem('adg-player-reduced') ?? preference;
} catch {}
try {
  hotspots = localStorage.getItem('adg-player-hotspots') === 'true';
} catch {}
const exact = (rows, target) => {
  const found = target && candidates(rows, target);
  return found?.length === 1 ? found[0].el : null;
};

export async function openPlayer({ source, frame, theme, invoker }) {
  if (document.querySelector('#motion-player')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'motion-player';
  dialog.setAttribute('aria-label', 'Play transitions');
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('player.css', document.baseURI);
  dialog.innerHTML = `<header class="play-header"><div><span class="play-project">${icon('route', 17)}<b data-control="source"></b></span>
    <button data-control="settings" aria-controls="play-settings" aria-expanded="false">${icon('settings-2', 15)}Playback settings <span data-control="mode"></span></button></div>
    <nav aria-label="Player controls">
    <div class="play-navigation">
    <button data-control="back" aria-keyshortcuts="ArrowLeft" title="Back (←)" disabled>${icon('arrow-left', 14)}Back</button>
    <button data-control="restart" aria-keyshortcuts="R" title="Restart (R)" disabled>${icon('rotate-ccw', 14)}Restart</button>
    <span class="play-end" data-control="end-marker" role="status" aria-hidden="true">End of flow</span>
    </div>
    <button data-control="hotspots" aria-keyshortcuts="H" aria-pressed="false">${icon('scan', 14)}Hotspots</button>
    <button data-control="flow-map" disabled>${icon('map', 14)}Flow map</button>
    <button data-control="flow" aria-controls="play-flow" aria-expanded="false">${icon('route', 14)}Flow</button>
    <button data-control="inspector" aria-controls="play-inspector" aria-expanded="false" disabled>${icon('panel-right', 14)}Transition inspector</button>
    <button data-control="exit">${icon('log-out', 14)}Exit to board</button></nav></header>
    <section id="play-settings" class="play-settings" aria-label="Playback settings" hidden></section>
    <section class="play-stage" aria-label="Frame preview"></section>
    <aside id="play-flow" class="play-rail" aria-label="Flow" hidden><section><small>Current frame</small><h1 data-control="current" aria-live="polite"></h1>
    <small>Path taken</small><p data-control="path"></p><div class="play-history">
    <button data-control="forward" aria-keyshortcuts="ArrowRight">${icon('chevron-right', 14)}<span></span></button>
    </div></section>
    <section><h2>Next actions</h2><p data-control="next-context"></p>
    <div class="play-actions" role="group" aria-label="Outgoing actions"></div></section></aside>
    <section id="play-inspector" class="play-dock" aria-label="Transition inspector" hidden><div class="play-transport">
    <div><small data-control="state"></small><h2 data-control="action"></h2><code data-control="endpoints"></code></div>
    <div><button data-control="pause">Pause transition</button><button data-control="replay">${icon('rotate-ccw', 14)}Replay transition</button></div></div>
    <div class="play-clock"><span>0 ms</span><input data-control="seek" type="range" min="0" max="100" step="1" value="0" aria-label="Transition progress">
    <span data-control="end"></span></div><p data-control="instant"></p>
    <p data-control="effect"></p><p data-control="policy"></p>
    <footer><span data-control="duration"></span><span data-control="easing"></span><b data-control="elapsed"></b></footer></section>
    <small role="status"></small>`;
  document.head.append(link);
  document.body.append(dialog);
  dialog.showModal();
  const control = id => dialog.querySelector('[data-control="' + id + '"]');
  const stageHost = dialog.querySelector('.play-stage'),
    label = control('current'),
    status = dialog.querySelector(':scope > [role=status]');
  const actions = dialog.querySelector('.play-actions'),
    media = matchMedia('(prefers-reduced-motion: reduce)');
  const controller = new AbortController(),
    signal = controller.signal,
    cache = new Map();
  const history = [],
    future = [],
    focusStack = [],
    panels = [],
    offsets = new Map();
  let prototype, startScene, pin;
  let iframe,
    doc,
    scene,
    stage,
    rows = [],
    active = null,
    last = null,
    busy = true,
    cancelClock,
    run = false,
    progress = 0,
    speed = 1,
    mounted,
    committing = false,
    overlay;
  const reduced = () => preference === 'on' || (preference === 'system' && media.matches);
  function stop() {
    cancelClock?.();
    run = false;
  }
  function exit() {
    stop();
    controller.abort();
    active?.paint?.dispose();
    dialog.close();
    dialog.remove();
    link.remove();
    const caption = document.querySelector(
      '[data-frame-source="' + CSS.escape(source) + '"][data-frame-name="' + CSS.escape(frame) + '"] .caption-play',
    );
    (invoker.isConnected
      ? invoker
      : (caption ?? document.querySelector('#play-frame:not([hidden]),.gallery-viewport'))
    )?.focus({ preventScroll: true });
  }
  control('exit').onclick = exit;
  function dismissPopover() {
    const button = panels.at(-1);
    if (!button) return false;
    button.click();
    button.focus();
    return true;
  }
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (!dismissPopover()) exit();
  });
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape' && !panels.length && dispatch(e, 'key', stage?.firstElementChild)) return;
    playerKey(e);
  });
  dialog.addEventListener('keyup', e => e.stopPropagation());
  control('source').textContent = source
    .split('/')
    .at(-1)
    .replace(/\.tsx$/, '')
    .replace(/-/g, ' ')
    .replace(/^./, c => c.toUpperCase());
  function fail(err) {
    if (signal.aborted) return;
    busy = false;
    stop();
    status.textContent = err.message;
    update();
  }
  const currentTheme = () => document.documentElement.dataset.theme || theme;
  async function fetchScene(ref) {
    const key = sceneKey(ref);
    if (!cache.has(key)) {
      const res = await dataFetch('api/play?' + new URLSearchParams({ ...ref, theme, scene: '1' }), { signal });
      if (!res.ok) throw Error((await res.json()).error ?? 'Cannot load frame.');
      cache.set(key, await res.json());
    }
    return cache.get(key);
  }
  const sceneKey = ({ source, frame }) => JSON.stringify([source, frame]);
  const localRef = (ref, design) => ({
    source: design && design !== '.' ? ref.source.slice(design.length + 1) : ref.source,
    frame: ref.frame,
  });
  async function prepareStage(initial) {
    const flow = initial.flow ?? { frames: [], triggers: [] };
    const refs = flow.frames.map(ref => localRef(ref, initial.design));
    const endpoints = refs.length ? await Promise.allSettled(refs.map(fetchScene)) : [{ value: initial }];
    const frames = [];
    for (const { value: endpoint } of endpoints) {
      if (!endpoint || signal.aborted) continue;
      const specimen = await mountScene(doc, endpoint, currentTheme());
      const { x, y, width, height } = specimen.getBoundingClientRect();
      frames.push({ endpoint, box: [x, y, width, height], rows: observeScene(specimen, endpoint.design) });
    }
    if (signal.aborted) throw new DOMException('Player closed', 'AbortError');
    const layout = flowLayout(frames.length < endpoints.length ? { triggers: [] } : flow, frames);
    pin = layout.pin?.target;
    frames.forEach(({ endpoint }, i) => offsets.set(sceneKey(endpoint), layout.offsets[i]));
    startScene =
      frames.find(({ endpoint }) => flow.start && sceneKey(endpoint) === sceneKey(localRef(flow.start, initial.design)))
        ?.endpoint ?? initial;
    prototype = doc.createElement('div');
    Object.assign(prototype.style, {
      position: 'relative',
      flex: 'none',
      margin: 'auto',
      width: Math.max(layout.width, flow.stage?.width ?? 0) + 'px',
      height: Math.max(layout.height, flow.stage?.height ?? 0) + 'px',
    });
    doc.body.replaceChildren(prototype);
  }
  async function show(endpoint) {
    overlay?.remove();
    composing = null;
    const offset = offsets.get(sceneKey(endpoint)) ?? [0, 0];
    stage = await mountScene(doc, endpoint, currentTheme(), { parent: prototype, offset });
    if (signal.aborted) throw new DOMException('Player closed', 'AbortError');
    rows = observeScene(stage, endpoint.design);
    mounted = endpoint;
    hints();
    for (const edge of endpoint.edges) {
      if (edge.trigger.on !== 'input') continue;
      const el = exact(rows, edge.trigger.target);
      if (el?.dataset.playerTextEntry === 'input') el.readOnly = false;
      if (el?.dataset.playerTextEntry === 'editable') el.contentEditable = 'plaintext-only';
    }
  }
  const hotspotButton = control('hotspots');
  hotspotButton.setAttribute('aria-pressed', String(hotspots));
  hotspotButton.onclick = () => {
    hotspots = !hotspots;
    try {
      localStorage.setItem('adg-player-hotspots', String(hotspots));
    } catch {}
    hotspotButton.setAttribute('aria-pressed', String(hotspots));
    hints();
  };
  const flowMap = control('flow-map');
  flowMap.onclick = () => {
    const flow = scene?.flow;
    if (!flow) return;
    const url = viewURL(location.href, 'all');
    url.searchParams.set('view', 'playable');
    url.searchParams.set('flow', flow.id ?? sceneKey(localRef(flow.start, scene.design)));
    location.assign(url);
  };
  function hints() {
    overlay?.remove();
    overlay = null;
    if (!hotspots || !rows.length) return;
    const outlined = new Map();
    for (const edge of mounted?.edges ?? []) {
      const el = exact(rows, edge.trigger.target);
      if (!el) continue;
      if (!outlined.has(el)) outlined.set(el, new Set());
      outlined.get(el).add(edge.label);
    }
    if (!outlined.size) return;
    const { clientWidth: width, clientHeight: height } = doc.documentElement;
    for (const [el, labels] of outlined) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || b.right <= 0 || b.bottom <= 0 || b.left >= width || b.top >= height) continue;
      if (!overlay) {
        overlay = doc.createElement('div');
        overlay.dataset.playerHints = '';
        overlay.inert = true;
        overlay.setAttribute('aria-hidden', 'true');
        Object.assign(overlay.style, {
          position: 'fixed',
          inset: '0',
          overflow: 'hidden',
          pointerEvents: 'none',
          zIndex: '2147483647',
        });
        doc.body.append(overlay);
      }
      const box = doc.createElement('div'),
        tag = doc.createElement('span');
      Object.assign(box.style, {
        position: 'absolute',
        left: b.left + 'px',
        top: b.top + 'px',
        width: b.width + 'px',
        height: b.height + 'px',
        outline: '2px dashed var(--accent)',
      });
      const gap = 4;
      Object.assign(tag.style, {
        position: 'absolute',
        width: 'max-content',
        maxWidth: Math.max(0, width - 2 * gap) + 'px',
        boxSizing: 'border-box',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        padding: '2px 4px',
        background: 'var(--surface)',
        color: 'var(--text)',
        font: '11px system-ui',
      });
      tag.textContent = [...labels].join(' · ');
      box.append(tag);
      overlay.append(box);
      const measured = tag.getBoundingClientRect();
      const above = b.top - gap - measured.height,
        below = b.bottom + gap;
      const top = above >= gap ? above : below;
      if (top < gap || top + measured.height > height - gap || width <= 2 * gap) {
        tag.remove();
        continue;
      }
      const left = Math.max(gap, Math.min(b.left, width - gap - measured.width));
      tag.style.left = left - b.left + 'px';
      tag.style.top = top - b.top + 'px';
    }
  }
  let actionFrame, actionsBusy;
  function drawActions(dest) {
    const groups = new Map();
    for (const edge of dest?.edges ?? []) {
      const key = edge.authoredLabel ? 'label:' + edge.label : JSON.stringify(edge.to);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(edge);
    }
    actions.replaceChildren();
    const names = [...groups.values()].map(edges => edges[0].label);
    for (const edges of groups.values()) {
      const row = document.createElement('div'),
        name = document.createElement('strong');
      name.textContent = edges[0].label;
      row.append(name);
      if (names.filter(label => label === edges[0].label).length > 1) {
        const detail = document.createElement('small');
        detail.textContent = 'To ' + edges[0].to.frame;
        row.append(detail);
      }
      const chips = document.createElement('div');
      for (const edge of edges) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.dataset.edge = edge.id;
        chip.textContent = edges.some(other => other !== edge && other.gesture === edge.gesture)
          ? edge.gesture + ' → ' + edge.to.frame
          : edge.gesture;
        chip.setAttribute('aria-label', edge.label + ' · ' + chip.textContent);
        chip.disabled = busy;
        chip.onclick = () => invoke(edge).catch(fail);
        chips.append(chip);
      }
      row.append(chips);
      actions.append(row);
    }
  }
  function clock() {
    const transition = active ?? last;
    if (!transition) return;
    const ms = transition.duration;
    control('seek').value = String(Math.round(progress * 100));
    const at = Math.round(progress * ms) + ' ms';
    control('seek').setAttribute('aria-valuetext', at);
    control('elapsed').textContent = at + ' elapsed';
  }
  function update() {
    const dest = active?.to ?? scene,
      transition = active ?? last;
    label.textContent = scene?.frame ?? 'Loading…';
    control('path').textContent = [...history.map(h => h.scene.frame), scene?.frame].filter(Boolean).join(' › ');
    const previous = history.at(-1)?.scene.frame,
      next = future.at(-1)?.scene.frame;
    control('back').disabled = busy || (!previous && !active);
    control('back').title = previous && !active ? 'Back to ' + previous + ' (←)' : 'Back (←)';
    control('forward').hidden = !next;
    control('forward').disabled = busy;
    control('forward').lastElementChild.textContent = next ? 'Forward to ' + next : '';
    control('end-marker').setAttribute('aria-hidden', String(!scene || !!active || busy || !!scene.edges.length));
    control('restart').disabled = busy;
    flowMap.disabled = busy || !scene?.flow;
    control('next-context').textContent = active
      ? 'Continue from ' + dest.frame
      : dest && !dest.edges.length
        ? 'No outgoing actions from this frame.'
        : '';
    if (actionFrame !== dest || actionsBusy !== busy) drawActions(dest);
    actionFrame = dest;
    actionsBusy = busy;
    const inspector = control('inspector');
    if (!transition && panels.includes(inspector)) setPanel(inspector, false);
    inspector.disabled = !transition;
    if (transition) {
      const { edge, instant } = transition;
      control('state').textContent = active ? (run ? 'Playing transition' : 'Paused transition') : 'Last transition';
      control('action').textContent = edge.label;
      control('endpoints').textContent = edge.from.frame + ' → ' + edge.to.frame;
      control('pause').hidden = !active;
      control('pause').innerHTML = run
        ? icon('pause', 14) + 'Pause transition'
        : icon('play', 14) + 'Resume transition';
      control('elapsed').hidden = instant;
      control('replay').disabled = busy;
      control('seek').disabled = busy || reduced() || !!edge.unsupported;
      dialog.querySelector('.play-clock').hidden = instant;
      control('instant').textContent = instant ? 'Applied instantly · 0 ms' : '';
      const effects = [
        ...new Set(
          edge.phases.flatMap((phase, i) =>
            phase.flatMap(({ transform }, j) => {
              if (!transform) return [];
              const path = '/phases/' + i + '/' + j + '/transform/';
              const distance = edge.transforms[path + 'distance'],
                scale = edge.transforms[path + 'scale'];
              const offset =
                distance &&
                (transform.axis === 'y' ? (distance.startsWith('-') ? distance.slice(1) : '−' + distance) : distance);
              return [
                ...(offset ? ['Translate ' + transform.axis.toUpperCase() + ': ' + offset] : []),
                ...(scale === undefined ? [] : ['Scale: ' + scale]),
              ];
            }),
          ),
        ),
      ];
      for (const { anchor, frame, part, key } of edge.instant ?? [])
        effects.push(
          'Cut: ' + (anchor ? '#' + anchor : frame ? 'Frame' : part + (key === undefined ? '' : ' [' + key + ']')),
        );
      effects.push(...(edge.playbackOmissions ?? []).map(reason => 'Omitted: ' + reason));
      control('effect').textContent = effects.join(' · ');
      const playback = [];
      if (edge.interrupt !== 'finish')
        playback.push(
          'Runtime interruption: ' +
            edge.interrupt +
            '. The player finishes the current transition before the next action.',
        );
      if (edge.reduced !== 'instant')
        playback.push(
          'Runtime reduced motion: ' +
            edge.reduced +
            '. The player shows the destination immediately in reduced motion.',
        );
      control('policy').textContent = playback.join(' ');
      control('duration').textContent =
        'Duration  ' +
        edge.duration +
        ' · ' +
        edge.timings['/duration'] +
        ' ms' +
        (edge.delay ? ' · Delay ' + edge.delay + ' · ' + edge.timings['/delay'] + ' ms' : '');
      control('easing').textContent = 'Easing  ' + edge.easing + ' · ' + edge.timings['/easing'];
      control('end').textContent = transition.duration + ' ms';
      clock();
    }
    control('mode').textContent = reduced() ? 'Reduced motion' : speed + '×';
    for (const b of settings.querySelectorAll('button'))
      b.setAttribute(
        'aria-pressed',
        String(b.dataset.speed !== undefined ? Number(b.dataset.speed) === speed : b.dataset.reduce === preference),
      );
    hints();
  }
  function focusIdentity(el) {
    const row = rows.find(r => r.el === el);
    if (!row) return null;
    if (row.anchor) return { anchor: row.anchor };
    if (row.parts.length) {
      let cur = row;
      while (cur && !cur.keys.length) cur = rows[cur.parent];
      return { part: row.parts.at(-1), ...(cur ? { key: cur.keys[0].key } : {}) };
    }
    return row === rows[0] ? { frame: true } : null;
  }
  function focus(target) {
    const el = exact(rows, target) ?? stage.firstElementChild;
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.tabIndex = -1;
    committing = true;
    try {
      el.focus({ preventScroll: true });
    } finally {
      committing = false;
    }
  }
  function commit() {
    if (!active) return;
    const { edge, to, from, priorFocus, priorStack, paint, replaying } = active;
    stop();
    paint?.dispose();
    active = null;
    history.push({ scene: from, focus: priorFocus, stack: priorStack });
    if (!replaying) future.length = 0;
    if (edge.rememberTrigger === 'replace') focusStack.pop();
    if (edge.rememberTrigger) focusStack.push(edge.trigger.target);
    scene = to;
    last = {
      from,
      edge,
      priorFocus,
      priorStack,
      duration: reduced() ? 0 : (paint?.duration ?? 0),
      instant: reduced() || !!edge.unsupported || !paint?.duration,
    };
    progress = 1;
    update();
    const target =
      edge.focus === 'preserve' ? priorFocus : edge.focus === 'restore-trigger' ? focusStack.pop() : edge.focus.target;
    focus(target);
  }
  function play() {
    if (!active) return;
    if (reduced() || !active.paint?.duration || progress >= 1) {
      commit();
      return;
    }
    stop();
    run = true;
    update();
    cancelClock = playTimeline(
      active.paint.duration,
      progress,
      speed,
      p => {
        progress = p;
        active.paint.seek(p);
        clock();
      },
      commit,
    );
  }
  async function begin(edge, seek = null, restore = null) {
    busy = true;
    status.textContent = '';
    update();
    const from = scene,
      priorFocus = restore?.priorFocus ?? focusIdentity(doc.activeElement),
      priorStack = [...focusStack];
    let replaced = false;
    try {
      const to = await fetchScene(localRef(edge.to, from.design));
      let first = reduced() || edge.unsupported ? null : observeScene(stage, from.design, true);
      replaced = true;
      await show(to);
      if (!first && !reduced() && !edge.unsupported) {
        await show(from);
        first = observeScene(stage, from.design, true);
        await show(to);
      }
      const instant = reduced() || !!edge.unsupported;
      const paint = instant ? null : preparePaint(stage, first, observeScene(stage, to.design, true), edge, pin);
      active = {
        edge,
        from,
        to,
        paint,
        priorFocus,
        priorStack,
        replaying: !!restore,
        duration: paint?.duration ?? 0,
        instant,
      };
      progress = seek ?? 0;
      busy = false;
      if (edge.unsupported) status.textContent = edge.unsupported.map(u => u.effect + ' — ' + u.reason).join(' · ');
      if (instant) {
        commit();
        return;
      }
      paint.seek(progress);
      if (seek === null) play();
      else update();
    } catch (error) {
      if (!signal.aborted) {
        if (replaced) await show(from);
        active = null;
        busy = false;
        update();
        if (replaced) focus(priorFocus);
      }
      throw error;
    }
  }
  async function invoke(edge) {
    if (busy) return;
    if (active) commit();
    if (scene.edges.includes(edge)) await begin(edge);
  }
  async function replay(at = null) {
    if (busy || !(active || last)) return;
    if (active) {
      stop();
      progress = at ?? 0;
      active.paint.seek(progress);
      if (at === null) play();
      else update();
      return;
    }
    const prior = last;
    busy = true;
    update();
    scene = prior.from;
    history.pop();
    focusStack.splice(0, Infinity, ...prior.priorStack);
    await show(scene);
    await begin(prior.edge, at, prior);
  }
  async function visit(entry) {
    stop();
    active?.paint?.dispose();
    active = null;
    last = null;
    progress = 0;
    busy = true;
    status.textContent = '';
    scene = entry.scene;
    focusStack.splice(0, Infinity, ...entry.stack);
    update();
    await show(scene);
    busy = false;
    update();
    focus(entry.focus);
  }
  function step(from, to) {
    if (busy) return;
    if (active) commit();
    const entry = from.pop();
    if (!entry) return;
    to.push({ scene, stack: [...focusStack], focus: focusIdentity(doc.activeElement) });
    visit(entry).catch(fail);
  }
  function initialFocus(endpoint) {
    return endpoint.edges.find(edge => !edge.trigger.target.frame)?.trigger.target;
  }
  function restart() {
    if (busy || !startScene) return;
    history.length = future.length = 0;
    visit({ scene: startScene, stack: [], focus: initialFocus(startScene) }).catch(fail);
  }
  control('back').onclick = () => step(history, future);
  control('forward').onclick = () => step(future, history);
  control('restart').onclick = restart;
  function playerKey(e) {
    if (
      e.defaultPrevented ||
      e.repeat ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.isComposing ||
      composing ||
      e.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])')
    )
      return;
    if (e.key === 'ArrowLeft') step(history, future);
    else if (e.key === 'ArrowRight') step(future, history);
    else if (e.key.toLowerCase() === 'r') restart();
    else if (e.key.toLowerCase() === 'h') hotspotButton.click();
    else return;
    e.preventDefault();
  }
  control('pause').onclick = () => {
    if (run) {
      stop();
      update();
    } else play();
  };
  control('replay').onclick = () => replay().catch(fail);
  const seek = control('seek');
  seek.oninput = () => replay(Number(seek.value) / 100).catch(fail);
  seek.onkeydown = e => {
    if (['PageUp', 'PageDown'].includes(e.key)) {
      e.preventDefault();
      seek.value = Number(seek.value) + (e.key === 'PageUp' ? 10 : -10);
      seek.oninput();
    }
  };
  const settings = dialog.querySelector('.play-settings');
  function setPanel(button, open) {
    const panel = dialog.querySelector('#' + button.getAttribute('aria-controls'));
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) panels.push(button);
    else panels.splice(panels.indexOf(button), 1);
    panels.forEach((toggle, i) => {
      dialog.querySelector('#' + toggle.getAttribute('aria-controls')).style.zIndex = String(2 + i);
    });
  }
  for (const id of ['settings', 'flow', 'inspector']) {
    const button = control(id);
    button.onclick = () => setPanel(button, !panels.includes(button));
  }
  const preferenceChanged = () => {
    if (active && reduced()) commit();
    else update();
  };
  for (const [title, options] of [
    ['Playback speed', ['0.25', '0.5', '1']],
    ['Reduced motion', ['system', 'on', 'off']],
  ]) {
    const field = document.createElement('fieldset'),
      legend = document.createElement('legend');
    legend.textContent = title;
    field.append(legend);
    for (const value of options) {
      const button = document.createElement('button');
      if (title === 'Playback speed') {
        button.dataset.speed = value;
        button.textContent = value + '×';
        button.onclick = () => {
          speed = Number(value);
          if (run) play();
          else update();
        };
      } else {
        button.dataset.reduce = value;
        button.textContent = value[0].toUpperCase() + value.slice(1);
        button.onclick = () => {
          preference = value;
          try {
            sessionStorage.setItem('adg-player-reduced', value);
          } catch {}
          preferenceChanged();
        };
      }
      field.append(button);
    }
    settings.append(field);
  }
  media.addEventListener('change', preferenceChanged, { signal });
  let composing;
  const editingValue = el => el.value ?? el.innerText;
  function dispatch(event, on, target = event.target) {
    if (
      busy ||
      committing ||
      (on === 'key' && (event.isComposing || composing || event.keyCode === 229)) ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    const dest = active?.to ?? scene;
    const origin =
      on === 'key' && [doc.body, doc.documentElement, doc].includes(target) ? stage?.firstElementChild : target;
    for (let node = origin; node && node !== doc; node = node.parentElement) {
      const edge = dest?.edges.find(
        e =>
          e.trigger.on === on &&
          (on !== 'key' || event.key === e.trigger.key) &&
          (on !== 'input' || (!event.isComposing && editingValue(node) === e.trigger.value)) &&
          exact(rows, e.trigger.target) === node &&
          (on !== 'hover' || !node.contains(event.relatedTarget)),
      );
      if (edge) {
        event.preventDefault();
        invoke(edge).catch(fail);
        return true;
      }
    }
  }
  try {
    iframe = await createStage(stageHost);
    if (signal.aborted) return;
    doc = iframe.contentDocument;
    const boardRoot = document.documentElement,
      stageRoot = doc.documentElement;
    stageRoot.style.background =
      'radial-gradient(var(--player-dot) 1px, transparent 1px) 0 0/20px 20px var(--player-canvas)';
    Object.assign(doc.body.style, { background: 'transparent', margin: '0', minHeight: '100vh' });
    const applyStageTheme = () => {
      const board = getComputedStyle(boardRoot);
      stageRoot.style.setProperty('--player-canvas', board.getPropertyValue('--canvas'));
      stageRoot.style.setProperty('--player-dot', board.getPropertyValue('--dot'));
      const next = currentTheme(),
        changed = stageRoot.dataset.theme !== next;
      stageRoot.dataset.theme = stageRoot.style.colorScheme = next;
      if (changed && active) commit();
      hints();
    };
    applyStageTheme();
    const themeObserver = new MutationObserver(applyStageTheme);
    themeObserver.observe(boardRoot, { attributes: true, attributeFilter: ['data-theme'] });
    signal.addEventListener('abort', () => themeObserver.disconnect(), { once: true });
    doc.addEventListener('compositionstart', e => {
      composing = { el: e.target, value: editingValue(e.target) };
    });
    doc.addEventListener('input', e => {
      if (!composing) dispatch(e, 'input');
    });
    doc.addEventListener('compositionend', e => {
      const prior = composing;
      composing = null;
      if (prior?.el === e.target && prior.value !== editingValue(e.target)) dispatch(e, 'input');
    });
    doc.addEventListener('click', e => {
      if (!dispatch(e, 'click')) {
        const edges = (active?.to ?? scene)?.edges ?? [];
        const hits = edges.filter(x => exact(rows, x.trigger.target)?.contains(e.target) && !x.trigger.target.frame);
        if (hits.length && !hits.some(x => x.trigger.on === 'input'))
          (actions.closest('[hidden]')
            ? control('flow')
            : actions.querySelector('[data-edge="' + CSS.escape(hits[0].id) + '"]')
          )?.focus();
      }
    });
    doc.addEventListener('beforeinput', e => {
      if (
        !e.target.closest(
          'input[data-player-text-entry]:not([readonly]),textarea[data-player-text-entry]:not([readonly]),[contenteditable="plaintext-only"]',
        )
      )
        e.preventDefault();
    });
    doc.addEventListener('scroll', hints, true);
    doc.defaultView.addEventListener('resize', hints);
    for (const [name, input] of [
      ['pointerover', 'hover'],
      ['focusin', 'focus'],
      ['keydown', 'key'],
    ])
      doc.addEventListener(
        name,
        e => {
          if (
            name === 'keydown' &&
            e.key === 'Escape' &&
            !e.repeat &&
            !e.isComposing &&
            !composing &&
            dismissPopover()
          ) {
            e.preventDefault();
            return;
          }
          if (dispatch(e, input)) return;
          if (name === 'keydown') {
            const button = e.target.closest?.('[role="button"], a[tabindex]');
            if (
              button &&
              !e.repeat &&
              !e.isComposing &&
              !composing &&
              ['Enter', ' '].includes(e.key) &&
              dispatch(e, 'click', button)
            )
              return;
            playerKey(e);
          }
          if (
            !busy &&
            !e.repeat &&
            !composing &&
            !e.isComposing &&
            e.keyCode !== 229 &&
            name === 'keydown' &&
            e.key === 'Escape'
          ) {
            e.preventDefault();
            exit();
          }
        },
        true,
      );
    for (const name of ['click', 'auxclick', 'submit', 'drop', 'dragstart', 'contextmenu'])
      doc.addEventListener(name, e => e.preventDefault(), true);
    doc.addEventListener(
      'pointerdown',
      e => {
        if (active) e.preventDefault();
      },
      true,
    );
    scene = await fetchScene({ source, frame });
    await prepareStage(scene);
    doc.body.style.display = 'flex';
    await show(scene);
    iframe.style.visibility = 'visible';
    busy = false;
    update();
    focus(initialFocus(scene));
  } catch (err) {
    fail(err);
  }
}
