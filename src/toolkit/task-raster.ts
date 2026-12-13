import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { Browser, Page } from 'playwright';
import { CliError } from '../cli-output.ts';
import { launch } from './browser.ts';
import { sceneDeadline } from './scene-revision.ts';

export type TaskImageReader = (file: string, field: string) => Promise<string>;
type Size = { width: number; height: number };
const isPng = (bytes: Buffer) => bytes.toString('hex', 0, 8) === '89504e470d0a1a0a';

function invalid(field: string, reason: string): never {
  throw new CliError('USAGE_INVALID', 'Task review: ' + reason + ' at ' + field + '.');
}

async function imageBytes(file: string, field: string, signal: AbortSignal) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).catch(() =>
    invalid(field, 'Cannot open local image'),
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || !info.size) invalid(field, 'Expected a nonempty image file');
    if (info.size > 64 * 1024 * 1024) {
      const header = Buffer.alloc(8);
      await handle.read(header, 0, 8, 0);
      if (!isPng(header)) invalid(field, 'Expected a WebP file up to 64 MiB');
    }
    const bytes = await handle.readFile({ signal });
    if (bytes.length !== info.size) invalid(field, 'Image size changed during read');
    return bytes;
  } finally {
    await handle.close();
  }
}

function dimensions(width: number, height: number, field: string): Size {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 4096 * 4096)
    invalid(field, 'Expected 1–8192 pixels per edge and at most 16777216 pixels');
  return { width, height };
}

// Skip PNG payloads, preserving the original bytes and the browser-free import path.
function checkPng(bytes: Buffer, field: string) {
  if (bytes.length < 33 || bytes.toString('hex', 8, 16) !== '0000000d49484452') invalid(field, 'Malformed PNG header');
  let data = false;
  for (let p = 33; p + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(p);
    const type = bytes.toString('latin1', p + 4, p + 8);
    p += size + 12;
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') invalid(field, 'Animated PNG is unsupported');
    if (type === 'IDAT' && size) data = true;
    if (type === 'IEND' && !size && data) return;
  }
  invalid(field, 'Incomplete PNG');
}

// Check both the canvas and the coded frame before allowing Chromium to allocate either.
function webpSize(bytes: Buffer, field: string) {
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP')
    invalid(field, 'Expected a static PNG or WebP image');
  const malformed = () => invalid(field, 'Malformed WebP');
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) return malformed();
  let canvas: Size | undefined, frame: Size | undefined;
  for (let p = 12; p < bytes.length;) {
    if (p + 8 > bytes.length) return malformed();
    const type = bytes.toString('latin1', p, p + 4);
    const size = bytes.readUInt32LE(p + 4);
    const start = p + 8;
    p = start + size + (size % 2);
    if (p > bytes.length) return malformed();
    if (type === 'ANIM' || type === 'ANMF' || (type === 'VP8X' && bytes[start] & 2))
      invalid(field, 'Animated WebP is unsupported');
    if (type === 'VP8X') {
      if (start !== 20 || size !== 10) return malformed();
      canvas = dimensions(bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1, field);
    } else if (type === 'VP8 ') {
      if (frame || size < 10 || bytes.readUIntLE(start + 3, 3) !== 0x2a019d) return malformed();
      frame = dimensions(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff, field);
    } else if (type === 'VP8L') {
      if (frame || size < 5 || bytes[start] !== 0x2f) return malformed();
      const bits = bytes.readUInt32LE(start + 1);
      frame = dimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, field);
    }
  }
  if (!frame || (canvas && (canvas.width !== frame.width || canvas.height !== frame.height))) return malformed();
  return frame;
}

async function webpToPng({ source, width, height }: Size & { source: Uint8Array<ArrayBuffer> }) {
  const blob = new Blob([source], { type: 'image/webp' });
  const image = await createImageBitmap(blob).catch(() => undefined);
  if (!image) return;
  try {
    if (image.width !== width || image.height !== height) return;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    image.close();
  }
}

export async function withTaskImages<T>(signal: AbortSignal, work: (read: TaskImageReader) => Promise<T>) {
  let browser: Browser | undefined, page: Page | undefined;
  async function read(file: string, field: string) {
    signal.throwIfAborted();
    const bytes = await imageBytes(file, field, signal);
    if (isPng(bytes)) {
      checkPng(bytes, field);
      return 'data:image/png;base64,' + bytes.toString('base64');
    }
    const size = webpSize(bytes, field);
    browser ??= await launch();
    const blank = (page ??= await browser.newPage({ offline: true, serviceWorkers: 'block' }));
    const source = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const png = await sceneDeadline(
      () => blank.evaluate(webpToPng, { source, ...size }),
      15000,
      'Decode ' + field,
      signal,
    );
    if (!png?.startsWith('data:image/png;base64,')) invalid(field, 'Cannot decode static WebP');
    return png;
  }
  try {
    return await work(read);
  } finally {
    await browser?.close();
  }
}
