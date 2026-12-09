import type { Browser } from 'playwright';
import type { ReviewCommit, ReviewGroup, ReviewReference } from './review-document.ts';
import type { collectSelection, ReviewFailure } from './review-selection.ts';
import type { ReviewEntry, ReviewModel } from './review.ts';
import type { Theme } from './theme.ts';
import { renderReviewFailures } from './diff-document.ts';
import { renderCaptureExemptions } from './capture-exemptions.ts';
import { browserTask, readyResources } from './browser.ts';

type DesignDirectories = { before: string; after: string };
type SheetEntry = Awaited<ReturnType<typeof collectSelection>>['items'][number];
type SelectionSheet = {
  label: string;
  selection: { label: string };
  items: SheetEntry[];
  failures: ReviewFailure[];
  captureExemptions?: ReviewModel['captureExemptions'];
  commits?: never;
};
type CommitSheet = {
  label: string;
  commits: {
    commit: ReviewCommit;
    model: ReviewModel;
    frameOrder?: ReviewReference[];
    designDirs: DesignDirectories;
  }[];
  selection?: never;
};
type ComparisonSheet = ReviewModel & { selection?: never; commits?: never };

const escapeHtml = (value: string | number | boolean | null | undefined) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    char =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char as '&' | '<' | '>' | '"' | "'"],
  );
function previewPriority<Entry extends { expressive?: string | null }>(
  entries: Entry[],
  fallback: (Entry | undefined)[],
) {
  const required = entries.filter(entry => entry.expressive);
  const eligible = [...new Set([...required, ...fallback.filter((entry): entry is Entry => Boolean(entry))])];
  return new Map(eligible.slice(0, Math.max(12, required.length)).map((entry, index) => [entry, index]));
}

function groupPreviews(group: ReviewGroup<ReviewEntry>) {
  return [...new Set([group.representative, ...group.outliers, ...group.frames.filter(entry => entry.expressive)])];
}
const momentLabel = (entry: ReviewEntry) =>
  entry.expressive ? `<span>Signature moment · ${escapeHtml(entry.expressive)}</span>` : '';

function reviewSheetHtml(
  review: ReviewModel,
  theme: Theme,
  frameOrder: ReviewReference[] = [],
  designDirs: DesignDirectories = { before: 'design', after: 'design' },
) {
  const order = new Map(frameOrder.map((row, index) => [JSON.stringify([row.source, row.frame]), index]));
  const compare = (a: ReviewReference, b: ReviewReference) =>
    a.source.localeCompare(b.source, 'en') ||
    (order.get(JSON.stringify([a.source, a.frame])) ?? 0) - (order.get(JSON.stringify([b.source, b.frame])) ?? 0);
  const added = [...review.sections.added].sort(compare);
  const direct = review.sections.changed.filter(entry => entry.change?.kind !== 'inherited').sort(compare);
  const removed = [...review.sections.removed].sort(compare);
  const moved = [...review.movePairs].sort((a, b) => compare(a.after, b.after));
  const groups = review.groups.map(group => ({
    ...group,
    outliers: group.outliers.filter(entry => entry !== group.representative),
  }));
  const representativeByFrame = new Map(groups.map(group => [group.representative, group]));
  const outliers = groups.flatMap(group => group.outliers);
  const inherited = groups.flatMap(groupPreviews);
  const [firstAdded, ...otherAdded] = added;
  const [firstDirect, ...otherDirect] = direct;
  const priority = previewPriority(
    [...added, ...direct, ...inherited],
    [firstAdded, firstDirect, ...representativeByFrame.keys(), ...otherAdded, ...otherDirect, ...outliers],
  );
  const name = (entry: ReviewReference, dir: string) => {
    const source = dir && entry.source.startsWith(`${dir}/`) ? entry.source.slice(dir.length + 1) : entry.source;
    return `<code>${escapeHtml(source.replace(/\.[^./]+$/, ''))}#${escapeHtml(entry.frame)}</code>`;
  };
  const card = (entry: ReviewEntry) => {
    const row = entry.themes.find(row => row.theme === theme);
    const capture = (side: 'before' | 'after') => {
      const src = row?.images?.[side];
      const sizeInfo = row?.[`${side}Size`];
      const width = sizeInfo && sizeInfo.width * Math.min(1, 480 / sizeInfo.height);
      const size = Number.isFinite(width) && width! > 0 ? ` style="width:${width!}px"` : '';
      const image = src?.startsWith('data:image/png;base64,') ? `<img src="${escapeHtml(src)}" alt=""${size}>` : '';
      return `<div class="capture">${image}</div>`;
    };
    const images =
      entry.status === 'added'
        ? capture('after')
        : `${capture('before')}<span class="arrow" aria-hidden="true">→</span>${capture('after')}`;
    const group = representativeByFrame.get(entry);
    const role = group
      ? `Representative · ${group.frames.length} ${group.frames.length === 1 ? 'frame' : 'frames'}`
      : entry.change?.kind === 'inherited'
        ? 'Outlier'
        : '';
    return `<article data-priority="${priority.get(entry)}"${entry.expressive ? ' data-expressive' : ''}><div class="label">${name(entry, designDirs.after)}${role ? `<span>${role}</span>` : ''}${momentLabel(entry)}</div><div class="images">${images}</div></article>`;
  };
  const section = <Entry>(
    kind: string,
    label: string,
    entries: Entry[],
    render: (entry: Entry) => string,
    list = 'div',
  ) =>
    entries.length
      ? `<section class="${kind}"><h2>${label}</h2><${list} class="cells">${entries.map(render).join('')}</${list}></section>`
      : '';
  const total = added.length + review.sections.changed.length + removed.length + moved.length;
  const more = added.length + review.sections.changed.length - priority.size;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(review.label)}</title>
