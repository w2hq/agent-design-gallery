import type { AttributeTable, Specimen, StyleSpec, compileSpecimens } from './review-specimens.ts';
import type { ReviewFailure } from './review-selection.ts';
import type { ReviewControls, ZoomView } from './review-controls.ts';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { restoreSpecimenAttributes } from './review-specimens.ts';
import { renderCaptureExemptions } from './capture-exemptions.ts';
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

export interface ReviewReference {
  source: string;
  frame: string;
}
export interface ReviewOrigin {
  layer: string;
  chapter?: string;
  title: string;
  frame: string;
  href: string | null;
}
export interface ReviewChange {
  kind: string;
  causes?: readonly string[];
}
export interface ReviewCounts {
  added?: number;
  removed?: number;
  moved?: number;
  changed?: number;
  direct?: number;
  inherited?: number;
  selected?: number;
}
export interface ReviewCommit {
  sha: string;
  parent?: string | null;
  author?: string;
  date?: string;
  subject?: string;
}
export interface ReviewGroup<Frame extends ReviewReference = ReviewReference> {
  causes: string[];
  frames: Frame[];
  representative: Frame;
  outliers: Frame[];
  medianArea?: number;
}
interface NamedFrame extends ReviewReference {
  status: string;
  origin: ReviewOrigin;
  change?: ReviewChange | null;
}
export interface ReviewCard extends NamedFrame {
  index: number;
  before: Specimen | null;
  after: Specimen | null;
  difference?: string | null;
  differentPixels?: number | null;
  previousOrigin?: ReviewOrigin | string | null;
  group?: string | null;
  variant?: string | null;
  expressive?: string | null;
  proposed?: string | null;
  exemptReason?: string | null;
  kind?: string | null;
  note?: string | null;
  commit?: ReviewCommit;
}
interface ReviewSections {
  counts: ReviewCounts;
  cards: ReviewCard[];
  groups?: ReviewGroup[];
  removed?: { origin: ReviewOrigin }[];
  moved?: { before: ReviewOrigin; after: ReviewOrigin }[];
  unpreviewed?: NamedFrame[];
}
export interface ReviewCommitGroup extends ReviewSections {
  commit: ReviewCommit;
  changed: boolean;
  failures: ReviewFailure[];
  groupOffset?: number;
}
export interface ReviewReport extends ReviewSections {
  title: string;
  theme: string;
  themePreference?: string;
  base?: string | null;
  head?: string | null;
  currentKind?: string;
  selection?: { label: string };
  failures: ReviewFailure[];
  omitted?: number;
  captureExemptions?: Parameters<typeof renderCaptureExemptions>[0];
}
export type ReviewAssets = Omit<ReturnType<ReturnType<typeof compileSpecimens>['assets']>, 'attributes'> & {
  attributes?: AttributeTable[];
};
type DocumentReport = ReviewReport & { commits?: ReviewCommitGroup[] };
type ThemePreference = 'system' | 'light' | 'dark';
type PreviewSide = 'before' | 'after' | 'difference';
type PreviewMetadataByIndex = Readonly<Record<string | number, PreviewMetadata>>;
type PreviewMetadata = { before: Specimen | null; after: Specimen | null; difference: boolean };
type FrameViews = { hasSets: boolean; hasCollapsedSets: boolean };

const label = ({ source, frame }: ReviewReference) =>
  `${source.replace(/^design\//, '').replace(/\.tsx$/, '')}#${frame}`;
const key = ({ source, frame }: ReviewReference) => JSON.stringify([source, frame]);
const short = (revision?: string | null) => revision?.slice(0, 10) ?? '—';
const countLabel = (count: number) => `${count} ${count === 1 ? 'frame' : 'frames'}`;
const formatCommitDate = (value?: string) => (value ? value.slice(0, 16).replace('T', ' ') : '');
const commitSummary = (counts: ReviewCounts, failures = 0) =>
  [
    counts.added && `${counts.added} added`,
    counts.direct && `${counts.direct} direct`,
    counts.inherited && `${counts.inherited} inherited`,
    counts.removed && `${counts.removed} removed`,
    counts.moved && `${counts.moved} moved`,
    failures && `${failures} ${failures === 1 ? 'failure' : 'failures'}`,
  ]
    .filter(Boolean)
    .join(' · ') || 'No design changes';
const themeMeta = {
  system: { icon: icons.monitor, label: 'System' },
  light: { icon: icons.sun, label: 'Light' },
  dark: { icon: icons.moon, label: 'Dark' },
};

function originHtml(origin: ReviewOrigin) {
  const parts = [origin.layer, origin.chapter, origin.title].filter(Boolean);
  const breadcrumbs = parts
    .map(part => `<span>${escape(part)}</span>`)
    .join('<span class="crumb-separator" aria-hidden="true">/</span>');
  const content = `<strong>${escape(origin.frame)}${origin.href ? icons.external : ''}</strong><span class="breadcrumbs">${breadcrumbs}</span>`;
  const title = escape([origin.frame, ...parts].join(' · '));
  return origin.href
    ? `<a class="origin" href="${escape(origin.href)}" target="_blank" rel="noopener" title="${title} · Open in ADG">${content}</a>`
    : `<span class="origin" title="${title}">${content}</span>`;
}

function changeSectionsHtml({
  counts,
  cards,
  groups,
  removed,
  moved,
  unpreviewed = [],
  theme,
  frameViews,
  prefix = '',
  groupOffset = 0,
  headingLevel = 2,
}: ReviewSections & {
  theme: string;
  frameViews: FrameViews;
  prefix?: string;
  groupOffset?: number;
  headingLevel?: number;
}) {
  const byKey = new Map(cards.map(card => [key(card), card]));
  const added = cards.filter(card => card.status === 'added');
  const direct = cards.filter(card => card.status === 'changed' && card.change?.kind !== 'inherited');
  const sectionHeading = `h${headingLevel}`;
  const itemHeading = `h${headingLevel + 1}`;
  const sectionId = (id: string) => (prefix ? `${prefix}-${id}` : id);
  const headingId = (id: string) => (prefix ? `${prefix}-heading-${id}` : `heading-${id}`);
  const unpreviewedNames = (kind: (frame: NamedFrame) => boolean) => {
    const names = unpreviewed.filter(kind).map(frame => originHtml(frame.origin));
    return names.length ? `<p class="unpreviewed-label">Not previewed</p>${namesHtml(names)}` : '';
  };
  const sections = [
    {
      id: 'added',
      title: 'Added',
      count: counts.added,
      html: () =>
        variantSetsHtml(added, theme, itemHeading, frameViews, true) +
        unpreviewedNames(frame => frame.status === 'added'),
    },
    {
      id: 'direct',
      title: 'Direct changes',
      count: counts.direct,
      html: () =>
        variantSetsHtml(direct, theme, itemHeading, frameViews, false) +
        unpreviewedNames(frame => frame.status === 'changed' && frame.change?.kind !== 'inherited'),
    },
    {
      id: 'inherited',
      title: 'Inherited changes',
      count: counts.inherited,
      html: () =>
        groups!
          .map((group, index: number) => inheritedHtml(group, groupOffset + index, byKey, theme, itemHeading))
          .join(''),
    },
    {
      id: 'removed',
      title: 'Removed',
      count: counts.removed,
      html: () => namesHtml(removed!.map(frame => originHtml(frame.origin))),
    },
    {
      id: 'moved',
      title: 'Moved',
      count: counts.moved,
      html: () =>
        namesHtml(
          moved!.map(
            ({ before, after }) => `${originHtml(before)}<span aria-hidden="true">→</span>${originHtml(after)}`,
          ),
        ),
    },
  ].filter(section => section.count! > 0);
  return sections
    .map(
      ({
        id,
        title,
        count,
        html,
      }) => `<section id="${escape(sectionId(id))}" data-section="${id}" aria-labelledby="${escape(headingId(id))}">
        <header class="section-head"><${sectionHeading} id="${escape(headingId(id))}">${title}</${sectionHeading}><span>${countLabel(count!)}</span></header>
        <div class="section-body">${html()}</div>
      </section>`,
    )
    .join('');
}

