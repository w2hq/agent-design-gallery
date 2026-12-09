import { parse } from '@babel/parser';
import type { JSXElement } from '@babel/types';

export function declarations(text: string) {
  const { program } = parse(text, { sourceType: 'module', plugins: ['jsx', 'typescript', 'decorators-legacy'] });
  const sites = new Map<string, string>(),
    bindings = new Map<string, string>(),
    exports = new Map<string, string>();
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return;
    if ('type' in node && node.type === 'JSXElement') {
      const { loc, start, end } = node as JSXElement;
      if (loc)
        sites.set(loc.start.line + ':' + (loc.start.column + 1), text.slice(start ?? undefined, end ?? undefined));
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc') continue;
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === 'object' && 'type' in child) visit(child);
    }
  }
  for (const statement of program.body) {
    const node = ('declaration' in statement && statement.declaration) || statement;
    const definitions = node.type === 'VariableDeclaration' ? node.declarations : [node];
    for (const def of definitions) {
      if ('id' in def && def.id && 'name' in def.id && def.id.name) {
        bindings.set(def.id.name, text.slice(def.start ?? undefined, def.end ?? undefined));
      }
    }
    if (statement.type === 'ExportNamedDeclaration') {
      for (const spec of statement.specifiers) {
        if (spec.type === 'ExportSpecifier' && spec.exported.type === 'Identifier') {
          exports.set(spec.exported.name, spec.local.name);
        }
      }
    }
    visit(node);
  }
  return {
    site: (origin: { line: number; column: number }) => sites.get(origin.line + ':' + origin.column),
    part: (name: string) => bindings.get(exports.get(name) ?? name),
  };
}
