// Render only evidence, without the review shell, controls or source paths.
export function taskImage(views: HTMLElement, split: number) {
  const visible = [...views.querySelectorAll<HTMLImageElement | HTMLVideoElement>('.layer :is(img,video)')];
  const parts = visible.map(source => {
    if (!source.classList.contains('ready') || (source instanceof HTMLVideoElement && source.readyState < 2))
      throw new Error('Image not ready');
    const [x, y, w, h] = source.dataset.box!.split(',').map(Number);
    const title = source
      .closest('figure')!
      .querySelector<HTMLElement>('[data-role="' + source.dataset.role + '"]')!.textContent!;
    return { source, title, x, y, w, h };
  });
  const wipe = !!views.querySelector('.wipe');
  const compare = parts.length > 1;
  const maxHeight = Math.max(...parts.map(p => p.h));
  const width = wipe ? parts[0].w : parts.reduce((sum, p) => sum + p.w, 0);
  const scale = Math.min(1, 4800 / width, 3000 / maxHeight);
  const pad = compare ? Math.round(Math.min(48, Math.max(14, width * scale * 0.018))) : 0;
  const header = compare ? pad + 26 : 0;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale) + pad * (1 + (wipe ? 1 : parts.length));
  canvas.height = Math.round(maxHeight * scale) + header + pad;
  const ctx = canvas.getContext('2d')!;
  const style = getComputedStyle(document.documentElement);
  if (compare) {
    ctx.fillStyle = style.getPropertyValue('--surface-section');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = '550 ' + Math.round(Math.min(26, Math.max(14, pad * 0.64))) + 'px system-ui';
    ctx.fillStyle = style.getPropertyValue('--text');
    ctx.textBaseline = 'middle';
  }
  let column = pad;
  for (const [i, { source, x, y, w, h, title }] of parts.entries()) {
    const right = wipe && i === 1;
    ctx.textAlign = right ? 'right' : 'left';
    if (compare)
      ctx.fillText(
        title,
        right ? canvas.width - pad : column,
        header / 2 + 2,
        Math.max(1, (w * scale) / (wipe ? 2 : 1)),
      );
    ctx.save();
    if (right) {
      ctx.beginPath();
      ctx.rect(pad + (w * scale * split) / 100, header, canvas.width, canvas.height);
      ctx.clip();
    }
    ctx.drawImage(
      source,
      x,
      y,
      w,
      h,
      column,
      header + Math.round(((maxHeight - h) * scale) / 2),
      Math.round(w * scale),
      Math.round(h * scale),
    );
    ctx.restore();
    if (!wipe) column += Math.round(w * scale) + pad;
  }
  if (wipe) {
    ctx.fillStyle = style.getPropertyValue('--iris');
    ctx.fillRect(pad + (width * scale * split) / 100 - 1, header, 2, canvas.height - header - pad);
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Cannot export image'))), 'image/png'),
  );
}
