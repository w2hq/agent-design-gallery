import { appendFileSync } from 'node:fs';

const destination = process.env.ADG_PERF_LOG;
export function perfSpan(phase: string, source: string | undefined, detail = {}) {
  if (!destination) return;
  const start = performance.timeOrigin + performance.now();
  return (extra = {}) =>
    appendFileSync(
      destination,
      JSON.stringify({
        phase,
        source,
        start,
        end: performance.timeOrigin + performance.now(),
        pid: process.pid,
        ...detail,
        ...extra,
      }) + '\n',
    );
}
