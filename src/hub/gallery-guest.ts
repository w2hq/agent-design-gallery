import { pipeline } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json } from '../http.ts';
import { galleryPort } from './gallery-config.ts';

const guestApi = /^\/gallery\/api\/(list|show|review|claim|issue|comment|pass)$/;
const guestUi = /^\/gallery\/(guest|favicon\.svg|theme-init\.js|assets\/[\w.-]+\.(?:css|js|woff2?))$/;

export async function galleryGuest(
  request: IncomingMessage,
  response: ServerResponse,
  state: string,
  pathname: string,
) {
  const api = guestApi.test(pathname);
  const missing = () => json(response, 404, { error: 'Unknown gallery route.' });
  if (!api && !guestUi.test(pathname)) return missing();
  const method = request.method;
  if (api ? method !== 'POST' : method !== 'GET' && method !== 'HEAD') return missing();
  const port = await galleryPort(state);
  if (!port || port === request.socket.localPort) return missing();
  const headers: Record<string, string> = { 'X-Forwarded-For': 'gallery' };
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (api) {
    const { origin, host } = request.headers;
    if (origin && ![`https://${host}`, `http://${host}`].includes(origin))
      return json(response, 403, { error: 'Cross-origin request refused.' });
    const token = request.headers['x-aal-gallery'];
    if (typeof token !== 'string' || !/^agt_[a-f0-9]{64}$/.test(token))
      return json(response, 401, {
        error: { code: 'UNAUTHORIZED', message: 'Gallery invitation required.' },
        ok: false,
      });
    if (request.headers['content-type']?.split(';')[0] !== 'application/json')
      return json(response, 415, { error: 'JSON required.' });
    headers['X-AAL-Gallery'] = token;
    headers['Content-Type'] = 'application/json';
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > 16384) return json(response, 413, { error: 'Request too large.' });
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  // Only this fixed guest surface crosses the Hub boundary. Neither Hub's owner credentials travel with it.
  const abort = new AbortController();
  response.once('close', () => abort.abort());
  try {
    const upstream = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
    });
    if (upstream.headers.get('x-aal-surface') !== 'gallery-guest-v1') {
      await upstream.body?.cancel();
      return missing();
    }
    for (const key of ['Content-Type', 'Cache-Control', 'Content-Security-Policy']) {
      const value = upstream.headers.get(key);
      if (value) response.setHeader(key, value);
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    response.writeHead(upstream.status);
    if (upstream.body) await pipeline(upstream.body, response);
    else response.end();
  } catch {
    if (response.headersSent) response.destroy();
    else if (!response.destroyed)
      json(response, 503, { ok: false, error: { code: 'UNAVAILABLE', message: 'Gallery unavailable.' } });
  }
}
