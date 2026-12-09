import type { MotionFrameRef } from './motion.ts';
import type { Theme } from './theme.ts';
import type { equalProof } from './impact-proof.ts';

export interface ImpactReason {
  fact: string;
  class: string;
  scope: string;
  sides: string[];
  count: number;
  witness?: {
    origin: string;
    source: string | null;
    part: string | null;
    token: string | null;
    via: string[];
    mappingPointer: string | null;
  };
}
export interface ImpactAssessment {
  theme: Theme;
  candidate: boolean;
  disposition: 'render' | 'proven_unaffected' | 'unassessed';
  reasons: ImpactReason[];
  proof: ReturnType<typeof equalProof>;
  unassessedReasons: string[];
}
export interface ImpactFrame {
  ref: MotionFrameRef;
  status: string;
  matchKind: string | null;
  matchCandidates: MotionFrameRef[];
  themes: ImpactAssessment[];
}
type OutputRecord = Partial<Omit<ImpactAssessment, 'theme' | 'proof'>> & {
  proof?: NonNullable<ImpactAssessment['proof']>;
};
type OutputRow = OutputRecord & { themes: Theme[] };
interface OutputGroup {
  source: string;
  status: string;
  matchKind?: string | null;
  matchCandidates?: MotionFrameRef[];
  frames: string[];
  rows: OutputRow[];
}

const present = <T extends object>(object: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(object).filter(
      ([, value]) => value !== null && value !== undefined && (!Array.isArray(value) || value.length),
    ),
  ) as Partial<T>;

function record(row: ImpactAssessment, explain: boolean): OutputRecord {
  return present({
    candidate: row.candidate,
    disposition: row.disposition,
    reasons: row.reasons.map(({ witness, ...reason }) => ({
      ...reason,
      ...(explain && witness ? { witness: present(witness) as ImpactReason['witness'] } : {}),
    })),
    proof: (row.proof
      ? present({ ...row.proof, projection: explain ? row.proof.projection : undefined })
      : null) as OutputRecord['proof'],
    unassessedReasons: row.unassessedReasons,
  });
}

function identity(row: OutputRecord) {
  const { proof, reasons, ...rest } = row;
  return {
    ...rest,
    ...(proof ? { proof: Object.fromEntries(Object.entries(proof).filter(([key]) => key !== 'projection')) } : {}),
    ...(reasons ? { reasons: reasons.map(({ witness: _witness, ...reason }) => reason) } : {}),
  };
}

function addCounts(target: OutputRecord, next: OutputRecord) {
  for (let i = 0; i < (target.reasons?.length ?? 0); i++) target.reasons![i].count += next.reasons![i].count;
}

export function groupImpactFrames(frames: readonly ImpactFrame[], { explain = false } = {}) {
  const groups: OutputGroup[] = [],
    byIdentity = new Map<string, OutputGroup>();
  for (const frame of frames) {
    const rows: OutputRow[] = [],
      byRecord = new Map<string, OutputRow>();
    for (const input of frame.themes) {
      const value = record(input, explain),
        key = JSON.stringify(identity(value));
      const same = byRecord.get(key);
      if (same) {
        same.themes.push(input.theme);
        addCounts(same, value);
      } else {
        const row = { themes: [input.theme], ...value };
        rows.push(row);
        byRecord.set(key, row);
      }
    }
    const metadata = present({
      source: frame.ref.source,
      status: frame.status,
      matchKind: frame.matchKind,
      matchCandidates: frame.matchCandidates,
    });
    const key = JSON.stringify({ ...metadata, rows: rows.map(identity) });
    const same = byIdentity.get(key);
    if (same) {
      same.frames.push(frame.ref.frame);
      for (let i = 0; i < rows.length; i++) addCounts(same.rows[i], rows[i]);
    } else {
      const group = { ...metadata, frames: [frame.ref.frame], rows } as OutputGroup;
      groups.push(group);
      byIdentity.set(key, group);
    }
  }
  return groups;
}

export const impactFrameCount = (groups: readonly Pick<OutputGroup, 'frames'>[]) =>
  groups.reduce((count, group) => count + group.frames.length, 0);
