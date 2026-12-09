import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { build, transform } from 'esbuild';
import { parse as parseHtml } from 'parse5';
import { errorCatalog } from '../src/cli-output.mjs';
import { hubFile, viewerFile } from '../src/http.mjs';
import { inspectVersion, styleDefaults } from '../src/toolkit/inspect-styles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const posixPath = file => file.split(path.sep).join('/');
const relativeFile = file => posixPath(path.relative(root, file));
const modulePathname = specifier => specifier.split(/[?#]/, 1)[0];
const directories = ['src', 'public', 'tooling', 'design', 'fixtures'];
const files = ['adg.config.mjs', 'package.json', 'package-lock.json', 'vite.config.ts'];
for (const directory of directories) {
  for (const entry of readdirSync(path.join(root, directory), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = relativeFile(path.join(entry.parentPath, entry.name));
    if (file.split('/').some(part => part.startsWith('.') || part === 'node_modules')) continue;
    if (/\.(?:[cm]?js|tsx?|json)$/.test(file)) files.push(file);
  }
}

const javascript = /\.[cm]?js$/;
const moduleSourceNodes = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression',
]);
function fail(message) {
  console.error(message);
  process.exitCode = 1;
}
function importBindings(ast) {
  return ast.program.body
    .filter(node => node.type === 'ImportDeclaration')
    .flatMap(node => node.specifiers.map(specifier => specifier.local));
}
function checkRelativeImports(file, program) {
  const nodes = [program];
  for (const node of nodes) {
    if (moduleSourceNodes.has(node.type) && node.source) {
      const { source } = node;
      const specifier =
        source.type === 'TemplateLiteral' && source.expressions.length === 0
          ? source.quasis[0].value.cooked
          : source.value;
      const pathname = typeof specifier === 'string' ? modulePathname(specifier) : '';
      if (/^\.\.?(\/|$)/.test(pathname) && path.posix.extname(pathname).length < 2) {
        fail(
          `${file}:${source.loc.start.line}: relative import ${JSON.stringify(specifier)} must include a file extension.`,
        );
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) nodes.push(...value.filter(child => child?.type));
      else if (value?.type) nodes.push(value);
    }
  }
}

for (const file of files.sort()) {
  const source = readFileSync(path.join(root, file), 'utf8');
  try {
    if (file.endsWith('.json')) {
      JSON.parse(source);
      continue;
    }
    const js = javascript.test(file);
    const plugins = js ? [] : file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'];
    const ast = parse(source, { sourceType: 'module', plugins, attachComment: false, createImportExpressions: true });
    if (/^(?:public|src|tooling)\//.test(file)) checkRelativeImports(file, ast.program);
    if (js) {
      const bindings = importBindings(ast);
      if (bindings.length) {
        const { code } = await transform(source, { format: 'esm', minifySyntax: true });
        const retained = new Set(importBindings(parse(code, { sourceType: 'module' })).map(binding => binding.name));
        for (const binding of bindings) {
          if (!retained.has(binding.name)) fail(`${file}:${binding.loc.start.line}: unused import ${binding.name}.`);
        }
      }
      const result = spawnSync(process.execPath, ['--check', file], { cwd: root, stdio: 'inherit' });
      if (result.error) throw result.error;
      if (result.status !== 0) process.exitCode = 1;
    }
  } catch (error) {
    fail(`${file}: ${error.message}`);
  }
}

const sourceCheck = spawnSync(process.execPath, ['src/cli.mjs', 'check', '--source-only'], {
  cwd: root,
  stdio: 'inherit',
});
if (sourceCheck.error) throw sourceCheck.error;
if (sourceCheck.status !== 0) process.exitCode = 1;

function moduleEntries(shell) {
  const nodes = [parseHtml(readFileSync(path.join(root, shell), 'utf8'))];
  const entries = [];
  const origin = 'http://localhost';
  for (const node of nodes) {
    nodes.push(...(node.childNodes ?? []));
    if (node.tagName !== 'script' || !node.attrs.some(({ name, value }) => name === 'type' && value === 'module'))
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
  format: 'esm',
  outdir: 'output/check',
  packages: 'external',
  splitting: true,
  write: false,
};
try {
  await build({
    ...linkOptions,
    platform: 'node',
    entryPoints: files.filter(file => javascript.test(file) && !file.startsWith('public/')),
    external: ['/recent-updates.js'],
  });
  for (const [shell, routeFile, extraEntries] of [
    ['public/index.html', viewerFile, ['public/arrangement-worker.js']],
    ['public/hub.html', hubFile, []],
  ]) {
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
  fail(error.message);
}

const findingsCodes = new Set(['CHECK_FAILED', 'COMPARE_FAILED', 'DIFF_FAILED', 'MOTION_COVERAGE_FAILED']);
for (const code of new Set([...Object.keys(errorCatalog), ...findingsCodes])) {
  const expected = findingsCodes.has(code) ? 1 : 2;
  if (errorCatalog[code]?.[0] !== expected) {
    console.error(`CLI diagnostic ${code} must use exit ${expected}.`);
    process.exitCode = 1;
  }
}

const inspectStyleFingerprints = {
  1: 'b297f0a9243032cb33451d3147e949f435aaae184781740cd9bc35973912c2c9',
};
const fingerprint = createHash('sha256')
  .update(JSON.stringify(Object.entries(styleDefaults).sort()))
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
const docsCheck = spawnSync(process.execPath, ['tooling/check-docs.mjs'], { cwd: root, stdio: 'inherit' });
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
