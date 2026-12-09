import { liveDependencies } from './input-generation.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { perfSpan } from '../perf.mjs';
import { CliError } from '../cli-output.mjs';
import { hubReviewLocation } from '../hub/project-link.mjs';
import { previewTarget, previewURL } from '../link.mjs';
import { launch } from './browser.mjs';
import { resolveCommit } from './arch-git.mjs';
import { cleanup } from './results.mjs';
import { diff } from './diff.mjs';
import { installFramePrimitives } from './frame-primitives.mjs';
import { impactRowKey, withImpacted } from './impact-selection.mjs';
import { readGroups, relative } from './project.mjs';
import { reviewDocument } from './review-document.mjs';
import { reviewEmbedDocument } from './review-embed-document.mjs';
import { observeFrame } from './review-observation.mjs';
import { collectSelection } from './review-selection.mjs';
import { renderReviewSheet } from './review-sheet.mjs';
import { compileSpecimens } from './review-specimens.mjs';
import { resolveThemes } from './theme.mjs';
import { inspectCaptureExemptions } from './capture-exemptions.mjs';
import { validateImplementationMap } from './implementation-map.mjs';

const identity = ({ source, frame }) => JSON.stringify([source, frame]);
const abbreviations = {
  adg: 'ADG',
  ai: 'AI',
  api: 'API',
  hpc: 'HPC',
  html: 'HTML',
  llm: 'LLM',
  macos: 'macOS',
  mcp: 'MCP',
  pdf: 'PDF',
  scnet: 'SCNet',
  ui: 'UI',
};

function readable(value, titleCase = false) {
  return value
    .split(/[-_]+/)
    .map(
      (part, index) =>
        abbreviations[part.toLowerCase()] ??
        (index === 0 || titleCase ? part.charAt(0).toUpperCase() + part.slice(1) : part),
    )
    .join(' ');
}

function sourceLocator(config, viewer, afterConfig = config) {
  const design = path.relative(afterConfig.root, afterConfig.design).split(path.sep).join('/');
  const chapters = new Map();
  for (const { title, assets } of readGroups(afterConfig.design, afterConfig.sources))
    for (const asset of assets) {
      if (!chapters.has(asset)) chapters.set(asset, title);
    }
  return ({ source, frame }, removed = false) => {
    const architecture = source.endsWith('.mmd');
    const asset = architecture ? source : path.posix.relative(design, source);
    const parts = asset.split('/'),
      layer = architecture ? 'arch' : parts[0];
    const filename = parts.at(-1);
    const title = filename === 'index.tsx' ? parts.at(-2) : filename.replace(/\.(tsx|svg|mmd)$/, '');
    const target = !removed ? { asset, frame } : existsSync(path.join(config.root, source)) ? { asset } : { layer };
    return {
      layer: architecture ? 'Architecture' : readable(layer, true),
      chapter: chapters.get(asset),
      title: readable(title, true),
      frame: readable(frame),
      href: viewer ? previewURL(viewer.href, previewTarget(target)).href : null,
    };
  };
}

function observeUnchanged(session) {
  return (row, theme) => {
    if (
      row.expressiveReview ||
      row.status !== 'matched' ||
      row.previousSource ||
      row.support ||
      !row.source.endsWith('.tsx') ||
      !session.scheduled(row, theme) ||
      session.assessments.get(impactRowKey(row, theme))?.unassessedReasons?.length
    )
      return null;
    return async page => {
      await page.evaluate(installFramePrimitives);
      return page.evaluate(observeFrame);
    };
  };
}

async function withReviewBrowser(launchBrowser, work) {
  let browser, failure;
  const sharedBrowser = () =>
    (browser ??= (async () => {
      const end = perfSpan('review-browser');
      try {
        return await launchBrowser();
      } finally {
        end?.();
      }
    })());
  try {
    return await work(sharedBrowser);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await cleanup(async () => (await browser?.catch(() => null))?.close(), failure);
  }
}

const maxEmbedCards = 8;
const defaultHtmlCards = 16;
const codexEmbedByteLimit = 1_000_000;

function previewCandidates(model) {
  return [
    ...model.sections.added,
    ...model.sections.changed.filter(entry => entry.change?.kind !== 'inherited' || entry.expressive),
    ...model.groups.map(group => group.representative).filter(entry => !entry.expressive),
  ];
}

