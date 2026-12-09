import { groupReview } from './review-groups.ts';

import type { DiffChange, DiffFrameRef, SourceFailure } from './diff-inputs.ts';

export type ReviewSize = { width: number; height: number; pixelWidth: number; pixelHeight: number };
type ImageSide = 'before' | 'after' | 'difference';
export type ReviewImages = Partial<Record<ImageSide, string | null>>;
type ReviewThemeRow = {
  theme: string;
  verdict: string;
  reasons: string[];
  beforeSize: ReviewSize | null;
  afterSize: ReviewSize | null;
  differentPixels: number;
  images: ReviewImages;
};
type ReviewFrame = DiffFrameRef & {
  status: string;
  change?: DiffChange | null;
  expressive?: string;
  previousSource?: string;
  themes: ReviewThemeRow[];
};
type Move = { before: DiffFrameRef; after: DiffFrameRef };
type ReviewGroup = {
  causes: string[];
  frames: ReviewFrame[];
  representative: ReviewFrame;
  outliers: ReviewFrame[];
  medianArea: number;
};
type GroupedFrame = Omit<ReviewFrame, 'themes'> & { rows: Map<string, ReviewThemeRow>; expressiveChanged?: boolean };
type ReviewComparison = DiffFrameRef & {
  id: string;
  status: string;
  theme: string;
  verdict: string;
  change?: DiffChange | null;
  previousSource?: string;
  expressive?: string;
  expressiveChanged?: boolean;
  before?: DiffFrameRef | null;
  after?: DiffFrameRef | null;
  beforeSize?: ReviewSize | null;
  afterSize?: ReviewSize | null;
  reasons?: string[];
  pixels?: { differentPixels: number };
};
type ReviewCounts = Record<'added' | 'removed' | 'moved' | 'changed', number>;
type Base = { rev: string; sha: string };
type Current = { kind: string; head: string | null };
type Failure = SourceFailure;
type ReviewData = {
  comparisons?: ReviewComparison[];
  project?: string;
  base?: Base;
  current?: Current;
  complete?: boolean;
  failures?: Failure[];
  verdict?: string | null;
};
type ReviewSections = Record<'added' | 'removed' | 'changed', ReviewFrame[]>;
type ReviewDocument = {
  label: string;
  counts: ReviewCounts;
  base?: Base;
  current?: Current;
  sections?: Partial<ReviewSections>;
  movePairs?: Move[];
  failures?: Failure[];
};
const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const escapeHtml = (value: string | number | null | undefined) =>
  String(value ?? '').replace(/[&<>"']/g, char => htmlEntities[char]);

const safeImageSrc = (value: unknown) =>
  typeof value === 'string' && value.startsWith('data:image/png;base64,') ? value : null;

const shortSha = (value: string) => (typeof value === 'string' && value.length > 12 ? value.slice(0, 12) : value);

function formatSize(size: ReviewSize | null) {
  if (!size) return null;
  return `${size.width}×${size.height} (${size.pixelWidth}×${size.pixelHeight}px)`;
}

function themeSummary(item: ReviewThemeRow) {
  const sizes = [formatSize(item.beforeSize), formatSize(item.afterSize)].filter(Boolean);
  const uniqueSizes = [...new Set(sizes)];
  const sizeLabel = uniqueSizes.join(' → ');
  const diffLabel =
    item.verdict === 'identical'
      ? 'identical'
      : item.verdict === 'structural'
        ? 'structural'
        : `${item.differentPixels.toLocaleString('en-US')} px changed`;
  return [sizeLabel, diffLabel].filter(Boolean).join(' · ');
}

export function buildReview(
  data: ReviewData,
  imagesById: ReadonlyMap<string, ReviewImages> = new Map(),
  { label }: { label?: string } = {},
) {
  const grouped = new Map<string, GroupedFrame>();
  const moves = new Map<string, Move>();
  for (const row of data.comparisons ?? []) {
    const key = JSON.stringify([row.source, row.frame]);
    if (row.status === 'moved') {
      if (!moves.has(key))
        moves.set(key, {
          before: row.before ?? { source: row.previousSource!, frame: row.frame },
          after: row.after ?? { source: row.source, frame: row.frame },
        });
      continue;
    }
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        source: row.source,
        frame: row.frame,
        status: row.status,
        change: row.change,
        previousSource: row.previousSource,
        expressive: row.expressive,
        expressiveChanged: row.expressiveChanged,
        rows: new Map(),
      };
      grouped.set(key, entry);
    }
    const rawImages = imagesById.get(row.id) ?? {};
    entry.rows.set(row.theme, {
      theme: row.theme,
      verdict: row.verdict,
      reasons: row.reasons ?? [],
      beforeSize: row.beforeSize ?? null,
      afterSize: row.afterSize ?? null,
      differentPixels: row.pixels?.differentPixels ?? 0,
      images: {
        before: safeImageSrc(rawImages.before),
        after: safeImageSrc(rawImages.after),
        difference: safeImageSrc(rawImages.difference),
      },
    });
  }

  const sections: ReviewSections = { added: [], removed: [], changed: [] };
  for (const entry of grouped.values()) {
    const orderedThemes = ['light', 'dark'].filter(theme => entry.rows.has(theme)).map(theme => entry.rows.get(theme)!);
    for (const [theme, value] of entry.rows) {
      if (!['light', 'dark'].includes(theme)) orderedThemes.push(value);
    }
    const marker = entry.expressive ? { expressive: entry.expressive } : {};
    if (entry.status === 'added') {
      sections.added.push({
        source: entry.source,
        frame: entry.frame,
        status: 'added',
        ...marker,
        themes: orderedThemes,
      });
    } else if (entry.status === 'removed') {
      sections.removed.push({ source: entry.source, frame: entry.frame, status: 'removed', themes: orderedThemes });
    } else if (
      entry.expressiveChanged ||
      entry.previousSource ||
      orderedThemes.some(item => item.verdict === 'changed')
    ) {
      sections.changed.push({
        source: entry.source,
        frame: entry.frame,
        status: 'changed',
        change: entry.change,
        ...marker,
        ...(entry.previousSource ? { previousSource: entry.previousSource } : {}),
        themes: orderedThemes,
      });
    }
  }

  const fallbackLabel = data.project ? data.project.split(/[\\/]/).filter(Boolean).at(-1) : 'Design review';
  const review = {
    label: label || fallbackLabel || 'Design review',
    base: data.base ?? { rev: 'HEAD', sha: '' },
    current: data.current ?? { kind: 'working_tree', head: null },
    complete: !!data.complete,
    failures: data.failures ?? [],
    verdict: data.verdict ?? null,
    counts: {
      added: sections.added.length,
      removed: sections.removed.length,
      moved: moves.size,
      changed: sections.changed.length,
    },
    movePairs: [...moves.values()],
    sections,
  };
  return { ...review, ...groupReview(review) };
}

