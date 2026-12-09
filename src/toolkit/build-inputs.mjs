import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

export const environmentFiles = [
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
];
export const buildDigest = bytes => createHash('sha256').update(bytes).digest('hex');

export function buildEnvironmentRoot(root) {
  for (let directory = root; ; directory = path.dirname(directory)) {
    if (existsSync(path.join(directory, '.git'))) return directory;
    if (path.dirname(directory) === directory) return root;
  }
}

export function buildEnvironmentFiles(root, boundary) {
  const files = [];
  for (let directory = root; ; directory = path.dirname(directory)) {
    files.push(
      ...[...environmentFiles, 'tsconfig.json', 'jsconfig.json', 'node_modules/.package-lock.json'].map(name =>
        path.join(directory, name),
      ),
    );
    if (directory === boundary || directory === path.dirname(directory)) return files;
  }
}

export function optionalBuildBytes(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

export function installedBuildInputs(root, specifiers) {
  const require = createRequire(path.join(root, 'package.json'));
  const inputs = new Map();
  for (const specifier of [...new Set(specifiers)].sort()) {
    let file;
    try {
      file = require.resolve(specifier);
    } catch {
      const pkgFile =
        specifier
          .split('/')
          .slice(0, specifier.startsWith('@') ? 2 : 1)
          .join('/') + '/package.json';
      file = require.resolve
        .paths(specifier)
        ?.map(dir => path.join(dir, pkgFile))
        .find(existsSync);
    }
    if (!file || !path.isAbsolute(file)) {
      inputs.set(specifier, file ?? null);
      continue;
    }
    const realFile = realpathSync(file);
    const bytes = optionalBuildBytes(realFile);
    let directory = path.dirname(realFile),
      info;
    for (;;) {
      const manifest = path.join(directory, 'package.json');
      const bytes = optionalBuildBytes(manifest);
      if (bytes) {
        info = [manifest, buildDigest(bytes)];
        break;
      }
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    inputs.set(specifier, [realFile, bytes && buildDigest(bytes), info ?? null]);
  }
  return [...inputs];
}
