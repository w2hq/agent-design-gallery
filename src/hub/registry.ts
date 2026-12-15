import type { Dirent } from 'node:fs';
import { readFile, writeFile, mkdir, readdir, realpath, stat, rename } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configFile, loadConfig, VERSION, requireMigration, legacyConfigFile } from '../toolkit/config.ts';
import { listSources, archFiles } from '../toolkit/project.ts';
import { CliError } from '../cli-output.ts';

import { defaultStateDirectory } from '../state-directory.ts';
export { defaultStateDirectory } from '../state-directory.ts';

export interface RegisteredProject {
  path: string;
  slug?: string;
}

interface RegistryRoot {
  path: string;
  depth: number;
  projects: RegisteredProject[];
  scannedAt?: string;
}

interface Registry {
  roots: RegistryRoot[];
  slugVersion?: number;
}

interface RegistryWarning {
  code: string;
  message: string;
  next: { argv: string[]; reason: string }[];
}

interface RegistryOptions {
  cwd?: string;
  error?: (message: string) => void;
  readDirectory?: (directory: string, options: { withFileTypes: true }) => Promise<Dirent[]>;
}

const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const exec = promisify(execFile);
const canonical = async (directory: string, cwd = process.cwd()) => {
  try {
    return await realpath(path.resolve(cwd, directory.replace(/^~(?=$|[\\/])/, os.homedir())));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
      throw new CliError('DIRECTORY_NOT_FOUND', (error as Error).message, { cause: error });
    throw error;
  }
};
function projectSlug(directory: string) {
  return (
    path
      .basename(directory)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'project'
  );
}
const pathHash = (directory: string) => createHash('sha256').update(directory).digest('hex');
function assignSlugs(data: Registry, previousRoots: RegistryRoot[]) {
  const directories = [...new Set(data.roots.flatMap(root => root.projects.map(project => project.path)))].sort(
    lexical,
  );
  const current = new Set(directories);
  const assigned = new Map(
    previousRoots
      .flatMap(root => root.projects)
      .filter(project => current.has(project.path))
      .filter(
        project =>
          data.slugVersion === 1 ||
          project.slug !== `${projectSlug(project.path)}-${pathHash(project.path).slice(0, 12)}`,
      )
      .map(project => [project.path, project.slug]),
  );
  const used = new Set(assigned.values());
  const pending = [];
  for (const directory of directories) {
    if (assigned.has(directory)) continue;
    const slug = projectSlug(directory);
    if (used.has(slug)) {
      pending.push(directory);
      continue;
    }
    assigned.set(directory, slug);
    used.add(slug);
  }
  for (const directory of pending) {
    const base = `${projectSlug(directory)}-${projectSlug(path.dirname(directory))}`;
    let slug = base,
      length = 6;
    while (used.has(slug)) slug = `${base}-${pathHash(directory).slice(0, length++)}`;
    assigned.set(directory, slug);
    used.add(slug);
  }
  for (const root of data.roots) {
    for (const project of root.projects) project.slug = assigned.get(project.path);
  }
  data.slugVersion = 1;
}
async function registry(stateDirectory: string): Promise<Registry> {
  try {
    const data = JSON.parse(await readFile(path.join(stateDirectory, 'registry.json'), 'utf8')) as Registry;
    if (
      !data ||
      !Array.isArray(data.roots) ||
      data.roots.some(
        root =>
          !root ||
          typeof root.path !== 'string' ||
          !Number.isInteger(root.depth) ||
          root.depth < 0 ||
          root.depth > 3 ||
          !Array.isArray(root.projects) ||
          root.projects.some(project => !project || typeof project.path !== 'string'),
      )
    ) {
      throw new CliError('STATE_INVALID', 'Expected roots with paths, depths and project lists.');
    }
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { roots: [] };
    throw new CliError(
      error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'STATE_INVALID'
        ? 'STATE_INVALID'
        : 'IO_FAILED',
      `Cannot read registry: ${(error as Error).message}`,
      { cause: error },
    );
  }
}
async function save(data: Registry, stateDirectory: string) {
  await mkdir(stateDirectory, { recursive: true });
  const destination = path.join(stateDirectory, 'registry.json'),
    temporary = `${destination}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(data, null, 2) + '\n');
  await rename(temporary, destination);
}
async function scan(
  root: Pick<RegistryRoot, 'path' | 'depth'>,
  stateDirectory: string,
  warnings: RegistryWarning[],
  { error: logError = console.error, readDirectory = readdir }: RegistryOptions = {},
) {
  const warn = (code: string, message: string, human?: string) => {
    warnings.push({
      code,
      message,
      next: [
        {
          argv: ['adg', 'root', 'scan', root.path, '--state-dir', stateDirectory, '--json'],
          reason: 'Rescan after repairing the project inputs or directory access.',
        },
      ],
    });
    if (human) logError(human);
  };
  const projects: RegisteredProject[] = [];
  async function visit(directory: string, depth: number) {
    if (path.basename(directory).startsWith('.') || path.basename(directory) === 'node_modules') return;
    let entries;
    try {
      if ((await stat(path.join(directory, '.git')).catch(() => null))?.isFile()) return;
      entries = await readDirectory(directory, { withFileTypes: true });
    } catch (error) {
      if (directory === root.path) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
          throw new CliError('DIRECTORY_NOT_FOUND', (error as Error).message, { cause: error });
        throw error;
      }
      warn('SCAN_DIRECTORY_SKIPPED', `${directory}: ${(error as Error).message.replace(/\s*\n\s*/g, ' ')}`);
      return;
    }
    if (configFile(directory) || legacyConfigFile(directory)) {
      projects.push({ path: directory });
      try {
        await loadConfig(directory, { checkVersion: false });
      } catch (error) {
        const message = `${directory}: ${(error as Error).message.replace(/\s*\n\s*/g, ' ')}; fix the project config and rescan.`;
        warn('PROJECT_CONFIG_INVALID', message, `adg: ${message}`);
      }
    }
    if (depth >= root.depth) return;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      await visit(path.join(directory, entry.name), depth + 1);
    }
  }
  await visit(root.path, 0);
  return { ...root, projects, scannedAt: new Date().toISOString() };
}
function rootResult(
  stateDirectory: string,
  roots: Awaited<ReturnType<typeof listRoots>>,
  affected: string[],
  warnings: RegistryWarning[] = [],
) {
  return { data: { stateDirectory: path.resolve(stateDirectory), roots, affected }, warnings };
}
export async function addRoot(
  directory: string,
  depth = 2,
  stateDirectory = defaultStateDirectory,
  options: RegistryOptions = {},
) {
  if (!Number.isInteger(depth) || depth < 0 || depth > 3)
    throw new CliError('USAGE_INVALID', 'Depth must be an integer from 0 to 3.');
  stateDirectory = path.resolve(stateDirectory);
  const root = await canonical(directory, options.cwd);
  if (!(await stat(root)).isDirectory()) throw new CliError('DIRECTORY_NOT_FOUND', `Not a directory: ${directory}`);
  const warnings: RegistryWarning[] = [];
  const data = await registry(stateDirectory),
    entry = await scan({ path: root, depth }, stateDirectory, warnings, options);
  const previousRoots = data.roots;
  data.roots = [...data.roots.filter(item => item.path !== root), entry].sort((a, b) => a.path.localeCompare(b.path));
  assignSlugs(data, previousRoots);
  await save(data, stateDirectory);
  return rootResult(stateDirectory, await listRoots(stateDirectory), [root], warnings);
}
export async function removeRoot(
  directory: string,
  stateDirectory = defaultStateDirectory,
  options: RegistryOptions = {},
) {
  const root = await canonical(directory, options.cwd).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'DIRECTORY_NOT_FOUND' && error.cause?.code === 'ENOENT')
      return path.resolve(options.cwd ?? process.cwd(), directory.replace(/^~(?=$|[\\/])/, os.homedir()));
    throw error;
  });
  const data = await registry(stateDirectory);
  if (!data.roots.some(item => item.path === root))
    throw new CliError('ROOT_NOT_REGISTERED', `Root is not registered: ${directory}`);
  data.roots = data.roots.filter(item => item.path !== root);
  await save(data, stateDirectory);
  return rootResult(stateDirectory, await listRoots(stateDirectory), [root]);
}
export async function listRoots(stateDirectory = defaultStateDirectory) {
  return (await registry(stateDirectory)).roots.map(({ projects, ...root }) => ({
    ...root,
    projectCount: projects.length,
  }));
}
export async function scanRoots(
  directory: string | undefined,
  stateDirectory = defaultStateDirectory,
  options: RegistryOptions = {},
) {
  stateDirectory = path.resolve(stateDirectory);
  const data = await registry(stateDirectory),
    selected = directory === undefined ? null : await canonical(directory, options.cwd);
  if (selected && !data.roots.some(root => root.path === selected))
    throw new CliError('ROOT_NOT_REGISTERED', `Root is not registered: ${directory}`);
  const warnings: RegistryWarning[] = [],
    affected = [];
  const previousRoots = [...data.roots];
  for (let index = 0; index < data.roots.length; index++) {
    if (!selected || data.roots[index].path === selected) {
      data.roots[index] = await scan(data.roots[index], stateDirectory, warnings, options);
      affected.push(data.roots[index].path);
    }
  }
  assignSlugs(data, previousRoots);
  await save(data, stateDirectory);
  return rootResult(stateDirectory, await listRoots(stateDirectory), affected.sort(lexical), warnings);
}
const git = async (directory: string, args: string[]) => {
  try {
    return (await exec('git', ['-C', directory, ...args], { maxBuffer: 1024 * 1024 })).stdout.trim();
  } catch {
    return null;
  }
};
export async function projectMetadata(record: RegisteredProject) {
  const base = {
    ...record,
    name: path.basename(record.path),
    design: null,
    branch: null,
    head: null,
    lastDesignChange: { committedAt: null, dirty: false },
    sourceCount: null,
    frameCount: null,
    compatibility: { version: VERSION, requires: null, compatible: null },
  };
  try {
    requireMigration(record.path);
    if (!configFile(record.path)) throw new Error('Project config is missing; rescan registered roots.');
    const config = await loadConfig(record.path, { checkVersion: false });
    const designs = listSources(config.design, config.sources).length;
    const relative = path.relative(record.path, config.design) || '.';
    const [branch, head, committedAt, dirty] = await Promise.all([
      git(record.path, ['symbolic-ref', '--short', 'HEAD']),
      git(record.path, ['rev-parse', '--short', 'HEAD']),
      git(record.path, ['log', '-1', '--format=%cI', '--', relative]),
      git(record.path, ['status', '--porcelain', '--untracked-files=all', '--', relative]),
    ]);
    return {
      ...base,
      name: config.name,
      design: config.sceneProvider && !existsSync(config.design) ? config.root : config.design,
      branch,
      head,
      lastDesignChange: { committedAt: committedAt || null, dirty: !!dirty },
      sourceCount: (designs || config.sceneProvider?.scenes.length || 0) + archFiles(config.arch).length,
      compatibility: { version: VERSION, requires: config.requires, compatible: config.compatible },
    };
  } catch (error) {
    return { ...base, error: (error as Error).message };
  }
}
export async function registeredProjects(stateDirectory = defaultStateDirectory) {
  const records = (await registry(stateDirectory)).roots.flatMap(root => root.projects);
  return [...new Map(records.map(project => [project.path, project])).values()].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}
export async function listProjects(stateDirectory = defaultStateDirectory) {
  return Promise.all((await registeredProjects(stateDirectory)).map(projectMetadata));
}

export async function registeredProject(directory: string, stateDirectory = defaultStateDirectory) {
  const root = await realpath(directory);
  return (await registry(stateDirectory)).roots.flatMap(entry => entry.projects).find(project => project.path === root);
}
