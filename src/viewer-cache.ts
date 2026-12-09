import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';

type CacheEntry = {
  key: string;
  hash: string;
  theme: string;
  context: string;
  metadataBytes: number;
  layoutBytes?: number;
  previews: Record<string, { filename: string; bytes: number }>;
  bytes: number;
  used: number;
};

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export async function createViewerCache(
  directory: string,
  { memoryBytes = 32 * 1024 * 1024, diskBytes = 256 * 1024 * 1024 } = {},
) {
  await mkdir(directory, { recursive: true });
  const indexPath = path.join(directory, 'index.json');
  let entries = new Map<string, CacheEntry>(),
    total = 0,
    residentBytes = 0,
    pending: Promise<unknown> = Promise.resolve();
  const resident = new Map<string, { text: string; bytes?: number }>();
  try {
    const data = JSON.parse(await readFile(indexPath, 'utf8')) as { version: number; entries: CacheEntry[] };
    if (data.version === 1) entries = new Map(data.entries.map(entry => [entry.key, entry]));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  total = [...entries.values()].reduce((n, entry) => n + entry.bytes, 0);
  const keyFor = (hash: string, theme: string, context: string) => digest(JSON.stringify([hash, theme, context]));
  function remember(key: string, text: string, bytes = Buffer.byteLength(text)) {
    if (resident.has(key)) {
      residentBytes -= resident.get(key)!.bytes!;
      resident.delete(key);
    }
    if (bytes > memoryBytes) return;
    resident.set(key, { text, bytes });
    residentBytes += bytes;
    while (residentBytes > memoryBytes) {
      const first = resident.keys().next().value;
      residentBytes -= resident.get(first!)!.bytes!;
      resident.delete(first!);
    }
  }
  async function persist() {
    const temporary = indexPath + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, JSON.stringify({ version: 1, entries: [...entries.values()] }));
    await rename(temporary, indexPath);
  }
  async function trim() {
    for (const entry of [...entries.values()].sort((a, b) => a.used - b.used)) {
      if (total <= diskBytes && entries.size <= 2048) break;
      entries.delete(entry.key);
      total -= entry.bytes;
      if (resident.has(entry.key)) {
        residentBytes -= resident.get(entry.key)!.bytes!;
        resident.delete(entry.key);
      }
      await rm(path.join(directory, entry.key), { recursive: true, force: true });
    }
  }
  function mutate<T>(operation: () => T | Promise<T>) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }
  async function readMetadata(hash: string, theme: string, context: string) {
    const key = keyFor(hash, theme, context),
      entry = entries.get(key);
    if (!entry) return null;
    let cached = resident.get(key);
    if (cached) {
      resident.delete(key);
      resident.set(key, cached);
    } else {
      let text;
      try {
        text = await readFile(path.join(directory, key, 'metadata.json'), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      cached = { text };
      remember(key, text, entry.metadataBytes);
    }
    entry.used = Date.now();
    return { text: cached.text, previewIds: Object.keys(entry.previews) };
  }
  async function get(hash: string, theme: string, context: string) {
    const saved = await readMetadata(hash, theme, context);
    return saved && { metadata: JSON.parse(saved.text), previewIds: saved.previewIds };
  }
  async function layout(hash: string, theme: string, context: string) {
    const key = keyFor(hash, theme, context);
    const entry = entries.get(key);
    if (!entry || entry.layoutBytes === undefined) return;
    if (!entry.layoutBytes) return (await get(hash, theme, context))?.metadata;
    try {
      return JSON.parse(await readFile(path.join(directory, key, 'layout.json'), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }
  async function save(hash: string, theme: string, context: string, metadata: { parts: { elements?: unknown }[] }) {
    return mutate(async () => {
      const key = keyFor(hash, theme, context),
        location = path.join(directory, key),
        text = JSON.stringify(metadata);
      await mkdir(location, { recursive: true });
      const temporary = path.join(location, 'metadata.' + randomUUID() + '.tmp');
      await writeFile(temporary, text);
      const outline = JSON.stringify({
        ...metadata,
        parts: metadata.parts.map(({ elements: _elements, ...part }) => part),
      });
      const old = entries.get(key),
        bytes = Buffer.byteLength(text);
      const layoutBytes = outline === text ? 0 : Buffer.byteLength(outline);
      const layoutFile = path.join(location, 'layout.json');
      const layoutTemp = layoutBytes && path.join(location, 'layout.' + randomUUID() + '.tmp');
      try {
        if (layoutTemp) await writeFile(layoutTemp, outline);
        if (old) await rm(layoutFile, { force: true });
        await rename(temporary, path.join(location, 'metadata.json'));
        if (layoutTemp) await rename(layoutTemp, layoutFile);
      } catch (error) {
        await rm(temporary, { force: true });
        if (layoutTemp) await rm(layoutTemp, { force: true });
        throw error;
      }
      const entry = {
        key,
        hash,
        theme,
        context,
        metadataBytes: bytes,
        layoutBytes,
        previews: old?.previews ?? {},
        bytes: bytes + layoutBytes + Object.values(old?.previews ?? {}).reduce((n, p) => n + p.bytes, 0),
        used: Date.now(),
      };
      total += entry.bytes - (old?.bytes ?? 0);
      entries.set(key, entry);
      remember(key, text, bytes);
      await trim();
      await persist();
    });
  }
  async function savePreview(hash: string, theme: string, context: string, crop: string, source: string | Buffer) {
    return mutate(async () => {
      const key = keyFor(hash, theme, context),
        entry = entries.get(key);
      if (!entry) return false;
      const filename = digest(crop) + '.svg',
        bytes = Buffer.byteLength(source),
        location = path.join(directory, key, filename);
      const temporary = location + '.' + randomUUID() + '.tmp';
      await writeFile(temporary, source);
      await rename(temporary, location);
      const previous = entry.previews[crop]?.bytes ?? 0;
      entry.previews[crop] = { filename, bytes };
      entry.bytes += bytes - previous;
      entry.used = Date.now();
      total += bytes - previous;
      await trim();
      await persist();
      return entries.has(key);
    });
  }
  async function preview(hash: string, theme: string, context: string, crop: string) {
    const entry = entries.get(keyFor(hash, theme, context)),
      item = entry?.previews[crop];
    if (!item) return null;
    try {
      const body = await readFile(path.join(directory, entry.key, item.filename));
      entry!.used = Date.now();
      return body;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  const reference = (hash: string, theme: string, context: string) => {
    const entry = entries.get(keyFor(hash, theme, context));
    if (entry) entry.used = Date.now();
    return entry ? { previewIds: Object.keys(entry.previews) } : null;
  };
  const hasLayout = (hash: string, theme: string, context: string) =>
    entries.get(keyFor(hash, theme, context))?.layoutBytes !== undefined;
  return {
    get,
    layout,
    hasLayout,
    readMetadata,
    reference,
    save,
    savePreview,
    preview,
    close: () => pending,
    stats: () => ({ entries: entries.size, residentBytes, diskBytes: total }),
  };
}
