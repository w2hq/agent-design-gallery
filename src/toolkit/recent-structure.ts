import type { ProjectConfig } from './config.ts';
import type { ImpactRow, ImpactSession } from './impact.ts';
import type { IndexedFrame } from './project-index.ts';
import { declarations } from './frame-declarations.ts';
import path from 'node:path';
import { liveDependencies } from './input-generation.ts';
import { readFile } from 'node:fs/promises';
import { prepareImpactInputs } from './impact-inputs.ts';
import { canonicalBytes } from './impact-proof.ts';
import { impact } from './impact.ts';
import { openProjectIndex } from './project-index.ts';
import { readGroups, relative, sourceFeature } from './project.ts';

interface StructureRow {
  source: string;
  frame: string;
  status: string;
  chapter?: string;
  former?: { source: string; frame: string };
  causes?: string[];
}
type StructureProjection = {
  rows: StructureRow[];
  globalCauses: (string | null)[];
  dependencies: Awaited<ReturnType<typeof liveDependencies>>;
  failures: ImpactSession['data']['failures'];
  complete: boolean;
};
const lexical = (a: string | null, b: string | null) => (String(a) < String(b) ? -1 : Number(String(a) > String(b)));

function inventoryMoves(rows: ImpactRow[], renames: ReadonlyMap<string | null, string | null>, complete: boolean) {
  const removed = rows.filter(r => r.status === 'removed'),
    added = rows.filter(r => r.status === 'added');
  const paired = new Map<ImpactRow, ImpactRow>(),
    consumed = new Set<ImpactRow>();
  const afterById = new Map(added.map(r => [JSON.stringify([r.source, r.frame]), r]));
  for (const old of removed) {
    const next = afterById.get(JSON.stringify([renames.get(old.source), old.frame]));
    if (next) {
      paired.set(next, old);
      consumed.add(old);
    }
  }
  if (!complete) return { paired, consumed };
  const before = new Map<string, ImpactRow | null>(),
    after = new Map<string, ImpactRow | null>();
  for (const row of rows) {
    if (row.before) before.set(row.frame, before.has(row.frame) ? null : row);
    if (row.after) after.set(row.frame, after.has(row.frame) ? null : row);
  }
  for (const old of removed) {
    const next = after.get(old.frame);
    if (!consumed.has(old) && before.get(old.frame) === old && next?.status === 'added' && !paired.has(next)) {
      paired.set(next, old);
      consumed.add(old);
    }
  }
  return { paired, consumed };
}