function renderSide(
  side: string,
  label: string,
  src: string | null | undefined,
  absentLabel: string,
  alt: string,
  theme: string,
  source?: string | null,
) {
  const diffClass = side === 'difference' ? ' review-stage-diff' : '';
  const body = src
    ? `<div class="review-stage${diffClass}" data-stage-theme="${escapeHtml(theme)}"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy"></div>`
    : `<div class="review-absent">${escapeHtml(absentLabel)}</div>`;
  return `<figure class="review-pane" data-side="${escapeHtml(side)}"><figcaption>${escapeHtml(label)}${source ? ` · <code>${escapeHtml(source)}</code>` : ''}</figcaption>${body}</figure>`;
}

function renderFrameCard(
  item: ReviewFrame,
  { paired = false, label: statusLabel = item.status }: { paired?: boolean; label?: string } = {},
) {
  const label = `${item.source}#${item.frame}`;
  const sides: ImageSide[] =
    item.status === 'added'
      ? ['after']
      : paired && !item.themes.some(t => t.images?.difference)
        ? ['before', 'after']
        : ['before', 'after', 'difference'];
  const themeBlocks = item.themes
    .map(themeItem => {
      const theme = themeItem.theme;
      const summary = themeSummary(themeItem);
      const absentLabels = {
        before: 'Absent at base',
        after: 'Removed in working tree',
        difference: 'No difference image',
      };
      const panes = sides
        .map(side => {
          const source = side === 'before' ? item.previousSource : null;
          const alt = `${source ? `${source}#${item.frame}` : label} (${theme} ${side})`;
          return renderSide(
            side,
            side[0].toUpperCase() + side.slice(1),
            themeItem.images?.[side],
            absentLabels[side],
            alt,
            theme,
            source,
          );
        })
        .join('');
      return `<div class="review-theme" data-theme-row="${escapeHtml(theme)}" data-verdict="${escapeHtml(themeItem.verdict)}">
      <div class="review-theme-head">
        <span class="review-theme-name">${escapeHtml(theme)}</span>
        <span class="review-theme-meta">${escapeHtml(summary)}</span>
      </div>
      <div class="review-columns" style="--review-columns:${sides.length}">
        ${panes}
      </div>
    </div>`;
    })
    .join('');
  return `<article class="review-frame" data-source="${escapeHtml(item.source)}" data-frame="${escapeHtml(item.frame)}" data-status="${escapeHtml(item.status)}">
    <header class="review-frame-head">
      <h3><code>${escapeHtml(label)}</code></h3>
      <div class="review-frame-actions">
        <span class="review-status-pill" data-status="${escapeHtml(item.status)}">${escapeHtml(statusLabel)}</span>
      </div>
    </header>
    <div class="review-themes">${themeBlocks}</div>
  </article>`;
}

