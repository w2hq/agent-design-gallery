import { CliError } from '../cli-output.ts';
import type { Rect } from './task-contract.ts';

export function pixelRegions(values: string[]) {
  let area = 0;
  return values.map(value => {
    const [x, y, width, height, threshold = 64] = value.split(',').map(Number);
    const rect: Rect = [x, y, width, height];
    if (!/^\d+,\d+,\d+,\d+(,\d+)?$/.test(value) || !rect.every(Number.isSafeInteger) || !width || !height)
      throw new CliError('USAGE_INVALID', 'Use --pixels=x,y,width,height with nonnegative integers and positive size.');
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 255)
      throw new CliError('USAGE_INVALID', 'Use a pixel contrast threshold from 1 to 255.');
    area += width * height;
    if (area > 4_000_000 || width > 8192 || height > 8192)
      throw new CliError('USAGE_INVALID', 'Choose smaller pixel regions (up to 8192 per edge and 4 MP total).');
    return { rect, threshold };
  });
}

// Runs in the offline page on a saved PNG. Empty columns separate bands, regardless of DOM structure.
export async function measurePixels({
  image,
  regions,
  exportCrops,
}: {
  image: string;
  regions: (ReturnType<typeof pixelRegions>[number] & { glyphSlant?: number })[];
  exportCrops: boolean;
}) {
  const source = new Image();
  source.src = image;
  await source.decode();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  return regions.map(({ rect, threshold, glyphSlant }) => {
    const [x, y, width, h] = rect;
    if (x + width > source.naturalWidth || y + h > source.naturalHeight)
      return { rect, threshold, warning: 'Outside the ' + source.naturalWidth + 'x' + source.naturalHeight + ' PNG.' };
    const glyphSeam = glyphSlant !== undefined;
    const w = width - Math.abs(glyphSlant ?? 0);
    canvas.width = w;
    canvas.height = h;
    if (glyphSlant) {
      context.imageSmoothingEnabled = false;
      context.setTransform(1, 0, -glyphSlant / h, 1, Math.min(0, glyphSlant), 0);
    }
    context.drawImage(source, x, y, width, h, 0, 0, width, h);
    const data = context.getImageData(0, 0, w, h).data;
    const edge: number[] = [];
    for (let i = 0; i < w; i++) edge.push(i * 4, ((h - 1) * w + i) * 4);
    // A character boundary cuts through ink on both sides. Sample the line margins instead.
    if (!glyphSeam) for (let j = 1; j < h - 1; j++) edge.push(j * w * 4, ((j + 1) * w - 1) * 4);
    const background = [0, 1, 2, 3].map(
      channel => edge.map(offset => data[offset + channel]).sort((a, b) => a - b)[Math.floor(edge.length / 2)],
    );
    const contrast = (i: number) =>
      Math.max(
        Math.abs(data[i] - background[0]),
        Math.abs(data[i + 1] - background[1]),
        Math.abs(data[i + 2] - background[2]),
        Math.abs(data[i + 3] - background[3]),
      );
    const bands: { x: number; y: number; width: number; height: number; gapBefore: number }[] = [];
    for (let i = 0; i < w; i++) {
      let top = h,
        bottom = -1;
      for (let j = 0; j < h; j++) {
        if (contrast((j * w + i) * 4) < threshold) continue;
        top = Math.min(top, j);
        bottom = j;
      }
      if (bottom < 0) continue;
      const previous = bands.at(-1);
      const gapBefore = x + i - (previous ? previous.x + previous.width : x);
      if (previous && !gapBefore) {
        const end = Math.max(previous.y + previous.height, y + bottom + 1);
        previous.y = Math.min(previous.y, y + top);
        previous.height = end - previous.y;
        previous.width++;
      } else bands.push({ x: x + i, y: y + top, width: 1, height: bottom - top + 1, gapBefore });
    }
    let warning;
    if (background[3] !== 255 || edge.filter(i => contrast(i) < Math.min(13, threshold)).length < edge.length * 0.6)
      warning = 'Uneven or transparent surround. Check the crop before interpreting bands.';
    else if (!bands.length) warning = 'No pixels reached the contrast threshold.';
    let joinedRows: number | undefined;
    if (glyphSeam && !warning) {
      joinedRows = 0;
      for (let j = 1; j < h - 1; j++) {
        let i = 0;
        while (i < w && contrast((j * w + i) * 4) >= threshold) i++;
        if (i === w) joinedRows++;
      }
    }
    const png = exportCrops ? canvas.toDataURL() : undefined;
    let zoom;
    if (exportCrops && w <= 384 && h <= 256) {
      canvas.width = w * 4;
      canvas.height = h * 4;
      context.imageSmoothingEnabled = false;
      context.drawImage(source, x, y, w, h, 0, 0, w * 4, h * 4);
      zoom = canvas.toDataURL();
    }
    return {
      rect,
      background,
      threshold,
      joinedRows,
      warning,
      png,
      zoom,
      bands: bands.map(b => ({ ...b, centerX: b.x + b.width / 2, centerY: b.y + b.height / 2 })),
    };
  });
}