export async function structuralChanges(
  config: ProjectConfig,
  options: Parameters<typeof prepareImpactInputs>[1] & { head?: string; temporaryDirectory?: string },
) {
  const started = performance.now();
  const inputs = await prepareImpactInputs(config, options);
  const endpoints = [inputs.session.before, inputs.session.after];
  const policy = ({ config: c }: { config: ProjectConfig }) =>
    canonicalBytes({
      sources: c.sources,
      design: relative(c, c.design),
      arch: c.arch && relative(c, c.arch),
      check: c.check,
      diff: c.diff,
    });
  if (
    options.head &&
    !inputs.session.globalChanges.length &&
    policy(endpoints[0]) === policy(endpoints[1]) &&
    inputs.session.changes
      .flatMap(c => [c.before, c.after])
      .filter((file): file is string => Boolean(file))
      .every(
        file =>
          /\.(md|txt)$/i.test(file) &&
          endpoints.every(
            ({ config: c, sources }) =>
              !sources.has(file) &&
              !file.startsWith(relative(c, c.design) + '/') &&
              !(c.arch && file.startsWith(relative(c, c.arch) + '/')),
          ),
      )
  ) {
    await inputs.close();
    return {
      rows: [],
      globalCauses: [],
      dependencies: [],
      failures: [],
      complete: true,
      timings: { prepareMs: performance.now() - started },
    };
  }
  let projection!: StructureProjection;
  const { data } = await impact(
    config,
    { ...options, json: true },
    {
      prepareInputs: async () => inputs,
      tolerateSourceFailures: true,
      openIndex: (config, opts) => openProjectIndex(config, { ...opts, frameOrigins: true }),
      async consume({ views, rows, data, assessments, inputs }) {
        const facts = new Map(data.facts.map(f => [f.id, f]));
        const globalCauses = [
          ...new Set(
            data.changes.filter(c => ['config', 'environment'].includes(c.role)).map(c => c.after ?? c.before),
          ),
        ].sort(lexical);
        const changed = new Set(data.facts.filter(f => ['source', 'architecture'].includes(f.kind)).map(f => f.source));
        const sides = await Promise.all(
          views.map(async view => {
            const { config } = view,
              code = new Map<string, ReturnType<typeof declarations>>(),
              chapters = new Map<string, string>();
            for (const group of readGroups(config.design, config.sources))
              for (const file of group.assets)
                chapters.set(relative(config, path.join(config.design, file)), group.title);
            for (const file of changed) {
              if (!file?.endsWith('.tsx') || !view.index.inventory.tsx.includes(file)) continue;
              if (data.failures.some(f => f.source === file)) continue;
              code.set(file, declarations(await readFile(path.join(config.root, file), 'utf8')));
            }
            const frames = new Map<string, Map<string, IndexedFrame>>();
            for (const [source, built] of view.built) frames.set(source, new Map(built.frames.map(f => [f.name, f])));
            const feature = (file: string) =>
              sourceFeature(path.posix.relative(relative(config, config.design), file), config.sources);
            return { code, chapters, frames, feature };
          }),
        );
        const result: StructureRow[] = [];
        const renames = new Map(inputs!.session.renames.map(r => [r.before, r.after]));
        const { paired, consumed } = inventoryMoves(rows, renames, !data.failures.length);
        const changedPaths = new Set(inputs!.session.changes.flatMap(c => [c.before, c.after]));
        for (const row of rows) {
          if (consumed.has(row)) continue;
          const { source, frame } = row,
            entry: StructureRow = { source, frame, status: row.status };
          const chapter = sides[row.after ? 1 : 0].chapters.get(source);
          if (chapter) entry.chapter = chapter;
          if (row.status !== 'matched') {
            const old = paired.get(row);
            if (old) Object.assign(entry, { status: 'moved', former: { source: old.source, frame: old.frame } });
            result.push(entry);
            continue;
          }
          const causes = new Set<string>();
          const inputsChanged = ['light', 'dark']
            .map(t => assessments.get(JSON.stringify([source, frame, t])))
            .filter(a => a && a.disposition !== 'proven_unaffected');
          for (const assessment of inputsChanged)
            for (const reason of assessment!.reasons) {
              const fact = facts.get(reason.fact);
              if (!fact?.source || reason.scope === 'support') continue;
              if (
                fact.source !== source &&
                ['token', 'source', 'global_css'].includes(fact.kind) &&
                (fact.kind !== 'global_css' ||
                  views.some(v => v.facts.get(source)?.dependencies.includes(fact.source!)))
              )
                causes.add(fact.source);
              if (fact.kind === 'architecture')
                for (const i of fact.pathIndexes) {
                  const file = path.posix.relative(
                    inputs!.projectPrefix || '.',
                    (data.changes[i].after ?? data.changes[i].before)!,
                  );
                  if (file !== source) causes.add(file);
                }
            }
          const [old, current] = sides.map(s => s.frames.get(source)?.get(frame));
          const fragments = sides.map((side, i) => {
            const declared = i ? current : old,
              loc = declared?.declaration;
            return loc && side.code.get(loc.source)?.site(loc);
          });
          let direct = fragments[0] !== fragments[1];
          const owners = [...(row.before!.parts ?? []), ...(row.after!.parts ?? [])];
          for (const { source: file, part } of owners) {
            if (!changed.has(file)) continue;
            if (sides[0].code.get(file)?.part(part) === sides[1].code.get(file)?.part(part)) continue;
            if (sides[1].feature(file) === sides[1].feature(source)) direct = true;
          }
          const ownChanged = changedPaths.has(source);
          if (ownChanged && !causes.size && (source.endsWith('.mmd') || localFrame(old) !== localFrame(current)))
            direct = true;
          if (!direct && !causes.size) continue;
          result.push({ ...entry, status: 'changed', ...(!direct ? { causes: [...causes].sort(lexical) } : {}) });
        }
        projection = {
          rows: result,
          globalCauses,
          complete: !data.failures.length,
          failures: data.failures,
          dependencies: await liveDependencies(views, options.temporaryDirectory!),
        };
      },
    },
  );
  return { ...projection, timings: { ...data.timings, totalMs: performance.now() - started } };
}
function localFrame(frame: IndexedFrame | undefined) {
  if (!frame) return '';
  const { declaration: _declaration, document: _document, ...props } = frame;
  return JSON.stringify(props);
}
