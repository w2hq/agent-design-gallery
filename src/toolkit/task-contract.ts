import { CliError } from '../cli-output.ts';
import type { TaskCapture } from './task-capture.ts';

export const taskPayloadTag = '<script type="application/json" id="adg-task-v1">';
export type Rect = [number, number, number, number];
export const roles = ['before', 'proposal', 'approved', 'implemented'] as const;
export type Role = (typeof roles)[number];
export type Media = { image?: string; video?: string; prototype?: string; capture?: TaskCapture };
export type TaskItem = {
  id: string;
  title: string;
  group?: string;
  note?: string;
  issue?: string;
  selectedFrom?: string;
  gap?: string;
  labels?: Partial<Record<Role, string>>;
  focus?: Rect | Partial<Record<Role, Rect>>;
  markers?: { atMs: number; label: string }[];
  sides: Partial<Record<Role, Media>>;
  thumbnail?: string;
  difference?: string;
  attention?: string[];
};
export type Task = { title: string; summary?: string; items: TaskItem[]; reference?: string };

// Shared by the offline report runtime and CLI. Never forward Hub credentials.
export function standaloneUrl(report: string, item: string, role: string) {
  const url = new URL(report);
  const review = url.searchParams.get('review');
  if (
    url.pathname === '/' &&
    url.searchParams.size === 1 &&
    review &&
    /^\/p\/[\w-]+\/review\/task-[a-f0-9]{64}\.html$/.test(review)
  ) {
    url.pathname = review;
    url.search = '';
  }
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    !/^\/(?:p\/[\w-]+\/review|local-review\/[a-f0-9]{20})\/task-[a-f0-9]{64}\.html$/.test(url.pathname)
  )
    return;
  return url.origin + url.pathname + '?prototype=' + item + '.' + role;
}

export function standaloneUrls(report: string, item: string, evidence: Record<string, string[]>) {
  if (!/^https?:\/\//i.test(report)) return;
  const url = new URL(report);
  if (prototypePosition(url)) url.search = '';
  const links: Record<string, string> = {};
  for (const [role, forms] of Object.entries(evidence)) {
    if (!forms.includes('prototype')) continue;
    const href = standaloneUrl(url.href, item, role);
    if (href) links[role] = href;
  }
  return Object.keys(links).length ? links : undefined;
}

export function prototypePosition(url: URL) {
  const match = /^\?prototype=([a-z0-9][a-z0-9_-]*)\.(before|proposal|approved|implemented)$/.exec(url.search);
  if (match) return { item: match[1], prototype: match[2] as Role };
}

// Used in the standalone player and in the CLI contact sheet. Keep raw time on both takes.
export function recordedMarkers(item: TaskItem, visible: string[]) {
  const roles: Record<string, string> = { before: '改动前', proposal: '方案', approved: '设计', implemented: '实现' };
  const labels: Record<string, string> = { hover: '悬停', click: '点击', fill: '输入', press: '按键' };
  const takes = visible.map(role => {
    const marks = item.sides[role as Role]?.capture?.marks ?? [];
    return marks.flatMap(({ action, atMs, downMs }) =>
      downMs !== undefined && downMs < atMs
        ? [
            { atMs: downMs, label: '按下' },
            { atMs, label: '松开' },
          ]
        : labels[action]
          ? [{ atMs, label: labels[action] }]
          : [],
    );
  });
  const points: { atMs: number; label: string }[] = [];
  let offset = false;
  for (let i = 0; i < Math.max(0, ...takes.map(t => t.length)); i++) {
    const group = takes.map(t => t[i]);
    const times = group.flatMap(mark => (mark ? [mark.atMs] : []));
    const span = Math.max(...times) - Math.min(...times);
    const same = times.length === takes.length && group.every(m => m.label === group[0].label);
    if (same && span < 1000 / 30) points.push(group[0]);
    else {
      if (same && span > 2000 / 30) offset = true;
      group.forEach((m, j) => {
        if (m) points.push({ atMs: m.atMs, label: roles[visible[j]] + ' · ' + m.label });
      });
    }
  }
  return { points: points.sort((a, b) => a.atMs - b.atMs), offset };
}

export function focusFor(focus: TaskItem['focus'], role: string) {
  return Array.isArray(focus) ? focus : focus?.[role as Role];
}
export function taskLabels(value: unknown, sides: TaskItem['sides'], id: string): TaskItem['labels'] {
  if (value === undefined) return;
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([key, label]) => Object.hasOwn(sides, key) && typeof label === 'string' && label.trim(),
    )
  )
    return value;
  throw new CliError('USAGE_INVALID', 'Task review: Use short labels for existing sides in ' + id + '.labels');
}
export function taskFocus(input: unknown, selected: string[], id: string): TaskItem['focus'] {
  if (input === undefined) return;
  const valid = (v: unknown) =>
    Array.isArray(v) && v.length === 4 && v.every((n, i) => Number.isSafeInteger(n) && n >= (i < 2 ? 0 : 1));
  if (valid(input)) return input as Rect;
  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    Object.keys(input).length &&
    Object.entries(input).every(([key, value]) => selected.includes(key) && valid(value))
  )
    return input as Partial<Record<Role, Rect>>;
  throw new CliError(
    'USAGE_INVALID',
    'Task review: Use [x,y,width,height] or a rectangle for each selected side in ' + id + '.focus',
  );
}
