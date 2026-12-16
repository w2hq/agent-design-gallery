import { reviewDirectory } from './review-directory.ts';
import { browseReport, reportGallery, galleryStyles } from './report-gallery.ts';
import type { SceneComparison, SceneReportData, SceneSide, SceneSize, SceneStatus } from './scene-review.ts';
import type { ReviewControls, ZoomView } from './review-controls.ts';
import { createHash } from 'node:crypto';
import { reportMark, reportStyles } from './report-styles.ts';
import { previewURL } from '../link.ts';
import { scenePath } from './scene-provider.ts';
import { escape, exportStatus, icons, pngButtons, reviewScript, themeButton, zoomDialog } from './review-controls.ts';

const labels = {
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
  unchanged: 'Unchanged',
  'viewport-changed': 'Viewport changed',
  'not-comparable': 'Unavailable',
  failed: 'Failed',
  selected: 'Selected',
};
const sideNames = { before: 'Before', after: 'After', difference: 'Difference' };
const viewport = (value: SceneSize | null) => (value ? value.width + ' × ' + value.height : 'None');
const captureSize = (row: SceneComparison, side: SceneSide) =>
  side === 'difference'
    ? {
        width: Math.max(row.beforeSize!.width, row.afterSize!.width),
        height: Math.max(row.beforeSize!.height, row.afterSize!.height),
      }
    : row[`${side}Size`]!;
const revision = (value: NonNullable<SceneReportData['base']> | SceneReportData['current']) =>
  `<code title="${escape(value.sha ?? value.rev)}">${escape(value.rev ?? 'Working tree')}${value.sha && value.rev !== value.sha ? ' · ' + escape(value.sha.slice(0, 12)) : ''}</code>`;

function category({ before, after }: SceneComparison['classification']) {
  const name = (item: typeof before) => (item ? escape(item.layer) + ' / ' + escape(item.board) : '');
  const old = name(before);
  const current = name(after);
  return old && current && old !== current ? old + ' → ' + current : current || old;
}

function rowHtml(row: SceneComparison, images: ReadonlyMap<string, string | null>, visible: boolean, first: boolean) {
  const sides = (Object.keys(sideNames) as SceneSide[]).filter(side => row.images[side]);
  const multiple = sides.length > 1;
  const sizes =
    row.beforeSize && row.afterSize && viewport(row.beforeSize) !== viewport(row.afterSize)
      ? viewport(row.beforeSize) + ' → ' + viewport(row.afterSize)
      : viewport(row.afterSize ?? row.beforeSize);
  const figures = sides
    .map(side => {
      const { width, height } = captureSize(row, side);
      return `<figure data-side="${side}">${multiple ? `<figcaption>${sideNames[side]}<div class="pane-actions">${pngButtons()}</div></figcaption>` : ''}
    <div class="stage">
      <img src="${escape(images.get(row.images[side]!))}" alt="${escape(row.title)} · ${sideNames[side]}" width="${width}" height="${height}" loading="${visible && first ? 'eager' : 'lazy'}">
      <button type="button" class="pane-trigger" data-enlarge="${side}" aria-label="Enlarge ${sideNames[side]} · ${escape(row.title)}"></button>
    </div></figure>`;
    })
    .join('');
  return `<div class="scene-capture" data-capture-theme="${row.theme}" ${visible ? '' : 'hidden'}>
    <div class="capture-meta">
      <span class="classification">${category(row.classification)}</span>
      <span data-status="${row.status}">${labels[row.status!]}</span>
      ${row.beforeSize || row.afterSize ? `<span>${sizes}</span>` : ''}
      ${row.pixels ? `<span>${row.pixels.differentPixels.toLocaleString('en-US')} / ${row.pixels.areaPixels.toLocaleString('en-US')} px changed</span>` : ''}
    </div>
    ${figures ? `<div class="images" style="--panes:${sides.length}">${figures}</div>` : '<p>No capture available</p>'}
    ${row.reason ? `<p>${escape(row.reason)}</p>` : ''}</div>`;
}

