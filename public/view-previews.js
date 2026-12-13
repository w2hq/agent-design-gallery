import { dataFetch, keyURL } from './auth.js';
import {
  compactPreparedSource,
  evictPreviews,
  imageURL,
  measuredMetadata,
  metadataContext,
  prepare,
  previewAddress,
} from './assets.js';

const modifiedDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function createPreviews({ readState, visible, requestDraw, error }) {
  const cache = new Map(),
    prepared = new Map(),
    preparingSources = new Map();
  let loading = 0,
    queued = [],
    uploadActive = 0,
    cacheWrites = 0,
    cacheFailures = 0;

  const uploadQueue = [],
    uploadPromises = new Set();
  function cacheWrite(url, data, raw = false) {
    cacheWrites++;
    const promise = new Promise(resolve => uploadQueue.push({ url, data, raw, resolve }));
    uploadPromises.add(promise);
    void promise.finally(() => uploadPromises.delete(promise));
    pumpUploads();
    return promise;
  }
  async function uploadCache(task) {
    const headers = { 'Content-Type': task.raw ? 'image/svg+xml' : 'application/json' };
    let body = task.raw ? task.data : JSON.stringify(task.data);
    if (body.length >= 16384 && typeof CompressionStream === 'function') {
      const compressed = new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'));
      body = await new Response(compressed).arrayBuffer();
      headers['Content-Encoding'] = 'gzip';
    }
    return dataFetch(task.url, { method: 'POST', headers, body });
  }
  function pumpUploads() {
    while (uploadActive < 3 && uploadQueue.length) {
      const task = uploadQueue.shift();
      uploadActive++;
      void uploadCache(task)
        .then(response => {
          if (response.status === 409) return false;
          if (!response.ok) throw Error(`Derived cache HTTP ${response.status}`);
          return true;
        })
        .catch(() => {
          cacheFailures++;
          return false;
        })
        .then(result => {
          uploadActive--;
          cacheWrites--;
          task.resolve(result);
          pumpUploads();
        });
    }
  }
  async function flushCache() {
    while (cacheWrites || loading || queued.length) {
      await Promise.all(uploadPromises);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  const sourceKey = (asset, theme, directory = readState().directory) =>
    `${directory}|${asset.path}|${asset.hash ?? asset.version}|${theme}${asset.onlyFrame ? `|frame:${asset.onlyFrame}` : ''}`;
  function keepSource(key, entry) {
    entry = compactPreparedSource(entry);
    prepared.delete(key);
    prepared.set(key, entry);
    const { loadingSelection } = readState();
    let bytes = [...prepared.values()].reduce((n, a) => n + (a.source?.length ?? 0) * 2, 0);
    for (const [old, value] of prepared) {
      if (bytes <= 64 * 1024 * 1024) break;
      if (old !== key && value.path === loadingSelection) continue;
      bytes -= (value.source?.length ?? 0) * 2;
      prepared.delete(old);
    }
  }
  function decorateMetadata(asset, metadata) {
    const entry = { ...asset, ...metadata };
    if (Number.isFinite(asset.modifiedAt)) {
      const date = new Date(asset.modifiedAt);
      entry.modified = {
        text: modifiedDate.format(date),
        timestamp: date.toISOString(),
        title: date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' }),
      };
    }
    return entry;
  }
  async function readSourceMetadata(asset, theme, signal) {
    if (!asset.hash || !asset.metadataRefs?.[theme]) return;
    const query = new URLSearchParams({ theme, context: metadataContext() });
    const response = await dataFetch(`metadata/${asset.hash}?${query}`, { signal });
    if (!response.ok) return;
    const { metadata, previewIds } = await response.json();
    return decorateMetadata({ ...asset, previewIds: { ...asset.previewIds, [theme]: previewIds } }, metadata);
  }
  function persistSource(entry, theme) {
    if (!entry.hash || entry.onlyFrame) return Promise.resolve(false);
    const query = new URLSearchParams({ theme, context: metadataContext() });
    const promise = cacheWrite(`metadata/${entry.hash}?${query}`, { metadata: measuredMetadata(entry) });
    entry.cacheWrite = promise;
    return promise;
  }
  async function sourceFor(asset, theme) {
    if (asset.format === 'scene') return asset;
    const key = sourceKey(asset, theme),
      cached = prepared.get(key);
    if (cached?.source) return cached;
    if (preparingSources.has(key)) return preparingSources.get(key);
    const pending = (async () => {
      const entry = await prepare(asset, theme);
      void persistSource(entry, theme);
      keepSource(sourceKey(entry, theme), entry);
      return entry;
    })();
    preparingSources.set(key, pending);
    try {
      return await pending;
    } finally {
      preparingSources.delete(key);
    }
  }

  function assetURL(a, p, effectiveTheme = readState().effectiveTheme) {
    return `${a.path}|${effectiveTheme}|${a.version}|${p.id}${a.onlyFrame ? `|frame:${a.onlyFrame}` : ''}`;
  }
  function ensureImage(a, p) {
    const { effectiveTheme } = readState();
    const key = assetURL(a, p, effectiveTheme);
    let e = cache.get(key);
    if (e) {
      e.used = performance.now();
      e.asset = a;
      e.part = p;
      return e;
    }
    e = { key, asset: a, part: p, theme: effectiveTheme, used: performance.now(), state: 'queued' };
    e.done = new Promise(resolve => {
      e.finish = resolve;
    });
    cache.set(key, e);
    queued.push(e);
    queueMicrotask(pump);
    return e;
  }
  function pump() {
    const { moving, frameFilter, view, width, height, viewGeneration } = readState();
    if (moving || loading >= 3 || !queued.length) return;
    if (frameFilter === 'all')
      queued.sort(
        (a, b) =>
          Number(visible(b.asset)) - Number(visible(a.asset)) ||
          Math.hypot(
            view.x + (a.asset.x + a.asset.width / 2) * view.scale - width / 2,
            view.y + (a.asset.y + a.asset.height / 2) * view.scale - height / 2,
          ) -
            Math.hypot(
              view.x + (b.asset.x + b.asset.width / 2) * view.scale - width / 2,
              view.y + (b.asset.y + b.asset.height / 2) * view.scale - height / 2,
            ),
      );
    while (loading < 3 && queued.length) {
      const next = frameFilter === 'all' ? 0 : queued.findIndex(entry => entry.derived === viewGeneration);
      if (next === -1) break;
      const [e] = queued.splice(next, 1);
      if (cache.get(e.key) !== e) {
        e.finish();
        continue;
      }
      loading++;
      e.state = 'loading';
      void loadPreview(e);
    }
  }
  async function loadPreview(e) {
    const endPreview = globalThis.__adgTiming?.span('preview', e.asset.path, { crop: e.part.id });
    let url,
      local = false;
    const theme = e.theme ?? readState().effectiveTheme;
    const generated = async restore => {
      if (cache.get(e.key) !== e) throw new DOMException('Preview superseded', 'AbortError');
      const asset = await sourceFor(e.asset, theme);
      if (e.asset.hash && asset.hash !== e.asset.hash)
        throw Object.assign(Error('Preview superseded'), { name: 'AbortError', waitForRevision: true });
      if (restore) void persistSource(asset, theme);
      while (readState().moving) await new Promise(resolve => setTimeout(resolve, 16));
      await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
      local = true;
      return imageURL(asset, e.part, source => {
        if (!asset.hash || asset.onlyFrame) return;
        const saved = asset.cacheWrite ?? Promise.resolve(true);
        void saved.then(ok => {
          if (!ok) return;
          const query = new URLSearchParams({ theme, context: metadataContext(), crop: e.part.id });
          return cacheWrite(`preview/${asset.hash}?${query}`, source, true);
        });
      });
    };
    const decode = async source => {
      if (cache.get(e.key) !== e) return;
      while (readState().moving) await new Promise(resolve => setTimeout(resolve, 16));
      const img = new Image();
      e.image = img;
      img.decoding = 'async';
      if (e.visiblePriority) img.fetchPriority = 'high';
      img.src = source;
      const endDecode = globalThis.__adgTiming?.span('decode', e.asset.path, { crop: e.part.id });
      try {
        await img.decode();
        e.state = 'ready';
      } finally {
        endDecode?.();
      }
    };
    try {
      if (e.asset.format === 'scene') {
        const response = await dataFetch('scene-preview/' + encodeURIComponent(e.part.id) + '?theme=' + theme, {
          cache: 'no-store',
        });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Scene capture failed.');
        local = true;
        url = URL.createObjectURL(await response.blob());
        await decode(url);
        return;
      }
      const cached = e.asset.hash && e.asset.previewIds?.[theme]?.includes(e.part.id);
      if (cached) {
        const address = previewAddress(e.asset, theme, e.part.id);
        url = keyURL(address);
        try {
          await decode(url);
        } catch (failure) {
          const response = await dataFetch(address);
          if (response.ok) {
            local = true;
            url = URL.createObjectURL(await response.blob());
            await decode(url);
          } else if (response.status === 404) {
            url = await generated(true);
            await decode(url);
          } else throw failure;
        }
      } else {
        url = await generated(false);
        await decode(url);
      }
    } catch (failure) {
      e.state = 'error';
      if (failure.name === 'AbortError' && !failure.waitForRevision && cache.get(e.key) === e) cache.delete(e.key);
      const { effectiveTheme, manifest } = readState();
      if (
        failure.name !== 'AbortError' &&
        cache.get(e.key) === e &&
        theme === effectiveTheme &&
        manifest?.assets.some(a => a.path === e.asset.path && a.version === e.asset.version)
      )
        error(`Cannot render ${e.asset.path}: ${failure.message}`);
    } finally {
      endPreview?.({ state: e.state });
      if (local && url) URL.revokeObjectURL(url);
      e.finish();
      loading--;
      if (readState().frameFilter === 'all') requestDraw(false);
      pump();
    }
  }

  function cancelDerived() {
    queued = queued.filter(entry => {
      if (entry.derived === undefined) return true;
      if (cache.get(entry.key) === entry) cache.delete(entry.key);
      entry.finish();
      return false;
    });
  }

  function pruneSources(assets, theme, directory) {
    for (const [key] of prepared)
      if (
        !assets.some(
          a =>
            key === sourceKey(a, theme, directory) ||
            key === sourceKey(a, theme === 'dark' ? 'light' : 'dark', directory),
        )
      )
        prepared.delete(key);
  }

  function evictPending() {
    if (cache.size > 100) {
      const pending = new Set(
        [...cache.values()].filter(e => e.state === 'queued' || e.state === 'loading').map(e => e.key),
      );
      evictPreviews(cache, pending);
    }
  }

  function evictAround(items, margin) {
    if (cache.size > 100) {
      const activeKeys = new Set(
        items.filter(a => visible(a, margin)).flatMap(a => a.shown.map(part => assetURL(a, a.previewCrop ?? part))),
      );
      evictPreviews(cache, activeKeys);
    }
  }

  return {
    assetURL,
    ensureImage,
    pump,
    cancelDerived,
    evictPending,
    evictAround,
    pruneSources,
    sourceKey,
    keepSource,
    decorateMetadata,
    readSourceMetadata,
    persistSource,
    sourceFor,
    clear() {
      cache.clear();
      queued = [];
    },
    invalidateBitmaps() {
      for (const entry of cache.values()) {
        delete entry.bitmap;
        delete entry.bitmapScale;
      }
    },
    get pending() {
      return cacheWrites + loading + queued.length;
    },
    get failures() {
      return cacheFailures;
    },
    get stats() {
      return {
        entries: cache.size,
        decoded: [...cache.values()].filter(e => e.image).length,
        rasterBytes: [...cache.values()].reduce((n, e) => n + (e.bitmap ? e.bitmap.width * e.bitmap.height * 4 : 0), 0),
      };
    },
    flush: flushCache,
  };
}
