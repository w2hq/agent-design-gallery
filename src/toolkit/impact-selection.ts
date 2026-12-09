import { CliError } from '../cli-output.ts';
import { impact } from './impact.ts';
import { selectedSources } from './diff-inputs.ts';
import { groupImpactFrames } from './impact-output.ts';
import { commandFailure } from './results.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveThemes } from './theme.ts';

import type { ProjectConfig } from './config.ts';
import type { ImpactRow, ImpactSession, ImpactWarning } from './impact.ts';
import type { Theme } from './theme.ts';
import type { prepareDiffInputs } from './diff-inputs.ts';

type DiffInputs = NonNullable<ImpactSession['inputs']>['session'];
interface SelectionOptions extends Omit<NonNullable<Parameters<typeof prepareDiffInputs>[2]>, 'frame'> {
  base?: string;
  head?: string;
  theme?: string;
  frame?: string | string[];
  'state-dir'?: string;
  'out-dir'?: string;
  explain?: boolean;
  expressiveReview?: boolean;
  scale?: string | number;
}
interface ImpactSelection {
  query: ImpactSession['data']['query'];
  facts: ImpactSession['data']['facts'];
  frames: ReturnType<typeof groupImpactFrames>;
  timings: ImpactSession['data']['timings'];
  coverage: {
    scope: string;
    basis: string;
    expectedRows: number;
    renderedRows: number;
    provenRows: number;
    uncoveredRows: number;
    deletedRows: number;
    exclusions: Record<string, number>;
    proofComplete: boolean;
  };
}
interface SelectedImpactSession extends ImpactSession {
  selection: ImpactSelection;
  sources: string[];
  chosen: ImpactRow[];
  themes: Theme[];
  scheduled: (row: ImpactRow, theme: Theme) => boolean | string | null | undefined;
  diffInputs: Omit<DiffInputs, 'changes'> & {
    changes: Record<string, string | null>[];
  };
}
interface WorkData {
  complete: boolean;
  verdict?: string | null;
  summary: { comparisons: number; supportComparisons: number; evaluations: number; frames: number };
  captures: unknown[];
  comparisons?: { previousSource?: string }[];
  motion?: { count: number };
  impact?: ImpactSelection;
  timings?: Record<string, number>;
  reportPath?: string | null;
  indexPath?: string | null;
}
interface WorkFailure extends Error {
  code?: string;
  data?: WorkData;
  warnings?: unknown[];
  partialSourceFailures?: boolean;
}
interface WorkResult {
  data?: unknown;
  warnings: unknown[];
}

export const impactRowKey = (row: Pick<ImpactRow, 'source' | 'frame'>, theme: string) =>
  JSON.stringify([row.source, row.frame, theme]);