export function renderReviewFailures(failures: readonly Failure[] = []) {
  if (!failures.length) return '';
  return `<section class="review-failures" role="alert"><h2>Some sources could not be built</h2><ul>${failures
    .map(
      failure =>
        `<li><code>${escapeHtml(failure.source)}</code> (${escapeHtml(failure.side)}) — ${escapeHtml(failure.message)}</li>`,
    )
    .join('')}</ul></section>`;
}

function renderNames(entries: ReviewFrame[]) {
  return `<ul class="review-names">${entries.map(entry => `<li data-source="${escapeHtml(entry.source)}" data-frame="${escapeHtml(entry.frame)}" data-status="${escapeHtml(entry.status)}"><code>${escapeHtml(entry.source)}#${escapeHtml(entry.frame)}</code></li>`).join('')}</ul>`;
}

function renderReviewMoves(pairs: Move[]) {
  const groups = new Map<string, { from: string; to: string; count: number; renamed: Move[] }>();
  for (const { before, after } of pairs) {
    const key = JSON.stringify([before.source, after.source]);
    if (!groups.has(key)) groups.set(key, { from: before.source, to: after.source, count: 0, renamed: [] });
    const group = groups.get(key)!;
    group.count++;
    if (before.frame !== after.frame) group.renamed.push({ before, after });
  }
  const frameLabel = ({ source, frame }: DiffFrameRef) => `<code>${escapeHtml(`${source}#${frame}`)}</code>`;
  return `<ul class="review-names">${[...groups.values()]
    .map(
      ({ from, to, count, renamed }) =>
        `<li data-moved-count="${count}"><code>${escapeHtml(from)}</code> → <code>${escapeHtml(to)}</code> · ${count} ${count === 1 ? 'frame' : 'frames'}${
          renamed.length
            ? `<ul>${renamed.map(({ before, after }) => `<li>${frameLabel(before)} → ${frameLabel(after)}</li>`).join('')}</ul>`
            : ''
        }</li>`,
    )
    .join('')}</ul>`;
}

function sameFrame(left: DiffFrameRef, right: DiffFrameRef) {
  return left.source === right.source && left.frame === right.frame;
}