function commitGroupHtml(item: ReviewCommitGroup, theme: string, frameViews: FrameViews) {
  const { commit, counts, cards, groups, removed, moved, unpreviewed, failures, groupOffset = 0 } = item;
  const shortSha = short(commit.sha);
  const anchor = `commit-${shortSha}`;
  const dateText = formatCommitDate(commit.date);
  const body = changeSectionsHtml({
    counts,
    cards,
    groups,
    removed,
    moved,
    unpreviewed,
    theme,
    frameViews,
    prefix: anchor,
    groupOffset,
    headingLevel: 3,
  });
  return `<section class="commit-group" id="${escape(anchor)}" data-commit="${escape(commit.sha)}" aria-labelledby="${escape(anchor)}-heading">
      <header class="commit-head">
        <div class="commit-title-row">
          <code class="commit-sha" title="${escape(commit.sha)}">${escape(shortSha)}</code>
          <h2 id="${escape(anchor)}-heading">${escape(commit.subject || shortSha)}</h2>
          <span class="commit-counts">${escape(commitSummary(counts, failures.length))}</span>
        </div>
        <div class="commit-meta">
          ${commit.author ? `<span>${escape(commit.author)}</span>` : ''}
          ${dateText ? `<span>${escape(dateText)}</span>` : ''}
          <span class="commit-range"><code title="Parent ${escape(commit.parent)}">${escape(short(commit.parent))}</code><span aria-hidden="true">→</span><code title="Commit ${escape(commit.sha)}">${escape(shortSha)}</code></span>
        </div>
      </header>
      ${
        failures.length
          ? `<section class="failures" role="alert"><h3>Some sources could not be built</h3><ul>${failures
              .map(
                failure =>
                  `<li><code>${escape(failure.source)}</code> (${escape(failure.side)}) · ${escape(failure.message)}</li>`,
              )
              .join('')}</ul></section>`
          : ''
      }
      ${body ? `<div class="commit-sections">${body}</div>` : ''}
    </section>`;
}

function mastheadRevisions(report: DocumentReport, activeCommits: ReviewCommitGroup[]) {
  const { base, head, currentKind, commits, selection, counts } = report;
  if (selection) {
    return `<span class="selection-summary">${escape(selection.label)}</span><span class="revision-arrow" aria-hidden="true">·</span><span>${escape(countLabel(counts.selected ?? 0))}</span>`;
  }
  if (commits) {
    if (commits.length === 1) {
      const { parent, sha } = commits[0].commit;
      return `<code title="Parent ${escape(parent)}">${short(parent)}</code><span class="revision-arrow" aria-hidden="true">→</span>
        <code title="Commit ${escape(sha)}">${short(sha)}</code>`;
    }
    const labelText =
      activeCommits.length === commits.length
        ? `${commits.length} commits`
        : `${activeCommits.length} of ${commits.length} commits changed`;
    const tooltip = commits.map(({ commit }) => `${short(commit.sha)} ${commit.subject}`).join('\n');
    return `<span class="commit-count" title="${escape(tooltip)}">${escape(labelText)}</span>`;
  }
  const headLabel = currentKind === 'revision' ? 'Head' : 'Working tree';
  return `<code title="Base ${escape(base)}">${short(base)}</code><span class="revision-arrow" aria-hidden="true">→</span>
        <code title="${headLabel} ${escape(head)}">${short(head)}</code>`;
}

export function reviewDocument(
  report: DocumentReport,
  { properties, styleChunks, styles, templates, attributes = [] }: ReviewAssets,
) {
  const {
    title,
    theme,
    cards,
    counts,
    groups,
    removed,
    moved,
    failures,
    unpreviewed = [],
    commits,
    selection,
  } = report;
  const cssText = (value: string) => value.replace(/<\/style/gi, '<\\/style');
  const safeJson = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
  const stylesPayload = `{\n"chunks":[\n${styleChunks.map(chunk => safeJson(chunk)).join(',\n')}\n],\n"specs":${safeJson(styles)}\n}`;
  const activeCommits = commits ? commits.filter(item => item.changed || item.failures.length) : [];
  const unchangedCommits = commits ? commits.filter(item => !item.changed && !item.failures.length) : [];
  const frameViews: FrameViews = { hasSets: false, hasCollapsedSets: false };
  const selectionMarkup = selection
    ? counts.selected
      ? `<section id="selected" data-section="selected" aria-labelledby="heading-selected">
        <header class="section-head"><h2 id="heading-selected">${escape(selection.label)}</h2><span>${countLabel(counts.selected)}</span></header>
        <div class="section-body">${variantSetsHtml(cards, theme, 'h3', frameViews, true)}${unpreviewed.length ? `<p class="unpreviewed-label">Not previewed</p>${namesHtml(unpreviewed.map(frame => originHtml(frame.origin)))}` : ''}</div>
      </section>`
      : '<p>No matching frames.</p>'
    : '';
  const sectionsMarkup =
    commits || selection
      ? ''
      : changeSectionsHtml({ counts, cards, groups, removed, moved, unpreviewed, theme, frameViews });
  const previewedKeys = new Set(cards.map(key));
  const bottomExemptions = selection
    ? (report.captureExemptions ?? []).filter(entry => !previewedKeys.has(key(entry)))
    : report.captureExemptions;
  const commitIndexMarkup =
    activeCommits.length > 1
      ? `<nav class="commit-index" aria-label="Reviewed commits"><ul>${activeCommits
          .map(item => {
            const shortSha = short(item.commit.sha);
            return `<li><a href="#commit-${escape(shortSha)}"><code>${escape(shortSha)}</code><span class="commit-index-subject">${escape(item.commit.subject || shortSha)}</span><span class="commit-index-meta">${escape([item.commit.author, commitSummary(item.counts, item.failures.length)].filter(Boolean).join(' · '))}</span></a></li>`;
          })
          .join('')}</ul></nav>`
      : '';
  const commitsMarkup = commits
    ? `${commitIndexMarkup}${activeCommits.map(item => commitGroupHtml(item, theme, frameViews)).join('')}${activeCommits.length ? '' : `<p>No changed frames across ${commits.length} ${commits.length === 1 ? 'commit' : 'commits'}.</p>`}${
        unchangedCommits.length
          ? `<section class="unchanged-commits" id="unchanged-commits" aria-labelledby="heading-unchanged-commits">
        <header class="section-head"><h2 id="heading-unchanged-commits">Unchanged commits</h2><span>${unchangedCommits.length} ${unchangedCommits.length === 1 ? 'commit' : 'commits'}</span></header>
        <ul class="names">${unchangedCommits
          .map(({ commit }) => {
            const dateText = formatCommitDate(commit.date);
            return `<li><code>${escape(short(commit.sha))}</code><strong>${escape(commit.subject || short(commit.sha))}</strong><span class="commit-author">${escape([commit.author, dateText].filter(Boolean).join(' · '))}</span></li>`;
          })
          .join('')}</ul>
      </section>`
          : ''
      }`
    : '';
  const initialView = frameViews.hasCollapsedSets ? 'grouped' : 'all';
  const script = reviewScript(mountPreviews, restoreSpecimenAttributes);
  const hash = createHash('sha256').update(script).digest('base64');
  const framed = cards.some(card => card.before?.framed || card.after?.framed);
  const framesPolicy = framed ? 'frame-src about:; ' : '';
  const metadata = safeJson({
    cards: cards.map(({ before, after, difference }) => ({ before, after, difference: Boolean(difference) })),
    attributes,
  });
  const initialPreference = ['system', 'light', 'dark'].includes(report.themePreference!)
    ? report.themePreference!
    : theme;
  const initialMeta = themeMeta[initialPreference as ThemePreference];
  return `<!doctype html>
<html lang="en" data-theme="${theme}" data-theme-preference="${initialPreference}" data-initial-theme="${theme}" data-frame-view="${initialView}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; font-src data:; ${framesPolicy}base-uri 'none'; form-action 'none'">
  <title>${escape(title)} · Design review</title>
  <style id="review-properties">${cssText(properties.join('\n'))}</style>
  <style>${controlStyles}${cardActionStyles}${documentStyles}</style>
</head>
<body>
  <header id="top" class="masthead">
    <div class="shell masthead-inner">
      <h1 title="${escape(title)} · Design review">${escape(title)} <span>Review</span></h1>
      <div class="revisions" aria-label="Compared revisions">
        ${mastheadRevisions(report, activeCommits)}
      </div>
      <div class="masthead-actions">
      <div class="view-choices" role="group" aria-label="Frame view" data-frame-views ${frameViews.hasSets ? '' : 'hidden'}>
        <button type="button" class="review-choice" data-frame-view="grouped" aria-pressed="${initialView === 'grouped'}">Grouped</button>
        <button type="button" class="review-choice" data-frame-view="all" aria-pressed="${initialView === 'all'}">All frames</button>
      </div>
      <div class="theme-toggle" data-theme-toggle>
        <button type="button" class="theme-trigger" popovertarget="review-theme-menu" aria-label="Theme: ${initialMeta.label}" aria-expanded="false" aria-haspopup="menu" title="Theme: ${initialMeta.label}" data-theme-trigger>${initialMeta.icon}</button>
        <div id="review-theme-menu" class="theme-menu" popover role="menu" aria-label="Preview theme" data-theme-menu>
          <button type="button" role="menuitemradio" data-theme-choice="system" aria-checked="${initialPreference === 'system'}">${icons.monitor}<span>System</span><span class="theme-check">${icons.check}</span></button>
          <button type="button" role="menuitemradio" data-theme-choice="light" aria-checked="${initialPreference === 'light'}">${icons.sun}<span>Light</span><span class="theme-check">${icons.check}</span></button>
          <button type="button" role="menuitemradio" data-theme-choice="dark" aria-checked="${initialPreference === 'dark'}">${icons.moon}<span>Dark</span><span class="theme-check">${icons.check}</span></button>
        </div>
      </div>
      </div>
    </div>
  </header>
  <div class="shell layout">
    <main>
      ${
        !commits && failures.length
          ? `<section class="failures" role="alert"><h2>Some sources could not be built</h2><ul>${failures
              .map(
                failure =>
                  `<li><code>${escape(failure.source)}</code> (${escape(failure.side)}) · ${escape(failure.message)}</li>`,
              )
              .join('')}</ul></section>`
          : ''
      }
      ${unpreviewed.length ? `<p class="preview-limit" role="status">Showing ${cards.length} of ${cards.length + unpreviewed.length} frame previews. The rest are listed by name; rerun with <code>--max-frames=0</code> to preview every frame.</p>` : ''}
      ${selection ? `${selectionMarkup}${renderCaptureExemptions(bottomExemptions)}` : commits ? `${commitsMarkup}${renderCaptureExemptions(report.captureExemptions)}` : `${sectionsMarkup}${sectionsMarkup ? '' : '<p>No changed frames.</p>'}${renderCaptureExemptions(report.captureExemptions)}`}
    </main>
  </div>
  ${zoomDialog(theme)}
  ${exportStatus}
  <script id="review-data" type="application/json">${metadata}</script>
  <script id="review-styles" type="application/json">${stylesPayload}</script>
  ${templates.join('\n')}
  ${cards
    .filter(card => card.difference)
    .map(
      card =>
        `<template id="difference-${card.index}"><img src="${escape(card.difference)}" alt="Changed pixels in ${escape(label(card))}"></template>`,
    )
    .join('\n')}
  <script>${script}</script>
</body>
</html>`;
}

