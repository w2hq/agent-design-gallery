// Boxes are centre-based in world units. A layer is laid out locally once.
// Only its origin moves when it is attached to an existing node.
export function union(boxes, pad = 0) {
  const left = Math.min(...boxes.map(b => b.x - b.w / 2)),
    right = Math.max(...boxes.map(b => b.x + b.w / 2));
  const top = Math.min(...boxes.map(b => b.y - b.h / 2)),
    bottom = Math.max(...boxes.map(b => b.y + b.h / 2));
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left + pad * 2, h: bottom - top + pad * 2 };
}
export const offset = (box, delta) => ({ ...box, x: box.x + delta.x, y: box.y + delta.y });

// Pack samples by their measured widths. Shorter outer rows round off the
// outline without requiring a layout recipe for each component family.
export function cluster(nodes) {
  const cells = nodes.map(n => ({ n, w: Math.max(n.box.w, n.label.w + 18), h: n.box.h + 52 }));
  const n = cells.length;
  const area = cells.reduce((sum, c) => sum + (c.w + 33) * (c.h + 38), 0);
  const widest = Math.max(...cells.map(c => c.w));
  const cols = Math.min(
    n,
    Math.max(2, Math.round(Math.sqrt(area * 1.46) / (cells.reduce((s, c) => s + c.w, 0) / n + 28))),
  );
  const rows = Math.ceil(n / cols);
  let y = 0,
    first = 0;
  for (let i = 0; i < rows; i++) {
    const remaining = n - first;
    const average = remaining / (rows - i);
    const count = i === rows - 1 ? remaining : i === 0 && rows > 1 && n > 3 ? Math.floor(average) : Math.round(average);
    const row = cells.slice(first, first + count);
    const gap = Math.min(56, Math.max(28, widest * 0.19));
    const width = row.reduce((s, c) => s + c.w + gap, 0) - gap;
    const h = Math.max(...row.map(c => c.h));
    let x = -width / 2 + (rows > 1 ? (i % 2 ? 1 : -1) * Math.min(22, gap * 0.6) : 0);
    for (const [j, c] of row.entries()) {
      const { box, label } = c.n;
      box.x = x + c.w / 2;
      box.y = y + (h - 52) / 2 + (n > 1 ? Math.sin((first + j) * 2.1) * 13 : 0);
      label.x = box.x + (j % 2 ? -9 : 9);
      label.y = box.y + box.h / 2 + 35;
      label.p = { x: box.x, y: box.y + box.h / 2 };
      label.q = { x: label.x, y: label.y - label.h / 2 };
      x += c.w + gap;
    }
    first += count;
    y += h + 42;
  }
}

function hull(boxes) {
  const points = [];
  for (const b of boxes)
    for (const x of [b.x - b.w / 2, b.x + b.w / 2])
      for (const y of [b.y - b.h / 2, b.y + b.h / 2]) points.push({ x, y });
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  function side(list) {
    const out = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out.at(-2),
          b = out.at(-1);
        if ((b.x - a.x) * (p.y - a.y) > (b.y - a.y) * (p.x - a.x)) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  }
  return side(points).concat(side(points.reverse()));
}

// Intersect a ray with an expanded obstacle. For placement the expansion is
// the size of the moving layer. For leader lines it is a few pixels of bleed.
function interval(origin, dir, b, w, h) {
  let enter = 0,
    exit = Infinity;
  for (const [axis, size] of [
    ['x', b.w + w],
    ['y', b.h + h],
  ]) {
    const mid = b[axis] - origin[axis],
      d = dir[axis];
    if (Math.abs(d) < 1e-6) {
      if (Math.abs(mid) > size / 2) return;
      continue;
    }
    enter = Math.max(enter, mid / d - size / 2 / Math.abs(d));
    exit = Math.min(exit, mid / d + size / 2 / Math.abs(d));
  }
  if (enter <= exit) return { enter, exit };
}
const delta = (a, b) => ({ x: b.x - a.x, y: b.y - a.y });
function blocked(a, b, boxes) {
  const dir = delta(a, b);
  return boxes.some(box => (interval(a, dir, box, 8, 8)?.enter ?? Infinity) < 1);
}
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
function route(o, path, obstacles) {
  const ends = path
    .map((a, i) => {
      const b = path[(i + 1) % path.length],
        d = delta(a, b);
      const t = Math.max(0, Math.min(1, ((o.x - a.x) * d.x + (o.y - a.y) * d.y) / (d.x * d.x + d.y * d.y)));
      return { x: a.x + d.x * t, y: a.y + d.y * t };
    })
    .sort((a, b) => dist(a, o) - dist(b, o));
  const direct = ends.find(p => !blocked(o, p, obstacles));
  if (direct) return [direct];
  let best = [ends[0]],
    cost = Infinity;
  for (const box of obstacles) {
    for (const x of [box.x - box.w / 2 - 12, box.x + box.w / 2 + 12])
      for (const y of [box.y - box.h / 2 - 12, box.y + box.h / 2 + 12]) {
        const p = { x, y };
        if (dist(o, p) >= cost || blocked(o, p, obstacles)) continue;
        for (const q of ends.slice(0, 8)) {
          const d = dist(o, p) + dist(p, q);
          if (d < cost && !blocked(p, q, obstacles)) {
            best = [p, q];
            cost = d;
          }
        }
      }
  }
  return best;
}
function outline(layer, origin, boxes, obstacles) {
  const vertices = hull(boxes.map(b => ({ ...b, w: b.w + 44, h: b.h + 44 })));
  const xy = p => p.x + ' ' + p.y;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let d = 'M' + xy(mid(vertices.at(-1), vertices[0]));
  for (const [i, p] of vertices.entries()) {
    const a = vertices[(i + vertices.length - 1) % vertices.length],
      b = vertices[(i + 1) % vertices.length];
    const corner = q => {
      const t = Math.min(0.48, 42 / dist(p, q));
      return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
    };
    d += 'L' + xy(corner(a)) + 'Q' + xy(p) + ' ' + xy(corner(b));
  }
  const via = route(origin, vertices, obstacles),
    end = via.at(-1);
  const dir = delta(origin, via[0]),
    k = interval(origin, dir, origin, 4, 4)?.exit ?? 0;
  const start = { x: origin.x + dir.x * k, y: origin.y + dir.y * k };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('split-outline');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<path d="' +
    d +
    'Z"/><path d="M' +
    [start, ...via].map(xy).join('L') +
    '"/><circle cx="' +
    end.x +
    '" cy="' +
    end.y +
    '" r="4"/>';
  layer.el.prepend(svg);
}

