import type { ReviewAssets, ReviewCard, ReviewCommit, ReviewReport } from './review-document.ts';
import type { Specimen, StyleSpec, AttributeTable } from './review-specimens.ts';
import { restoreSpecimenAttributes } from './review-specimens.ts';
import { readFileSync } from 'node:fs';
import { escape } from './html.ts';
import { Icon } from './runtime.ts';
import { renderCaptureExemptions } from './capture-exemptions.ts';

type EmbedReport = ReviewReport & { commits?: (ReviewCommit & { changed: boolean })[] };
type EmbedCard = Pick<ReviewCard, 'source' | 'frame' | 'origin' | 'before' | 'proposed'> & { after: Specimen };
interface EmbedPayload {
  title: string;
  base?: string | null;
  head?: string | null;
  attributes: AttributeTable[];
  cards: EmbedCard[];
}
interface Appearance {
  preference: string;
  theme: string;
  mode?: string;
}

const stylesForEmbed = readFileSync(new URL('./review-embed.css', import.meta.url), 'utf8');
const cssText = (value: string) => value.replace(/<\/style/gi, '<\\/style');
const safeJson = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
const short = (revision?: string | null) => revision?.slice(0, 8) ?? 'Working';

const themeChoiceMeta = {
  system: { icon: 'monitor', label: 'System' },
  light: { icon: 'sun', label: 'Light' },
  dark: { icon: 'moon', label: 'Dark' },
};

function iconButton(
  icon: string,
  label: string,
  attribute: string,
  {
    pressed,
    expanded,
    haspopup,
    codex = false,
    hidden = false,
  }: { pressed?: boolean; expanded?: boolean; haspopup?: string; codex?: boolean; hidden?: boolean } = {},
) {
  const tooltip = codex ? 'data-tooltip' : 'title';
  return `<button type="button" ${attribute} aria-label="${escape(label)}" ${tooltip}="${escape(label)}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}${expanded === undefined ? '' : ` aria-expanded="${expanded}"`}${haspopup ? ` aria-haspopup="${haspopup}"` : ''}${hidden ? ' hidden' : ''}>${Icon({ name: icon, size: 15 }).toString()}</button>`;
}

function viewOptions(themePreference: string, changed: boolean, codex: boolean) {
  const toggle = (icon: string, label: string, value: string, pressed: boolean) =>
    iconButton(icon, label, `data-choice="${value}"`, { pressed, codex });
  const current = themeChoiceMeta[themePreference as keyof typeof themeChoiceMeta] ?? themeChoiceMeta.system;
  const item = (value: keyof typeof themeChoiceMeta) => {
    const meta = themeChoiceMeta[value];
    return `<button type="button" role="menuitemradio" data-theme-choice="${value}" aria-checked="${themePreference === value}">${Icon({ name: meta.icon, size: 14 }).toString()}<span>${meta.label}</span><span class="theme-check">${Icon({ name: 'check', size: 14 }).toString()}</span></button>`;
  };
  return `<div class="theme-picker" data-theme-picker>
    <div class="icon-group">
      ${iconButton(current.icon, 'Theme: ' + current.label, 'data-theme-trigger', { expanded: false, haspopup: 'menu', codex })}
    </div>
    <div class="theme-menu" role="menu" aria-label="Preview theme" data-theme-menu hidden>
      ${item('system')}${item('light')}${item('dark')}
    </div>
  </div>
  ${
    changed
      ? `<div class="icon-group" data-compare-options role="group" aria-label="Comparison mode">
    ${toggle('columns-2', 'Split view', 'split', false)}${toggle('arrow-left-right', 'Slider view', 'slider', true)}
  </div>`
      : ''
  }`;
}

function summaryLine(report: EmbedReport) {
  const { counts, omitted, selection } = report;
  if (selection) {
    const parts = [counts.selected ? `${counts.selected} selected` : 'No matching frames'];
    if (omitted) parts.push(`${omitted} more in full HTML`);
    return parts.join(' · ');
  }
  const parts = (['added', 'changed', 'removed', 'moved'] as const)
    .filter(kind => counts[kind])
    .map(kind => `${counts[kind]} ${kind}`);
  if (omitted) parts.push(`${omitted} more in full HTML`);
  return parts.join(' · ') || 'No changes';
}