export async function sceneReport(
  data: SceneReportData,
  images: ReadonlyMap<string, string | null>,
  viewer: string | null,
) {
  const initialTheme = data.themes[0];
  const script = reviewScript(mountScenes, browseReport, reviewDirectory);
  const hash = createHash('sha256').update(script).digest('base64');
  const captures = new Map<string, SceneComparison[]>();
  for (const row of data.comparisons) {
    if (!captures.has(row.id)) captures.set(row.id, []);
    captures.get(row.id)!.push(row);
  }
  const rows = data.scenes
    .map(({ id, title, status }, index) => {
      const views = captures.get(id);
      if (!views?.length) return '';
      const url =
        viewer &&
        previewURL(viewer, {
          asset: scenePath(id),
          mode: 'query',
          base: status === 'removed' ? (data.base?.sha as string | undefined) : undefined,
        });
      const heading = url
        ? `<a href="${escape(url.href)}" target="_blank" rel="noopener" title="Open in ADG">${escape(title)}${icons.external}</a>`
        : escape(title);
      const hasImage = views.some(row => Object.values(row.images).some(Boolean));
      return `<article class="scene-card" data-scene="${escape(id)}">
      <header class="card-head">
        <h2 data-scene-title>${heading}${title === id ? '' : ` <small>${escape(id)}</small>`}</h2>
        <div class="card-actions">
          ${views.length > 1 ? themeButton(initialTheme) : ''}
          ${hasImage ? pngButtons() + `<button type="button" class="enlarge" data-enlarge="compare" aria-label="Enlarge scene">${icons.expand}</button>` : ''}
        </div>
      </header>
      ${views.map(row => rowHtml(row, images, row.theme === initialTheme, index === 0)).join('')}
    </article>`;
    })
    .join('');
  return `<!doctype html><html lang="zh-CN" data-theme="${initialTheme}"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Scene review · ${escape(data.projectName)}</title><style>${reportStyles}${styles}${galleryStyles}</style></head>
    <body><div id="overview" lang="en"><header class="masthead"><div class="shell masthead-inner">
      <div class="identity">${reportMark}<h1 title="${escape(data.projectName)}">${escape(data.projectName)}</h1><span>Scene review</span></div>
      <div class="revisions" aria-label="Compared revisions">${data.base ? revision(data.base) + '<span class="revision-arrow" aria-hidden="true">→</span>' : ''}${revision(data.current)}</div>
      ${
        data.themes.length > 1
          ? `<div class="theme-choices review-segmented" role="group" aria-label="Review theme">${data.themes
              .map(
                theme =>
                  `<button type="button" class="review-choice" data-theme-choice="${theme}" aria-pressed="${theme === initialTheme}">${theme === 'light' ? icons.sun + 'Light' : icons.moon + 'Dark'}</button>`,
              )
              .join('')}</div>`
          : `<span class="single-theme">${initialTheme === 'light' ? icons.sun + 'Light' : icons.moon + 'Dark'}</span>`
      }
    </div></header>
    <main class="shell layout">
      <div class="scene-summary">
        <h2>${data.scenes.length} ${data.scenes.length === 1 ? 'scene' : 'scenes'}</h2>
        ${Object.entries(data.counts)
          .filter(([status, count]) => count && status !== 'selected')
          .map(
            ([status, count]) =>
              `<span data-status="${escape(status)}">${labels[status as SceneStatus]} ${count}</span>`,
          )
          .join('')}
        <span class="completion" data-complete="${data.complete}">${data.complete ? 'Review complete' : 'Review incomplete'}</span>
        <time datetime="${escape(data.generatedAt)}" title="${escape(data.generatedAt)}">${escape(data.generatedAt.slice(0, 16).replace('T', ' '))} UTC</time>
      </div>
      ${rows || '<p>No scenes to display.</p>'}
      ${
        data.failures.length
          ? `<section class="failures" role="alert"><h2>Errors</h2>
        ${data.failures.map(({ id, theme, side, stage, error }) => `<p><strong>${escape([id, theme, side, stage].filter(Boolean).join(' · '))}</strong> ${escape(error.message)}</p>`).join('')}
        <details><summary>Technical details</summary><pre>${escape(JSON.stringify(data.failures, null, 2))}</pre></details></section>`
          : ''
      }
    </main></div>${reportGallery()}${zoomDialog(initialTheme, data.themes.length > 1, true)}${exportStatus}<script>${script}</script></body></html>`;
}