function namesHtml(items: string[]) {
  return `<ul class="names">${items.map(item => `<li>${item}</li>`).join('')}</ul>`;
}

function variantLabels(cards: ReviewCard[]) {
  const full = cards.map(card => card.variant ?? (card.origin.frame.trim() || card.frame));
  const names = cards.map(card => (card.origin.frame.trim() || card.frame).split(/\s+/));
  let prefix = 0;
  while (
    names.every(parts => prefix < parts.length - 1 && parts[prefix].toLowerCase() === names[0][prefix].toLowerCase())
  )
    prefix++;
  const trimmed = names.map((parts, index) => {
    const name = parts.slice(prefix).join(' ');
    return cards[index].variant ?? name.charAt(0).toUpperCase() + name.slice(1);
  });
  return new Set(trimmed.map((name: string) => name.toLowerCase())).size === cards.length ? trimmed : full;
}

const highValueLayerOrder: Record<string, number> = { surfaces: 1, modules: 2, studies: 3 };

function classifyCard(card: ReviewCard) {
  const source = posix.normalize(card.source.replaceAll('\\', '/')).replace(/^design\//, '');
  const [layer] = source.split('/');
  const width = Math.max(card.before?.width ?? 0, card.after?.width ?? 0);
  const height = Math.max(card.before?.height ?? 0, card.after?.height ?? 0);
  const area = width * height;
  const maxSide = Math.max(width, height);
  const specimen = card.kind === 'host' || card.kind === 'specimen';
  const highValue =
    Boolean(card.expressive) ||
    layer === 'studies' ||
    (layer === 'surfaces' && !specimen) ||
    (layer === 'modules' && (area > 200_000 || maxSide >= 700)) ||
    (layer === 'components' && area >= 350_000);
  return {
    card,
    source,
    layer,
    width,
    height,
    area,
    highValue,
    autoGroup: !highValue && (layer === 'components' || specimen),
  };
}

function variantSetsHtml(
  cards: ReviewCard[],
  theme: string,
  headingTag: string,
  frameViews: FrameViews,
  singlePane: boolean,
) {
  const frames = cards.map(classifyCard);
  const hasHighValue = frames.some(frame => frame.highValue);
  const lowDensityGroups = new Set(frames.filter(frame => !frame.highValue).map(frame => frame.card.group));
  const sets = new Map<string, typeof frames>();
  for (const frame of frames) {
    const { card, source, highValue, autoGroup } = frame;
    const id = card.group
      ? highValue && lowDensityGroups.has(card.group)
        ? `card:${card.index}`
        : `group:${card.group}`
      : autoGroup
        ? `source:${source}`
        : `card:${card.index}`;
    const members = sets.get(id);
    if (members) members.push(frame);
    else sets.set(id, [frame]);
  }
  return [...sets.values()]
    .map(members => {
      const [first] = members;
      if (members.length === 1) {
        const priority = first.highValue ? (first.card.expressive ? 0 : (highValueLayerOrder[first.layer] ?? 4)) : 6;
        return { priority, html: cardHtml(first.card, null, theme, headingTag) };
      }
      const expanded = first.highValue || members.length < 4 || cards.length <= 6 || !hasHighValue;
      frameViews.hasSets = true;
      frameViews.hasCollapsedSets ||= !expanded;
      const areas = members.map(member => member.area).sort((a, b) => a - b);
      const middle = Math.floor(areas.length / 2);
      const medianArea = (areas[middle] + areas[Math.floor((areas.length - 1) / 2)]) / 2;
      const compact =
        singlePane && !first.highValue && medianArea <= 100_000 && members.every(member => member.height <= 360);
      return {
        priority: first.highValue ? 5 : expanded ? 7 : 8,
        html: variantSetHtml(members, { expanded, compact, theme, headingTag }),
      };
    })
    .sort((a, b) => a.priority - b.priority)
    .map(item => item.html)
    .join('');
}

function variantSetHtml(
  members: ReturnType<typeof classifyCard>[],
  { expanded, compact, theme, headingTag }: { expanded: boolean; compact: boolean; theme: string; headingTag: string },
) {
  const [first] = members;
  const title = first.card.group || first.card.origin.title;
  const labels = variantLabels(members.map(member => member.card));
  const pills = members
    .map(({ card }, index) => {
      const status = card.proposed
        ? 'Proposed'
        : card.expressive
          ? 'Signature moment'
          : { added: 'Added', changed: 'Changed', selected: 'Selected' }[
              card.status as 'added' | 'changed' | 'selected'
            ];
      return `<button type="button" data-variant-target="${card.index}" aria-controls="review-${card.index}" aria-pressed="false" tabindex="${index === 0 ? 0 : -1}" title="${escape(card.origin.frame)} · ${status}">
        <span class="variant-status" data-variant-status="${status.toLowerCase()}" aria-label="${status}"></span>${escape(labels[index])}</button>`;
    })
    .join('');
  const id = `variants-${first.card.index}`;
  return `<div class="variant-set" data-variant-set data-active="${first.card.index}" data-expanded="${expanded}" data-peek="false"${compact ? ' data-compact-grid="true"' : ''}>
      <div class="variant-bar">
        <div class="variant-head">
          <div class="variant-heading"><strong>${escape(title)}</strong><span>${members.length} variants</span></div>
          <button type="button" class="review-choice" data-expand-variants aria-expanded="${expanded}" aria-controls="${id}">${expanded ? 'Collapse' : 'Expand'}</button>
        </div>
        <div class="variant-pills" role="toolbar" aria-label="${escape(title)} variants"${expanded ? ' hidden' : ''}>${pills}</div>
      </div>
      <div class="variant-grid" id="${id}"${expanded ? '' : ' hidden'}>${members.map(({ card, width }) => cardHtml(card, null, theme, headingTag, !expanded, compact && width >= 560)).join('')}</div>
    </div>`;
}

function cardHtml(
  card: ReviewCard,
  role: string | null,
  theme: string,
  headingTag = 'h3',
  hidden = false,
  wide = false,
) {
  const id = `review-${card.index}`;
  const single = card.status === 'added' || card.status === 'selected';
  const panes: PreviewSide[] = single
    ? ['after']
    : ['before', 'after', ...(card.difference ? (['difference'] as const) : [])];
  const enlargeLabel = escape(`Enlarge ${card.origin.frame}`);
  const noteParts = [
    card.exemptReason ? `<p><strong class="note-tag">Capture exemption</strong> ${escape(card.exemptReason)}</p>` : '',
    card.note ? `<p>${escape(card.note)}</p>` : '',
  ].filter(Boolean);
  return `<article class="frame-card" id="${id}" data-card="${card.index}" data-status="${card.status}"
    data-source="${escape(card.source)}" data-frame="${escape(card.frame)}" ${role ? `data-role="${role.toLowerCase()}"` : ''} aria-labelledby="${id}-title" ${hidden ? 'hidden' : ''} ${wide ? 'data-wide="true"' : ''}>
    <header class="card-head">
      <${headingTag} id="${id}-title">${originHtml(card.origin)}</${headingTag}>
      <div class="card-meta">${role ? `<span class="role-label">${role}</span>` : ''}
        ${card.kind === 'specimen' ? '<span class="role-label">Specimen</span>' : card.kind === 'host' ? '<span class="role-label">Host</span>' : ''}
        ${card.proposed ? `<span class="role-label">Proposed · ${escape(card.proposed)}</span>` : ''}
        ${card.exemptReason ? '<span class="role-label role-exempt">Exempt</span>' : ''}
        ${card.expressive ? `<span class="role-label">Signature moment · ${escape(card.expressive)}</span>` : ''}
      </div>
      <div class="card-actions">
        ${themeButton(theme)}${pngButtons()}
        <button type="button" class="enlarge" data-enlarge="${single ? 'after' : 'compare'}" aria-label="${enlargeLabel}" title="${enlargeLabel}">${icons.expand}</button>
      </div>
    </header>
    <div class="panes" style="--panes:${panes.length}">
      ${panes
        .map(
          side =>
            `<figure data-side="${side}">${
              single
                ? ''
                : `<figcaption>
        <span>${side[0].toUpperCase() + side.slice(1)}</span>
        ${side === 'before' && card.previousOrigin ? `<small>${escape((card.previousOrigin as ReviewOrigin).title)} · ${escape((card.previousOrigin as ReviewOrigin).frame)}</small>` : ''}
        ${side === 'difference' ? `<span class="diff-meta">${card.differentPixels ? `<small>${card.differentPixels.toLocaleString('en-US')} px changed</small>` : ''}<small class="diff-theme-note" data-diff-theme-note hidden>${theme === 'dark' ? 'Dark' : 'Light'} diff</small></span>` : ''}
      </figcaption>`
            }<div class="stage">${card[side] ? `<button type="button" class="pane-trigger" data-enlarge="${side}" aria-label="Enlarge ${side} · ${escape(card.origin.frame)}" title="Enlarge ${side}">${single ? '' : icons.expand}</button>${single ? '' : `<div class="pane-actions">${pngButtons()}</div>`}` : '<span class="absent">Absent at base</span>'}</div></figure>`,
        )
        .join('')}
    </div>
    ${noteParts.length ? `<div class="card-note">${noteParts.join('')}</div>` : ''}
  </article>`;
}

function inheritedHtml(
  group: ReviewGroup,
  index: number,
  byKey: ReadonlyMap<string, ReviewCard>,
  theme: string,
  headingTag = 'h3',
) {
  const representative = byKey.get(key(group.representative));
  const cards = group.frames.map(frame => byKey.get(key(frame))).filter((card): card is ReviewCard => Boolean(card));
  const omitted = group.frames.length - cards.length;
  const causes = group.causes.length
    ? `<span class="cause-list" data-causes>${group.causes.map(cause => `<code>${escape(cause)}</code>`).join('')}</span><button type="button" class="cause-more" data-causes-more hidden aria-expanded="false"></button>`
    : 'Shared dependencies';
  return `<section class="inherited-group" data-group="${index}" aria-labelledby="group-${index}">
    <header class="group-head"><${headingTag} id="group-${index}">${causes}</${headingTag}><span>${countLabel(group.frames.length)}${omitted ? ` · ${omitted} omitted` : ''}</span></header>
    ${cards.length ? `<div class="group-body">${cards.map(card => cardHtml(card, card === representative ? 'Representative' : null, theme, headingTag)).join('')}</div>` : ''}
  </section>`;
}

function mountPreviews(controls: ReviewControls, restore: typeof restoreSpecimenAttributes) {
  const { cards: data, attributes } = JSON.parse(document.getElementById('review-data')!.textContent!) as {
    cards: PreviewMetadataByIndex;
    attributes: AttributeTable[];
  };
  const { chunks: styleChunks, specs: styleSpecs } = JSON.parse(
    document.getElementById('review-styles')!.textContent!,
  ) as { chunks: string[]; specs: StyleSpec[] };
  const cards = [...document.querySelectorAll<HTMLElement>('[data-card]')];
  const cssCache = new Map<number, string>();
  const sheetCache = new Map<string, CSSStyleSheet>();
  const frameReady = new WeakMap<Element, Promise<void>>();
  const pending = new Set<HTMLElement>();
  const { zoom, openZoom, replaceZoom, updateThemeButton, opposite, embeddedPng, exportPng } = controls;
  const properties = document.getElementById('review-properties')!.textContent!;
  const sets = [...document.querySelectorAll<HTMLElement>('[data-variant-set]')];
  const byIndex = new Map(cards.map(card => [card.dataset.card, card]));
  const effectiveTheme = (card: HTMLElement) => card.dataset.cardTheme || activeTheme;
  let zoomCard: HTMLElement | undefined;
  const initialTheme = document.documentElement.dataset.initialTheme || document.documentElement.dataset.theme;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  let themePreference = ['system', 'light', 'dark'].includes(document.documentElement.dataset.themePreference!)
    ? document.documentElement.dataset.themePreference!
    : 'system';
  const resolveTheme = (preference: string) =>
    preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
  let activeTheme = resolveTheme(themePreference);
  document.documentElement.dataset.theme = activeTheme;
  document.documentElement.style.colorScheme = activeTheme;
  const expandStyle = (list: StyleSpec): string => {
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
  };
  const styleText = (index: number) => {
    if (!cssCache.has(index)) cssCache.set(index, expandStyle(styleSpecs[index]));
    return cssCache.get(index)!;
  };
  const escapeStyle = (value: string) => value.replace(/<\/style/gi, '<\\/style');
  const getSheet = (index: number, base = false) => {
    const cacheKey = base ? 'b:' + index : 'e:' + index;
    if (!sheetCache.has(cacheKey)) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        (base ? 'review-document,review-body{display:block}review-document{min-height:100%}' : '') + styleText(index),
      );
      sheetCache.set(cacheKey, sheet);
    }
    return sheetCache.get(cacheKey)!;
  };
  function framedSpecimen(host: HTMLIFrameElement, preview: Specimen, body: HTMLTemplateElement, theme: string) {
    // Why: Chromium scopes @font-face to the document rather than Shadow DOM, so isolate conflicting revisions in iframes.
    for (const link of body.content.querySelectorAll<HTMLLinkElement>('link[data-review-style]')) {
      const style = document.createElement('style');
      style.textContent = escapeStyle(styleText(Number(link.dataset.reviewStyle)));
      if (link.hasAttribute('media')) style.media = link.media;
      link.replaceWith(style);
    }
    host.title = 'Frame preview';
    host.tabIndex = -1;
    host.setAttribute('sandbox', 'allow-same-origin');
    host.style.border = '0';
    host.style.pointerEvents = 'none';
    frameReady.set(
      host,
      new Promise<Event>(resolve => host.addEventListener('load', resolve, { once: true })).then(async () => {
        const doc = host.contentDocument;
        if (doc) {
          doc.documentElement.dataset.theme = host.dataset.specimenTheme;
          const images = [...doc.images];
          for (const image of images) if (image.loading === 'lazy') image.loading = 'eager';
          await Promise.allSettled([doc.fonts.ready, ...images.map(image => image.decode())]);
        }
      }),
    );
    const policy =
      "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'none'; base-uri 'none'; form-action 'none'";
    host.srcdoc = `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${escapeStyle(styleText(preview.style))}</style></head><body>${body.innerHTML}</body></html>`;
  }
  function specimen(preview: Specimen, theme: string) {
    const host = document.createElement(preview.framed ? 'iframe' : 'div');
    host.className = 'specimen';
    host.dataset.specimenTheme = theme;
    const width = Math.ceil(preview.width),
      height = Math.ceil(preview.height);
    host.style.width = width + 'px';
    host.style.height = height + 'px';
    const body = document.getElementById('frame-' + preview.template) as HTMLTemplateElement;
    if (preview.framed) {
      const clone = body.cloneNode(true) as HTMLTemplateElement;
      restore(clone.content, attributes);
      framedSpecimen(host as HTMLIFrameElement, preview, clone, theme);
      return host;
    }
    for (const [unit, value] of Object.entries({
      vw: width,
      vh: height,
      vmin: Math.min(width, height),
      vmax: Math.max(width, height),
    })) {
      host.style.setProperty('--review-' + unit, value / 100 + 'px');
    }
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [getSheet(preview.style, true), ...(preview.extraStyles ?? []).map(i => getSheet(i))];
    const fragment = restore(body.content.cloneNode(true) as DocumentFragment, attributes);
    const reviewDoc = fragment.querySelector<HTMLElement>('review-document');
    if (reviewDoc) reviewDoc.dataset.theme = theme;
    root.append(fragment);
    return host;
  }

  function makePlane(index: string | number, side: string, theme: string) {
    const plane = document.createElement('div');
    plane.className = 'plane';
    if (side === 'difference')
      plane.append((document.getElementById('difference-' + index) as HTMLTemplateElement).content.cloneNode(true));
    else plane.append(specimen(data[index][side as 'before' | 'after']!, theme));
    return plane;
  }

  function sizesFor(preview: PreviewMetadata, side: string) {
    const pair = side === 'difference' || side === 'compare';
    const frames = pair
      ? [preview.before, preview.after].filter((frame): frame is Specimen => Boolean(frame))
      : [preview[side as 'before' | 'after']!];
    return {
      width: Math.ceil(Math.max(...frames.map(frame => frame.width))),
      height: Math.ceil(Math.max(...frames.map(frame => frame.height))),
    };
  }

  function fit(card: HTMLElement) {
    const { before, after } = data[Number(card.dataset.card)];
    const stages = [...card.querySelectorAll('.stage')];
    const width = Math.ceil(Math.max(before?.width ?? 0, after?.width ?? 0));
    const height = Math.ceil(Math.max(before?.height ?? 0, after?.height ?? 0));
    const available = Math.min(...stages.map(stage => stage.clientWidth)) - 28;
    if (!width || !height || available <= 0) return;
    const compact = card.closest('[data-compact-grid="true"][data-expanded="true"]');
    const scale = Math.min(1, available / width, (compact ? 212 : 360) / height);
    card.style.setProperty('--preview-scale', String(scale));
    card.style.setProperty('--plane-width', Math.ceil(width * scale) + 'px');
    card.style.setProperty('--plane-height', Math.ceil(height * scale) + 'px');
  }

  function mount(card: HTMLElement) {
    if (card.dataset.mounted) return;
    card.dataset.mounted = 'true';
    const index = Number(card.dataset.card),
      preview = data[index];
    const decodes = [];
    for (const pane of card.querySelectorAll<HTMLElement>('[data-side]')) {
      const side = pane.dataset.side as PreviewSide;
      if (!preview[side]) continue;
      const plane = makePlane(index, side, effectiveTheme(card));
      if (frameReady.has(plane.firstElementChild!)) decodes.push(frameReady.get(plane.firstElementChild!));
      const images = plane.firstElementChild!.shadowRoot?.querySelectorAll('img') ?? plane.querySelectorAll('img');
      decodes.push(...[...images].map(image => image.decode()));
      pane.querySelector('.stage')!.prepend(plane);
    }
    fit(card);
    void Promise.allSettled([document.fonts.ready, ...decodes]).then(() => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          card.dataset.ready = 'true';
        }),
      );
    });
  }

  let queued = false;
  const near = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) pending.add(entry.target as HTMLElement);
        else pending.delete(entry.target as HTMLElement);
      }
      if (!queued && pending.size) {
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          for (const card of pending) {
            mount(card);
            if (card.dataset.mounted) near.unobserve(card);
          }
          pending.clear();
        });
      }
    },
    { rootMargin: '280px 0px' },
  );
  const sizes = new ResizeObserver(entries => {
    for (const entry of entries) fit(entry.target as HTMLElement);
  });
  for (const card of cards) {
    fit(card);
    sizes.observe(card);
    near.observe(card);
  }

  const groupHeads = [...document.querySelectorAll<HTMLElement>('.group-head')];
  function fitCauses(head: HTMLElement) {
    const heading = head.querySelector('h3,h4');
    const list = heading?.querySelector('[data-causes]');
    const more = heading?.querySelector<HTMLElement>('[data-causes-more]');
    if (!list || !more) return;
    const items = [...list.children] as HTMLElement[];
    if (head.dataset.expanded === 'true') {
      for (const item of items) item.hidden = false;
      more.hidden = false;
      more.textContent = 'Less';
      more.title = 'Collapse changed inputs to one line';
      more.setAttribute('aria-label', 'Show fewer changed inputs');
      more.setAttribute('aria-expanded', 'true');
      return;
    }
    for (const item of items) item.hidden = false;
    more.hidden = true;
    more.setAttribute('aria-expanded', 'false');
    if (items.length <= 1) return;
    const gap = parseFloat(getComputedStyle(list).columnGap) || 10;
    const widths = items.map(item => Math.ceil(item.scrollWidth));
    const total = widths.reduce((sum, w) => sum + w, 0) + gap * (items.length - 1);
    if (total <= heading!.clientWidth) return;
    more.hidden = false;
    more.textContent = '+' + (items.length - 1);
    const headingGap = parseFloat(getComputedStyle(heading!).columnGap) || 8;
    const limit = heading!.clientWidth - more.offsetWidth - headingGap;
    let used = 0,
      shown = 0;
    for (let i = 0; i < items.length; i++) {
      const next = used + (shown ? gap : 0) + widths[i];
      if (shown === 0 || next <= limit) {
        used = next;
        shown++;
      } else {
        items[i].hidden = true;
      }
    }
    const hidden = items.length - shown;
    if (hidden <= 0) {
      more.hidden = true;
    } else {
      more.textContent = '+' + hidden;
      more.title = items
        .slice(shown)
        .map(item => item.textContent)
        .join('\n');
      more.setAttribute('aria-label', `${hidden} more changed ${hidden === 1 ? 'input' : 'inputs'}`);
    }
  }
  const groupSizes = new ResizeObserver(entries => {
    for (const entry of entries) fitCauses(entry.target as HTMLElement);
  });
  for (const head of groupHeads) {
    fitCauses(head);
    groupSizes.observe(head);
    head.querySelector('[data-causes-more]')?.addEventListener('click', () => {
      head.dataset.expanded = head.dataset.expanded === 'true' ? 'false' : 'true';
      fitCauses(head);
    });
  }

  function applyCardTheme(card: HTMLElement) {
    const theme = effectiveTheme(card);
    updateThemeButton(card.querySelector('[data-card-theme-toggle]'), theme);
    for (const host of card.querySelectorAll<HTMLIFrameElement>('.specimen')) {
      host.dataset.specimenTheme = theme;
      const doc =
        host.shadowRoot?.querySelector<HTMLElement>('review-document') ?? host.contentDocument?.documentElement;
      if (doc) doc.dataset.theme = theme;
    }
    for (const note of card.querySelectorAll<HTMLElement>('[data-diff-theme-note]'))
      note.hidden = theme === initialTheme;
  }

  function toggleCardTheme(card: HTMLElement) {
    const theme = opposite(effectiveTheme(card));
    if (theme === activeTheme) delete card.dataset.cardTheme;
    else card.dataset.cardTheme = theme;
    applyCardTheme(card);
  }

  async function rasterize(card: HTMLElement, side: string, pane: Element | null, theme: string): Promise<Blob> {
    if (side === 'difference') return embeddedPng(pane!.querySelector('img')!.src);
    const host = pane!.querySelector<HTMLIFrameElement>('.specimen')!;
    const preview = data[card.dataset.card!][side as 'before' | 'after']!;
    const width = Math.ceil(preview.width),
      height = Math.ceil(preview.height);
    await frameReady.get(host);
    const live =
      host.shadowRoot?.querySelector<HTMLElement>('review-document') ?? host.contentDocument!.documentElement;
    const images = [...live.querySelectorAll('img')];
    for (const image of images) if (image.loading === 'lazy') image.loading = 'eager';
    await Promise.allSettled([
      document.fonts.ready,
      live.ownerDocument.fonts.ready,
      ...images.map(image => image.decode()),
    ]);
    const root = live.cloneNode(true) as HTMLElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    for (const element of root.querySelectorAll('meta, script, link')) element.remove();
    for (const image of root.querySelectorAll('img[loading]')) image.removeAttribute('loading');
    const style = document.createElement('style');
    const units = { vw: width, vh: height, vmin: Math.min(width, height), vmax: Math.max(width, height) };
    for (const [unit, value] of Object.entries(units)) root.style.setProperty('--review-' + unit, value / 100 + 'px');
    if (preview.framed) {
      // Why: SVG owns :root in foreignObject, so framed styles must target the embedded html.
      for (const embedded of root.querySelectorAll('style'))
        embedded.textContent = embedded.textContent!.replace(/:root\b/g, 'html');
      style.textContent = properties;
      root.querySelector('head')!.prepend(style);
    } else {
      style.textContent =
        properties +
        'review-document,review-body{display:block}review-document{min-height:100%}' +
        [preview.style, ...(preview.extraStyles ?? [])].map(styleText).join('');
      root.prepend(style);
    }
    const markup = new XMLSerializer().serializeToString(root);
    const viewport = preview.framed ? { width, height } : { width: window.innerWidth, height: window.innerHeight };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${viewport.width}" height="${viewport.height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><foreignObject width="${width}" height="${height}">${markup}</foreignObject></svg>`;
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) =>
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(Error('Could not encode PNG'))), 'image/png'),
    );
  }

  const slug = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '');
  function filename(card: HTMLElement, side: string, theme: string) {
    const source = card.dataset.source!.replace(/^design\//, '').replace(/\.tsx$/, '');
    return (
      [
        slug(source) || 'source',
        slug(card.dataset.frame!) || 'frame',
        side === 'after' ? null : side,
        side === 'difference' ? initialTheme : theme,
      ]
        .filter(Boolean)
        .join('-') + '.png'
    );
  }

  function showSet(set: HTMLElement) {
    const expanded = set.dataset.expanded === 'true';
    const peek = set.dataset.peek === 'true';
    set.querySelector<HTMLElement>('.variant-grid')!.hidden = !expanded && !peek;
    for (const card of set.querySelectorAll<HTMLElement>('[data-card]'))
      card.hidden = !expanded && (!peek || card.dataset.card !== set.dataset.active);
    const toolbar = set.querySelector<HTMLElement>('.variant-pills')!;
    toolbar.hidden = expanded;
    for (const pill of toolbar.children as HTMLCollectionOf<HTMLElement>) {
      const active = pill.dataset.variantTarget === set.dataset.active;
      pill.setAttribute('aria-pressed', String(peek && active));
      pill.tabIndex = active ? 0 : -1;
    }
    const toggle = set.querySelector<HTMLElement>('[data-expand-variants]')!;
    toggle.textContent = expanded ? 'Collapse' : 'Expand';
    toggle.setAttribute('aria-expanded', String(expanded));
  }

  function setExpanded(set: HTMLElement, expanded: boolean) {
    set.dataset.expanded = String(expanded);
    set.dataset.peek = 'false';
    showSet(set);
  }

  function peekVariant(set: HTMLElement, target: string, toggle = false) {
    if (set.dataset.expanded === 'true') return;
    const hide = toggle && set.dataset.peek === 'true' && set.dataset.active === target;
    set.dataset.active = target;
    set.dataset.peek = String(!hide);
    showSet(set);
    if (!hide) {
      const card = byIndex.get(target)!;
      if (card.dataset.mounted) fit(card);
      else mount(card);
    }
  }

  function bindPills(toolbar: HTMLElement, select: (target: string, activation: boolean) => void) {
    toolbar.addEventListener('click', event => {
      const pill = (event.target as Element).closest<HTMLElement>('[data-variant-target]');
      if (pill) select(pill.dataset.variantTarget!, true);
    });
    toolbar.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const pills = [...toolbar.children] as HTMLElement[],
        position = pills.indexOf(event.target as HTMLElement);
      if (position < 0) return;
      event.preventDefault();
      const next = pills[(position + (event.key === 'ArrowRight' ? 1 : -1) + pills.length) % pills.length];
      select(next.dataset.variantTarget!, false);
      toolbar.querySelector<HTMLElement>(`[data-variant-target="${next.dataset.variantTarget}"]`)!.focus();
    });
  }

  const viewButtons = [...document.querySelectorAll<HTMLElement>('[data-frame-views] [data-frame-view]')];
  function updateFrameView() {
    const view = sets.some(set => set.dataset.expanded === 'false') ? 'grouped' : 'all';
    document.documentElement.dataset.frameView = view;
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.frameView === view));
  }
  for (const set of sets) {
    bindPills(set.querySelector<HTMLElement>('.variant-pills')!, (target, activation) =>
      peekVariant(set, target, activation),
    );
    set.querySelector('[data-expand-variants]')!.addEventListener('click', () => {
      setExpanded(set, set.dataset.expanded !== 'true');
      updateFrameView();
    });
  }
  for (const button of viewButtons)
    button.addEventListener('click', () => {
      for (const set of sets) setExpanded(set, button.dataset.frameView === 'all');
      updateFrameView();
    });

  function revealHash() {
    const match = location.hash.match(/^#review-(\d+)$/);
    const card = match && byIndex.get(match[1]);
    if (!card) return;
    const set = card.closest<HTMLElement>('[data-variant-set]');
    if (set) peekVariant(set, card.dataset.card!);
    card.scrollIntoView({ block: 'start' });
  }
  window.addEventListener('hashchange', revealHash);
  revealHash();

  function zoomView(card: HTMLElement): ZoomView {
    const index = card.dataset.card!,
      theme = effectiveTheme(card);
    const sides = (['before', 'after', 'difference'] as const).filter(side => data[index][side]);
    const set = card.closest<HTMLElement>('[data-variant-set]');
    const variants = set
      ? [...set.querySelector('.variant-pills')!.children].map(pill => {
          const copy = pill.cloneNode(true) as HTMLElement,
            active = copy.dataset.variantTarget === index;
          copy.setAttribute('aria-controls', 'zoom-panes');
          copy.setAttribute('aria-pressed', String(active));
          copy.tabIndex = active ? 0 : -1;
          return copy;
        })
      : [];
    return {
      title: card.querySelector('.origin')!,
      trigger: card.querySelector<HTMLElement>('.card-actions [data-enlarge]'),
      theme,
      sides,
      variants,
      size: side => sizesFor(data[index], side),
      plane: side => makePlane(index, side, theme),
      png: (side, pane) => rasterize(card, side, pane, theme),
      filename: side => filename(card, side, theme),
      note: (side: string) =>
        side === 'difference' ? card.querySelector('[data-diff-theme-note]')!.cloneNode(true) : null,
      toggle: () => {
        toggleCardTheme(card);
        replaceZoom(zoomView(card));
      },
      navigate: (direction: number) => {
        const variants = set ? [...set.querySelectorAll<HTMLElement>('[data-card]')] : cards;
        const position = variants.indexOf(card);
        changeZoomFrame(variants[(position + direction + variants.length) % variants.length]);
      },
    };
  }

  function changeZoomFrame(card: HTMLElement) {
    const set = card.closest<HTMLElement>('[data-variant-set]');
    if (set) peekVariant(set, card.dataset.card!);
    zoomCard = card;
    replaceZoom(zoomView(card));
  }

  const zoomVariants = zoom.querySelector<HTMLElement>('#zoom-variants')!;
  bindPills(zoomVariants, target => {
    changeZoomFrame(byIndex.get(target)!);
    zoomVariants.querySelector<HTMLElement>(`[data-variant-target="${target}"]`)!.focus();
  });
  for (const card of cards)
    card.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLElement>('button');
      if (!button) return;
      if (button.hasAttribute('data-card-theme-toggle')) return toggleCardTheme(card);
      if (button.dataset.enlarge) {
        zoomCard = card;
        return openZoom(zoomView(card), button);
      }
      if (!button.dataset.png) return;
      mount(card);
      const side = button.closest<HTMLElement>('[data-side]')?.dataset.side ?? 'after';
      const theme = effectiveTheme(card);
      const pane = card.querySelector(`[data-side="${side}"]`);
      exportPng(button, () => rasterize(card, side, pane, theme), filename(card, side, theme));
    });
  const themeTrigger = document.querySelector<HTMLElement>('[data-theme-trigger]');
  const themeMenu = document.querySelector<HTMLElement>('[data-theme-menu]');
  const themeLabels = { system: 'System', light: 'Light', dark: 'Dark' };
  function applyTheme(nextPreference: string | undefined) {
    if (!['system', 'light', 'dark'].includes(nextPreference!)) return;
    themePreference = nextPreference!;
    activeTheme = resolveTheme(themePreference);
    document.documentElement.dataset.themePreference = themePreference;
    document.documentElement.dataset.theme = activeTheme;
    document.documentElement.style.colorScheme = activeTheme;
    const labelText = 'Theme: ' + themeLabels[themePreference as ThemePreference];
    if (themeTrigger) {
      themeTrigger.setAttribute('aria-label', labelText);
      themeTrigger.title = labelText;
    }
    for (const button of document.querySelectorAll<HTMLElement>('[data-theme-choice]')) {
      const selected = button.dataset.themeChoice === themePreference;
      button.setAttribute('aria-checked', String(selected));
      if (selected && themeTrigger) {
        const iconNode = button.querySelector('svg');
        if (iconNode) themeTrigger.replaceChildren(iconNode.cloneNode(true));
      }
    }
    for (const card of cards) {
      delete card.dataset.cardTheme;
      applyCardTheme(card);
    }
    if (zoom.open) replaceZoom(zoomView(zoomCard!));
  }
  applyTheme(themePreference);
  media.addEventListener('change', () => {
    if (themePreference === 'system') applyTheme('system');
  });
  if (themeMenu && themeTrigger) {
    const choices = [...themeMenu.querySelectorAll<HTMLElement>('[data-theme-choice]')];
    const placeMenu = () => {
      const rect = themeTrigger.getBoundingClientRect();
      themeMenu.style.top = Math.round(rect.bottom + 6) + 'px';
      themeMenu.style.left = Math.max(8, Math.round(rect.right - themeMenu.offsetWidth)) + 'px';
    };
    themeMenu.addEventListener('toggle', event => {
      themeTrigger.setAttribute('aria-expanded', String(event.newState === 'open'));
      if (event.newState === 'open') placeMenu();
    });
    window.addEventListener('resize', () => {
      if (themeMenu.matches(':popover-open')) placeMenu();
    });
    themeMenu.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLElement>('[data-theme-choice]');
      if (!button) return;
      applyTheme(button.dataset.themeChoice);
      themeMenu.hidePopover();
      themeTrigger.focus({ preventScroll: true });
    });
    themeMenu.addEventListener('keydown', event => {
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
    themeTrigger.addEventListener('keydown', event => {
      if (!themeMenu.matches(':popover-open')) return;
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

const documentStyles = `
  :root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color-scheme:light;
    --page:#f4f5f7;--top:#fff;--panel:#fff;--group:#eef0f3;--light-well:#edf0f4;--dark-well:#101319;--well:var(--light-well);--line:#d8dde5;--ink:#171d27;--muted:#596679;
    --accent:#284b9e;--nav-tint:#e7edf9;--positive:#266844;--warning:#a16207;--danger:#c2453b;}
  :root[data-theme="dark"]{color-scheme:dark;--page:#11141a;--top:#181c24;--panel:#1b2029;--group:#151a22;--well:var(--dark-well);
    --line:#313a49;--ink:#eff3f9;--muted:#a5b0c2;--accent:#afc4ff;--nav-tint:#232e47;--positive:#8ed2ab;--warning:#f2cc60;--danger:#f08b80;}
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0;background:var(--page);color:var(--ink);font-size:14px;line-height:1.5}
  h1,h2,h3,h4,p,ul,figure{margin:0} a{color:inherit;text-decoration:none}
  code,#zoom-scale{font:12px/1.5 ui-monospace,"SF Mono",Menlo,monospace}
  :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  .shell{max-width:1680px;margin-inline:auto;padding-inline:clamp(16px,2.6vw,42px)}
  .masthead{background:var(--top);border-bottom:1px solid var(--line)}
  .masthead-inner{min-height:55px;padding-block:8px;display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:14px}
  h1{min-width:0;font-size:17px;letter-spacing:-.025em;line-height:1.3;font-weight:670;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  h1 span{font-size:13px;font-weight:500;letter-spacing:0;color:var(--muted);margin-left:7px}
  .revisions{display:flex;align-items:center;gap:9px;color:var(--muted);font-size:12px;white-space:nowrap}
  .revisions code{color:var(--muted)}
  .revision-arrow{color:var(--accent)}
  .theme-toggle{display:inline-flex;align-items:center;border-left:1px solid var(--line);padding-left:14px}
  .theme-trigger{display:grid;place-items:center;width:28px;height:28px;padding:0;
    border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--ink);cursor:pointer}
  .theme-trigger:hover,.theme-trigger[aria-expanded="true"]{background:var(--nav-tint);color:var(--accent)}
  .theme-menu{position:fixed;margin:0;padding:4px;width:148px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);box-shadow:0 8px 24px rgb(0 0 0 / 18%)}
  .theme-menu button{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--ink);cursor:pointer;font-size:12px;text-align:left}
  .theme-menu button:hover{background:var(--group)}
  .theme-menu button svg{flex:none;color:var(--muted)}
  .theme-menu button .theme-check{margin-left:auto;display:inline-flex;opacity:0}
  .theme-menu button .theme-check svg{color:var(--accent)}
  .theme-menu button[aria-checked="true"] .theme-check{opacity:1}
  .diff-meta{display:inline-flex;align-items:baseline;gap:6px}
  .diff-theme-note{color:var(--warning)}
  .diff-theme-note[hidden]{display:none}
  .layout{padding-block:21px 72px}
  main{min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:42px}
  [data-section],.commit-group,.frame-card{scroll-margin-top:24px}
  .masthead-actions,.view-choices{display:flex;align-items:center;gap:6px}
  .masthead-actions{gap:12px}
  .variant-set{display:grid;gap:1px;min-width:0;border:1px solid var(--line);border-radius:11px;background:var(--panel);align-content:start}
  .variant-bar{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:8px 10px;background:var(--group);border-radius:10px 10px 0 0}
  .variant-head,.variant-heading{display:flex;align-items:center;gap:8px;min-width:0}
  .variant-head{justify-content:space-between}
  .variant-heading{flex-wrap:wrap;font-size:12px}
  .variant-heading strong{min-width:0;overflow-wrap:break-word}
  .variant-heading span{color:var(--muted);white-space:nowrap}
  .variant-head>[data-expand-variants]{flex-shrink:0;white-space:nowrap}
  .variant-pills button{white-space:normal;text-align:left}
  .variant-status{width:6px;height:6px;flex:none;border-radius:50%;background:var(--warning)}
  .variant-status[data-variant-status="added"]{background:var(--positive)}
  .variant-status[data-variant-status="proposed"]{background:var(--accent)}
  .variant-status[data-variant-status="selected"]{display:none}
  .variant-grid{display:grid;gap:8px;min-width:0}
  .variant-set,
  :is([data-section="added"],[data-section="selected"]) .section-body > :is(:only-child,.frame-card:first-child:has(+ .variant-set)){grid-column:1/-1}
  .variant-set[data-expanded="false"][data-peek="false"] .variant-bar{border-radius:10px}
  .variant-set[data-expanded="true"] .variant-grid{grid-template-columns:minmax(0,1fr);padding:8px}
  @media(min-width:541px){
    :is([data-section="added"],[data-section="selected"]) .variant-set[data-expanded="true"] .variant-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  }
  .variant-set[data-compact-grid="true"][data-expanded="true"] .variant-bar{padding-block:5px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .variant-grid{grid-template-columns:repeat(auto-fill,minmax(min(250px,100%),1fr));align-items:start;gap:5px;padding:6px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .card-head{min-height:30px;padding:3px 8px;gap:6px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .card-actions{right:6px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .card-actions .enlarge{width:24px;height:24px;min-height:24px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .origin strong{max-width:100%;font-size:13px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .breadcrumbs{display:none}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .panes{padding:2px 5px 3px}
  .variant-set[data-compact-grid="true"][data-expanded="true"] .stage{--stage-inset:6px;--stage-min-height:32px}
  @media(min-width:820px){
    .variant-set[data-compact-grid="true"][data-expanded="true"] [data-wide="true"]{grid-column:span 2}
  }
  .variant-grid>.frame-card{border-radius:8px}
  .variant-set[data-expanded="false"] .frame-card{border-width:0;border-radius:0 0 10px 10px}
  .variant-set .frame-card:target{box-shadow:inset 0 0 0 1px var(--accent)}
  .commit-index ul{list-style:none;padding:8px 12px;display:grid;gap:4px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
  .commit-index a{display:flex;align-items:baseline;gap:10px;padding:4px 6px;border-radius:6px;min-width:0}
  .commit-index a:hover{background:var(--group)}
  .commit-index code{color:var(--accent);flex:none}
  .commit-index-subject{flex:1;min-width:0;font-weight:560;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .commit-index-meta{flex:none;font-size:12px;color:var(--muted);white-space:nowrap}
  .commit-group{display:grid;grid-template-columns:minmax(0,1fr);gap:24px;min-width:0}
  .commit-head{display:grid;gap:5px;padding:12px 16px;border:1px solid var(--line);border-radius:11px;background:var(--panel)}
  .commit-title-row{display:flex;align-items:baseline;gap:10px;min-width:0}
  .commit-sha{flex:none;color:var(--accent);background:var(--nav-tint);border-radius:5px;padding:1px 7px}
  .commit-title-row h2{flex:1;min-width:0;font-size:18px;letter-spacing:-.02em;font-weight:650;overflow-wrap:anywhere}
  .commit-counts{flex:none;font-size:12px;color:var(--muted);white-space:nowrap}
  .commit-meta{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--muted)}
  .commit-range{display:inline-flex;align-items:baseline;gap:5px;margin-left:auto}
  .commit-sections{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;min-width:0}
  .commit-author{margin-left:auto;font-size:12px;color:var(--muted)}
  .section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:13px;padding-bottom:10px;border-bottom:1px solid var(--line)}
  .section-head h2{font-size:22px;letter-spacing:-.025em;font-weight:650}
  .section-head h3{font-size:16px;letter-spacing:-.015em;font-weight:640}
  [data-section="added"] .section-head :is(h2,h3){color:var(--positive)}
  [data-section="selected"] .section-head :is(h2,h3){color:var(--accent)}
  [data-section="direct"] .section-head :is(h2,h3),[data-section="inherited"] .section-head :is(h2,h3){color:var(--warning)}
  [data-section="removed"] .section-head :is(h2,h3){color:var(--danger)}
  .section-head>span,.group-head>span{color:var(--muted);font-size:12px;white-space:nowrap}
  .section-body{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;min-width:0}
  [data-section="inherited"] .section-body{gap:22px}
  [data-section="added"] .section-body,[data-section="selected"] .section-body{grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch}
  [data-section="added"] .frame-card,[data-section="added"] .panes figure,[data-section="selected"] .frame-card,[data-section="selected"] .panes figure{display:flex;flex-direction:column}
  [data-section="added"] .panes,[data-section="selected"] .panes{flex:1;align-items:stretch}
  [data-section="added"] .stage,[data-section="selected"] .stage{flex:1}
  .selection-summary{color:var(--ink);font-weight:560}
  .card-note{padding:8px 12px 10px;border-top:1px solid var(--line);display:grid;gap:4px;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
  .card-note .note-tag{color:var(--warning);font-weight:600;margin-right:4px}
  .frame-card{border:1px solid var(--line);border-radius:11px;min-width:0;overflow:hidden;background:var(--panel);--plane-height:0px}
  .frame-card:target{border-color:var(--accent)}
  .card-head{padding:6px 12px;display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line)}
  .card-head :is(h3,h4){flex:1;min-width:0}
  .origin{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}
  .origin strong{color:var(--ink);font-size:15px;font-weight:640;line-height:1.25}
  .origin strong svg{display:inline-block;vertical-align:-2px;margin-left:5px;color:var(--accent)}
  a.origin:hover strong{color:var(--accent)}
  .breadcrumbs{display:flex;align-items:baseline;flex-wrap:wrap;gap:1px 7px;color:var(--muted);font-size:11px;font-weight:500;line-height:1.3}
  .crumb-separator{color:var(--muted);opacity:.65}
  .card-head .origin{display:flex;align-items:baseline;gap:8px}
  .card-head .breadcrumbs,.card-head .origin strong{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .card-head .crumb-separator{margin-inline:6px}
  .card-head .origin strong{flex:none;max-width:100%}
  .card-meta:not(:has(.role-label)){display:none}
  .card-meta{display:flex;gap:5px;align-items:center;white-space:nowrap;flex:none}
  .role-label{font-size:10px;color:var(--accent);background:var(--nav-tint);border-radius:999px;padding:1px 7px}
  .role-exempt{color:var(--warning);background:color-mix(in srgb,var(--warning) 14%,transparent)}
  .panes{display:grid;grid-template-columns:repeat(var(--panes),minmax(0,1fr));gap:10px;padding:11px 12px 12px;align-items:start}
  .panes figure{min-width:0}
  figcaption{display:flex;justify-content:space-between;align-items:baseline;gap:4px 8px;flex-wrap:wrap;font-size:11px;font-weight:630;color:var(--muted);padding:0 1px 6px}
  figcaption small{font-size:10px;font-weight:400;font-variant-numeric:tabular-nums}
  .stage{position:relative;display:grid;place-items:center;min-height:max(var(--stage-min-height,40px),calc(var(--stage-inset,16px) + var(--plane-height)));overflow:hidden;border-radius:7px;background:var(--well)}
  .plane{position:relative;width:var(--plane-width);height:var(--plane-height)}
  .plane>img{display:block;width:100%;height:100%;object-fit:contain;object-position:top left}
  .specimen{position:absolute;inset:0 auto auto 0;overflow:hidden;transform:scale(var(--preview-scale));transform-origin:top left;font:16px/normal "Times New Roman",serif;color:initial}
  .absent{color:var(--muted);font-size:12px}
  .inherited-group{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;min-width:0}
  .group-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 2px;min-width:0}
  .group-head[data-expanded="true"]{align-items:flex-start}
  .group-head :is(h3,h4){display:flex;align-items:center;gap:8px;min-width:0;flex:1;font-size:13px}
  .group-head[data-expanded="true"] :is(h3,h4){align-items:flex-start;flex-wrap:wrap;gap:6px 8px}
  .cause-list{display:flex;align-items:baseline;gap:10px;min-width:0;overflow:hidden;white-space:nowrap}
  .group-head[data-expanded="true"] .cause-list{flex-wrap:wrap;white-space:normal;gap:5px 10px;overflow:visible}
  .group-head code{color:var(--muted);flex:none;white-space:nowrap}
  .cause-list code:first-child{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
  .group-head[data-expanded="true"] code{white-space:normal;overflow-wrap:anywhere;flex:none}
  .cause-more{flex:none;font:11px/1.4 ui-monospace,"SF Mono",Menlo,monospace;padding:1px 7px;border:0;border-radius:999px;background:var(--group);color:var(--muted);cursor:pointer;white-space:nowrap}
  .cause-more[hidden]{display:none}
  .cause-more:hover{background:var(--nav-tint);color:var(--accent)}
  .group-body{padding:0;min-width:0}
  .names{list-style:none;padding:10px 13px;display:grid;gap:9px;border:1px solid var(--line);border-radius:9px;background:var(--panel)}
  .names li{display:flex;gap:9px;flex-wrap:wrap;overflow-wrap:anywhere}
  .failures{padding:14px 17px;border:1px solid var(--warning);border-radius:9px}
  .failures :is(h2,h3){font-size:16px;color:var(--warning)}
  @media(max-width:760px){.layout{padding-top:14px}.panes{gap:7px}.section-head h2{font-size:20px}.zoom-header{flex-wrap:wrap}}
  @media(max-width:540px){.panes,[data-section="added"] .section-body,[data-section="selected"] .section-body{grid-template-columns:minmax(0,1fr)}.masthead-inner{grid-template-columns:minmax(0,1fr) auto;gap:8px}
    .revisions,.commit-index-meta{display:none}.theme-toggle{border-left:0;padding-left:0}.commit-title-row{flex-wrap:wrap}.commit-range{margin-left:0}h1{font-size:15px}h1 span{font-size:11px}
    .section-head{margin-bottom:10px}.card-head{flex-wrap:wrap}.card-head :is(h3,h4){flex-basis:100%}}
`;
