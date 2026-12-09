import path from 'node:path';
import { relative, sourceDirectories, sourceFeature } from './project.ts';
import { frameOwners } from './source-facts.ts';

import type { ProjectConfig } from './config.ts';
import type { MotionFrameRef as FrameRef } from './motion.ts';

interface MoveFrame {
  owners?: ReturnType<typeof frameOwners>;
  html?: string;
}
interface MoveRow<Frame extends MoveFrame = MoveFrame> extends FrameRef {
  status: string;
  before?: Frame | null;
  after?: Frame | null;
  matchCandidates: FrameRef[];
}
interface MoveInputs {
  renames?: readonly { before: string | null; after: string | null }[];
  before: { config: Pick<ProjectConfig, 'design' | 'root' | 'sources'> };
  after: { config: Pick<ProjectConfig, 'design' | 'root' | 'sources'> };
}
type Relation = (old: MoveRow, current: MoveRow) => boolean;
interface MovePair<Row> {
  old: Row;
  current: Row;
}

function sourcePaths(config: MoveInputs['before']['config']) {
  const design = relative(config, config.design),
    layers = sourceDirectories(config);
  const designPath = (source: string) => path.posix.relative(design, source);
  return { designPath, featurePath: (source: string) => sourceFeature(designPath(source), layers) };
}

function sourceRelations(inputs: MoveInputs): Relation[] {
  const renames = new Map(inputs.renames?.map(rename => [rename.before, rename.after]));
  const before = sourcePaths(inputs.before.config),
    after = sourcePaths(inputs.after.config);
  const owned = new Map<MoveRow, Set<string>>();
  const partNames = (row: MoveRow, { designPath, featurePath }: ReturnType<typeof sourcePaths>, frame: MoveFrame) => {
    if (!owned.has(row)) {
      const source = designPath(row.source),
        feature = featurePath(row.source);
      const owners = frame.owners ?? frameOwners(frame.html ?? '');
      owned.set(
        row,
        new Set(
          owners
            .filter(owner => owner.source === source || (feature !== source && owner.source.startsWith(feature + '/')))
            .map(owner => owner.export),
        ),
      );
    }
    return owned.get(row)!;
  };
  return [
    (old, current) => renames.get(old.source) === current.source,
    (old, current) => {
      const feature = after.featurePath(current.source);
      return feature !== after.designPath(current.source) && before.designPath(old.source) === feature + '.tsx';
    },
    (old, current) => {
      const currentParts = partNames(current, after, current.after!);
      return [...partNames(old, before, old.before!)].some(name => currentParts.has(name));
    },
  ];
}

