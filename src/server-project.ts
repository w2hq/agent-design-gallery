import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectConfig } from './toolkit/config.ts';
import { archFiles, isSourcePath } from './toolkit/project.ts';

export interface AssetReference {
  path: string;
  layer?: string;
  format?: string;
  imports?: string[];
}

export interface AssetManifest<Asset extends AssetReference> {
  assets: Asset[];
  groups?: { title: string; assets: string[] }[];
  layers?: string[];
}

const assetsModule = new URL('../public/assets.js', import.meta.url).href;
const relationshipsModule = new URL('../public/relationships.js', import.meta.url).href;
export const { assetLayer, groupAssets, resolveScope } = (await import(assetsModule)) as {
  assetLayer: (asset: AssetReference) => string;
  groupAssets: <Asset extends AssetReference>(
    data: AssetManifest<Asset>,
  ) => {
    title: string;
    key: string;
    layer: string;
    assets: Asset[];
    chapter: number;
  }[];
  resolveScope: <Asset extends AssetReference>(
    data: AssetManifest<Asset>,
    layers: string[],
    requested: string,
  ) => {
    scope: string;
    assets: Asset[];
    layers: string[];
  };
};

export const { sourceRelationships } = (await import(relationshipsModule)) as {
  sourceRelationships: (assets: AssetReference[]) => Record<string, { uses: string[]; usedBy: string[] }>;
};

export interface ProjectAsset extends AssetReference {
  path: string;
  name: string;
  layer?: string;
  version: string;
  stamp: string;
  size: number;
  modifiedAt: number;
}

export async function collectProject<Asset extends ProjectAsset>(
  base: string,
  {
    project,
    sourceNames,
    cacheRoot,
    previousFiles,
    reuseAssets,
  }: {
    project: Pick<ProjectConfig, 'root' | 'design' | 'arch'>;
    sourceNames: string[];
    cacheRoot?: string;
    previousFiles: ReadonlyMap<string, Asset>;
    reuseAssets?: boolean;
  },
) {
  const out = new Map<string, Asset | ProjectAsset>(),
    discoveredCode = new Set<string>(),
    sidecars = new Set<string>();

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
