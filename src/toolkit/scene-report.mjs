import { readFile } from 'node:fs/promises';

const labels = { added: 'Added', removed: 'Removed', changed: 'Changed', unchanged: 'Unchanged',
  'viewport-changed': 'Viewport changed', 'not-comparable': 'Unavailable', failed: 'Failed', selected: 'Selected' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const viewport = value => value ? value.width + ' × ' + value.height : 'None';
const revision = value => value ? escape(value.rev ?? value.kind) + (value.sha ? ' · ' + escape(value.sha.slice(0, 12)) : '') : 'Selection review';

export async function sceneReport(data, images) {
  const tokens = await readFile(new URL('../../public/tokens.css', import.meta.url), 'utf8');
  const image = (source, label) => `<figure><figcaption>${label}</figcaption>${source
    ? `<img src="${escape(images.get(source))}" alt="${label}" loading="lazy">` : '<p>No capture available</p>'}</figure>`;
  const rows = data.comparisons.map(row => `<article><h2>${escape(row.title)} <small>${escape(row.id)}</small></h2>
    <p>${row.theme === 'dark' ? 'Dark theme' : 'Light theme'} · ${labels[row.status]} · Before ${viewport(row.beforeSize)} → After ${viewport(row.afterSize)}
    ${row.pixels ? ' · Pixels changed ' + row.pixels.differentPixels + ' / ' + row.pixels.areaPixels : ''}</p>
    <p>Category: ${escape(row.classification?.before?.layer ?? 'None')} / ${escape(row.classification?.before?.board ?? '')} → ${escape(row.classification?.after?.layer ?? 'None')} / ${escape(row.classification?.after?.board ?? '')}</p>
    <div class="images">${image(row.images.before, 'Before')}${image(row.images.after, 'After')}${image(row.images.difference, 'Pixel difference')}</div>
    ${row.reason ? `<p>${escape(row.reason)}</p>` : ''}</article>`).join('');
  return `<!doctype html><html lang="en-US"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
    <title>Scene review · ${escape(data.projectName)}</title><style>${tokens}
    *{box-sizing:border-box}body{margin:0;padding:32px;background:var(--canvas);color:var(--text);font:var(--text-body)/1.6 var(--font-ui)}
    main{max-width:1440px;margin:auto}header,article{margin-bottom:24px}h1{font-size:24px}h2{font-size:var(--text-title)}
    small{color:var(--text-secondary);font-size:var(--text-meta)}article{padding:20px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-panel)}
    .images{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}figure{margin:0;min-width:0}figcaption{margin-bottom:8px}
    img{display:block;width:100%;height:auto;background:var(--review-well);border:1px solid var(--border)}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;background:var(--surface-sunken);font-family:var(--font-mono)}
    @media(max-width:700px){body{padding:16px}.images{grid-template-columns:1fr}}
    </style></head><body><main><header><h1>Scene review · ${escape(data.projectName)}</h1>
    <p>${data.complete ? 'Review complete' : 'Review incomplete'} · ${escape(data.generatedAt)}</p>
    <p>Base: ${revision(data.base)}<br>Current: ${revision(data.current)}</p>
    <p>${Object.entries(data.counts).map(([status, count]) => labels[status] + ' ' + count).join(' · ')}</p>
    <p>The difference highlights changed pixels. For different viewports, it uses the larger width and height and counts pixels outside either capture. Images are embedded for offline viewing.</p></header>
    ${rows || '<p>No scenes to display.</p>'}
    ${data.failures.length ? `<section><h2>Errors</h2><pre>${escape(JSON.stringify(data.failures, null, 2))}</pre></section>` : ''}
    </main></body></html>`;
}
