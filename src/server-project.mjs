import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { archFiles, isSourcePath } from './toolkit/project.mjs';

export async function collectProject(base, { project, sourceNames, cacheRoot, previousFiles, reuseAssets }) {
  const out = new Map(),
    discoveredCode = new Set(),
    sidecars = new Set();

  async function collect(relative = '') {
    for (const entry of await readdir(path.join(base, relative), {
      withFileTypes: true,
    })) {
      if (
        entry.name.startsWith('.') ||
        entry.name === 'node_modules' ||
        (relative === '' && entry.name === 'art' && !sourceNames.includes('art'))
      )
        continue;
      const name = path.posix.join(relative, entry.name);
      const file = path.join(base, name);
      if (file === cacheRoot) continue;
      if (entry.isDirectory()) await collect(name);
      else if (entry.isFile()) {
        if (name.endsWith('.motion.json')) sidecars.add(name.replace(/\.motion\.json$/, '.tsx'));
        if (/\.[jt]sx?$/.test(name)) discoveredCode.add(name);
        if (!(/\.svg$/i.test(name) || isSourcePath(name, sourceNames))) continue;
        const info = await stat(file);
        const version = `${info.mtimeMs}-${info.size}`;
        const old = reuseAssets ? previousFiles.get(name) : undefined;
        out.set(
          name,
          old?.stamp === version
            ? old
            : {
                path: name,
                name: path.basename(name, path.extname(name)),
                version,
                stamp: version,
                size: info.size,
                modifiedAt: info.mtimeMs,
              },
        );
      }
    }
  }
  await collect();
  if (project.design === base)
    for (const file of archFiles(project.arch)) {
      const name = path.relative(project.root, file).split(path.sep).join('/'),
        info = await stat(file),
        stamp = `${info.mtimeMs}-${info.size}`;
      const old = previousFiles.get(name);
      out.set(
        name,
        old?.stamp === stamp
          ? old
          : {
              path: name,
              name: path.basename(name, '.mmd'),
              layer: 'arch',
              version: stamp,
              stamp,
              size: info.size,
              modifiedAt: info.mtimeMs,
            },
      );
    }
  return { files: out, codePaths: discoveredCode, sidecars };
}