function renderGroup(group: ReviewGroup) {
  const outliers = group.outliers.filter(entry => !sameFrame(entry, group.representative));
  const others = group.frames.filter(entry => !sameFrame(entry, group.representative));
  const remaining = others.filter(entry => !outliers.some(outlier => sameFrame(entry, outlier)));
  const causes = group.causes.map(cause => `<code>${escapeHtml(cause)}</code>`).join(', ');
  return `<article class="review-group">
    <header class="review-group-head"><h3>${causes}</h3><span>${group.frames.length} ${group.frames.length === 1 ? 'frame' : 'frames'}</span></header>
    ${renderFrameCard(group.representative, { paired: true, label: 'Representative' })}
    ${outliers.map(entry => renderFrameCard(entry, { paired: true, label: 'Outlier' })).join('')}
    ${remaining.length ? `<details class="review-group-members"><summary>Show ${remaining.length} more inherited ${remaining.length === 1 ? 'frame' : 'frames'}</summary><div class="review-section-list">${remaining.map(entry => renderFrameCard(entry, { paired: true, label: 'Inherited' })).join('')}</div></details>` : ''}
  </article>`;
}

function renderReviewBody(review: ReviewDocument) {
  const grouped = { ...review, ...groupReview(review) };
  const { counts } = grouped;
  const count = (kind: keyof ReviewCounts, content: string) =>
    `<span class="review-count" data-kind="${kind}"${counts[kind] === 0 ? ' data-zero="true"' : ''}>${content}</span>`;
  const baseLabel = review.base?.sha
    ? `${review.base.rev} (${shortSha(review.base.sha)})`
    : (review.base?.rev ?? 'base');
  const headLabel = review.current?.head ? `working tree (${shortSha(review.current.head)})` : 'working tree';
  const direct = (review.sections?.changed ?? []).filter(entry => entry.change?.kind !== 'inherited');
  const section = <T>(kind: string, title: string, items: T[], render: (items: T[]) => string) => ({
    kind,
    title,
    length: items.length,
    render: () => render(items),
  });
  const sectionSpecs = [
    section('added', 'Added', review.sections?.added ?? [], items => items.map(item => renderFrameCard(item)).join('')),
    section('direct', 'Direct changes', direct, items => items.map(item => renderFrameCard(item)).join('')),
    section('inherited', 'Inherited changes', grouped.groups ?? [], items =>
      items.map(group => renderGroup(group)).join(''),
    ),
    section('removed', 'Removed', review.sections?.removed ?? [], renderNames),
    section('moved', 'Moved', review.movePairs ?? [], renderReviewMoves),
  ];
  const renderedSections = sectionSpecs
    .filter(({ length }) => length > 0)
    .map(
      ({ kind, title, length, render }) => `<section class="review-section" data-section="${kind}">
      <h2 class="review-section-title">${escapeHtml(title)} <span class="review-section-count">${kind === 'inherited' ? counts.inherited : length}</span></h2>
      <div class="review-section-list">${render()}</div>
    </section>`,
    )
    .join('');
  const empty = renderedSections
    ? ''
    : `<p class="review-empty" role="status">No added, removed, moved, or changed frames against <code>${escapeHtml(review.base?.rev ?? 'base')}</code>.</p>`;
  return `<header class="review-header">
    <div class="review-heading">
      <h1 id="review-title">${escapeHtml(review.label)}</h1>
      <code class="review-revisions">base ${escapeHtml(baseLabel)} → ${escapeHtml(headLabel)}</code>
    </div>
    <div class="review-counts" data-review-counts>
      ${count('added', `<strong>${counts.added}</strong> added`)}
      ${count('removed', `<strong>${counts.removed}</strong> removed`)}
      ${count('moved', `<strong>${counts.moved}</strong> moved`)}
      ${count('changed', `<strong>${counts.changed}</strong> changed (direct ${counts.direct}, inherited ${counts.inherited})`)}
    </div>
    <button type="button" class="review-theme-trigger" popovertarget="diff-theme-menu" aria-label="Theme: System" aria-expanded="false" aria-haspopup="menu" title="Theme: System" data-theme-trigger><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg></button>
    <div id="diff-theme-menu" class="review-theme-menu" popover role="menu" aria-label="Theme" data-theme-menu>
      <button type="button" role="menuitemradio" data-theme-choice="system" aria-checked="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg><span>System</span><span class="theme-check"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></span></button>
      <button type="button" role="menuitemradio" data-theme-choice="light" aria-checked="false"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg><span>Light</span><span class="theme-check"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></span></button>
      <button type="button" role="menuitemradio" data-theme-choice="dark" aria-checked="false"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg><span>Dark</span><span class="theme-check"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></span></button>
    </div>
  </header>
  <div class="review-scroll">${renderReviewFailures(review.failures)}${renderedSections}${empty}</div>`;
}

