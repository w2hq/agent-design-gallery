const category = name =>
  /(?:GC|Scavenge|MarkCompact)/i.test(name)
    ? 'gc'
    : /(?:Decode Image|ImageDecodeTask|ImageDecoder::Decode)/.test(name)
      ? 'imageDecode'
      : /^(?:Paint|PrePaint|RasterTask|CompositeLayers|Layerize)$/.test(name)
        ? 'paint'
        : /^(?:UpdateLayoutTree|Layout|RecalculateStyles)$/.test(name)
          ? 'styleLayout'
          : /^(?:FunctionCall|EvaluateScript|RunMicrotasks|EventDispatch|TimerFire|FireAnimationFrame|v8\.(?:execute|callFunction|runMicrotasks))$/i.test(
                name,
              )
            ? 'scripting'
            : null;
export function traceSummary(trace, startUs = -Infinity, endUs = Infinity) {
  const names = new Map(
    trace.traceEvents
      .filter(e => e.ph === 'M' && e.name === 'thread_name')
      .map(e => [`${e.pid}:${e.tid}`, e.args.name]),
  );
  const threads = new Map();
  for (const e of trace.traceEvents) {
    const kind = category(e.name),
      key = `${e.pid}:${e.tid}`;
    if (e.ph !== 'X' || !kind || !e.dur || e.ts >= endUs || e.ts + e.dur <= startUs) continue;
    if (!threads.has(key)) threads.set(key, []);
    threads.get(key).push({ kind, start: Math.max(startUs, e.ts), end: Math.min(endUs, e.ts + e.dur) });
  }
  const rows = [];
  for (const [key, spans] of threads) {
    const edges = spans
      .flatMap((s, i) => [
        { at: s.start, i, add: true },
        { at: s.end, i, add: false },
      ])
      .sort((a, b) => a.at - b.at || Number(a.add) - Number(b.add));
    const active = new Set(),
      totals = { scripting: 0, styleLayout: 0, paint: 0, imageDecode: 0, gc: 0 };
    let last = edges[0]?.at;
    for (const e of edges) {
      const current = [...active].sort((a, b) => spans[b].start - spans[a].start || spans[a].end - spans[b].end)[0];
      if (current !== undefined) totals[spans[current].kind] += (e.at - last) / 1000;
      if (e.add) active.add(e.i);
      else active.delete(e.i);
      last = e.at;
    }
    rows.push({ thread: key, name: names.get(key), ms: totals });
  }
  return {
    threads: rows,
    rendererMainMs: rows
      .filter(r => r.name === 'CrRendererMain')
      .reduce((a, r) => {
        for (const [k, v] of Object.entries(r.ms)) a[k] = (a[k] ?? 0) + v;
        return a;
      }, {}),
  };
}
