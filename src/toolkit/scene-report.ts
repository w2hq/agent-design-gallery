import type { SceneComparison, SceneReportData, SceneSide, SceneSize, SceneStatus } from './scene-review.ts';
import type { ReviewControls, ZoomView } from './review-controls.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { previewURL } from '../link.ts';
import { scenePath } from './scene-provider.ts';
import {
  cardActionStyles,
  controlStyles,
  escape,
  exportStatus,
  icons,
  pngButtons,
  reviewScript,
  themeButton,
  zoomDialog,
} from './review-controls.ts';
import { parseTokens } from './tokens.ts';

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
const revision = (value: { rev?: string; kind?: string; sha?: string | null } | null) =>
  value
    ? escape(value.rev ?? value.kind) + (value.sha ? ' · ' + escape(value.sha.slice(0, 12)) : '')
    : 'Selection review';

function rowHtml(row: SceneComparison, images: ReadonlyMap<string, string | null>, visible: boolean) {
  const sides = (Object.keys(sideNames) as SceneSide[]).filter(side => row.images[side]);
  const figures = sides
    .map(side => {
      const { width, height } = captureSize(row, side);
      return `<figure data-side="${side}"><figcaption>${sideNames[side]}</figcaption>
    <div class="stage">
      <img src="${escape(images.get(row.images[side]!))}" alt="${sideNames[side]}" width="${width}" height="${height}" loading="lazy">
      <button type="button" class="pane-trigger" data-enlarge="${side}" aria-label="Enlarge ${sideNames[side]}">${icons.expand}</button>
      <div class="pane-actions">${pngButtons()}</div>
    </div></figure>`;
    })
    .join('');
  return `<div class="scene-capture" data-capture-theme="${row.theme}" ${visible ? '' : 'hidden'}>
    <p>${labels[row.status!]} · Before ${viewport(row.beforeSize)} → After ${viewport(row.afterSize)}
      ${row.pixels ? ' · Pixels changed ' + row.pixels.differentPixels + ' / ' + row.pixels.areaPixels : ''}</p>
    ${figures ? `<div class="images" style="--panes:${sides.length}">${figures}</div>` : '<p>No capture available</p>'}
    ${row.reason ? `<p>${escape(row.reason)}</p>` : ''}</div>`;
}