function expressiveFrames(model, commit) {
  return [...model.sections.added, ...model.sections.changed]
    .filter(entry => entry.expressive)
    .map(entry => ({
      source: entry.source,
      frame: entry.frame,
      moment: entry.expressive,
      status: entry.status,
      ...(commit ? { commit } : {}),
    }));
}

function codexTrim(selected, render, withinLimit, isRequired) {
  let entries = selected,
    output = render(entries);
  while (!withinLimit(output)) {
    const index = entries.findLastIndex(entry => !isRequired(entry));
    if (index < 0) {
      if (entries.length)
        throw new CliError(
          'USAGE_INVALID',
          'Required expressive previews exceed the Codex embed size limit; use --format=html.',
        );
      return null;
    }
    entries = entries.filter((_entry, position) => position !== index);
    output = render(entries);
  }
  return output;
}

function selectEntries(model, comparisons, groups, limit, { outliers = true } = {}) {
  const byId = new Map([...model.sections.added, ...model.sections.changed].map(entry => [identity(entry), entry]));
  const selected = [],
    seen = new Set();
  const push = (entry, mandatory = false) => {
    if (!entry || (!mandatory && selected.length >= limit)) return;
    const key = identity(entry);
    if (seen.has(key)) return;
    seen.add(key);
    selected.push(entry);
  };
  for (const entry of byId.values()) if (entry.expressive) push(entry, true);
  for (const entry of model.sections.added) if (comparisons.get(identity(entry))?.proposed) push(entry);
  for (const entry of model.sections.added) push(entry);
  for (const entry of model.sections.changed) if (entry.change?.kind !== 'inherited') push(entry);
  for (const group of groups ?? []) {
    if (group.representative) push(byId.get(identity(group.representative)));
    if (outliers) for (const outlier of group.outliers ?? []) push(byId.get(identity(outlier)));
  }
  return selected;
}

function buildHtmlReview(
  model,
  data,
  built,
  theme,
  locate,
  format,
  target,
  omitDifference = false,
  maxFrames = defaultHtmlCards,
  themePreference = theme,
) {
  const comparisons = new Map(data.comparisons.filter(row => row.theme === theme).map(row => [identity(row), row]));
  const allEntries = [...model.sections.added, ...model.sections.changed];
  const embed = format === 'embed';
  const full = previewCandidates(model);
  const selected = embed
    ? selectEntries(model, comparisons, data.review.groups, maxEmbedCards)
    : maxFrames && full.length > maxFrames
      ? selectEntries(model, comparisons, data.review.groups, maxFrames, { outliers: false })
      : full;
  const chosen = new Set(selected.map(identity));
  const unpreviewed = embed
    ? []
    : full
        .filter(entry => !chosen.has(identity(entry)))
        .map(entry => ({
          source: entry.source,
          frame: entry.frame,
          status: entry.status,
          change: entry.change,
          origin: locate(entry),
        }));

  function render(entries) {
    const { compileFrame, assets } = compileSpecimens({ built, theme, inlineArt: !embed });
    const cards = entries.map((entry, index) => {
      const row = comparisons.get(identity(entry));
      const changed = entry.status === 'changed';
      const before = changed ? compileFrame(row.before, row.beforeSize, 'before') : null;
      const after = compileFrame(row.after, row.afterSize, 'after');
      const difference =
        !embed && !omitDifference && changed
          ? entry.themes.find(item => item.theme === theme)?.images.difference
          : null;
      return {
        index,
        source: entry.source,
        frame: entry.frame,
        status: entry.status,
        change: entry.change,
        origin: locate(entry),
        previousOrigin: entry.previousSource && locate(row.before),
        before,
        after,
        difference,
        differentPixels: row.pixels?.differentPixels,
        group: row.group,
        variant: row.variant,
        kind: row?.kind ?? null,
        proposed: row?.proposed ?? null,
        expressive: entry.expressive,
        note: row?.note?.after ?? row?.note?.before ?? null,
      };
    });
    const report = {
      title: model.label,
      theme,
      themePreference,
      base: model.base.sha,
      head: model.current.head,
      currentKind: model.current.kind,
      counts: model.counts,
      cards,
      omitted: allEntries.length - entries.length,
      unpreviewed,
      groups: data.review.groups,
      removed: model.sections.removed.map(entry => ({ ...entry, origin: locate(entry, true) })),
      moved: model.movePairs.map(({ before, after }) => ({ before: locate(before, true), after: locate(after) })),
      failures: model.failures,
      captureExemptions: model.captureExemptions,
    };
    return embed ? reviewEmbedDocument(report, assets(), target) : reviewDocument(report, assets());
  }

  const document =
    target === 'codex'
      ? codexTrim(
          selected,
          render,
          html => Buffer.byteLength(html) < codexEmbedByteLimit,
          entry => entry.expressive,
        )
      : render(selected);
  return {
    document:
      document ??
      '<p>The review exceeds the Codex embed size limit. Generate the full review with <code>--format=html</code>.</p>',
    unpreviewed: unpreviewed.length,
  };
}