const REVIEW_STYLES = `
.review-failures { padding:16px; border:1px solid var(--border); border-radius:var(--radius-row); background:var(--surface-sunken); overflow-wrap:anywhere; }
.review-failures h2 { margin:0 0 8px; font-size:var(--text-section); }
.review-failures ul { margin:0; padding-left:20px; }
.review-failures li + li { margin-top:8px; }

.review-header { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px 16px; padding:16px 20px; border-bottom:1px solid var(--border); flex:none; }
.review-heading { display:flex; align-items:baseline; flex-wrap:wrap; gap:8px 12px; min-width:0; margin-right:auto; }
.review-heading h1 { font-size:var(--text-title); font-weight:650; line-height:20px; margin:0; }
.review-revisions { font:var(--text-meta)/1.4 var(--font-mono); color:var(--text-secondary); }
.review-counts { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.review-count { display:inline-flex; align-items:center; gap:5px; padding:4px 10px; border:1px solid transparent; border-radius:var(--radius-pill, 999px); background:var(--surface-sunken); font:var(--text-meta)/1.2 var(--font-ui); color:var(--text-secondary); }
.review-count[data-zero="true"] { opacity:.6; }
.review-count strong { font-family:var(--font-mono); font-weight:650; color:var(--text); }
.review-scroll { min-height:0; flex:1; overflow:auto; padding:20px; display:flex; flex-direction:column; gap:28px; }
.review-section { display:flex; flex-direction:column; gap:14px; }
.review-section-title { display:flex; align-items:center; gap:8px; font-size:var(--text-section); font-weight:650; color:var(--text); margin:0; }
.review-section-count { display:inline-flex; align-items:center; justify-content:center; min-width:22px; height:20px; padding:0 6px; border-radius:var(--radius-pill, 999px); background:var(--surface-sunken); font:600 var(--text-caption)/1 var(--font-mono); color:var(--text-secondary); }
.review-section-list { display:flex; flex-direction:column; gap:16px; }
.review-frame { border:1px solid var(--border); border-radius:var(--radius-menu); background:var(--surface-section); overflow:hidden; }
.review-frame-head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 16px; border-bottom:1px solid var(--border); background:var(--surface); }
.review-frame-head h3 { display:flex; align-items:baseline; flex-wrap:wrap; gap:6px; margin:0; min-width:0; font-size:var(--text-body); font-weight:600; color:var(--text); }
.review-frame-head code { font:var(--text-meta)/1.4 var(--font-mono); color:var(--text-secondary); overflow-wrap:anywhere; }
.review-frame-actions { display:flex; align-items:center; gap:8px; flex:none; }
.review-group { display:flex; flex-direction:column; gap:14px; padding:16px; border:1px solid var(--border); border-radius:var(--radius-menu); }
.review-group-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
.review-group-head h3 { margin:0; font:var(--text-meta)/1.5 var(--font-mono); overflow-wrap:anywhere; }
.review-group-head span { flex:none; color:var(--text-secondary); }
.review-names { margin:0; padding-left:20px; font:var(--text-meta)/1.6 var(--font-mono); overflow-wrap:anywhere; }
.review-group-members summary { cursor:pointer; color:var(--text-secondary); font-size:var(--text-meta); font-weight:550; }
.review-group-members summary:hover { color:var(--text); }
.review-group-members[open] summary { margin-bottom:14px; }
.review-dot { color:var(--text-tertiary); }
.review-status-pill { flex:none; padding:2px 8px; border-radius:var(--radius-pill, 999px); background:var(--surface-sunken); font-size:var(--text-caption); font-weight:600; text-transform:capitalize; color:var(--text-secondary); }
.review-themes { display:flex; flex-direction:column; gap:1px; background:var(--border); }
.review-theme { background:var(--surface); padding:14px 16px 16px; display:flex; flex-direction:column; gap:10px; }
.review-theme-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; }
.review-theme-name { font-size:var(--text-meta); font-weight:650; text-transform:capitalize; color:var(--text); }
.review-theme-meta { font:var(--text-caption)/1.4 var(--font-mono); color:var(--text-tertiary); }
.review-columns { display:grid; grid-template-columns:repeat(var(--review-columns, 3), minmax(0, 1fr)); gap:12px; align-items:start; }
@media (max-width:900px) { .review-columns { grid-template-columns:1fr; } }
.review-pane { margin:0; display:flex; flex-direction:column; gap:6px; min-width:0; }
.review-pane figcaption { font-size:var(--text-caption); font-weight:550; color:var(--text-secondary); }
.review-stage { --review-stage-bg:var(--review-canvas-light, #ecece9); --review-stage-border:var(--border); border:1px solid var(--review-stage-border); border-radius:var(--radius-row); padding:10px; display:flex; align-items:center; justify-content:center; min-height:96px; overflow:auto; background:var(--review-stage-bg); }
.review-stage[data-stage-theme="dark"] { --review-stage-bg:var(--review-canvas-dark, #121212); --review-stage-border:var(--review-border-dark, #2d2d2d); }
.review-stage-diff { --review-checker-a:var(--review-checker-light-a, #f1f1ee); --review-checker-b:var(--review-checker-light-b, #ffffff); background:repeating-conic-gradient(var(--review-checker-a) 0% 25%, var(--review-checker-b) 0% 50%) 50% / 14px 14px; }
.review-stage-diff[data-stage-theme="dark"] { --review-checker-a:var(--review-checker-dark-a, #1f1f1f); --review-checker-b:var(--review-checker-dark-b, #161616); }
.review-stage img { display:block; max-width:100%; height:auto; }
.review-absent { border:1px dashed var(--border); border-radius:var(--radius-row); min-height:96px; padding:12px; display:flex; align-items:center; justify-content:center; text-align:center; font-size:var(--text-meta); color:var(--text-tertiary); background:var(--surface-sunken); }
.review-empty { margin:12px 0; color:var(--text-secondary); font-size:var(--text-body); }
.review-empty code { font:var(--text-meta)/1.4 var(--font-mono); }
`.trim();

