import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { designAssets } from '../src/ui-assets.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorCatalog } from '../src/cli-output.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const failures = [];

function trackedFiles(subpath = '') {
  const args = ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  if (subpath) args.push('--', subpath);
  return [...new Set(execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean))];
}

function stripFences(markdown: string) {
  return markdown.replace(/^```[\s\S]*?^```[ \t]*$/gm, '');
}

function headingSlugs(markdown: string) {
  const slugs = new Set();
  const counts = new Map();
  for (const line of stripFences(markdown).split(/\r?\n/)) {
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const base = match[1]
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s+/g, '-');
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    slugs.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return slugs;
}

const slugCache = new Map();
function getSlugs(absPath: string) {
  let cached = slugCache.get(absPath);
  if (!cached) {
    cached = headingSlugs(readFileSync(absPath, 'utf8'));
    slugCache.set(absPath, cached);
  }
  return cached;
}

for (const [file, asset] of Object.entries(designAssets)) {
  const source = 'design/' + asset;
  const target = 'public/' + file;
  const srcBuf = readFileSync(path.join(root, source));
  const dstPath = path.join(root, target);
  if (existsSync(dstPath) && !srcBuf.equals(readFileSync(dstPath))) {
    failures.push(`${target} differs from ${source}; run npm run build.`);
  }
}

const designAssetNames = Object.keys(designAssets);
for (const file of trackedFiles('src')) {
  if (file === 'src/ui-assets.ts' || !/\.[cm]?[jt]sx?$/.test(file) || !existsSync(path.join(root, file))) continue;
  const text = readFileSync(path.join(root, file), 'utf8');
  for (const asset of designAssetNames) {
    if (text.includes(`public/${asset}`)) {
      failures.push(
        `${file}: direct public/${asset} read bypasses src/ui-assets.ts (resolve design/ source assets before packaged public/ copies).`,
      );
    }
  }
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const expectedFiles = ['dist', 'public', 'skills', 'LICENSE', 'README.md'];
if (JSON.stringify(pkg.files) !== JSON.stringify(expectedFiles)) {
  failures.push(`package.json files must equal ${JSON.stringify(expectedFiles)}.`);
}
if (pkg.bin?.adg !== 'dist/cli.js') {
  failures.push('package.json bin.adg must point to dist/cli.js.');
}

const mdFiles = trackedFiles('*.md').filter(rel => existsSync(path.join(root, rel)));
const linkPattern = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
for (const rel of mdFiles) {
  const abs = path.join(root, rel);
  const clean = stripFences(readFileSync(abs, 'utf8'));
  for (const match of clean.matchAll(linkPattern)) {
    const target = match[1];
    if (/^(?:https?:|mailto:)/i.test(target)) continue;
    const [filePart, anchorPart] = target.split('#', 2);
    const resolved = filePart ? path.resolve(path.dirname(abs), filePart) : abs;
    if (!existsSync(resolved)) {
      failures.push(`${rel}: broken relative link -> ${target}`);
    } else if (anchorPart && resolved.endsWith('.md') && statSync(resolved).isFile()) {
      if (!getSlugs(resolved).has(decodeURIComponent(anchorPart).toLowerCase())) {
        failures.push(`${rel}: broken heading anchor #${anchorPart} in ${filePart || rel}`);
      }
    }
  }
}

const skillsRoot = path.join(root, 'skills');
if (existsSync(skillsRoot)) {
  for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const skillPath = path.join(skillsRoot, entry.name, 'SKILL.md');
    if (!existsSync(skillPath)) {
      failures.push(`skills/${entry.name}: missing SKILL.md`);
      continue;
    }
    const text = readFileSync(skillPath, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!fm) {
      failures.push(`skills/${entry.name}/SKILL.md: missing YAML frontmatter`);
    } else {
      const nameMatch = /^name:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(fm[1]);
      if (!nameMatch || nameMatch[1].trim() !== entry.name) {
        failures.push(`skills/${entry.name}/SKILL.md: frontmatter name must match ${entry.name}`);
      }
      if (!/^description:\s*\S/m.test(fm[1])) {
        failures.push(`skills/${entry.name}/SKILL.md: frontmatter description is required`);
      }
    }
    for (const match of stripFences(text).matchAll(
      /`docs\/(?:asset-rules|design-toolkit|agent-interface)\.md(?:#[a-z0-9-]+)?`/g,
    )) {
      failures.push(`skills/${entry.name}/SKILL.md: non-portable repo-relative ref ${match[0]} (use full GitHub URL)`);
    }
  }
}

const ifacePath = path.join(root, 'docs/agent-interface.md');
if (existsSync(ifacePath)) {
  const ifaceText = readFileSync(ifacePath, 'utf8');
  for (const code of Object.keys(errorCatalog)) {
    if (!ifaceText.includes(`\`${code}\``)) {
      failures.push(`docs/agent-interface.md: missing errorCatalog code \`${code}\``);
    }
  }
}

const testFilePattern = /(?:^|\/)(?:tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
for (const dir of ['src', 'public', 'tooling']) {
  for (const file of trackedFiles(dir)) {
    if (existsSync(path.join(root, file)) && testFilePattern.test(file)) {
      failures.push(`${file}: persistent test files are forbidden under ${dir}/`);
    }
  }
}

const agentsPath = path.join(root, 'AGENTS.md');
if (existsSync(agentsPath)) {
  const chars = Array.from(readFileSync(agentsPath, 'utf8')).length;
  if (chars > 3400) failures.push(`AGENTS.md exceeds its 3,400 character budget (${chars}).`);
}
for (const [docRel, maxBytes] of [
  ['docs/design-toolkit.md', 24000],
  ['docs/agent-interface.md', 32000],
] as const) {
  const docPath = path.join(root, docRel);
  if (existsSync(docPath)) {
    const size = statSync(docPath).size;
    if (size > maxBytes) failures.push(`${docRel} exceeds its ${maxBytes}-byte budget (${size} B).`);
  }
}
const commandsPath = path.join(root, 'src/toolkit/commands.ts');
if (existsSync(commandsPath) && /\bconsole\.log\s*\(/.test(readFileSync(commandsPath, 'utf8'))) {
  failures.push(
    'src/toolkit/commands.ts: raw console.log() is forbidden; route output through cli-output.ts to preserve --json stdout discipline.',
  );
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `ADG docs & package check passed: ${mdFiles.length} markdown files, asset parity, errorCatalog parity, skill portability, and zero test files.`,
  );
}