function selectCommitCandidates(runs, limit, { outliers = true } = {}) {
  const selected = [],
    seen = new Set();
  const push = (commitIndex, entry, mandatory = false) => {
    if (!entry || (!mandatory && limit && selected.length >= limit)) return;
    const itemKey = `${commitIndex}:${identity(entry)}`;
    if (seen.has(itemKey)) return;
    seen.add(itemKey);
    selected.push({ commitIndex, entry });
  };
  for (const [commitIndex, run] of runs.entries()) {
    for (const entry of run.full) if (entry.expressive) push(commitIndex, entry, true);
  }
  for (const [commitIndex, run] of runs.entries()) {
    for (const entry of run.model.sections.added)
      if (run.comparisons.get(identity(entry))?.proposed) push(commitIndex, entry);
  }
  for (const [commitIndex, run] of runs.entries()) {
    for (const entry of run.model.sections.added) push(commitIndex, entry);
  }
  for (const [commitIndex, run] of runs.entries()) {
    for (const entry of run.model.sections.changed) if (entry.change?.kind !== 'inherited') push(commitIndex, entry);
  }
  for (const [commitIndex, run] of runs.entries()) {
    const byId = new Map(
      [...run.model.sections.added, ...run.model.sections.changed].map(entry => [identity(entry), entry]),
    );
    for (const group of run.data.review.groups ?? []) {
      if (group.representative) push(commitIndex, byId.get(identity(group.representative)));
      if (outliers) for (const outlier of group.outliers ?? []) push(commitIndex, byId.get(identity(outlier)));
    }
  }
  return selected;
}

