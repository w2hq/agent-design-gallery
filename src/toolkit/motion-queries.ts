import { labelResolver } from './motion-label.ts';
import { CliError } from '../cli-output.ts';
import { listSources, relative, selectSources, sourceDirectories, loadTokens } from './project.ts';
import { loadImplementationMap, validateImplementationMap } from './implementation-map.ts';
import { readMotion, motionRows, motionSummary, resolveMotionToken, timingRefs, transformRefs } from './motion.ts';
import { motionEvaluator } from './motion-check.ts';
import { buildSource } from './build.ts';
import { launch } from './browser.ts';
import { resolveThemes } from './theme.ts';

import type { Browser, Page } from 'playwright';
import type { ProjectConfig } from './config.ts';
import type { ImplementationBinding } from './implementation-map.ts';
import type { MotionEdge, MotionFinding, MotionRecord } from './motion.ts';
import type { Tokens } from './tokens.ts';

interface TransitionValues {
  transitions?: boolean;
  transition?: string;
  frame?: string | string[];
  theme?: string;
  explain?: boolean;
  json?: boolean;
}
interface TransitionData extends Record<string, unknown> {
  project: string;
  complete: boolean;
  motionVersion: number;
  mode: string;
  findings?: MotionFinding[];
}
async function labeled(config: ProjectConfig, records: MotionRecord[]) {
  const label = labelResolver(config);
  return Promise.all(records.map(async r => ({ id: r.edge.id, label: await label(r) })));
}
export function targetsFor(edge: MotionEdge, side: string) {
  const focus = edge.focus as { target?: MotionEdge['trigger']['target'] };
  return [
    ...(side === 'from' ? [edge.trigger.target] : focus.target ? [focus.target] : []),
    ...(edge.instant ?? []),
    ...edge.phases
      .flat()
      .filter(track => side === 'from' || track.mode !== 'exit')
      .flatMap(t => t.targets),
  ];
}
export function usesTiming(edge: MotionEdge, tokens: Tokens, names: readonly string[], themes: readonly string[]) {
  return [...timingRefs(edge), ...transformRefs(edge)].some(ref =>
    themes.some(theme =>
      resolveMotionToken(tokens, theme, ref.name, ref.kind).names.some(name => names.includes(name)),
    ),
  );
}
export async function tokenEdges(
  config: ProjectConfig,
  values: { token?: string; transitions?: boolean; theme?: string },
  data: Record<string, unknown>,
) {
  const graph = readMotion(config);
  if (!graph.records.length) {
    motionSummary(data, [], values.transitions);
    return;
  }
  const tokens = loadTokens(config),
    themes = resolveThemes(values.theme);
  const records = motionRows(graph.records.filter(r => r.valid && usesTiming(r.edge, tokens, [values.token!], themes)));
  motionSummary(
    data,
    values.transitions ? await labeled(config, records) : records.map(r => r.edge.id),
    values.transitions,
  );
}
export async function boundEdges(
  config: ProjectConfig,
  bindings: readonly ImplementationBinding[] | null | undefined,
  data: Record<string, unknown> & { query: { kind: string; source?: string; part?: string | null } },
  expanded = false,
) {
  const active = (bindings ?? []).filter(b => b.active);
  let ids = active.map(b => b.design.transition!);
  if (data.query.kind === 'part') {
    const { source, part } = data.query;
    if (!part) ids = active.filter(b => b.design.source === source).map(b => b.design.transition!);
    else if (ids.length) {
      const allowed = new Set(ids);
      ids = readMotion(config)
        .records.filter(
          r =>
            r.valid &&
            allowed.has(r.edge.id) &&
            ['from', 'to'].some(side => targetsFor(r.edge, side).some(t => t.part === source + '#' + part)),
        )
        .map(r => r.edge.id);
    }
  }
  const unique = [...new Set(ids)].sort();
  motionSummary(
    data,
    expanded && unique.length
      ? await labeled(config, motionRows(readMotion(config).records.filter(r => unique.includes(r.edge?.id))))
      : unique,
    expanded,
  );
}
async function behaviorMap(config: ProjectConfig, owner: string) {
  const map = await loadImplementationMap(config);
  const validated = await validateImplementationMap(config, map, {
    targetFilter: target => target.transition && target.source === owner,
    sources: listSources(config.design, sourceDirectories(config)).map(f => relative(config, f)),
  });
  return { map, ...validated };
}
export async function transitionQuery(
  config: ProjectConfig,
  command: string,
  args: string[],
  values: TransitionValues,
  log: (message: string) => void,
) {
  const graph = readMotion(config);
  const data: TransitionData = {
    project: config.root,
    complete: true,
    motionVersion: 1,
    mode: values.transitions ? 'transitions' : 'transition',
  };
  const label = labelResolver(config);
  if (values.transitions) {
    const [file] = selectSources(config, args, { write: false }),
      source = relative(config, file);
    const built = await buildSource(config, file, { write: false });
    if (!built.frames.some(f => f.name === values.frame))
      throw new CliError('FRAME_NOT_FOUND', 'Unknown frame ' + values.frame);
    const rows = motionRows(
      graph.records.filter(
        r => r.valid && [r.edge.from, r.edge.to].some(ref => ref.source === source && ref.frame === values.frame),
      ),
    );
    motionSummary(
      data,
      await Promise.all(
        rows.map(async r => ({
          id: r.edge.id,
          label: await label(r),
          from: r.edge.from,
          to: r.edge.to,
          input: r.edge.trigger.on,
          ...(r.edge.proposed ? { proposed: r.edge.proposed } : {}),
        })),
      ),
      true,
    );
  } else {
    const records = graph.ids.get(values.transition!) ?? [];
    if (!records.length) throw new CliError('MOTION_EDGE_NOT_FOUND', 'Unknown transition ' + values.transition + '.');
    if (records.length !== 1)
      throw new CliError('SOURCE_BUILD_FAILED', 'Conflicting transition ID ' + values.transition + '; run adg check.');
    const [r] = records,
      validated = await behaviorMap(config, r.owner);
    const bindings = validated.transitionBindings.filter(b => b.active && b.design.transition === r.edge.id);
    data.label = await label(r);
    if (command === 'owner') {
      data.query = { kind: 'transition', id: r.edge.id };
      data.bindings = bindings.map(b => ({
        selector: b.implementation,
        files: b.files,
        anchorLine: b.anchorLine,
        pointer: b.pointer,
      }));
      data.mappingFindings = validated.findings;
    } else {
      data.findings = graph.findings.filter(
        f => f.source === r.source && (f.pointer === r.pointer || f.pointer.startsWith(r.pointer + '/')),
      );
      data.edge = r.edge;
      if (r.valid) {
        let browser: Browser | undefined, page: Page | undefined;
        try {
          const evaluate = motionEvaluator(config, {
            flows: graph.flows,
            bindings,
            hasMap: validated.map.present,
            themes: resolveThemes(values.theme),
            getPage: async () => {
              browser ??= await launch();
              return (page ??= await browser.newPage());
            },
          });
          for (const peer of graph.records) {
            if (
              peer !== r &&
              peer.valid &&
              peer.edge.from.source === r.edge.from.source &&
              peer.edge.from.frame === r.edge.from.frame
            )
              await evaluate(peer);
          }
          const { detail, findings } = await evaluate(r);
          data.bound = detail.bound;
          data.themes = detail.themes;
          data.findings.push(...findings);
          if (!values.explain)
            for (const facts of Object.values(detail.themes)) {
              if (facts.limitations)
                facts.limitations = Object.fromEntries(
                  [...new Set((facts.limitations as { reason: string }[]).map(l => l.reason))].map(reason => [
                    reason,
                    (facts.limitations as { reason: string }[]).filter(l => l.reason === reason).length,
                  ]),
                );
              for (const k of ['pairs', 'targets', 'tracks', 'ambiguous', 'conflicts'] as const) delete facts[k];
            }
        } finally {
          await browser?.close();
        }
      }
    }
  }
  if (!values.json) log(JSON.stringify(data, null, 2));
  return { data, warnings: [] };
}
