interface Point {
  x: number;
  y: number;
}
interface TextRow extends Point {
  text: string;
  order?: number;
}
interface TextEntry<Row> {
  row: Row;
  index: number;
}
interface TextBox extends Point {
  width: number;
  height: number;
  anchor?: string | null;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function groupTexts<Row extends TextRow>(texts: readonly Row[]) {
  const groups = new Map<string, TextEntry<Row>[]>();
  texts.forEach((row, index) => {
    if (!groups.has(row.text)) groups.set(row.text, []);
    groups.get(row.text)!.push({ row, index });
  });
  return groups;
}

function orderedPairs<Left extends TextRow, Right extends TextRow>(
  left: TextEntry<Left>[],
  right: TextEntry<Right>[],
): [TextEntry<Left>, TextEntry<Right>][] {
  const order = ({ row }: TextEntry<TextRow>) => (Number.isFinite(row.order) ? row.order! : Infinity);
  const byOrder = (a: TextEntry<TextRow>, b: TextEntry<TextRow>) =>
    order(a) === order(b) ? a.index - b.index : order(a) - order(b);
  left.sort(byOrder);
  right.sort(byOrder);
  const flipped = left.length > right.length;
  const [short, long] = flipped ? [right, left] : [left, right];
  const slack = long.length - short.length;
  if (!slack) return left.map((entry, index) => [entry, right[index]]);
  const take = short.map(() => new Uint8Array(slack + 1));
  let next = new Float64Array(slack + 1);
  for (let i = short.length - 1; i >= 0; i--) {
    const costs = new Float64Array(slack + 1);
    for (let skipped = slack; skipped >= 0; skipped--) {
      const pair = distance(short[i].row, long[i + skipped].row) + next[skipped];
      const skip = costs[skipped + 1] ?? Infinity;
      if (pair <= skip) take[i][skipped] = 1;
      costs[skipped] = Math.min(pair, skip);
    }
    next = costs;
  }
  let skipped = 0;
  return short.map((entry, i: number) => {
    while (!take[i][skipped]) skipped++;
    const other = long[i + skipped];
    return (flipped ? [other, entry] : [entry, other]) as [TextEntry<Left>, TextEntry<Right>];
  });
}

export function matchTexts<Design extends TextRow, Implementation extends TextRow>(
  design: readonly Design[],
  implementation: readonly Implementation[],
) {
  const designGroups = groupTexts(design),
    implementationGroups = groupTexts(implementation);
  const usedD = new Set(),
    usedI = new Set(),
    matches = [];
  for (const [text, left] of designGroups) {
    const right = implementationGroups.get(text);
    if (!right) continue;
    for (const [d, i] of orderedPairs(left, right)) {
      usedD.add(d.index);
      usedI.add(i.index);
      matches.push({ d, i, distance: distance(d.row, i.row) });
    }
  }
  matches.sort((a, b) => a.distance - b.distance || a.d.index - b.d.index || a.i.index - b.i.index);
  return {
    pairs: matches.map(({ d, i }): [Design, Implementation] => [d.row, i.row]),
    missing: design.filter((_, i) => !usedD.has(i)),
    extra: implementation.filter((_, i) => !usedI.has(i)),
  };
}

export function textDelta(design: TextBox, implementation: TextBox) {
  const edge = (box: TextBox) =>
    design.anchor === 'middle' ? box.x + box.width / 2 : design.anchor === 'end' ? box.x + box.width : box.x;
  return {
    dx: edge(implementation) - edge(design),
    dy: implementation.y + implementation.height / 2 - (design.y + design.height / 2),
    dw: implementation.width - design.width,
  };
}