function buildCommitsHtmlReview(
  commitRuns,
  label,
  theme,
  viewer,
  config,
  format,
  target,
  omitDifference = false,
  maxFrames = defaultHtmlCards,
  themePreference = theme,
) {
  const embed = format === 'embed';
  const runs = commitRuns.map(run => {
    const locate = sourceLocator(config, viewer, run.afterConfig);
    const comparisons = new Map(
      run.data.comparisons.filter(row => row.theme === theme).map(row => [identity(row), row]),
    );
    const full = previewCandidates(run.model);
    return { ...run, locate, comparisons, full };
  });
  const totalEntries = runs.reduce(
    (sum, run) => sum + run.model.sections.added.length + run.model.sections.changed.length,
    0,
  );
  const fullCandidates = runs.flatMap((run, commitIndex) => run.full.map(entry => ({ commitIndex, entry })));
  const selected = embed
    ? selectCommitCandidates(runs, maxEmbedCards, { outliers: true })
    : maxFrames && fullCandidates.length > maxFrames
      ? selectCommitCandidates(runs, maxFrames, { outliers: false })
      : fullCandidates;
  const counts = sumCounts(runs.map(run => run.model.counts));
  const allFailures = runs.flatMap(run => run.model.failures.map(failure => ({ ...failure, commit: run.commit.sha })));

  function render(entries) {
    const { compileFrame, assets } = compileSpecimens({ built: null, theme, inlineArt: !embed });
    const cards = [];
    const cardsByCommit = runs.map(() => []);
    for (const { commitIndex, entry } of entries) {
      const run = runs[commitIndex];
      const row = run.comparisons.get(identity(entry));
      const changed = entry.status === 'changed';
      const before = changed ? compileFrame(row.before, row.beforeSize, 'before', run.built) : null;
      const after = compileFrame(row.after, row.afterSize, 'after', run.built);
      const difference =
        !embed && !omitDifference && changed
          ? entry.themes.find(item => item.theme === theme)?.images.difference
          : null;
      const card = {
        index: cards.length,
        source: entry.source,
        frame: entry.frame,
        status: entry.status,
        change: entry.change,
        origin: run.locate(entry),
        previousOrigin: entry.previousSource && run.locate(row.before),
        before,
        after,
        difference,
        differentPixels: row.pixels?.differentPixels,
        group: row.group,
        variant: row.variant,
        kind: row?.kind ?? null,
        proposed: row?.proposed ?? null,
        expressive: entry.expressive,
        note: row?.note?.after ?? row?.note?.before ?? null,
        commit: run.commit,
      };
      cards.push(card);
      cardsByCommit[commitIndex].push(card);
    }
    let groupOffset = 0;
    const commits = runs.map((run, commitIndex) => {
      const chosen = new Set(cardsByCommit[commitIndex].map(identity));
      const unpreviewed = embed
        ? []
        : run.full
            .filter(entry => !chosen.has(identity(entry)))
            .map(entry => ({
              source: entry.source,
              frame: entry.frame,
              status: entry.status,
              change: entry.change,
              origin: run.locate(entry),
            }));
      const groups = run.data.review.groups;
      const item = {
        commit: run.commit,
        changed: run.changed,
        counts: run.model.counts,
        cards: cardsByCommit[commitIndex],
        groups,
        groupOffset,
        unpreviewed,
        removed: run.model.sections.removed.map(entry => ({ ...entry, origin: run.locate(entry, true) })),
        moved: run.model.movePairs.map(({ before, after }) => ({
          before: run.locate(before, true),
          after: run.locate(after),
        })),
        failures: run.model.failures,
        captureExemptions: run.model.captureExemptions,
      };
      groupOffset += groups.length;
      return item;
    });
    const unpreviewed = commits.flatMap(item => item.unpreviewed);
    const single = runs.length === 1 ? runs[0].commit : null;
    const report = {
      title: label,
      theme,
      themePreference,
      base: single?.parent ?? null,
      head: single?.sha ?? null,
      currentKind: single ? 'revision' : 'commits',
      counts,
      cards,
      omitted: totalEntries - cards.length,
      unpreviewed,
      commits: embed ? runs.map(run => ({ ...run.commit, changed: run.changed })) : commits,
      failures: allFailures,
      captureExemptions: dedupeCaptureExemptions(runs.flatMap(run => run.model.captureExemptions ?? [])),
    };
    return {
      document: embed ? reviewEmbedDocument(report, assets(), target) : reviewDocument(report, assets()),
      unpreviewed: unpreviewed.length,
    };
  }

  if (target !== 'codex') return render(selected);
  return (
    codexTrim(
      selected,
      render,
      output => Buffer.byteLength(output.document) < codexEmbedByteLimit,
      item => item.entry.expressive,
    ) ?? {
      unpreviewed: 0,
      document:
        '<p>The review exceeds the Codex embed size limit. Generate the full review with <code>--format=html</code>.</p>',
    }
  );
}

function sumCounts(list) {
  const total = { added: 0, removed: 0, moved: 0, changed: 0, direct: 0, inherited: 0 };
  for (const counts of list) {
    for (const field of Object.keys(total)) total[field] += counts[field] ?? 0;
  }
  return total;
}

