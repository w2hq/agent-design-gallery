import { request as httpRequest, type IncomingMessage, type ServerResponse, type IncomingHttpHeaders } from 'node:http';
import { CliError } from '../cli-output.ts';

export function proxy(
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  pathname: string,
  viewerBase: string,
  onDiagnostic?: (error: CliError) => void,
) {
  return new Promise<void>(resolve => {
    const headers: IncomingHttpHeaders = { ...request.headers, host: `127.0.0.1:${port}` };
    for (const name of Object.keys(headers)) {
      if (
        ['authorization', 'x-adg-key', 'x-adg-viewer-base', 'cookie', 'forwarded', 'origin', 'connection'].includes(
          name,
        ) ||
        name.startsWith('x-forwarded-')
      )
        delete headers[name];
    }
    if (viewerBase) headers['x-adg-viewer-base'] = viewerBase;
    const target = new URL(pathname, 'http://localhost');
    target.searchParams.delete('key');
    const upstream = httpRequest(
      { hostname: '127.0.0.1', port, method: request.method, path: target.pathname + target.search, headers },
      incoming => {
        const outgoing = { ...incoming.headers };
        delete outgoing['set-cookie'];
        response.writeHead(incoming.statusCode!, outgoing);
        incoming.pipe(response);
        incoming.on('error', error => {
          if (!response.destroyed) onDiagnostic?.(new CliError('NETWORK_FAILED', error.message, { cause: error }));
          response.destroy();
        });
      },
    );
    const done = () => {
      upstream.destroy();
      resolve();
    };
    response.once('close', done);
    upstream.on('error', error => {
      if (!response.destroyed) onDiagnostic?.(new CliError('NETWORK_FAILED', 'Viewer unavailable.', { cause: error }));
      if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json' });
      if (!response.destroyed) response.end(JSON.stringify({ error: 'Viewer unavailable.' }));
    });
    request.pipe(upstream);
  });
}
