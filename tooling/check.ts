import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, type ParserPlugin } from '@babel/parser';
import { traverseFast, type File, type Program } from '@babel/types';
import { build, transform } from 'esbuild';
import { parse as parseHtml, type DefaultTreeAdapterTypes } from 'parse5';
import { errorCatalog, type ErrorCode } from '../src/cli-output.ts';
import { hubFile, viewerFile } from '../src/http.ts';
import { inspectVersion, styleDefaults } from '../src/toolkit/inspect-styles.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const posixPath = (file: string) => file.split(path.sep).join('/');
const relativeFile = (file: string) => posixPath(path.relative(root, file));
const modulePathname = (specifier: string) => specifier.split(/[?#]/, 1)[0];
const directories = ['src', 'public', 'tooling', 'design', 'fixtures'];
const files = [
  'adg.config.ts',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.build.json',
  'vite.config.ts',
];
for (const directory of directories) {
  for (const entry of readdirSync(path.join(root, directory), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = relativeFile(path.join(entry.parentPath, entry.name));
    if (file.split('/').some(part => part.startsWith('.') || part === 'node_modules')) continue;
    if (/\.(?:[cm]?js|tsx?|json)$/.test(file)) files.push(file);
  }
}

const javascript = /\.[cm]?js$/;
function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}
function importBindings(ast: File) {
  return ast.program.body
    .filter(node => node.type === 'ImportDeclaration')
    .flatMap(node => node.specifiers.map(specifier => specifier.local));
}
function checkRelativeImports(file: string, program: Program) {
  traverseFast(program, node => {
    if (
      node.type !== 'ImportDeclaration' &&
      node.type !== 'ExportNamedDeclaration' &&
      node.type !== 'ExportAllDeclaration' &&
      node.type !== 'ImportExpression'
    )
      return;
    const source = node.source;
    const specifier =
      source?.type === 'StringLiteral'
        ? source.value
        : source?.type === 'TemplateLiteral' && source.expressions.length === 0
          ? source.quasis[0].value.cooked
          : null;
    const pathname = typeof specifier === 'string' ? modulePathname(specifier) : '';
    if (/^\.\.?(\/|$)/.test(pathname) && path.posix.extname(pathname).length < 2) {
      fail(
        `${file}:${source?.loc?.start.line}: relative import ${JSON.stringify(specifier)} must include a file extension.`,
      );
    }
  });
}

for (const file of files.sort()) {
  const source = readFileSync(path.join(root, file), 'utf8');
  try {
    if (file.endsWith('.json')) {
      JSON.parse(source);
      continue;
    }
    const js = javascript.test(file);
    const plugins: ParserPlugin[] = js ? [] : file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'];
    const ast = parse(source, { sourceType: 'module', plugins, attachComment: false, createImportExpressions: true });
    if (/^(?:public|src|tooling)\//.test(file)) checkRelativeImports(file, ast.program);
    if (js) {
      const bindings = importBindings(ast);
      if (bindings.length) {
        const { code } = await transform(source, { format: 'esm', minifySyntax: true });
        const retained = new Set(importBindings(parse(code, { sourceType: 'module' })).map(binding => binding.name));
        for (const binding of bindings) {
          if (!retained.has(binding.name)) fail(`${file}:${binding.loc?.start.line}: unused import ${binding.name}.`);
        }
      }
      const result = spawnSync(process.execPath, ['--check', file], { cwd: root, stdio: 'inherit' });
      if (result.error) throw result.error;
      if (result.status !== 0) process.exitCode = 1;
    }
  } catch (error) {
    fail(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const sourceCheck = spawnSync(process.execPath, ['src/cli.ts', 'check', '--source-only'], {
  cwd: root,
  stdio: 'inherit',
});
if (sourceCheck.error) throw sourceCheck.error;
if (sourceCheck.status !== 0) process.exitCode = 1;

function moduleEntries(shell: string) {
  const nodes: DefaultTreeAdapterTypes.Node[] = [parseHtml(readFileSync(path.join(root, shell), 'utf8'))];
  const entries = [];
  const origin = 'http://localhost';
  for (const node of nodes) {
    if ('childNodes' in node) nodes.push(...node.childNodes);
    if (
      !('tagName' in node) ||
      node.tagName !== 'script' ||
      !node.attrs.some(({ name, value }) => name === 'type' && value === 'module')
    )
      continue;
    const source = node.attrs.find(({ name }) => name === 'src')?.value;
    if (!source) continue;
    const url = new URL(source, origin);
    if (url.origin === origin) entries.push(`public${url.pathname}`);
  }
  if (!entries.length) throw new Error(`${shell}: no local module entry point.`);
  return entries;
}

const linkOptions = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm' as const,
  outdir: 'output/check',
  packages: 'external' as const,
  splitting: true,
  write: false,
};
try {
  await build({
    ...linkOptions,
    platform: 'node',
    entryPoints: files.filter(
      file =>
        file === 'adg.config.ts' ||
        (/^(?:src|tooling|fixtures)\//.test(file) &&
          !file.includes('/design/') &&
          file.endsWith('.ts') &&
          !file.endsWith('.d.ts')),
    ),
    external: ['/recent-updates.js'],
  });
  for (const [shell, routeFile, extraEntries] of [
    ['public/index.html', viewerFile, ['public/arrangement-worker.js']],
    ['public/hub.html', hubFile, []],
  ] as const) {
    const { metafile } = await build({
      ...linkOptions,
      platform: 'browser',
      metafile: true,
      entryPoints: [...moduleEntries(shell), ...extraEntries],
    });
    for (const input of Object.keys(metafile.inputs)) {
      const file = posixPath(modulePathname(input));
      const asset = file.slice('public/'.length);
      if (!file.startsWith('public/') || routeFile('/' + asset) !== asset) {
        fail(`${input}: module is missing from the shell routes for ${shell}.`);
      }
    }
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const findingsCodes = new Set<ErrorCode>(['CHECK_FAILED', 'COMPARE_FAILED', 'DIFF_FAILED', 'MOTION_COVERAGE_FAILED']);
for (const code of new Set([...(Object.keys(errorCatalog) as ErrorCode[]), ...findingsCodes])) {
  const expected = findingsCodes.has(code) ? 1 : 2;
  if (errorCatalog[code]?.[0] !== expected) {
    console.error(`CLI diagnostic ${code} must use exit ${expected}.`);
    process.exitCode = 1;
  }
}

const inspectStyleFingerprints: Record<number, string> = {
  1: 'b297f0a9243032cb33451d3147e949f435aaae184781740cd9bc35973912c2c9',
};
const fingerprint = createHash('sha256')
  .update(JSON.stringify(Object.entries(styleDefaults).sort(([a], [b]) => (a < b ? -1 : Number(a > b)))))
  .digest('hex');
if (fingerprint !== inspectStyleFingerprints[inspectVersion]) {
  console.error(`Inspect v${inspectVersion} style defaults changed. Preserve the wire defaults or version the change.`);
  process.exitCode = 1;
}
const mark = 'design/art/adg-mark.svg';
if (statSync(path.join(root, mark)).size > 4096) {
  console.error(`${mark} exceeds the 4 KiB favicon budget.`);
  process.exitCode = 1;
}
const docsCheck = spawnSync(process.execPath, ['tooling/check-docs.ts'], { cwd: root, stdio: 'inherit' });
if (docsCheck.error) throw docsCheck.error;
if (docsCheck.status !== 0) process.exitCode = 1;
const vp = fileURLToPath(import.meta.resolve('vite-plus/bin'));
const vpCheck = spawnSync(process.execPath, [vp, 'check'], { cwd: root, stdio: 'inherit' });
if (vpCheck.error) throw vpCheck.error;
if (vpCheck.status !== 0) process.exitCode = 1;
if (!process.exitCode)
  console.log(
    `Checked ${files.length} JavaScript, TypeScript and JSON files, module links, unused imports, diagnostic suppressions, browser shell routes, diagnostic exits, the Inspect defaults and the favicon budget.`,
  );
