import { createHash } from 'node:crypto';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

const hash = (source: string) => "'sha256-" + createHash('sha256').update(source).digest('base64') + "'";

// Sandboxed frames inherit the report policy. A top-level prototype needs its own HTTP sandbox.
export function taskPolicy(prototypes: string[], runtime?: string, exporter?: string) {
  const hashes = new Set(runtime ? [hash(runtime)] : []);
  if (exporter) hashes.add(hash(exporter));
  const handlers = new Set<string>();
  function visit(node: DefaultTreeAdapterTypes.Node) {
    if ('attrs' in node)
      for (const { name, value } of node.attrs) if (name.startsWith('on') && value) handlers.add(hash(value));
    if ('tagName' in node && node.tagName === 'script') {
      for (const child of node.childNodes) if ('value' in child) hashes.add(hash(child.value));
    } else if ('content' in node && node.tagName === 'template') visit(node.content);
    else if ('childNodes' in node) node.childNodes.forEach(visit);
  }
  for (const uri of prototypes) visit(parse(Buffer.from(uri.split(',')[1], 'base64').toString()));
  const scripts = hashes.size ? [...hashes].join(' ') : "'none'";
  const attributes = handlers.size ? "; script-src-attr 'unsafe-hashes' " + [...handlers].join(' ') : '';
  const sandbox = runtime ? '' : "sandbox allow-scripts; frame-ancestors 'none'; ";
  return `${sandbox}default-src 'none'; script-src ${scripts}${attributes}; img-src data:; media-src data:; frame-src data:${runtime && prototypes.length ? ' blob:' : ''}; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
}