export async function sceneReport(
  data: SceneReportData,
  images: ReadonlyMap<string, string | null>,
  viewer: string | null,
) {
  const tokens = await readFile(new URL('../../public/tokens.css', import.meta.url), 'utf8');
  const { light, dark } = parseTokens(tokens);
  const wells = `:root{--light-well:${light.get('--review-well')};--dark-well:${dark.get('--review-well')}}`;
  const initialTheme = data.themes[0];
  const script = reviewScript(mountScenes);
  const hash = createHash('sha256').update(script).digest('base64');
  const captures = new Map<string, SceneComparison[]>();
  for (const row of data.comparisons) {
    if (!captures.has(row.id)) captures.set(row.id, []);
    captures.get(row.id)!.push(row);
  }
  const rows = data.scenes
    .map(({ id, title, classification, status }) => {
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
        <h2 data-scene-title>${heading} <small>${escape(id)}</small></h2>
        <div class="card-actions">
          ${views.length > 1 ? themeButton(initialTheme) : ''}
          ${hasImage ? pngButtons() + `<button type="button" class="enlarge" data-enlarge="compare" aria-label="Enlarge scene">${icons.expand}</button>` : ''}
        </div>
      </header>
      <p class="classification">Category: ${escape(classification?.before?.layer ?? 'None')} / ${escape(classification?.before?.board ?? '')} → ${escape(classification?.after?.layer ?? 'None')} / ${escape(classification?.after?.board ?? '')}</p>
      ${views.map(row => rowHtml(row, images, row.theme === initialTheme)).join('')}
    </article>`;
    })
    .join('');
  return `<!doctype html><html lang="en" data-theme="${initialTheme}"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Scene review · ${escape(data.projectName)}</title><style>${tokens}${wells}${controlStyles}${cardActionStyles}${styles}</style></head>
    <body><main><header class="masthead"><div class="masthead-title"><h1>Scene review · ${escape(data.projectName)}</h1>
    ${
      data.themes.length > 1
        ? `<div class="theme-choices" role="group" aria-label="Review theme">${data.themes
            .map(
              (theme: string) =>
                `<button type="button" class="review-choice" data-theme-choice="${theme}" aria-pressed="${theme === initialTheme}">${theme === 'light' ? 'Light' : 'Dark'}</button>`,
            )
            .join('')}</div>`
        : ''
    }
    </div><p>${data.complete ? 'Review complete' : 'Review incomplete'} · ${escape(data.generatedAt)}</p>
    <p>Base: ${revision(data.base)}<br>Current: ${revision(data.current)}</p>
    <p>${Object.entries(data.counts)
      .filter(([, count]) => count)
      .map(([status, count]) => labels[status as SceneStatus] + ' ' + count)
      .join(' · ')}</p></header>
    ${rows || '<p>No scenes to display.</p>'}
    ${data.failures.length ? `<section><h2>Errors</h2><pre>${escape(JSON.stringify(data.failures, null, 2))}</pre></section>` : ''}
    </main>${zoomDialog(initialTheme, data.themes.length > 1)}${exportStatus}<script>${script}</script></body></html>`;
}

function mountScenes({ openZoom, replaceZoom, updateThemeButton, opposite, embeddedPng, exportPng }: ReviewControls) {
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
}

const styles = `
  :root{--top:var(--surface);--panel:var(--surface);--ink:var(--text);--line:var(--border);--muted:var(--text-secondary);
    --nav-tint:var(--surface-sunken);--well:var(--review-well);color-scheme:light}
  :root[data-theme="dark"]{color-scheme:dark}
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0;padding:24px clamp(16px,3vw,42px) 56px;background:var(--canvas);color:var(--text);font:var(--text-body)/1.5 var(--font-ui)}
  main{max-width:1440px;margin:auto;display:grid;gap:16px}
  h1,h2,p,figure{margin:0}
  h1{font-size:21px}
  h2{font-size:var(--text-title)}
  small,.classification,.scene-capture>p,.masthead>p{color:var(--text-secondary);font-size:var(--text-meta)}
  a{color:inherit;text-decoration:none}
  a:hover{color:var(--accent)}
  a svg{vertical-align:-2px;margin-inline:4px}
  :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  .masthead{display:grid;gap:5px;margin-bottom:6px}
  .masthead-title,.card-head{display:flex;justify-content:space-between;align-items:center;gap:10px}
  .theme-choices{display:flex;gap:5px}
  .scene-card{min-width:0;padding:12px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-panel)}
  .card-head{margin-bottom:6px}
  .scene-capture{display:grid;gap:8px;margin-top:4px}
  .images{display:grid;grid-template-columns:repeat(var(--panes),minmax(0,1fr));gap:10px}
  figure{min-width:0}
  figcaption{display:flex;justify-content:space-between;align-items:center;gap:5px;padding:0 1px 6px;color:var(--muted);font-size:11px;font-weight:630}
  .stage{position:relative;display:grid;place-items:center;min-height:48px;overflow:hidden;border-radius:7px;background:var(--well)}
  .stage>img{display:block;max-width:100%;height:auto;max-height:480px;object-fit:contain}
  .plane{width:var(--plane-width);height:var(--plane-height)}
  .plane img{display:block;width:100%;height:100%;object-fit:contain;object-position:top left}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;background:var(--surface-sunken);font-family:var(--font-mono)}
  @media(max-width:600px){.images{grid-template-columns:1fr}.masthead-title,.card-head{flex-wrap:wrap}}
`;