<style>
:root { color-scheme:light; --canvas:#f5f5f3; --text:#20211f; --muted:#575953; --border:#d0d1cc; }
.added { --accent:#235c38; --edge:#95b89f; }
.changed { --accent:#76500f; --edge:#c5ad77; }
.removed { --accent:#923a3a; --edge:#c89595; }
.moved { --accent:#32567a; --edge:#91abc5; }
@media (prefers-color-scheme: dark) {
  :root { color-scheme:dark; --canvas:#121212; --text:#efefed; --muted:#b3b3ae; --border:#52534e; }
  .added { --accent:#a4d5ae; --edge:#557a60; }
  .changed { --accent:#edd097; --edge:#8d7547; }
  .removed { --accent:#e9aaaa; --edge:#925e5e; }
  .moved { --accent:#abccec; --edge:#58789a; }
}
* { box-sizing:border-box; }
body { margin:0; padding:24px; width:1600px; max-width:100%; background:var(--canvas); color:var(--text); font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
header { max-height:3800px; overflow:hidden; }
.review-failures { padding:16px; border:1px solid var(--border); border-radius:8px; margin-top:16px; overflow-wrap:anywhere; }
h1 { margin:0; font-size:26px; }
h2 { margin:0 0 8px; color:var(--accent); font-size:18px; }
body > section { margin-top:16px; }
code { font-family:ui-monospace,Menlo,Consolas,monospace; overflow-wrap:anywhere; }
.cells { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; align-items:start; margin:0; padding:0; list-style:none; }
.cells > * { min-width:0; padding:8px 12px; border:1px solid var(--edge); border-radius:8px; font-size:14px; }
.label { display:flex; flex-wrap:wrap; gap:4px 10px; align-items:baseline; font-weight:600; }
.label span { color:var(--muted); font-weight:400; }
.images { display:flex; align-items:center; gap:8px; margin-top:8px; }
.capture { flex:1; min-width:0; }
.changed .capture:first-child img { margin-inline-start:auto; }
.arrow { color:var(--muted); flex:none; font-size:20px; line-height:1; }
img { display:block; max-width:100%; height:auto; max-height:480px; object-fit:contain; object-position:left top; }
footer { margin-top:12px; color:var(--muted); }
</style></head><body data-theme="${escapeHtml(theme)}">
<header><h1>${escapeHtml(review.label)}</h1>${renderReviewFailures(review.failures)}</header>
${total || review.failures.length ? '' : '<p>No design changes.</p>'}
${section(
  'added',
  'Added',
  added.filter(entry => priority.has(entry)),
  card,
)}
${section(
  'changed',
  'Direct changes',
  direct.filter(entry => priority.has(entry)),
  card,
)}
${section(
  'changed',
  'Inherited changes',
  inherited.filter(entry => priority.has(entry)),
  card,
)}
${section('removed', 'Removed', removed, entry => `<li data-list-entry>${name(entry, designDirs.before)}</li>`, 'ul')}
${section('moved', 'Moved', moved, ({ before, after }) => `<li data-list-entry>${name(before, designDirs.before)} → ${name(after, designDirs.after)}</li>`, 'ul')}
${renderCaptureExemptions(review.captureExemptions)}
<footer data-more="${more}"${more ? '' : ' hidden'}>${more ? `+${more} more in the full review` : ''}</footer>
</body></html>`;
}

function commitSheetHtml(review: CommitSheet, theme: Theme) {
  const short = (sha?: string | null) => sha?.slice(0, 10) ?? '';
  const name = (entry: ReviewReference, dir: string) => {
    const source = dir && entry.source.startsWith(`${dir}/`) ? entry.source.slice(dir.length + 1) : entry.source;
    return `<code>${escapeHtml(source.replace(/\.[^./]+$/, ''))}#${escapeHtml(entry.frame)}</code>`;
  };
  const items = review.commits.map(({ commit, model, frameOrder = [], designDirs }) => {
    const order = new Map(frameOrder.map((row, index) => [JSON.stringify([row.source, row.frame]), index]));
    const compare = (a: ReviewReference, b: ReviewReference) =>
      a.source.localeCompare(b.source, 'en') ||
      (order.get(JSON.stringify([a.source, a.frame])) ?? 0) - (order.get(JSON.stringify([b.source, b.frame])) ?? 0);
    const added = [...model.sections.added].sort(compare);
    const direct = model.sections.changed.filter(entry => entry.change?.kind !== 'inherited').sort(compare);
    const removed = [...model.sections.removed].sort(compare);
    const moved = [...model.movePairs].sort((a, b) => compare(a.after, b.after));
    const groups = model.groups.map(group => ({
      ...group,
      outliers: group.outliers.filter(entry => entry !== group.representative),
    }));
    const representativeByFrame = new Map(groups.map(group => [group.representative, group]));
    const inherited = groups.flatMap(groupPreviews);
    const changed = added.length + model.sections.changed.length + removed.length + moved.length > 0;
    return { commit, model, designDirs, added, direct, removed, moved, representativeByFrame, inherited, changed };
  });
  const orderedCards = [
    ...items.flatMap(item => item.added.slice(0, 1).map(entry => ({ item, entry }))),
    ...items.flatMap(item => item.direct.slice(0, 1).map(entry => ({ item, entry }))),
    ...items.flatMap(item => [...item.representativeByFrame.keys()].map(entry => ({ item, entry }))),
    ...items.flatMap(item => item.added.slice(1).map(entry => ({ item, entry }))),
    ...items.flatMap(item => item.direct.slice(1).map(entry => ({ item, entry }))),
    ...items.flatMap(item =>
      item.inherited.filter(entry => !item.representativeByFrame.has(entry)).map(entry => ({ item, entry })),
    ),
  ];
  const orderedEntries = orderedCards.map(({ entry }) => entry);
  const priority = previewPriority(orderedEntries, orderedEntries);
  const totalVisual = items.reduce((sum, item) => sum + item.added.length + item.model.sections.changed.length, 0);
  const more = Math.max(0, totalVisual - priority.size);
  const active = items.filter(item => item.changed || item.model.failures.length);
  const unchanged = items.length - active.length;
  const exemptionsSeen = new Set();
  const exemptions = [];
  for (const item of items) {
    for (const entry of item.model.captureExemptions ?? []) {
      const key = JSON.stringify([entry.source, entry.frame, entry.reason]);
      if (exemptionsSeen.has(key)) continue;
      exemptionsSeen.add(key);
      exemptions.push(entry);
    }
  }
  const card = (item: (typeof items)[number], entry: ReviewEntry) => {
    const row = entry.themes.find(r => r.theme === theme);
    const capture = (side: 'before' | 'after') => {
      const src = row?.images?.[side];
      const sizeInfo = row?.[`${side}Size`];
      const width = sizeInfo && sizeInfo.width * Math.min(1, 480 / sizeInfo.height);
      const size = Number.isFinite(width) && width! > 0 ? ` style="width:${width!}px"` : '';
      const image = src?.startsWith('data:image/png;base64,') ? `<img src="${escapeHtml(src)}" alt=""${size}>` : '';
      return `<div class="capture">${image}</div>`;
    };
    const images =
      entry.status === 'added'
        ? capture('after')
        : `${capture('before')}<span class="arrow" aria-hidden="true">→</span>${capture('after')}`;
    const group = item.representativeByFrame.get(entry);
    const role = group
      ? `Representative · ${group.frames.length} ${group.frames.length === 1 ? 'frame' : 'frames'}`
      : entry.change?.kind === 'inherited'
        ? 'Outlier'
        : '';
    return `<article data-priority="${priority.get(entry)}"${entry.expressive ? ' data-expressive' : ''}><div class="label">${name(entry, item.designDirs.after)}${role ? `<span>${role}</span>` : ''}${momentLabel(entry)}</div><div class="images">${images}</div></article>`;
  };
  const section = <Entry>(
    kind: string,
    label: string,
    entries: Entry[],
    render: (entry: Entry) => string,
    list = 'div',
  ) =>
    entries.length
      ? `<section class="${kind}"><h3>${label}</h3><${list} class="cells">${entries.map(render).join('')}</${list}></section>`
      : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(review.label)}</title>
<style>
:root { color-scheme:light; --canvas:#f5f5f3; --text:#20211f; --muted:#575953; --border:#d0d1cc; }
.added { --accent:#235c38; --edge:#95b89f; }
.changed { --accent:#76500f; --edge:#c5ad77; }
.removed { --accent:#923a3a; --edge:#c89595; }
.moved { --accent:#32567a; --edge:#91abc5; }
@media (prefers-color-scheme: dark) {
  :root { color-scheme:dark; --canvas:#121212; --text:#efefed; --muted:#b3b3ae; --border:#52534e; }
  .added { --accent:#a4d5ae; --edge:#557a60; }
  .changed { --accent:#edd097; --edge:#8d7547; }
  .removed { --accent:#e9aaaa; --edge:#925e5e; }
  .moved { --accent:#abccec; --edge:#58789a; }
}
* { box-sizing:border-box; }
body { margin:0; padding:24px; width:1600px; max-width:100%; background:var(--canvas); color:var(--text); font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
header { max-height:3800px; overflow:hidden; }
.review-failures { padding:16px; border:1px solid var(--border); border-radius:8px; margin-top:16px; overflow-wrap:anywhere; }
h1 { margin:0; font-size:26px; }
h2 { margin:0 0 8px; font-size:20px; display:flex; flex-wrap:wrap; gap:6px 10px; align-items:baseline; }
h2 span { color:var(--muted); font-size:14px; font-weight:400; }
h3 { margin:0 0 8px; color:var(--accent); font-size:16px; }
.commit { margin-top:18px; padding-top:14px; border-top:1px solid var(--border); }
.commit > section { margin-top:12px; }
code { font-family:ui-monospace,Menlo,Consolas,monospace; overflow-wrap:anywhere; }
.cells { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; align-items:start; margin:0; padding:0; list-style:none; }
.cells > * { min-width:0; padding:8px 12px; border:1px solid var(--edge); border-radius:8px; font-size:14px; }
.label { display:flex; flex-wrap:wrap; gap:4px 10px; align-items:baseline; font-weight:600; }
.label span { color:var(--muted); font-weight:400; }
.images { display:flex; align-items:center; gap:8px; margin-top:8px; }
.capture { flex:1; min-width:0; }
.changed .capture:first-child img { margin-inline-start:auto; }
.arrow { color:var(--muted); flex:none; font-size:20px; line-height:1; }
img { display:block; max-width:100%; height:auto; max-height:480px; object-fit:contain; object-position:left top; }
footer { margin-top:12px; color:var(--muted); }
</style></head><body data-theme="${escapeHtml(theme)}">
<header><h1>${escapeHtml(review.label)} · ${items.length} ${items.length === 1 ? 'commit' : 'commits'}</h1></header>
${active.length ? '' : '<p>No design changes.</p>'}
${active
  .map(
    item => `<section class="commit">
  <h2><code>${escapeHtml(short(item.commit.sha))}</code> ${escapeHtml(item.commit.subject)}<span>${escapeHtml(item.commit.author)}</span></h2>
  ${renderReviewFailures(item.model.failures)}
  ${section(
    'added',
    'Added',
    item.added.filter(entry => priority.has(entry)),
    entry => card(item, entry),
  )}
  ${section(
    'changed',
    'Direct changes',
    item.direct.filter(entry => priority.has(entry)),
    entry => card(item, entry),
  )}
  ${section(
    'changed',
    'Inherited changes',
    item.inherited.filter(entry => priority.has(entry)),
    entry => card(item, entry),
  )}
  ${section('removed', 'Removed', item.removed, entry => `<li data-list-entry>${name(entry, item.designDirs.before)}</li>`, 'ul')}
  ${section('moved', 'Moved', item.moved, ({ before, after }) => `<li data-list-entry>${name(before, item.designDirs.before)} → ${name(after, item.designDirs.after)}</li>`, 'ul')}
</section>`,
  )
  .join('')}
${renderCaptureExemptions(exemptions)}
<footer data-more="${more}"${more || unchanged ? '' : ' hidden'}>${[more ? `+${more} more in the full review` : '', unchanged ? `${unchanged} unchanged ${unchanged === 1 ? 'commit' : 'commits'}` : ''].filter(Boolean).join(' · ')}</footer>
</body></html>`;
}

function selectionSheetHtml(review: SelectionSheet, theme: Theme, designDirs = { after: 'design' }) {
  const name = (entry: ReviewReference) => {
    const dir = designDirs.after;
    const source = dir && entry.source.startsWith(`${dir}/`) ? entry.source.slice(dir.length + 1) : entry.source;
    return `<code>${escapeHtml(source.replace(/\.[^./]+$/, ''))}#${escapeHtml(entry.frame)}</code>`;
  };
  const priority = previewPriority(review.items, review.items);
  const shown = review.items.filter(entry => priority.has(entry));
  const more = Math.max(0, review.items.length - shown.length);
  const card = (entry: SheetEntry) => {
    const width = entry.size && entry.size.width * Math.min(1, 480 / entry.size.height);
    const size = Number.isFinite(width) && width! > 0 ? ` style="width:${width!}px"` : '';
    const image = entry.image?.startsWith('data:image/png;base64,')
      ? `<img src="${escapeHtml(entry.image)}" alt=""${size}>`
      : '';
    const tags = [
      entry.kind === 'specimen' ? 'Specimen' : entry.kind === 'host' ? 'Host' : '',
      entry.proposed ? `Proposed · ${escapeHtml(entry.proposed)}` : '',
      entry.exemptReason ? 'Exempt' : '',
      entry.expressive ? `Signature moment · ${escapeHtml(entry.expressive)}` : '',
    ]
      .filter(Boolean)
      .map(text => `<span>${text}</span>`)
      .join('');
    const note = entry.exemptReason
      ? `<p class="note">${escapeHtml(entry.exemptReason)}</p>`
      : entry.note
        ? `<p class="note">${escapeHtml(entry.note)}</p>`
        : '';
    return `<article data-priority="${priority.get(entry)}"${entry.expressive ? ' data-expressive' : ''}><div class="label">${name(entry)}${tags}</div><div class="images"><div class="capture">${image}</div></div>${note}</article>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(review.label)}</title>
<style>
:root { color-scheme:light; --canvas:#f5f5f3; --text:#20211f; --muted:#575953; --border:#d0d1cc; --accent:#284b9e; --edge:#91abc5; }
@media (prefers-color-scheme: dark) {
  :root { color-scheme:dark; --canvas:#121212; --text:#efefed; --muted:#b3b3ae; --border:#52534e; --accent:#afc4ff; --edge:#58789a; }
}
* { box-sizing:border-box; }
body { margin:0; padding:24px; width:1600px; max-width:100%; background:var(--canvas); color:var(--text); font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
header { max-height:3800px; overflow:hidden; }
.review-failures { padding:16px; border:1px solid var(--border); border-radius:8px; margin-top:16px; overflow-wrap:anywhere; }
h1 { margin:0; font-size:26px; }
h2 { margin:0 0 8px; color:var(--accent); font-size:18px; }
body > section { margin-top:16px; }
code { font-family:ui-monospace,Menlo,Consolas,monospace; overflow-wrap:anywhere; }
.cells { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; align-items:start; margin:0; padding:0; list-style:none; }
.cells > * { min-width:0; padding:8px 12px; border:1px solid var(--edge); border-radius:8px; font-size:14px; }
.label { display:flex; flex-wrap:wrap; gap:4px 10px; align-items:baseline; font-weight:600; }
.label span { color:var(--muted); font-weight:400; }
.images { display:flex; align-items:center; gap:8px; margin-top:8px; }
.capture { flex:1; min-width:0; }
img { display:block; max-width:100%; height:auto; max-height:480px; object-fit:contain; object-position:left top; }
.note { margin:8px 0 0; color:var(--muted); font-size:13px; overflow-wrap:anywhere; }
footer { margin-top:12px; color:var(--muted); }
</style></head><body data-theme="${escapeHtml(theme)}">
<header><h1>${escapeHtml(review.label)} · ${escapeHtml(review.selection.label)}</h1>${renderReviewFailures(review.failures)}</header>
${shown.length ? `<section><h2>${escapeHtml(review.selection.label)} (${review.items.length})</h2><div class="cells">${shown.map(card).join('')}</div></section>` : review.failures.length ? '' : '<p>No matching frames.</p>'}
<footer data-more="${more}"${more ? '' : ' hidden'}>${more ? `+${more} more in the full review` : ''}</footer>
</body></html>`;
}

export async function renderReviewSheet(
  browser: Browser,
  review: SelectionSheet | CommitSheet | ComparisonSheet,
  theme: Theme,
  file: string,
  frameOrder?: ReviewReference[],
  designDirs?: DesignDirectories,
) {
  const page = await browserTask(browser, () =>
    browser.newPage({
      viewport: { width: 1600, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: theme,
      reducedMotion: 'reduce',
    }),
  );
  try {
    await browserTask(browser, async () => {
      await page.setContent(
        review.selection
          ? selectionSheetHtml(review, theme, designDirs)
          : review.commits
            ? commitSheetHtml(review, theme)
            : reviewSheetHtml(review, theme, frameOrder, designDirs),
      );
      await page.evaluate(readyResources as () => Promise<void>);
      await page.evaluate(() => {
        const footer = document.querySelector('footer')!;
        const listEntries = [...document.querySelectorAll('[data-list-entry]')].reverse();
        const cells = [...document.querySelectorAll<HTMLElement>('[data-priority]:not([data-expressive])')].sort(
          (a, b) => Number(b.dataset.priority) - Number(a.dataset.priority),
        );
        let more = Number(footer.dataset.more);
        for (const entry of [...listEntries, ...cells]) {
          if (document.body.getBoundingClientRect().height <= 4000) break;
          const grid = entry.parentElement!;
          entry.remove();
          if (!grid.childElementCount) grid.closest('section')!.remove();
          more++;
          footer.textContent = `+${more} more in the full review`;
          footer.hidden = false;
        }
      });
      await page.locator('body').screenshot({ path: file, type: 'png', animations: 'disabled', caret: 'hide' });
    });
    return { path: file, theme };
  } finally {
    await page.close();
  }
}