function cardHtml(card: ReviewCard, index: number, codex: boolean) {
  const { origin } = card;
  const badge = card.proposed
    ? 'Proposed'
    : card.status === 'added'
      ? 'Added'
      : card.change?.kind === 'inherited'
        ? 'Inherited'
        : '';
  const commitBadge = card.commit
    ? `<span class="badge commit-badge" title="${escape(`${card.commit.sha.slice(0, 10)} · ${card.commit.author}: ${card.commit.subject}`)}">${escape(short(card.commit.sha))}${card.commit.author ? ` · ${escape(card.commit.author)}` : ''}</span>`
    : '';
  const title = escape(origin.frame);
  const noteText = [card.exemptReason ? `Capture exemption: ${card.exemptReason}` : '', card.note ?? '']
    .filter(Boolean)
    .join(' · ');
  return `<article class="frame-card" data-embed-card="${index}" aria-labelledby="embed-frame-${index}">
    <header class="card-head">
      <h2 id="embed-frame-${index}">${
        origin.href ? `<a href="${escape(origin.href)}" target="_blank" rel="noopener">${title}</a>` : title
      }</h2>
      ${badge ? `<span class="badge">${badge}</span>` : ''}${card.kind === 'specimen' ? '<span class="badge">Specimen</span>' : card.kind === 'host' ? '<span class="badge">Host</span>' : ''}${card.exemptReason ? '<span class="badge">Exempt</span>' : ''}${commitBadge}
      ${card.expressive ? `<span class="badge">Signature moment · ${escape(card.expressive)}</span>` : ''}
      <div class="card-actions">
        ${iconButton('maximize-2', 'Enlarge ' + origin.frame, 'data-enlarge', { codex })}
        ${codex ? iconButton('message-square-plus', 'Use this frame in Codex', 'data-handoff', { codex, hidden: true }) : ''}
      </div>
    </header>
    <div class="comparison-slot" data-stage-host></div>
    ${noteText ? `<div class="card-note">${escape(noteText)}</div>` : ''}
  </article>`;
}

function revisionsHtml(report: EmbedReport) {
  const { base, head, currentKind, commits, selection } = report;
  if (selection) return `<span>${escape(selection.label)}</span>`;
  if (commits?.length) {
    if (commits.length === 1) {
      return `<code>${escape(short(commits[0].parent))}</code> → <code>${escape(short(commits[0].sha))}</code>`;
    }
    const changed = commits.filter(item => item.changed).length;
    const label = changed === commits.length ? `${commits.length} commits` : `${changed}/${commits.length} commits`;
    return `<span title="${escape(commits.map(item => `${short(item.sha)} ${item.subject}`).join('\n'))}">${escape(label)}</span>`;
  }
  const right = currentKind === 'revision' ? short(head) : !head || head === base ? 'Working' : short(head);
  return `<code>${escape(short(base))}</code> → <code>${escape(right)}</code>`;
}