export async function pairFrameMoves<Row extends MoveRow, Hash>(
  rows: readonly Row[],
  inputs: MoveInputs,
  fingerprint: (rows: Row[], theme: string) => Promise<ReadonlyMap<Row, Hash>>,
  themes: readonly string[] = ['light', 'dark'],
) {
  const additions = rows.filter(row => row.status === 'added');
  const removals = rows.filter(row => row.status === 'removed');
  if (!additions.length || !removals.length) return rows;
  const added = new Map<string, Row[]>(),
    pending = new Set<MovePair<Row>>();
  for (const row of additions) {
    const group = added.get(row.frame) ?? [];
    group.push(row);
    added.set(row.frame, group);
  }
  for (const old of removals) {
    for (const current of added.get(old.frame) ?? []) {
      if (old.source !== current.source) pending.add({ old, current });
    }
  }
  const removed = new Set<Row>(),
    paired = new Map<Row, Row>(),
    ambiguous = new Map<Row, FrameRef[]>();
  const addCandidate = (row: Row, candidate: Row) => {
    const candidates = ambiguous.get(row) ?? [];
    candidates.push({ source: candidate.source, frame: candidate.frame });
    ambiguous.set(row, candidates);
  };
  function resolve(edges: Set<MovePair<Row>>, related: Relation) {
    const candidates = [...edges].filter(({ old, current }) => related(old, current));
    const left = new Map<Row, number>(),
      right = new Map<Row, number>();
    for (const { old, current } of candidates) {
      left.set(old, (left.get(old) ?? 0) + 1);
      right.set(current, (right.get(current) ?? 0) + 1);
    }
    for (const { old, current } of candidates) {
      if (left.get(old) === 1 && right.get(current) === 1) {
        removed.add(old);
        paired.set(current, {
          ...current,
          before: old.before,
          previousSource: old.source,
          previousFrame: old.frame,
          status: 'matched',
          matchKind: 'exact',
          matchCandidates: [],
          change: { kind: 'direct', causes: [old.source, current.source].sort() },
        });
      } else {
        addCandidate(old, current);
        addCandidate(current, old);
      }
    }
    for (const edge of edges) if (left.has(edge.old) || right.has(edge.current)) edges.delete(edge);
  }

  const relations = sourceRelations(inputs);
  const fingerprints = new Map(themes.map(theme => [theme, new Map<Row, Hash | undefined>()]));
  async function capture(candidates: readonly Row[], theme: string) {
    const saved = fingerprints.get(theme)!;
    const missing = [...new Set(candidates)].filter(row => !saved.has(row));
    if (missing.length) {
      const captured = await fingerprint(missing, theme);
      for (const row of missing) saved.set(row, captured.get(row));
    }
    return saved;
  }
  const endpoints = (edges: Set<MovePair<Row>>) => [...edges].flatMap(({ old, current }) => [old, current]);
  const identical =
    (saved: ReadonlyMap<MoveRow, Hash | undefined>): Relation =>
    (old, current) =>
      saved.get(old) !== undefined && saved.get(old) === saved.get(current);

  for (const related of relations) resolve(pending, related);
  if (pending.size) {
    const sameFirst = identical(await capture(endpoints(pending), themes[0]));
    for (const edge of pending) if (!sameFirst(edge.old, edge.current)) pending.delete(edge);
    if (pending.size) resolve(pending, identical(await capture(endpoints(pending), themes[1])));
  }

  const oldUnpaired = removals.filter(row => !removed.has(row));
  const currentUnpaired = additions.filter(row => !paired.has(row));
  if (oldUnpaired.length && currentUnpaired.length) {
    const first = await capture([...oldUnpaired, ...currentUnpaired], themes[0]);
    const byRender = new Map<Hash, Row[]>();
    for (const current of currentUnpaired) {
      const key = first.get(current);
      if (key === undefined) continue;
      const group = byRender.get(key) ?? [];
      group.push(current);
      byRender.set(key, group);
    }
    const renamed = new Set<MovePair<Row>>();
    for (const old of oldUnpaired) {
      for (const current of byRender.get(first.get(old)!) ?? []) {
        if (old.frame !== current.frame) renamed.add({ old, current });
      }
    }
    if (renamed.size) {
      const sameSecond = identical(await capture(endpoints(renamed), themes[1]));
      for (const edge of renamed) if (!sameSecond(edge.old, edge.current)) renamed.delete(edge);
      for (const related of relations) resolve(renamed, related);
      resolve(renamed, () => true);
    }
  }
  const identity = ({ source, frame }: FrameRef) => JSON.stringify([source, frame]);
  const moved = new Set([...removed, ...paired.keys()].map(identity));
  return rows.flatMap(row => {
    if (removed.has(row)) return [];
    if (paired.has(row)) return [paired.get(row)!];
    const entries = [...row.matchCandidates, ...(ambiguous.get(row) ?? [])];
    const candidates = new Map(
      entries.map(candidate => [identity(candidate), candidate] as const).filter(([key]) => !moved.has(key)),
    );
    if (!ambiguous.has(row) && candidates.size === row.matchCandidates.length) return [row];
    return [
      {
        ...row,
        matchCandidates: [...candidates.values()],
        matchKind: candidates.size ? 'renamed_or_unknown' : 'unmatched',
      },
    ];
  });
}