function dedupeWarnings(list) {
  const seen = new Set();
  const out = [];
  for (const warning of list) {
    const key = JSON.stringify([warning.code, warning.message]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(warning);
  }
  return out;
}

function dedupeCaptureExemptions(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = JSON.stringify([item.source, item.frame, item.reason]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

async function evaluateComparison(
  config,
  { base, head, sources = [], theme, stateDirectory, format, omitDifference, livePreview, scale, exact, sharedBrowser },
) {
  const options = {
    base,
    ...(head ? { head } : {}),
    theme,
    impacted: true,
    expressiveReview: true,
    json: true,
    'state-dir': stateDirectory,
    scale: scale ?? (livePreview ? 1 : 2),
    partScale: scale ?? 2,
    confirmRounding: livePreview && scale === undefined,
  };
  let model, built, baseConfig, afterConfig;
  const { data, warnings } = await withImpacted(config, sources, options, 'diff', async session => {
    baseConfig = session.diffInputs.before.config;
    afterConfig = session.diffInputs.after.config;
    let result;
    try {
      result = await diff(config, sources, options, {
        session,
        sharedBrowser,
        reviewFormat: format,
        omitDifference,
        livePreview,
        observe: exact ? null : observeUnchanged(session),
        onBuilt: value => {
          built = value;
        },
        onReview: value => {
          model = value;
        },
      });
    } catch (error) {
      if (error.code !== 'DIFF_FAILED' && !error.partialSourceFailures) throw error;
      result = { data: error.data, warnings: error.warnings };
    }
    const current = session.views[1];
    if (current.map.captureExemptions?.length) {
      const selected = [...new Set(current.map.captureExemptions.map(({ source }) => source))].filter(source =>
        current.built.has(source),
      );
      const sources = current.index.inventory.tsx;
      const { bindings } = await validateImplementationMap(current.config, current.map, {
        sources,
        selected,
        getBuild: source => current.built.get(source),
      });
      model.captureExemptions = inspectCaptureExemptions(current.config, current.map, {
        sources,
        built: current.built,
        bindings,
      }).active;
    }
    if (model.failures.length) model.complete = false;
    return result;
  });
  return { model, data, built, baseConfig, afterConfig, warnings };
}

function buildSelectionHtmlReview(
  selection,
  projectLabel,
  theme,
  locate,
  format,
  target,
  maxFrames = 0,
  themePreference = theme,
) {
  const embed = format === 'embed';
  const allItems = selection.items;
  const cap = embed ? maxEmbedCards : maxFrames;
  const selected =
    cap && allItems.length > cap
      ? [...allItems.filter(item => item.expressive), ...allItems.filter(item => !item.expressive)].slice(
          0,
          Math.max(cap, allItems.filter(item => item.expressive).length),
        )
      : allItems;
  const chosen = new Set(selected);
  const unpreviewed = embed
    ? []
    : allItems
        .filter(item => !chosen.has(item))
        .map(item => ({ source: item.source, frame: item.frame, status: 'selected', origin: locate(item) }));

  function render(entries) {
    const { compileFrame, assets } = compileSpecimens({ built: selection.built, theme, inlineArt: !embed });
    const cards = entries.map((item, index) => ({
      index,
      source: item.source,
      frame: item.frame,
      status: 'selected',
      origin: locate(item),
      before: null,
      after: compileFrame({ source: item.source, frame: item.frame }, item.size, 'after'),
      difference: null,
      kind: item.kind,
      proposed: item.proposed,
      group: item.group,
      variant: item.variant,
      expressive: item.expressive,
      note: item.note,
      exemptReason: item.exemptReason,
    }));
    const report = {
      title: projectLabel,
      theme,
      themePreference,
      base: null,
      head: null,
      currentKind: 'selection',
      selection: selection.query,
      counts: { selected: allItems.length },
      cards,
      omitted: allItems.length - entries.length,
      unpreviewed,
      groups: [],
      removed: [],
      moved: [],
      failures: selection.failures,
      captureExemptions: selection.captureExemptions,
    };
    return embed ? reviewEmbedDocument(report, assets(), target) : reviewDocument(report, assets());
  }

  const document =
    target === 'codex'
      ? codexTrim(
          selected,
          render,
          html => Buffer.byteLength(html) < codexEmbedByteLimit,
          item => Boolean(item.expressive),
        )
      : render(selected);
  return {
    document:
      document ??
      '<p>The review exceeds the Codex embed size limit. Generate the full review with <code>--format=html</code>.</p>',
    unpreviewed: unpreviewed.length,
  };
}

async function runSelectionReview(
  config,
  values,
  {
    log,
    sources,
    format,
    target,
    theme,
    themePreference,
    destination,
    viewer,
    linkData,
    linkWarnings,
    sharedBrowser,
    started,
  },
) {
  const selection = await collectSelection(config, {
    sources,
    frames: values.frame ?? [],
    groups: values.group ?? [],
    layers: values.layer ?? [],
    kinds: values.kind ?? [],
    exempt: Boolean(values.exempt),
    proposed: Boolean(values.proposed),
    title: values.title,
    theme,
    format,
    scale: values.scale,
    sharedBrowser,
  });
  const projectLabel = config.name ?? path.basename(config.root);
  const locate = sourceLocator(config, viewer, config);
  const maxFrames = values['max-frames'] === undefined ? 0 : Number(values['max-frames']);
  const temporary = `${destination}.${randomUUID()}.tmp`;
  await mkdir(path.dirname(destination), { recursive: true });
  let bytes,
    unpreviewed = null;
  try {
    if (format === 'png') {
      const browser = await sharedBrowser();
      const designDir = relative(config, config.design);
      await renderReviewSheet(
        browser,
        {
          label: projectLabel,
          selection: selection.query,
          items: selection.items,
          failures: selection.failures,
          captureExemptions: selection.captureExemptions,
        },
        theme,
        temporary,
        [],
        { before: designDir, after: designDir },
      );
    } else {
      const html = buildSelectionHtmlReview(
        selection,
        projectLabel,
        theme,
        locate,
        format,
        target,
        maxFrames,
        themePreference,
      );
      if (format === 'html') unpreviewed = html.unpreviewed;
      await writeFile(temporary, html.document);
    }
    ({ size: bytes } = await stat(temporary));
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
  const frames = selection.items.map(item => {
    const origin = locate(item);
    return {
      source: item.source,
      frame: item.frame,
      width: item.size.width,
      height: item.size.height,
      kind: item.kind ?? 'screen',
      proposed: item.proposed,
      group: item.group,
      variant: item.variant,
      expressive: item.expressive,
      exemptReason: item.exemptReason,
      note: item.note,
      href: origin.href,
    };
  });
  const expressive = selection.items
    .filter(item => item.expressive)
    .map(item => ({
      source: item.source,
      frame: item.frame,
      moment: item.expressive,
      status: 'selected',
    }));
  const counts = { selected: frames.length };
  const result = {
    path: destination,
    ...linkData,
    format,
    ...(target ? { target } : {}),
    base: null,
    current: { kind: 'selection', head: null },
    selection: selection.query,
    theme,
    counts,
    frames,
    expressiveFrames: expressive,
    mode: 'selection',
    complete: selection.complete,
    failures: selection.failures,
    bytes,
    ...(unpreviewed !== null ? { unpreviewed } : {}),
    generationMs: performance.now() - started,
  };
  if (selection.captureExemptions.length) {
    result.captureExemptions = selection.captureExemptions;
    result.counts.captureExemptions = selection.captureExemptions.length;
  }
  if (!values.json) {
    log(`${destination}\n${selection.label}: ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'}.`);
    if (result.captureExemptions) log(`Capture exemptions: ${result.captureExemptions.length}.`);
    if (result.expressiveFrames.length) log(`Signature moments: ${result.expressiveFrames.length} frames.`);
  }
  if (!result.complete)
    throw new CliError('SOURCE_BUILD_FAILED', 'Review contains source build failures.', {
      data: result,
      warnings: linkWarnings,
    });
  return { data: result, warnings: linkWarnings };
}

export function review(
  config,
  values,
  { log = console.log, stateDirectory, launchBrowser = launch, sources = [] } = {},
) {
  return withReviewBrowser(launchBrowser, sharedBrowser =>
    runReview(config, values, { log, stateDirectory, sharedBrowser, sources }),
  );
}

async function runReview(config, values, { log, stateDirectory, sharedBrowser, sources = [] }) {
  const started = performance.now();
  const format = values.format ?? 'html';
  const target = format === 'embed' ? (values.target ?? 'antigravity') : undefined;
  const htmlLike = format === 'html' || format === 'embed';
  const themePreference = values.theme ?? 'system';
  const [theme] = resolveThemes(themePreference);
  const filename = target === 'codex' ? 'review-codex-embed.html' : target ? 'review-embed.html' : `review.${format}`;
  const destination = path.resolve(config.root, values.out ?? path.join(config.output, filename));
  let viewer = null,
    linkData = {},
    linkWarnings = [];
  if (htmlLike) {
    const { viewer: hubViewer, data, warnings } = await hubReviewLocation(config, destination, { stateDirectory });
    linkData = data;
    linkWarnings = warnings;
    const projectURL = values['viewer-url'] ?? hubViewer;
    viewer = projectURL ? previewURL(projectURL, previewTarget({})) : null;
    if (viewer) viewer.search = '';
  }
  const omitDifference = Boolean(values['no-difference']);
  const livePreview = !values.exact && (format === 'embed' || (format === 'html' && omitDifference));
  const maxFrames = values['max-frames'] === undefined ? defaultHtmlCards : Number(values['max-frames']);
  const common = {
    sources,
    theme,
    stateDirectory,
    format,
    omitDifference,
    livePreview,
    scale: values.scale,
    exact: values.exact,
    sharedBrowser,
  };

  if (values.base === undefined && !values.commit?.length) {
    return runSelectionReview(config, values, {
      log,
      sources,
      format,
      target,
      theme,
      themePreference,
      destination,
      viewer,
      linkData,
      linkWarnings,
      sharedBrowser,
      started,
    });
  }

  if (values.commit?.length) {
    const resolved = [];
    const seen = new Set();
    for (const rev of values.commit) {
      const commit = await resolveCommit(config, rev);
      if (seen.has(commit.sha)) continue;
      seen.add(commit.sha);
      resolved.push(commit);
    }
    const runs = [];
    const allWarnings = [...linkWarnings];
    for (const commit of resolved) {
      const evaluated = await evaluateComparison(config, { ...common, base: commit.parent, head: commit.sha });
      const { added, changed, removed, moved } = evaluated.model.counts;
      runs.push({ commit, ...evaluated, changed: added + changed + removed + moved > 0 });
      allWarnings.push(...evaluated.warnings);
    }
    const warnings = dedupeWarnings(allWarnings);
    const label = runs[0]?.model.label ?? config.name ?? path.basename(config.root);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    await mkdir(path.dirname(destination), { recursive: true });
    let bytes,
      unpreviewed = null;
    try {
      if (format === 'png') {
        const browser = await sharedBrowser();
        await renderReviewSheet(
          browser,
          {
            label,
            commits: runs.map(run => ({
              commit: run.commit,
              model: run.model,
              frameOrder: run.data.comparisons,
              designDirs: {
                before: relative(run.baseConfig, run.baseConfig.design),
                after: relative(run.afterConfig, run.afterConfig.design),
              },
            })),
          },
          theme,
          temporary,
        );
      } else {
        const html = buildCommitsHtmlReview(
          runs,
          label,
          theme,
          viewer,
          config,
          format,
          target,
          omitDifference,
          maxFrames,
          themePreference,
        );
        if (format === 'html') unpreviewed = html.unpreviewed;
        await writeFile(temporary, html.document);
      }
      ({ size: bytes } = await stat(temporary));
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    const counts = sumCounts(runs.map(run => run.model.counts));
    const failures = runs.flatMap(run => run.model.failures.map(failure => ({ ...failure, commit: run.commit.sha })));
    const captureExemptions = dedupeCaptureExemptions(runs.flatMap(run => run.model.captureExemptions ?? []));
    const single = runs.length === 1 ? runs[0].commit : null;
    const commits = runs.map(run => ({
      rev: run.commit.rev,
      sha: run.commit.sha,
      parent: run.commit.parent,
      author: run.commit.author,
      date: run.commit.date,
      subject: run.commit.subject,
      changed: run.changed,
      counts: run.model.counts,
      groups: run.data.review.groups,
      failures: run.model.failures,
      structureMatches: run.data.structureMatches ?? 0,
      pixelComparisons: run.data.summary.comparisons,
    }));
    const result = {
      path: destination,
      ...linkData,
      format,
      ...(target ? { target } : {}),
      base: single ? { rev: `${single.rev}^1`, sha: single.parent } : null,
      current: single ? { kind: 'revision', head: single.sha } : { kind: 'commits', head: null },
      theme,
      counts,
      commits,
      expressiveFrames: runs.flatMap(run => expressiveFrames(run.model, run.commit.sha)),
      mode: values.exact ? 'exact' : 'hybrid',
      structureMatches: runs.reduce((sum, run) => sum + (run.data.structureMatches ?? 0), 0),
      pixelComparisons: runs.reduce((sum, run) => sum + run.data.summary.comparisons, 0),
      complete: runs.every(run => run.model.complete),
      failures,
      bytes,
      ...(unpreviewed !== null ? { unpreviewed } : {}),
      generationMs: performance.now() - started,
    };
    if (captureExemptions.length) {
      result.captureExemptions = captureExemptions;
      result.counts.captureExemptions = captureExemptions.length;
    }
    if (!values.json) {
      const changedCommits = runs.filter(run => run.changed).length;
      log(
        `${destination}\n${changedCommits}/${runs.length} ${runs.length === 1 ? 'commit' : 'commits'} with design changes: ${result.counts.added} added, ${result.counts.changed} changed, ${result.counts.removed} removed, ${result.counts.moved} moved.`,
      );
      if (result.captureExemptions) log(`Capture exemptions: ${result.captureExemptions.length}.`);
      if (result.expressiveFrames.length)
        log(`Signature moments for human approval: ${result.expressiveFrames.length} frames.`);
    }
    if (!result.complete)
      throw new CliError('SOURCE_BUILD_FAILED', 'Review contains source build failures.', { data: result, warnings });
    return { data: result, warnings };
  }

  const { model, data, built, baseConfig, afterConfig, warnings } = await evaluateComparison(config, {
    ...common,
    base: values.base,
    head: values.head,
  });
  warnings.push(...linkWarnings);
  const locate = htmlLike ? sourceLocator(config, viewer, afterConfig) : null;
  const temporary = `${destination}.${randomUUID()}.tmp`;
  await mkdir(path.dirname(destination), { recursive: true });
  let bytes,
    unpreviewed = null;
  try {
    if (format === 'png') {
      const browser = await sharedBrowser();
      const designDirs = {
        before: relative(baseConfig, baseConfig.design),
        after: relative(afterConfig, afterConfig.design),
      };
      await renderReviewSheet(browser, model, theme, temporary, data.comparisons, designDirs);
    } else {
      const html = buildHtmlReview(
        model,
        data,
        built,
        theme,
        locate,
        format,
        target,
        omitDifference,
        maxFrames,
        themePreference,
      );
      if (format === 'html') unpreviewed = html.unpreviewed;
      await writeFile(temporary, html.document);
    }
    ({ size: bytes } = await stat(temporary));
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
  const result = {
    path: destination,
    ...linkData,
    format,
    ...(target ? { target } : {}),
    base: model.base,
    current: model.current,
    theme,
    counts: model.counts,
    groups: data.review.groups,
    expressiveFrames: expressiveFrames(model),
    mode: values.exact ? 'exact' : 'hybrid',
    structureMatches: data.structureMatches ?? 0,
    pixelComparisons: data.summary.comparisons,
    complete: model.complete,
    failures: model.failures,
    bytes,
    timings: { ...data.impact?.timings, workMs: data.timings?.workMs },
    ...(unpreviewed !== null ? { unpreviewed } : {}),
    generationMs: performance.now() - started,
  };
  if (model.captureExemptions?.length) {
    result.captureExemptions = model.captureExemptions;
    result.counts.captureExemptions = model.captureExemptions.length;
  }
  if (!values.json) {
    log(
      `${destination}\n${result.counts.added} added, ${result.counts.changed} changed, ${result.counts.removed} removed, ${result.counts.moved} moved.`,
    );
    if (result.captureExemptions) log(`Capture exemptions: ${result.captureExemptions.length}.`);
    if (result.expressiveFrames.length)
      log(`Signature moments for human approval: ${result.expressiveFrames.length} frames.`);
  }
  if (!result.complete)
    throw new CliError('SOURCE_BUILD_FAILED', 'Review contains source build failures.', { data: result, warnings });
  return { data: result, warnings };
}

export function reviewFrameChanges(config, options, { launchBrowser = launch } = {}) {
  return withReviewBrowser(launchBrowser, sharedBrowser => runFrameChanges(config, options, sharedBrowser));
}

async function runFrameChanges(config, options, sharedBrowser) {
  const values = {
    ...options,
    theme: 'both',
    impacted: true,
    json: true,
    scale: options.scale ?? (options.exact ? 2 : 1),
    partScale: options.scale ?? 2,
    confirmRounding: !options.exact && options.scale === undefined,
  };
  let model;
  let dependencies;
  options.onProgress?.({ phase: 'Resolving frame inputs' });
  const { data } = await withImpacted(config, [], values, 'diff', async session => {
    options.onProgress?.({ phase: 'Comparing frame images' });
    dependencies = await liveDependencies(session.views, options.temporaryDirectory);
    try {
      return await diff(session.diffInputs.after.config, [], values, {
        session,
        sharedBrowser,
        reviewFormat: 'rows',
        livePreview: !options.exact,
        observe: options.exact ? null : observeUnchanged(session),
        onReview: value => {
          model = value;
        },
      });
    } catch (error) {
      if (error.code !== 'DIFF_FAILED' && !error.partialSourceFailures) throw error;
      return { data: error.data, warnings: error.warnings ?? [] };
    }
  });
  const rows = Object.values(model.sections)
    .flat()
    .map(({ source, frame, status, previousSource }) => {
      const former = previousSource && data.comparisons.find(c => c.source === source && c.frame === frame)?.before;
      return { source, frame, status, ...(former ? { former } : {}) };
    });
  for (const { before, after } of model.movePairs) rows.push({ ...after, status: 'moved', former: before });
  return { rows, complete: model.complete, failures: model.failures, dependencies };
}