export function reviewEmbedDocument(
  report: EmbedReport,
  { properties, styleChunks, styles, templates, attributes = [] }: ReviewAssets,
  target = 'antigravity',
) {
  const { title, theme, base, head, cards, failures } = report;
  const themePreference = ['system', 'light', 'dark'].includes(report.themePreference!)
    ? report.themePreference!
    : theme;
  const codex = target === 'codex';
  const changed = cards.some(card => card.before);
  const payload = {
    title,
    base,
    head,
    attributes,
    cards: cards.map(({ source, frame, origin, before, after, proposed }) => ({
      source,
      frame,
      origin,
      before,
      after,
      proposed,
    })),
  };
  const stylesPayload = `{\n"chunks":[\n${styleChunks.map(chunk => safeJson(chunk)).join(',\n')}\n],\n"specs":${safeJson(styles)}\n}`;
  const zoomButton = (icon: string, label: string, action: string) =>
    iconButton(icon, label, `data-zoom="${action}"`, { codex });
  const previewedKeys = new Set(cards.map(card => JSON.stringify([card.source, card.frame])));
  const bottomExemptions = report.selection
    ? (report.captureExemptions ?? []).filter(entry => !previewedKeys.has(JSON.stringify([entry.source, entry.frame])))
    : report.captureExemptions;
  const fragment = `<style>${cssText(properties.join('\n'))}\n${stylesForEmbed}</style>
<div id="embed-root" data-preview-theme="${escape(theme)}" data-theme-preference="${escape(themePreference)}" data-comparison-mode="slider">
  <header class="review-toolbar" data-review-options>
    ${viewOptions(themePreference, changed, codex)}
    <span class="summary">${escape(summaryLine(report))}</span>
    <span class="revisions">${revisionsHtml(report)}</span>
  </header>
  ${
    failures.length
      ? `<section class="failures" role="alert"><strong>Some sources could not be built</strong><ul>${failures
          .map(f => `<li><code>${escape(f.source)}</code> (${escape(f.side)}): ${escape(f.message)}</li>`)
          .join('')}</ul></section>`
      : ''
  }
  ${
    cards.length
      ? `<div class="cards">${cards.map((card, index) => cardHtml(card, index, codex)).join('')}</div>`
      : `<div class="empty">${report.omitted ? 'Open the full HTML review for previews.' : report.selection ? 'No matching frames.' : 'No changed frames.'}</div>`
  }
  ${renderCaptureExemptions(bottomExemptions)}
  <p data-handoff-status role="status" hidden></p>
  <dialog id="embed-zoom" aria-labelledby="embed-zoom-title">
    <header class="zoom-heading">
      <div><strong id="embed-zoom-title"></strong><small data-zoom-info></small></div>
      ${zoomButton('x', 'Close enlarged view', 'close')}
    </header>
    <div class="zoom-toolbar" data-review-options>
      ${viewOptions(themePreference, changed, codex)}
      <div class="icon-group zoom-group" role="group" aria-label="Zoom">
        ${zoomButton('minus', 'Zoom out', 'out')}
        <output data-zoom-scale aria-label="Zoom level">Fit</output>
        ${zoomButton('plus', 'Zoom in', 'in')}
        ${zoomButton('scan', 'Fit to width', 'fit')}
      </div>
    </div>
    <div class="zoom-content" data-zoom-content></div>
  </dialog>
  <template id="embed-comparison">
    <div class="comparison">
      <div class="comparison-panes">
        <figure data-side="before"><figcaption>Before</figcaption><div class="well"></div></figure>
        <figure data-side="after"><figcaption>After</figcaption><div class="well"></div></figure>
      </div>
      <div class="curtain">
        <div class="curtain-labels"><span>Before</span><span>After</span></div>
        <div class="curtain-images">
          <div class="curtain-layer" data-side="before"></div><div class="curtain-layer" data-side="after"></div>
          <div class="curtain-divider" aria-hidden="true"><span>↔</span></div>
          <input type="range" min="0" max="100" value="50">
        </div>
      </div>
    </div>
  </template>
  <script id="embed-data" type="application/json">${safeJson(payload)}</script>
  <script id="embed-styles" type="application/json">${stylesPayload}</script>
  ${templates.join('\n')}
  <script>(${mountEmbed.toString()})(${restoreSpecimenAttributes.toString()});</script>
</div>`;
  if (codex) return fragment + '\n';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · Inline design review</title>
  <style>body{margin:0;padding:8px}</style>
</head>
<body>
${fragment}
</body>
</html>\n`;
}

function mountEmbed(restore: typeof restoreSpecimenAttributes) {
  const root = document.getElementById('embed-root')!;
  const data = JSON.parse(root.querySelector('#embed-data')!.textContent!) as EmbedPayload;
  const { chunks: styleChunks, specs: styleSpecs } = JSON.parse(root.querySelector('#embed-styles')!.textContent!) as {
    chunks: string[];
    specs: StyleSpec[];
  };
  const template = root.querySelector<HTMLTemplateElement>('#embed-comparison')!;
  const controls = root.querySelector<HTMLElement>('[data-review-options]')!;
  const dialog = root.querySelector<HTMLDialogElement>('#embed-zoom')!;
  const zoomControls = dialog.querySelector<HTMLElement>('[data-review-options]')!;
  const zoomContent = dialog.querySelector<HTMLElement>('[data-zoom-content]')!;
  const zoomScale = dialog.querySelector<HTMLElement>('[data-zoom-scale]')!;
  const sheetCache = new Map<string, CSSStyleSheet>();
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const resolveTheme = (preference: string) =>
    preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
  const initialPreference = ['system', 'light', 'dark'].includes(root.dataset.themePreference!)
    ? root.dataset.themePreference!
    : 'system';
  const appearance: Appearance = {
    preference: initialPreference,
    theme: resolveTheme(initialPreference),
    mode: root.dataset.comparisonMode,
  };
  const zoomState = { ...appearance };
  const themeLabels = { system: 'System', light: 'Light', dark: 'Dark' };
  root.dataset.previewTheme = appearance.theme;
  let activeZoom: ReturnType<typeof makeComparison> | null;
  let zoom = 100;

  function expandStyle(list: StyleSpec): string {
    let out = '';
    for (const item of list) {
      if (typeof item === 'number') out += styleChunks[item];
      else if (typeof item[0] === 'number') {
        for (let i = 0; i < (item[1] as number); i++) out += styleChunks[item[0] + i];
      } else {
        out += item[0] + '{' + expandStyle(item[1] as StyleSpec) + '}';
      }
    }
    return out;
  }

  function getSheet(index: number, base = false) {
    const cacheKey = base ? 'b:' + index : 'e:' + index;
    if (!sheetCache.has(cacheKey)) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        (base ? 'review-document,review-body{display:block}review-document{min-height:100%}' : '') +
          expandStyle(styleSpecs[index]),
      );
      sheetCache.set(cacheKey, sheet);
    }
    return sheetCache.get(cacheKey)!;
  }

  function createSpecimen(preview: Specimen) {
    const specimen = document.createElement('div');
    specimen.className = 'specimen';
    const { width, height } = preview;
    specimen.style.width = width + 'px';
    specimen.style.height = height + 'px';
    for (const [unit, extent] of Object.entries({
      vw: width,
      vh: height,
      vmin: Math.min(width, height),
      vmax: Math.max(width, height),
    })) {
      specimen.style.setProperty('--review-' + unit, extent / 100 + 'px');
    }
    const shadow = specimen.attachShadow({ mode: 'open' });
    shadow.adoptedStyleSheets = [getSheet(preview.style, true), ...(preview.extraStyles ?? []).map(i => getSheet(i))];
    shadow.append(
      restore(
        root
          .querySelector<HTMLTemplateElement>('#frame-' + preview.template)!
          .content.cloneNode(true) as DocumentFragment,
        data.attributes,
      ),
    );
    return specimen;
  }

  function makeComparison(card: EmbedCard, state: Appearance, enlarged = false) {
    const element = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const panes = element.querySelector<HTMLElement>('.comparison-panes')!;
    const curtain = element.querySelector<HTMLElement>('.curtain')!;
    const slider = curtain.querySelector('input')!;
    const views = (['before', 'after'] as const).map(side => {
      const [pane, layer] = element.querySelectorAll<HTMLElement>('[data-side="' + side + '"]');
      const well = pane.querySelector<HTMLElement>('.well')!;
      const preview = card[side];
      pane.hidden = !preview;
      const surface = document.createElement('div');
      surface.className = 'surface';
      const specimen = preview && createSpecimen(preview);
      if (specimen) surface.append(specimen);
      return { well, layer, surface, frame: specimen?.shadowRoot!.querySelector<HTMLElement>('.review-root') };
    });
    const width = Math.max(card.before?.width ?? 0, card.after.width);
    const height = Math.max(card.before?.height ?? 0, card.after.height);

    slider.setAttribute('aria-label', 'Before and after split for ' + card.origin.frame);
    slider.addEventListener('input', () => curtain.style.setProperty('--split', slider.value + '%'));

    function fit() {
      if (!element.clientWidth) return;
      const sliderMode = element.dataset.mode === 'slider';
      const room = sliderMode ? curtain.clientWidth : views[1].well.clientWidth;
      if (!room) return;
      const available = Math.max(1, room - 4) / width;
      const scale = enlarged ? Math.min(4, available) : Math.min(1, available, 172 / height);
      element.style.setProperty('--specimen-width', Math.ceil(width * scale) + 'px');
      element.style.setProperty('--specimen-height', Math.ceil(height * scale) + 'px');
      element.style.setProperty('--specimen-scale', String(scale));
    }

    function render() {
      const mode = card.before ? state.mode : 'after';
      if (element.dataset.mode !== mode) {
        for (const view of views) (mode === 'slider' ? view.layer : view.well).append(view.surface);
      }
      element.dataset.mode = mode;
      element.dataset.theme = state.theme;
      panes.hidden = mode === 'slider';
      curtain.hidden = mode !== 'slider';
      for (const { frame } of views) if (frame) frame.dataset.theme = state.theme;
      fit();
    }

    const resize = new ResizeObserver(fit);
    resize.observe(element);
    render();
    return { element, render, disconnect: () => resize.disconnect() };
  }

  function updatePressed(toolbar: HTMLElement, state: Appearance) {
    for (const button of toolbar.querySelectorAll<HTMLElement>('[data-choice]')) {
      button.setAttribute('aria-pressed', String(state.mode === button.dataset.choice));
    }
    const trigger = toolbar.querySelector<HTMLElement>('[data-theme-trigger]');
    const menu = toolbar.querySelector<HTMLElement>('[data-theme-menu]');
    if (trigger && menu) {
      const labelText = 'Theme: ' + themeLabels[state.preference as keyof typeof themeLabels];
      trigger.setAttribute('aria-label', labelText);
      if (trigger.hasAttribute('data-tooltip')) trigger.dataset.tooltip = labelText;
      else trigger.title = labelText;
      for (const option of menu.querySelectorAll<HTMLElement>('[data-theme-choice]')) {
        const selected = option.dataset.themeChoice === state.preference;
        option.setAttribute('aria-checked', String(selected));
        if (selected) {
          const iconNode = option.querySelector('svg');
          if (iconNode) {
            const copy = iconNode.cloneNode(true) as SVGElement;
            copy.setAttribute('width', '15');
            copy.setAttribute('height', '15');
            trigger.replaceChildren(copy);
          }
        }
      }
    }
  }

  function closeMenus(except?: Element | null) {
    for (const picker of root.querySelectorAll('[data-theme-picker]')) {
      if (picker === except) continue;
      const menu = picker.querySelector<HTMLElement>('[data-theme-menu]');
      const trigger = picker.querySelector<HTMLElement>('[data-theme-trigger]');
      if (menu) menu.hidden = true;
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
    }
  }

  function wireOptions(toolbar: HTMLElement, state: Appearance, render: () => void) {
    const picker = toolbar.querySelector('[data-theme-picker]');
    const trigger = picker?.querySelector<HTMLElement>('[data-theme-trigger]');
    const menu = picker?.querySelector<HTMLElement>('[data-theme-menu]');
    const choices = menu ? [...menu.querySelectorAll<HTMLElement>('[data-theme-choice]')] : [];
    const setOpen = (open: boolean) => {
      if (!menu || !trigger) return;
      if (open) closeMenus(picker);
      menu.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
    };
    toolbar.addEventListener('click', event => {
      const themeTrigger = (event.target as Element).closest<HTMLElement>('[data-theme-trigger]');
      if (themeTrigger && menu) {
        event.stopPropagation();
        setOpen(menu.hidden as boolean);
        return;
      }
      const themeChoice = (event.target as Element).closest<HTMLElement>('[data-theme-choice]')?.dataset.themeChoice;
      if (themeChoice) {
        state.preference = themeChoice;
        state.theme = resolveTheme(themeChoice);
        updatePressed(toolbar, state);
        setOpen(false);
        trigger?.focus({ preventScroll: true });
        render();
        return;
      }
      const choice = (event.target as Element).closest<HTMLElement>('[data-choice]')?.dataset.choice;
      if (!choice) return;
      state.mode = choice;
      updatePressed(toolbar, state);
      render();
    });
    if (menu && trigger) {
      menu.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.focus();
          return;
        }
        const index = choices.indexOf(document.activeElement as HTMLElement);
        const next =
          event.key === 'ArrowDown'
            ? choices[index < 0 ? 0 : (index + 1) % choices.length]
            : event.key === 'ArrowUp'
              ? choices[index <= 0 ? choices.length - 1 : index - 1]
              : event.key === 'Home'
                ? choices[0]
                : event.key === 'End'
                  ? choices.at(-1)
                  : null;
        if (!next) return;
        event.preventDefault();
        next.focus();
      });
      trigger.addEventListener('keydown', event => {
        if (menu.hidden) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'Home') {
          event.preventDefault();
          choices[0]?.focus();
        } else if (event.key === 'ArrowUp' || event.key === 'End') {
          event.preventDefault();
          choices.at(-1)?.focus();
        }
      });
    }
  }

  document.addEventListener('click', event => {
    if (!(event.target as Element).closest<HTMLElement>('[data-theme-picker]')) closeMenus();
  });

  const scenes = [...root.querySelectorAll<HTMLElement>('[data-embed-card]')].map(article => {
    const card = data.cards[Number(article.dataset.embedCard)];
    const scene = makeComparison(card, appearance);
    article.querySelector('[data-stage-host]')!.append(scene.element);
    article.querySelector('[data-enlarge]')!.addEventListener('click', () => openZoom(card));
    article
      .querySelector('[data-handoff]')
      ?.addEventListener('click', event => followUp(card, event.currentTarget as HTMLButtonElement));
    return scene;
  });

  const renderMain = () => {
    root.dataset.themePreference = appearance.preference;
    root.dataset.previewTheme = appearance.theme;
    root.dataset.comparisonMode = appearance.mode;
    for (const scene of scenes) scene.render();
  };
  updatePressed(controls, appearance);
  wireOptions(controls, appearance, renderMain);
  wireOptions(zoomControls, zoomState, () => activeZoom?.render());
  media.addEventListener('change', () => {
    if (appearance.preference === 'system') {
      appearance.theme = resolveTheme('system');
      updatePressed(controls, appearance);
      renderMain();
    }
    if (activeZoom && zoomState.preference === 'system') {
      zoomState.theme = resolveTheme('system');
      updatePressed(zoomControls, zoomState);
      activeZoom.render();
    }
  });

  function openZoom(card: EmbedCard) {
    const { origin, before, after } = card;
    Object.assign(zoomState, appearance);
    updatePressed(zoomControls, zoomState);
    const compareOptions = zoomControls.querySelector<HTMLElement>('[data-compare-options]');
    if (compareOptions) compareOptions.hidden = !before;
    dialog.querySelector('#embed-zoom-title')!.textContent = origin.frame;
    const dimensions = (frame: Specimen) => Math.round(frame.width) + ' × ' + Math.round(frame.height);
    const size =
      before && dimensions(before) !== dimensions(after)
        ? dimensions(before) + ' → ' + dimensions(after)
        : dimensions(after);
    dialog.querySelector('[data-zoom-info]')!.textContent = [origin.layer, origin.title, size]
      .filter(Boolean)
      .join(' · ');
    activeZoom = makeComparison(card, zoomState, true);
    zoomContent.replaceChildren(activeZoom.element);
    zoom = 100;
    updateZoom();
    dialog.showModal();
  }

  function updateZoom() {
    activeZoom!.element.style.width = zoom + '%';
    zoomScale.textContent = zoom === 100 ? 'Fit' : zoom + '%';
  }

  dialog.addEventListener('click', event => {
    const action = (event.target as Element).closest<HTMLElement>('[data-zoom]')?.dataset.zoom;
    if (!action) return;
    if (action === 'close') {
      dialog.close();
      return;
    }
    zoom = action === 'fit' ? 100 : Math.max(75, Math.min(200, zoom + (action === 'in' ? 25 : -25)));
    updateZoom();
  });
  dialog.addEventListener('close', () => {
    activeZoom?.disconnect();
    activeZoom = null;
    zoomContent.replaceChildren();
  });

  const handoffButtons = root.querySelectorAll<HTMLElement>('[data-handoff]');
  if (handoffButtons.length) {
    const updateHandoff = () => {
      const available =
        typeof (
          window as Window & {
            openai?: { sendFollowUpMessage?: (message: { title: string; prompt: string }) => unknown };
          }
        ).openai?.sendFollowUpMessage === 'function';
      for (const button of handoffButtons) button.hidden = !available;
    };
    updateHandoff();
    window.addEventListener('openai:set_globals', updateHandoff);
  }

  async function followUp(card: EmbedCard, button: HTMLButtonElement) {
    const host = (
      window as Window & { openai?: { sendFollowUpMessage?: (message: { title: string; prompt: string }) => unknown } }
    ).openai;
    if (typeof host?.sendFollowUpMessage !== 'function') return;
    const status = root.querySelector<HTMLElement>('[data-handoff-status]')!;
    button.disabled = true;
    status.hidden = true;
    try {
      await host.sendFollowUpMessage({
        title: 'Use this ADG frame',
        prompt: [
          'Continue the design work using this ADG review frame.',
          'Project: ' + data.title,
          'Source: ' + card.source,
          'Frame: ' + card.frame,
          ...(data.base ? ['Base: ' + data.base] : []),
          ...(data.head ? ['HEAD when generated: ' + data.head] : []),
          ...(card.proposed ? ['Proposal: ' + card.proposed] : []),
        ].join('\n'),
      });
    } catch {
      status.textContent = 'Could not open a Codex follow-up. Try again.';
      status.hidden = false;
    } finally {
      button.disabled = false;
    }
  }
}
