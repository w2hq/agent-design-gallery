const lexical = (a, b) => (a < b ? -1 : Number(a > b));

export function sourceRelationships(assets) {
  const graph = Object.fromEntries(
    assets.filter(a => /\.(tsx|mmd)$/.test(a.path)).map(a => [a.path, { uses: [], usedBy: [] }]),
  );
  for (const asset of assets) {
    const node = graph[asset.path];
    if (!node) continue;
    node.uses = [...new Set(asset.imports ?? [])].filter(name => Object.hasOwn(graph, name)).sort(lexical);
    for (const name of node.uses) graph[name].usedBy.push(asset.path);
  }
  for (const node of Object.values(graph)) node.usedBy.sort(lexical);
  return graph;
}

export function relatedSources(graph, source, direction = 'uses') {
  const seen = new Set([source]),
    result = [],
    queue = [{ path: source, via: [] }];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    for (const name of [...(graph[current.path]?.[direction] ?? [])].sort(lexical)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const via = current.path === source ? [] : [...current.via, current.path];
      result.push({ path: name, direct: via.length === 0, via });
      queue.push({ path: name, via });
    }
  }
  return result.sort((a, b) => Number(b.direct) - Number(a.direct) || a.path.localeCompare(b.path));
}