function mountScenes(controls: ReviewControls, browse: typeof browseReport, rail: typeof reviewDirectory) {
  const { openZoom, replaceZoom, updateThemeButton, opposite, embeddedPng, exportPng } = controls;
  const cards = [...document.querySelectorAll<HTMLElement>('[data-scene]')];
  const globalButtons = [...document.querySelectorAll<HTMLElement>('[data-theme-choice]')];
  const root = document.documentElement;
  const effectiveTheme = (card: HTMLElement) => card.dataset.cardTheme || root.dataset.theme!;

  function applyTheme(card: HTMLElement) {
    const theme = effectiveTheme(card);
    const active = card.querySelector(`[data-capture-theme="${theme}"]`);
    for (const row of card.querySelectorAll<HTMLElement>('[data-capture-theme]')) row.hidden = row !== active;
    updateThemeButton(card.querySelector('[data-card-theme-toggle]'), theme);
    for (const button of card.querySelectorAll<HTMLElement>('.card-actions :is([data-png],[data-enlarge])'))
      button.hidden = !active?.querySelector('img');
  }

  function flipTheme(card: HTMLElement) {
    const next = opposite(effectiveTheme(card));
    if (next === root.dataset.theme) delete card.dataset.cardTheme;
    else card.dataset.cardTheme = next;
    applyTheme(card);
  }

  for (const button of globalButtons)
    button.addEventListener('click', () => {
      root.dataset.theme = button.dataset.themeChoice;
      for (const choice of globalButtons) choice.setAttribute('aria-pressed', String(choice === button));
      for (const card of cards) {
        delete card.dataset.cardTheme;
        applyTheme(card);
      }
    });

  function view(card: HTMLElement): ZoomView & { png: (side: string) => Blob } {
    const theme = effectiveTheme(card);
    const capture = card.querySelector(`[data-capture-theme="${theme}"]`)!;
    const images = new Map(
      [...capture.querySelectorAll<HTMLElement>('[data-side]')].map(pane => [
        pane.dataset.side!,
        pane.querySelector('img')!,
      ]),
    );
    const sides = [...images.keys()];
    const navigable = cards.filter(candidate =>
      candidate.querySelector(`[data-capture-theme="${effectiveTheme(candidate)}"] img`),
    );
    const position = navigable.indexOf(card);
    return {
      title: card.querySelector('[data-scene-title]')!,
      theme,
      sides,
      size: (mode: string) => {
        const frames = mode === 'compare' ? [...images.values()] : [images.get(mode)!];
        return {
          width: Math.max(...frames.map(image => Number(image.getAttribute('width')))),
          height: Math.max(...frames.map(image => Number(image.getAttribute('height')))),
        };
      },
      plane: side => {
        const plane = document.createElement('div');
        plane.className = 'plane';
        const image = images.get(side)!.cloneNode(true) as HTMLImageElement;
        image.removeAttribute('loading');
        for (const axis of ['width', 'height'] as const)
          image.style[axis] = `calc(${image.getAttribute(axis)}px * var(--preview-scale))`;
        plane.append(image);
        return plane;
      },
      png: side => embeddedPng(images.get(side)!.src),
      filename: (side: string) =>
        [card.dataset.scene, side === 'after' ? null : side, theme].filter(Boolean).join('-') + '.png',
      toggle: card.querySelector(`[data-capture-theme="${opposite(theme)}"] img`)
        ? () => {
            flipTheme(card);
            replaceZoom(view(card));
          }
        : null,
      ...(navigable.length > 1 && {
        position: { index: position, total: navigable.length },
        navigate: (direction: number) =>
          replaceZoom(view(navigable[(position + direction + navigable.length) % navigable.length])),
      }),
    };
  }

  for (const card of cards) {
    applyTheme(card);
    card.addEventListener('click', event => {
      const button = (event.target as Element).closest('button');
      if (!button) return;
      if (button.hasAttribute('data-card-theme-toggle')) return flipTheme(card);
      const current = view(card);
      if (button.dataset.enlarge && current.sides.length) {
        openZoom(current, button);
      } else if (button.dataset.png && current.sides.length) {
        const side =
          button.closest<HTMLElement>('[data-side]')?.dataset.side ??
          (current.sides.includes('after') ? 'after' : current.sides[0]);
        exportPng(button, () => current.png(side), current.filename(side));
      }
    });
  }
  browse(controls, rail, cards, view);
}

const styles = `
  main{gap:var(--report-gap)}
  .scene-summary,.capture-meta,.single-theme,.completion{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap;color:var(--muted);font-size:12px}
  .single-theme,.completion{gap:7px}
  .scene-summary h2{font-size:21px;font-weight:640;line-height:1.35;color:var(--ink);letter-spacing:-.025em}
  .completion{margin-left:auto}
  .completion::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--positive)}
  [data-status="added"]{color:var(--positive)}
  [data-status="changed"],[data-status="viewport-changed"]{color:var(--warning)}
  [data-status="failed"],[data-status="not-comparable"],[data-status="removed"],[data-complete="false"]{color:var(--danger)}
  [data-complete="false"]::before{background:currentColor}
  .card-head{padding-bottom:0}
  [data-scene-title]{display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap}
  [data-scene-title] a{display:inline-flex;align-items:center;min-width:0;max-width:100%}
  [data-scene-title] svg{flex:none}
  [data-scene-title] small{font:11px/1.4 var(--font-mono);color:var(--muted);letter-spacing:normal}
  .scene-capture>p,.capture-meta{padding:0 calc(var(--card-gutter) + 2px) var(--card-gutter);font-variant-numeric:tabular-nums}
  .classification{margin-right:auto}
  .classification:empty{display:none}
  .scene-capture>p{color:var(--muted)}
  .scene-capture figure{display:flex;flex-direction:column}
  .stage{min-height:48px;flex:1;padding:10px}
  .stage>img{display:block;max-width:100%;height:auto;max-height:clamp(360px,69dvh,850px);object-fit:contain}
  .failures p{margin-bottom:5px}
  .failures p strong{margin-right:6px}
  .failures summary{cursor:pointer;color:var(--muted);font-size:12px;width:fit-content;margin-top:9px}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%;font-family:var(--font-mono)}
  @media(max-width:680px){
    .theme-choices svg{display:none}
    .completion{margin-left:0}
    .scene-summary time,.classification{flex-basis:100%}
    .card-head{padding-block:12px 6px}
    .card-head h2{font-size:14px}
    .card-head h2 a svg{width:13px;height:13px}
    .stage{padding:5px}
  }
`;