export function reviewDocumentHtml(review: ReviewDocument) {
  const title = `${review.label} · Design review`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <script>(()=>{try{const s=localStorage.getItem('adg-theme');const p=s==='light'||s==='dark'||s==='system'?s:'system';const r=p==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p;const d=document.documentElement;d.dataset.themePreference=p;d.dataset.theme=r;d.style.colorScheme=r;}catch{}})();</script>
  <style>
    :root {
      color-scheme: light;
      --font-ui: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", Inter, sans-serif;
      --font-mono: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
      --text-title: 15px;
      --text-section: 14px;
      --text-body: 13px;
      --text-meta: 12px;
      --text-caption: 11px;
      --radius-panel: 14px;
      --radius-menu: 12px;
      --radius-field: 9px;
      --radius-row: 8px;
      --radius-keycap: 6px;
      --radius-pill: 999px;
      --canvas: #ecece9;
      --surface: #ffffff;
      --surface-section: #f5f5f3;
      --surface-sunken: #f1f1ee;
      --border: #e2e2de;
      --text: #1c1c1a;
      --text-secondary: #5b5b57;
      --text-tertiary: #7c7c77;
      --accent: #1c1c1a;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --canvas: #121212;
      --surface: #1f1f1f;
      --surface-section: #191919;
      --surface-sunken: #2a2a2a;
      --border: #2d2d2d;
      --text: #efefed;
      --text-secondary: #a8a8a4;
      --text-tertiary: #85857f;
      --accent: #efefed;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font: var(--text-body)/1.35 var(--font-ui); color: var(--text); background: var(--canvas); }
    main#review-document { max-width: 1480px; margin: 16px auto; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-panel); overflow: hidden; }
    main#review-document .review-scroll { overflow: visible; }
    .review-theme-trigger { display:grid; place-items:center; width:30px; height:30px; padding:0; border:1px solid var(--border); border-radius:var(--radius-row); background:var(--surface); color:var(--text-secondary); cursor:pointer; flex:none; }
    .review-theme-trigger:hover, .review-theme-trigger[aria-expanded="true"] { background:var(--surface-sunken); color:var(--text); }
    .review-theme-menu { position:fixed; margin:0; padding:4px; width:148px; border:1px solid var(--border); border-radius:var(--radius-menu); background:var(--surface); color:var(--text); box-shadow:0 8px 24px rgb(0 0 0 / 18%); }
    .review-theme-menu button { display:flex; align-items:center; gap:8px; width:100%; height:30px; padding:0 8px; border:0; border-radius:var(--radius-row); background:none; color:var(--text); cursor:pointer; font:inherit; text-align:left; }
    .review-theme-menu button:hover { background:var(--surface-sunken); }
    .review-theme-menu button svg { flex:none; color:var(--text-secondary); }
    .review-theme-menu button .theme-check { margin-left:auto; display:inline-flex; opacity:0; }
    .review-theme-menu button .theme-check svg { color:var(--accent); }
    .review-theme-menu button[aria-checked="true"] .theme-check { opacity:1; }
  </style>
  <style>${REVIEW_STYLES}</style>
</head>
<body>
  <main id="review-document" aria-labelledby="review-title">
    ${renderReviewBody(review)}
  </main>
  <script>(()=>{const media=matchMedia('(prefers-color-scheme: dark)');const labels={system:'System',light:'Light',dark:'Dark'};const trigger=document.querySelector('[data-theme-trigger]');const menu=document.querySelector('[data-theme-menu]');const read=()=>{try{const s=localStorage.getItem('adg-theme');return s==='light'||s==='dark'||s==='system'?s:'system';}catch{return 'system';}};let pref=read();const apply=next=>{pref=next==='light'||next==='dark'||next==='system'?next:'system';const resolved=pref==='system'?(media.matches?'dark':'light'):pref;const d=document.documentElement;d.dataset.themePreference=pref;d.dataset.theme=resolved;d.style.colorScheme=resolved;const text='Theme: '+labels[pref];if(trigger){trigger.setAttribute('aria-label',text);trigger.title=text;}for(const btn of document.querySelectorAll('[data-theme-choice]')){const active=btn.dataset.themeChoice===pref;btn.setAttribute('aria-checked',String(active));if(active&&trigger){const svg=btn.querySelector('svg');if(svg)trigger.replaceChildren(svg.cloneNode(true));}}};apply(pref);media.addEventListener('change',()=>{if(pref==='system')apply('system');});window.addEventListener('storage',e=>{if(e.key==='adg-theme')apply(read());});if(menu&&trigger){const items=[...menu.querySelectorAll('[data-theme-choice]')];const place=()=>{const r=trigger.getBoundingClientRect();menu.style.top=Math.round(r.bottom+6)+'px';menu.style.left=Math.max(8,Math.round(r.right-menu.offsetWidth))+'px';};menu.addEventListener('toggle',e=>{trigger.setAttribute('aria-expanded',String(e.newState==='open'));if(e.newState==='open')place();});window.addEventListener('resize',()=>{if(menu.matches(':popover-open'))place();});menu.addEventListener('click',e=>{const b=e.target.closest('[data-theme-choice]');if(!b)return;try{localStorage.setItem('adg-theme',b.dataset.themeChoice);}catch{}apply(b.dataset.themeChoice);menu.hidePopover();trigger.focus({preventScroll:true});});menu.addEventListener('keydown',e=>{const i=items.indexOf(document.activeElement);const n=e.key==='ArrowDown'?items[i<0?0:(i+1)%items.length]:e.key==='ArrowUp'?items[i<=0?items.length-1:i-1]:e.key==='Home'?items[0]:e.key==='End'?items.at(-1):null;if(!n)return;e.preventDefault();n.focus();});}})();</script>
</body>
</html>
`;
}