// Find the nearest free interval in each direction. The parent and existing
// layers never move, even when the new layer extends outside the viewport.
export function place(layer, previous, cam) {
  const boxes = layer.nodes.flatMap(n => (n.label ? [n.box, n.label] : [n.box]));
  const size = union(boxes, 24),
    parent = previous.at(-1);
  let pos = { x: 0, y: 0 };
  if (parent) {
    const anchor = layer.anchor;
    const o = offset(anchor.box, parent.pos);
    const obstacles = previous.flatMap(l =>
      l.nodes.flatMap(n => {
        const boxes = n === anchor ? [] : [offset(n.box, l.pos)];
        if (n.label) boxes.push(offset(n.label, l.pos));
        return boxes;
      }),
    );
    const view = cam.save().view;
    const bearing = Math.atan2(o.y - parent.rect.y, o.x - parent.rect.x);
    const W = cam.viewport.clientWidth,
      H = cam.viewport.clientHeight;
    let best = Infinity;
    for (let i = 0; i < 24; i++) {
      const angle = (i * Math.PI) / 12,
        dir = { x: Math.cos(angle), y: Math.sin(angle) };
      const ranges = previous
        .map(l => interval(o, dir, l.rect, size.w + 56, size.h + 56))
        .filter(Boolean)
        .sort((a, b) => a.enter - b.enter);
      let r = 0;
      for (const range of ranges) {
        if (r < range.enter) break;
        r = Math.max(r, range.exit + 1);
      }
      const target = { ...size, x: o.x + dir.x * r, y: o.y + dir.y * r };
      const edge = interval(o, dir, target, 0, 0)?.enter ?? r;
      const q = { x: o.x + dir.x * edge, y: o.y + dir.y * edge };
      const overflow =
        Math.max(0, Math.abs(target.x - view.x) + size.w / 2 - W / (2 * view.k)) +
        Math.max(0, Math.abs(target.y - view.y) + size.h / 2 - H / (2 * view.k));
      const context = union([target, parent.rect]);
      const cost =
        edge +
        r * 0.24 +
        overflow * 0.15 +
        150 * Math.max(context.w / W, context.h / H) +
        130 * (1 - Math.cos(angle - bearing)) +
        (blocked(o, q, obstacles) ? 210 : 0);
      if (cost < best) {
        pos = delta(size, target);
        best = cost;
      }
    }
    const local = { x: -pos.x, y: -pos.y },
      origin = offset(o, local);
    outline(
      layer,
      origin,
      boxes,
      obstacles.map(b => offset(b, local)),
    );
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const n of layer.nodes) {
        const d = delta(n.box, origin);
        n.group.animate(
          [
            { transform: 'translate(' + d.x + 'px,' + d.y + 'px) scale(.2)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          {
            duration: 490,
            delay: Math.min(135, dist(origin, n.box) * 0.15),
            easing: 'cubic-bezier(.2,.76,.2,1)',
            fill: 'backwards',
          },
        );
      }
    }
  }
  layer.pos = pos;
  layer.rect = offset(size, pos);
  layer.el.style.left = pos.x + 'px';
  layer.el.style.top = pos.y + 'px';
}