export async function withImpacted<Result extends WorkResult>(
  config: ProjectConfig,
  args: string[],
  options: SelectionOptions,
  command: string,
  work: (session: SelectedImpactSession) => Result | Promise<Result>,
) {
  const themes = resolveThemes(options.theme);
  options = { ...options, theme: themes.length === 2 ? 'both' : themes[0] };
  const frameFilter =
    options.frame === undefined
      ? null
      : [...new Set((Array.isArray(options.frame) ? options.frame : [options.frame]).filter(v => v !== undefined))];
  if (
    typeof options.base !== 'string' ||
    !options.base.trim() ||
    frameFilter?.some(name => typeof name !== 'string' || !name.trim())
  )
    throw new CliError('USAGE_INVALID', 'Choose --impacted --base=<rev> and a valid frame/theme selection.');
  let outcome: { data?: WorkData; warnings: unknown[] } | undefined,
    failure: WorkFailure | undefined,
    selection: ImpactSelection | undefined,
    workMs = 0;
  const warnings: ImpactWarning[] = [];
  function discardProofs() {
    if (selection) {
      selection.coverage.proofComplete = false;
      selection.coverage.uncoveredRows += selection.coverage.provenRows;
      selection.coverage.provenRows = 0;
      selection.coverage.scope = 'partial';
      selection.coverage.basis = command === 'check' || command === 'compare' ? 'selected' : 'rendered';
      for (const group of selection.frames)
        for (const row of group.rows)
          if (row.proof) {
            delete row.proof;
            row.disposition = 'unassessed';
            row.unassessedReasons = ['incomplete_identity'];
          }
    }
    if (outcome?.data && 'verdict' in outcome.data) outcome.data.verdict = null;
  }
  try {
    const plan = await impact(
      config,
      {
        base: options.base,
        head: options.head,
        openRevision: options.openRevision,
        temporaryDirectory: options.temporaryDirectory,
        json: true,
        'state-dir': options['state-dir'],
        'out-dir': options['out-dir'],
        explain: options.explain,
        ...(args.length ? { restrictSources: args } : {}),
      },
      {
        verifyAfterConsume: command !== 'compare',
        consume: async session => {
          const { rows, views, assessments, inputs, data } = session as SelectedImpactSession;
          const selectedSession = session as SelectedImpactSession;
          const sources = await selectedSources(
            views[1].config,
            views[0].config,
            views[1].config.root,
            new Set([...rows.map(row => row.source), ...data.failures.map(failure => failure.source)]),
            args,
          );
          const failures = data.failures.filter(failure => sources.includes(failure.source));
          const chosen = rows.filter(
            row => sources.includes(row.source) && (!frameFilter || frameFilter.includes(row.frame)),
          );
          if (frameFilter && !chosen.length && !failures.length) {
            throw new CliError(
              'FRAME_NOT_FOUND',
              `Unknown frame ${frameFilter[0]}; choose a frame present on either side.`,
            );
          }
          const universe = command === 'render' ? themes : (['light', 'dark'] as const);
          const exclusions = {
            source_filter: 0,
            frame_filter: 0,
            theme_filter: 0,
            hypothetical_input: 0,
            not_checked: 0,
          };
          for (const row of rows)
            for (const theme of universe) {
              if (!sources.includes(row.source)) exclusions.source_filter++;
              else if (frameFilter && !frameFilter.includes(row.frame)) exclusions.frame_filter++;
              else if (!themes.includes(theme)) exclusions.theme_filter++;
            }
          selection = {
            query: data.query,
            facts: data.facts,
            frames: groupImpactFrames(
              data.frames
                .filter(frame => chosen.some(row => row.source === frame.ref.source && row.frame === frame.ref.frame))
                .map(frame => ({ ...frame, themes: frame.themes.filter(row => themes.includes(row.theme)) }))
                .filter(frame => frame.themes.length),
              { explain: !!options.explain },
            ),
            coverage: {
              scope: 'partial',
              basis: command === 'check' || command === 'compare' ? 'selected' : 'proven',
              expectedRows: rows.length * universe.length,
              renderedRows: 0,
              provenRows: 0,
              uncoveredRows: 0,
              deletedRows: 0,
              exclusions,
              proofComplete: false,
            },
            timings: data.timings,
          };
          const usedFacts = new Set(
            selection.frames.flatMap(group =>
              group.rows.flatMap(row => (row.reasons ?? []).map(reason => reason.fact)),
            ),
          );
          selection.facts = data.facts.filter(fact => usedFacts.has(fact.id));
          const selected = new Set(chosen.flatMap(row => themes.map(theme => impactRowKey(row, theme))));
          const renderRow = (row: ImpactRow, theme: Theme) =>
            assessments.get(impactRowKey(row, theme))?.disposition === 'render';
          const scheduled = (row: ImpactRow, theme: Theme) =>
            selected.has(impactRowKey(row, theme)) &&
            (renderRow(row, theme) ||
              (command === 'diff' && themes.length === 2 && themes.some(other => renderRow(row, other))) ||
              (options.expressiveReview &&
                row.after &&
                (row.after.expressive || row.before?.expressive) &&
                universe.some(other => renderRow(row, other))));
          for (const row of chosen)
            for (const theme of themes) {
              if (row.status === 'removed') selection.coverage.deletedRows++;
              if (
                !scheduled(row, theme) &&
                assessments.get(impactRowKey(row, theme))!.disposition === 'proven_unaffected'
              ) {
                if (command === 'check' || command === 'compare') exclusions.not_checked++;
                else selection.coverage.provenRows++;
              }
            }
          const finalize = (data: WorkData) => {
            const coverage = selection!.coverage;
            coverage.renderedRows =
              command === 'diff'
                ? data.summary.comparisons + data.summary.supportComparisons
                : command === 'check'
                  ? data.summary.evaluations
                  : command === 'compare'
                    ? data.summary.frames
                    : data.captures.length;
            if (command === 'diff') {
              const pairedRows = (data.comparisons ?? []).filter(row => row.previousSource).length;
              coverage.renderedRows += pairedRows;
              coverage.deletedRows -= pairedRows;
            }
            const deleted = command === 'render' ? coverage.deletedRows : 0;
            coverage.uncoveredRows = Math.max(
              0,
              coverage.expectedRows - coverage.renderedRows - coverage.provenRows - deleted,
            );
            const themeRestricted = command !== 'render' && themes.length !== 2;
            coverage.scope = failures.length
              ? 'partial'
              : !coverage.expectedRows
                ? 'empty'
                : coverage.uncoveredRows || args.length || frameFilter !== null || themeRestricted
                  ? 'partial'
                  : 'full';
            coverage.basis =
              command === 'check' || command === 'compare'
                ? 'selected'
                : coverage.renderedRows
                  ? coverage.provenRows
                    ? 'rendered_and_proven'
                    : 'rendered'
                  : coverage.provenRows
                    ? 'proven'
                    : 'selected';
            data.impact = selection;
          };
          const next = [
            {
              argv: [
                'adg',
                command,
                ...(command === 'diff'
                  ? [`--base=${options.base}`]
                  : command === 'check'
                    ? ['--read-only']
                    : command === 'compare'
                      ? ['--all']
                      : []),
                ...(command === 'render' && themes.length === 2 ? ['--theme=both'] : []),
                ...(options.scale !== undefined && !['check', 'compare'].includes(command)
                  ? [`--scale=${options.scale}`]
                  : []),
                '--json',
              ],
              reason: 'Evaluate the full project without impact filtering.',
            },
          ];
          selectedSession.selection = selection;
          selectedSession.sources = sources;
          selectedSession.chosen = chosen;
          selectedSession.themes = themes;
          selectedSession.scheduled = scheduled;
          selectedSession.diffInputs = {
            ...inputs!.session,
            sources,
            changes: inputs!.changes.map(change =>
              Object.fromEntries(
                (['before', 'after'] as const).map(side => [
                  side,
                  change[side] === null ? null : path.posix.relative(inputs!.projectPrefix || '.', change[side]!),
                ]),
              ),
            ),
            close: async () => {},
            buildFrames: async ({ browser, deferParts }: NonNullable<Parameters<DiffInputs['buildFrames']>[0]>) =>
              inputs!.session.buildFrames({
                browser,
                deferParts,
                materialized: views.map(view => view.built),
                failures,
                frame: frameFilter?.length === 1 ? frameFilter[0] : undefined,
                sources: [
                  ...new Set(chosen.filter(row => themes.some(theme => scheduled(row, theme))).map(row => row.source)),
                ],
              }),
          };
          const workStarted = performance.now();
          try {
            outcome = (await work(selectedSession)) as { data?: WorkData; warnings: unknown[] };
          } catch (cause) {
            failure = cause as WorkFailure;
            outcome = { data: failure.data, warnings: failure.warnings ?? [] };
          }
          workMs = performance.now() - workStarted;
          if (outcome?.data) {
            finalize(outcome.data);
            if (selection.coverage.scope === 'partial')
              warnings.push({
                code: 'IMPACT_COVERAGE_PARTIAL',
                message: 'Impact selection has partial frame/theme coverage.',
                next,
              });
            if (
              !failure &&
              !outcome.data.motion?.count &&
              !chosen.some(row => (command === 'diff' || row.after) && themes.some(theme => scheduled(row, theme)))
            )
              warnings.push({
                code: 'IMPACT_NO_CHANGES',
                message: 'No capture or browser-evaluation jobs were scheduled.',
                next,
              });
          }
          if (
            failure &&
            !['CHECK_FAILED', 'DIFF_FAILED', 'COMPARE_FAILED'].includes(failure.code!) &&
            !(command === 'diff' && failure.partialSourceFailures === true)
          )
            throw failure;
        },
        tolerateSourceFailures: command === 'diff',
      },
    );
    warnings.push(...plan.warnings.filter(w => !['IMPACT_NO_CHANGES', 'IMPACT_NO_MATCH'].includes(w.code)));
    if (selection) selection.coverage.proofComplete = !plan.data.failures.length;
    if (outcome?.data)
      outcome.data.timings = {
        ...outcome.data.timings,
        impactMs: plan.data.timings.totalMs - workMs,
        workMs,
        materializeMs: plan.data.timings.materializeMs,
        proofMs: plan.data.timings.proofMs,
        totalMs: plan.data.timings.totalMs,
      };
  } catch (cause) {
    discardProofs();
    if (failure) delete failure.partialSourceFailures;
    if (!outcome?.data) (cause as { data?: unknown }).data = null;
    failure = outcome?.data ? (commandFailure(cause, outcome.data, warnings) as WorkFailure) : (cause as WorkFailure);
  }
  if (outcome) outcome.warnings = [...new Set([...outcome.warnings, ...warnings])];
  if (outcome?.data?.reportPath) {
    try {
      await mkdir(path.dirname(outcome.data.reportPath), { recursive: true });
      await writeFile(outcome.data.reportPath, JSON.stringify(outcome.data, null, 2) + '\n');
    } catch (cause) {
      discardProofs();
      outcome.data.reportPath = null;
      if ('indexPath' in outcome.data) outcome.data.indexPath = null;
      failure = commandFailure(cause, outcome.data, outcome.warnings) as WorkFailure;
      delete failure.partialSourceFailures;
    }
  }
  if (failure) {
    if (outcome?.data) failure = commandFailure(failure, outcome.data, outcome.warnings) as WorkFailure;
    throw failure;
  }
  return outcome as Result;
}
