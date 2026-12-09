const clamp = (value, size) => Math.min(size, Math.max(0, value ?? 0));

export function commentLabel(source, frame) {
  const label = source.replace(/\.[^./]+$/, '');
  return frame ? `${label}#${frame}` : label;
}

export function commentElement(elements, hit, deepest = false) {
  if (!hit || deepest || hit.commentBoundary === hit.id) return hit;
  return elements.find(element => element.id === hit.commentBoundary) ?? null;
}

export function placeComment(
  {
    source = null,
    frame = null,
    layer = null,
    chapter = null,
    box,
    frameBox = null,
    element = null,
    owner = null,
    label,
    scene = null,
  },
  point,
) {
  scene ??= /^scenes\/([a-z0-9][a-z0-9._-]{0,95})\.scene$/.exec(source ?? '')?.[1] ?? null;
  if (scene) {
    element = null;
    frame = scene;
    box = frameBox ?? box;
  }
  const kind = scene ? 'scene' : element ? 'element' : frame ? 'frame' : source ? 'source' : 'chapter';
  const tag = element?.tag ?? null,
    text = element?.commentText ?? element?.text ?? null;
  const name = element?.commentName || element?.owner?.export || 'Element';
  const displayName = element ? `${name[0].toUpperCase() + name.slice(1)}${text ? ` “${text}”` : ''}` : label;
  return {
    anchor: {
      kind,
      ...(scene ? { scene } : {}),
      source,
      frame,
      layer,
      chapter,
      element: element ? { id: element.id } : null,
      ...(scene ? { viewport: { width: box.width, height: box.height } } : {}),
      x: clamp(point.x - box.x, box.width),
      y: clamp(point.y - box.y, box.height),
      frameX: frameBox ? clamp(point.x - frameBox.x, frameBox.width) : scene ? clamp(point.x - box.x, box.width) : null,
      frameY: frameBox
        ? clamp(point.y - frameBox.y, frameBox.height)
        : scene
          ? clamp(point.y - box.y, box.height)
          : null,
    },
    target: { label, tag, text, owner, displayName },
    hint: displayName,
  };
}

export function attachComment(thread, { chapter, source, frame, elements = [] }) {
  const { anchor, target } = thread;
  if (anchor.kind === 'chapter') {
    return chapter ? attach(chapter, anchor.x, anchor.y, false) : null;
  }
  if (anchor.kind === 'source') return source ? attach(source, anchor.x, anchor.y, false) : null;
  if (!frame) return source ? attach(source, 0, 0, true) : null;
  if (anchor.kind === 'scene')
    return attach(
      frame,
      anchor.x,
      anchor.y,
      !!anchor.viewport && (anchor.viewport.width !== frame.width || anchor.viewport.height !== frame.height),
    );
  if (anchor.kind === 'frame') return attach(frame, anchor.x, anchor.y, false);
  const element = elements.find(candidate => {
    const text = target.displayName ? (candidate.commentText ?? candidate.text) : candidate.text;
    return (
      candidate.id === anchor.element?.id &&
      (!target.tag || !candidate.tag || target.tag === candidate.tag) &&
      (target.text === null || text === undefined || target.text === text)
    );
  });
  return element
    ? attach({ ...element, x: frame.x + element.x, y: frame.y + element.y }, anchor.x, anchor.y, false)
    : attach(frame, anchor.frameX, anchor.frameY, true);
}

function attach(box, x, y, changed) {
  return { x: box.x + clamp(x, box.width), y: box.y + clamp(y, box.height), box, changed };
}
