import { hubVersion } from '../design/fixtures/projects.ts';
import { createServer } from 'node:http';
import { realpath } from 'node:fs/promises';
import { Readable } from 'node:stream';

export async function stableHub(hub: { url: string; close(): unknown }, temporary: string) {
  const prefixes = [temporary, await realpath(temporary)];
  function logical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(logical);
    if (value && typeof value === 'object') {
      const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, logical(item)]));
      if (result.compatible === false && result.requires === '>=99.0.0') result.version = hubVersion;
      if (result.id === 'hub-review') result.port = 54734;
      if (result.id === 'folio-review') result.port = 4369;
      return result;
    }
    if (typeof value === 'string')
      for (const prefix of prefixes)
        if (value.startsWith(prefix))
          return '/workspace' + value.slice(prefix.length).replace(/^\/hub-[^/]+\/fixture-projects/, '/projects');
    return value;
  }
  const proxy = createServer(async (request, response) => {
    try {
      const url = new URL(request.url!, hub.url);
      const headers = new Headers(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
      headers.delete('host');
      if (headers.has('origin')) headers.set('origin', new URL(hub.url).origin);
      const options: RequestInit & { duplex?: 'half' } = {
        method: request.method,
        headers,
        redirect: 'manual',
        ...(!['GET', 'HEAD'].includes(request.method ?? 'GET')
          ? { body: Readable.toWeb(request) as ReadableStream, duplex: 'half' }
          : {}),
      };
      const upstream = await fetch(url, options);
      const transformed = /^\/api\/(?:projects|instances)(?:[/?]|$)/.test(url.pathname) && upstream.ok;
      const body = transformed
        ? JSON.stringify(logical(await upstream.json()))
        : Buffer.from(await upstream.arrayBuffer());
      const output = Object.fromEntries(upstream.headers);
      for (const key of ['content-encoding', 'content-length', 'transfer-encoding', 'connection']) delete output[key];
      response.writeHead(upstream.status, output).end(body);
    } catch (error) {
      response.writeHead(502).end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  const address = proxy.address();
  if (!address || typeof address === 'string') throw new Error('The hub fixture did not bind a TCP port.');
  return {
    url: 'http://127.0.0.1:' + address.port + '/',
    async close() {
      await new Promise(resolve => {
        proxy.closeAllConnections();
        proxy.close(resolve);
      });
      await hub.close();
    },
  };
}
