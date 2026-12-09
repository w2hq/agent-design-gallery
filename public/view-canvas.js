function placements(a) {
  return a.shown.map(part => ({ part, x: a.x, y: a.y }));
}

function thumbnail(e, view, dpr, upgrade = false) {
  const scale = Math.min(2, view.scale) * dpr;
  const limit = Math.min(scale, 4096 / Math.max(e.part.width, e.part.height));
  if (e.bitmap && (!upgrade || e.bitmapScale >= limit)) return e.bitmap;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(e.part.width * limit));
  c.height = Math.max(1, Math.ceil(e.part.height * limit));
  const preview = c.getContext('2d');
  preview.drawImage(e.image, 0, 0, c.width, c.height);
  e.bitmap = c;
  e.bitmapScale = limit;
  return c;
}

export function createCanvasPainter(canvas, background) {
  const ctx = canvas.getContext('2d');
  const backgroundContext = background.getContext('2d', { alpha: false });
  let backgroundKey;
  let drawingDirty = true,
    drawingView = null,
    drawingMargin = 0,
    drawingReady = 0,
    drawingCount = 0;

  function rounded(x, y, w, h, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }

  function drawBackground(width, height, dpr, color, dot) {
    const key = `${width}|${height}|${dpr}|${color}|${dot}`;
    if (key !== backgroundKey) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = Math.round(20 * dpr);
      const c = tile.getContext('2d');
      c.scale(dpr, dpr);
      c.fillStyle = color;
      c.fillRect(0, 0, 20, 20);
      c.fillStyle = dot;
      c.beginPath();
      c.arc(1, 1, 1, 0, Math.PI * 2);
      c.fill();
      const pattern = backgroundContext.createPattern(tile, 'repeat');
      pattern.setTransform(new DOMMatrix().scale(1 / dpr));
      background.width = Math.round(width * dpr);
      background.height = Math.round(height * dpr);
      backgroundContext.setTransform(dpr, 0, 0, dpr, 0, 0);
      backgroundContext.fillStyle = pattern;
      backgroundContext.fillRect(0, 0, width, height);
      backgroundKey = key;
    }
  }

  function draw({
    view,
    width,
    height,
    dpr,
    moving,
    loading,
    displayed,
    inspection,
    groups,
    palette,
    readBoardPalette,
    visible,
    ensureImage,
  }) {
    const dx = view.x - (drawingView?.x ?? 0),
      dy = view.y - (drawingView?.y ?? 0);
    const reuse =
      !drawingDirty &&
      drawingView?.scale === view.scale &&
      Math.abs(dx) <= drawingMargin &&
      Math.abs(dy) <= drawingMargin;
    if (!reuse) {
      const zooming = moving && drawingView?.scale !== view.scale;
      drawingMargin = zooming || loading ? 0 : Math.ceil(Math.min(width, height) / 4);
      const bufferWidth = Math.round((width + drawingMargin * 2) * dpr),
        bufferHeight = Math.round((height + drawingMargin * 2) * dpr);
      if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
        canvas.width = bufferWidth;
        canvas.height = bufferHeight;
        canvas.style.width = `${width + drawingMargin * 2}px`;
        canvas.style.height = `${height + drawingMargin * 2}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width + drawingMargin * 2, height + drawingMargin * 2);
      ctx.save();
      ctx.translate(view.x + drawingMargin, view.y + drawingMargin);
      ctx.scale(view.scale, view.scale);
      const boardPalette = readBoardPalette();
      if (!inspection)
        for (const g of groups) {
          if (!visible(g, drawingMargin)) continue;
          rounded(g.x, g.y, g.width, g.height, 0, boardPalette.surface || palette.surface);
          for (const section of g.blocks)
            for (const specimen of section.frames) {
              const well = specimen.well;
              rounded(
                g.x + section.x + well.x,
                g.y + section.y + well.y,
                well.w,
                well.h,
                parseFloat(boardPalette['radius-card']) || 12,
                boardPalette.canvas || palette.canvas,
              );
            }
        }
      let ready = 0,
        count = 0;
      for (const a of displayed) {
        if (!visible(a, drawingMargin)) continue;

        const parts = placements(a).map(pos => ({ ...pos, image: ensureImage(a, a.previewCrop ?? pos.part) }));
        ctx.save();
        const well = a.well ?? a;
        ctx.beginPath();
        ctx.roundRect(well.x, well.y, well.width, well.height, parseFloat(boardPalette['radius-card']) || 12);
        ctx.clip();
        const inViewport = visible(a);
        for (const pos of parts) {
          if (inViewport) count++;
          const e = pos.image;
          if (e.state !== 'ready') {
            if (e.state === 'error' && a.format === 'scene') {
              ctx.fillStyle = boardPalette.text || palette.text;
              ctx.font = '16px sans-serif';
              ctx.fillText('Capture failed', pos.x + 16, pos.y + 28, pos.part.width - 32);
            }
            continue;
          }
          if (inViewport) ready++;
          const source = moving ? thumbnail(e, view, dpr) : view.scale < 0.8 ? thumbnail(e, view, dpr, true) : e.image;
          const crop = a.previewCrop ?? pos.part;
          const paint = a.paintCrop ?? pos.part;
          const sx = source.width / crop.width,
            sy = source.height / crop.height;
          ctx.drawImage(
            source,
            (paint.x - crop.x) * sx,
            (paint.y - crop.y) * sy,
            paint.width * sx,
            paint.height * sy,
            pos.x + paint.x - pos.part.x,
            pos.y + paint.y - pos.part.y,
            paint.width,
            paint.height,
          );
          if (inViewport) globalThis.__adgTiming?.paint('first-content', { source: a.path, crop: pos.part.id });
        }
        ctx.restore();
        if (a.layer?.toLowerCase() === 'surfaces' || a.path.startsWith('surfaces/')) {
          ctx.strokeStyle = boardPalette.border || palette.border;
          ctx.lineWidth = 1;
          ctx.strokeRect(a.x, a.y, a.width, a.height);
        }
      }
      ctx.restore();
      drawingReady = ready;
      drawingCount = count;
      drawingView = { ...view };
      drawingDirty = false;
    }
    canvas.style.transform = `translate(${view.x - drawingView.x - drawingMargin}px,${view.y - drawingView.y - drawingMargin}px)`;
    return { drawingReady, drawingCount, drawingMargin };
  }

  return {
    draw,
    drawBackground,
    clear() {
      const { width } = canvas;
      canvas.width = width;
      drawingDirty = true;
    },
    invalidate() {
      drawingDirty = true;
    },
  };
}
