import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { parseTokens } from './tokens.ts';
import { CliError, classifyError } from '../cli-output.ts';
import { getKitAdapter } from './kit/index.ts';
import type { ProjectConfig } from './config.ts';
const starterTokens = `:root {
  --font-ui: system-ui, sans-serif;
  --font-mono: ui-monospace, monospace;
  --canvas: #ffffff;
  --text: #171717;
}
:root[data-theme="dark"] {
  --canvas: #171717;
  --text: #ffffff;
}
`;
export function archFiles(directory?: string | false | null): string[] {
  if (!directory || !existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .flatMap(entry =>
      entry.name.startsWith('.')
        ? []
        : entry.isDirectory()
          ? archFiles(path.join(directory, entry.name))
          : entry.isFile() && entry.name.endsWith('.mmd')
            ? [path.join(directory, entry.name)]
            : [],
    )
    .sort();
}
const defaultSources = ['components', 'modules', 'surfaces'];
export const isStudySource = (name: string) => name.startsWith('studies/');
export function sourceDirectories(config: { design?: string; sources?: unknown } = {}): string[] {
  const studies =
    config.sources === undefined &&
    config.design &&
    existsSync(path.join(config.design, 'studies')) &&
    readdirSync(path.join(config.design, 'studies'), { withFileTypes: true }).some(
      entry => entry.isFile() && isSourcePath(`studies/${entry.name}`, ['studies']),
    );
  const sources = config.sources === undefined ? [...defaultSources, ...(studies ? ['studies'] : [])] : config.sources;
  if (
    !Array.isArray(sources) ||
    !sources.every((name): name is string => typeof name === 'string' && /^[A-Za-z0-9_-]+$/.test(name))
  ) {
    throw new CliError(
      'CONFIG_INVALID',
      'Set sources to an array of plain top-level directory names (or [] for scene/architecture-only projects); nesting is not allowed',
    );
  }
  return [...new Set(sources)];
}
const sourceLocations = (sources: string[]) => sources.map(name => `${name}/`).join(', ');
interface ProjectChange {
  action: string;
  path: string;
  from: string | null;
}

type ProjectLog = (message: string) => void;

export function refreshTypes(config: Pick<ProjectConfig, 'design' | 'kit'>, changes?: ProjectChange[]) {
  mkdirSync(path.join(config.design, '.adg'), { recursive: true });
  const adapter = getKitAdapter(config);
  const runtime = adapter ? adapter.runtimeDts() : readFileSync(new URL('./runtime.d.ts', import.meta.url), 'utf8');
  writeFileSync(path.join(config.design, '.adg/runtime.d.ts'), runtime);
  changes?.push({ action: 'regenerated', path: path.join(config.design, '.adg/runtime.d.ts'), from: null });
  writeFileSync(
    path.join(config.design, '.adg/assets.d.ts'),
    `declare module '*?url' { const url: string; export default url; }\ndeclare module '*.svg' { const Art: (props: Record<string, unknown>) => any; export default Art; }\n${['png', 'jpg', 'jpeg', 'webp'].map(ext => `declare module '*.${ext}' { const url: string; export default url; }`).join('\n')}\n`,
  );
  changes?.push({ action: 'regenerated', path: path.join(config.design, '.adg/assets.d.ts'), from: null });
}
export function types(config: Pick<ProjectConfig, 'design' | 'root' | 'kit'>, log?: ProjectLog | null) {
  const changes: ProjectChange[] = [];
  refreshTypes(config, changes);
  if (log) for (const { path: file } of changes) log(`regenerated ${relative(config, file)}`);
  return { project: config.root, design: config.design, changes, complete: true };
}
const tsconfig = {
  compilerOptions: {
    target: 'ESNext',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    jsx: 'react-jsx',
    jsxImportSource: 'adg',
    noEmit: true,
    strict: true,
    paths: { adg: ['./.adg/runtime.d.ts'], 'adg/jsx-runtime': ['./.adg/runtime.d.ts'] },
  },
  include: ['**/*.tsx', '**/*.ts', '.adg/*.d.ts'],
};
function starterSources(sources: string[]): [string, string][] {
  const layers = sources.filter((name: string) => name !== 'studies');
  return layers.map((directory: string, index: number) => {
    const imports = `import { Frame } from 'adg';\n`;
    let body;
    if (!index)
      body = `import { example } from '../fixtures/example';

export function Example({ label = example.action, disabled = false }: { label?: string; disabled?: boolean }) {
  return <button disabled={disabled} class="rounded-lg bg-text px-4 py-2 text-canvas disabled:opacity-50">{label}</button>;
}
export default () => <Frame variants={[
  { name: 'default', children: <Example /> },
  { name: 'disabled', children: <Example disabled /> },
]} />;
`;
    else {
      const last = index === layers.length - 1;
      body = `import { Example as Part } from '../${layers[index - 1]}/example';
${last ? '' : "import { example } from '../fixtures/example';\n"}
export function Example() {
  return ${last ? '<main class="flex h-[360px] w-[640px] items-center justify-center bg-canvas p-6"><Part /></main>' : '<section class="flex flex-col items-start gap-3 p-4"><h2>{example.title}</h2><Part /></section>'};
}
export default () => <Frame name="default"${last ? ' width={640} height={360}' : ''}><Example /></Frame>;
`;
    }
    return [path.join(directory, 'example.tsx'), imports + body];
  });
}
export function init(
  config: Pick<ProjectConfig, 'design' | 'root' | 'kit' | 'sources' | 'output'>,
  log: ProjectLog = console.log,
) {
  const data = { project: config.root, complete: false, changes: [] as ProjectChange[] };
  try {
    config.design ??= path.join(config.root, 'design');
    refreshTypes(config, data.changes);
    rejectLegacy(config);
    const sources = sourceDirectories(config),
      fresh =
        sources.some(name => name !== 'studies') &&
        !listSources(config.design, sources).length &&
        !existsSync(path.join(config.design, 'fixtures/example.ts'));
    const files: [string, string | null][] = [
      [
        path.join(config.root, 'adg.config.mjs'),
        "export default { requires: '>=0.21.0', design: 'design', output: 'output/design', check: { strictLayers: true, lifecycle: true } };\n",
      ],
      [path.join(config.design, 'tokens.css'), starterTokens],
      ...[...sources.filter(name => name !== 'studies'), 'fixtures', 'art'].map((name): [string, null] => [
        path.join(config.design, name),
        null,
      ]),
      ...(fresh
        ? [
            [
              path.join(config.design, 'fixtures/example.ts'),
              "export const example = { title: 'Example', action: 'Continue' };\n",
            ] as [string, string],
            ...starterSources(sources).map(([name, content]): [string, string] => [
              path.join(config.design, name),
              content,
            ]),
          ]
        : []),
      [path.join(config.design, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2) + '\n'],
    ];
    for (const [file, content] of files) {
      if (existsSync(file)) {
        data.changes.push({ action: 'skipped', path: file, from: null });
        log(`skipped ${relative(config, file)}`);
        continue;
      }
      mkdirSync(content === null ? file : path.dirname(file), { recursive: true });
      if (content !== null) writeFileSync(file, content);
      data.changes.push({ action: 'created', path: file, from: null });
      log(`created ${relative(config, file)}`);
    }
    const ignore = path.join(config.root, '.gitignore');
    const existed = existsSync(ignore),
      original = existed ? readFileSync(ignore, 'utf8') : '';
    let text = original;
    for (const entry of [
      `/${relative(config, config.design)}/.adg/`,
      `/${relative(config, config.output ?? path.join(config.root, 'output/design'))}/`,
    ])
      if (!text.split('\n').includes(entry)) text += `\n${entry}\n`;
    writeFileSync(ignore, text);
    if (!existed || text !== original)
      data.changes.push({ action: existed ? 'updated' : 'created', path: ignore, from: null });
    refreshTypes(config, data.changes);
    data.complete = true;
    return data;
  } catch (error) {
    if (!data.changes.length) throw error;
    if (error instanceof CliError) {
      error.data = data;
      throw error;
    }
    throw new CliError(classifyError(error).error.code, error instanceof Error ? error.message : String(error), {
      cause: error,
      data,
    });
  }
}
export function listSources(directory: string, sources = sourceDirectories({ design: directory })) {
  return sources
    .flatMap(name => {
      const base = path.join(directory, name);
      if (!existsSync(base)) return [];
      const files: string[] = [],
        production = sources.filter(item => item !== 'studies'),
        moduleLayer = production.length >= 3 ? production[1] : null;
      const addDirect = (folder: string) => {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          const source = `${name}/${entry.name}`;
          if (entry.isFile() && isSourcePath(source, sources)) files.push(path.join(folder, entry.name));
        }
      };
      addDirect(base);
      if (name === moduleLayer)
        for (const entry of readdirSync(base, { withFileTypes: true }))
          if (entry.isDirectory()) {
            const folder = path.join(base, entry.name);
            for (const child of readdirSync(folder, { withFileTypes: true })) {
              const source = `${name}/${entry.name}/${child.name}`;
              if (child.isFile() && isSourcePath(source, sources)) files.push(path.join(folder, child.name));
            }
          }
      return files;
    })
    .sort();
}
export function isSourcePath(name: string, sources = defaultSources) {
  const parts = name.split('/'),
    layer = parts[0],
    production = sources.filter(item => item !== 'studies'),
    moduleLayer = production.length >= 3 ? production[1] : null;
  if (
    !sources.includes(layer) ||
    parts.length < 2 ||
    parts.some((part: string) => !part || part === '.' || part === '..')
  )
    return false;
  if (!/^([^/.][^/]*)\.tsx$/.test(parts.at(-1) ?? '')) return false;
  return parts.length === 2 || (layer === moduleLayer && parts.length === 3);
}

export function sourceFeature(name: string, sources = defaultSources) {
  const parts = name.split('/'),
    production = sources.filter(item => item !== 'studies'),
    moduleLayer = production.length >= 3 ? production[1] : null;
  if (parts[0] !== moduleLayer) return name;
  return parts.length >= 3 ? `${parts[0]}/${parts[1]}` : name;
}

export function isFeatureInternal(name: string, sources = defaultSources) {
  const parts = name.split('/'),
    production = sources.filter(item => item !== 'studies'),
    moduleLayer = production.length >= 3 ? production[1] : null;
  return !!moduleLayer && parts[0] === moduleLayer && parts.length === 3 && parts.at(-1) !== 'index.tsx';
}

export function featureFolderProblems(directory: string, sources = sourceDirectories({ design: directory })) {
  const production = sources.filter(item => item !== 'studies'),
    moduleLayer = production.length >= 3 ? production[1] : null;
  if (!moduleLayer) return [];
  const base = path.join(directory, moduleLayer),
    problems: { code: string; file: string; message: string }[] = [];
  if (!existsSync(base)) return problems;
  for (const entry of readdirSync(base, { withFileTypes: true }))
    if (entry.isDirectory()) {
      const folder = path.join(base, entry.name),
        index = path.join(folder, 'index.tsx');
      if (!existsSync(index))
        problems.push({
          code: 'FEATURE_INDEX_MISSING',
          file: folder,
          message: `${moduleLayer}/${entry.name} is a feature folder without index.tsx; add the public entry before using internal files`,
        });
      for (const child of readdirSync(folder, { withFileTypes: true }))
        if (child.isDirectory()) {
          problems.push({
            code: 'FEATURE_SOURCE_NESTED',
            file: path.join(folder, child.name),
            message: `${moduleLayer}/${entry.name}/${child.name} is nested deeper than one feature level; keep source files directly beside index.tsx`,
          });
        }
    }
  return problems;
}

export function isFeatureEntry(name: string, sources = defaultSources) {
  const parts = name.split('/'),
    production = sources.filter(item => item !== 'studies'),
    moduleLayer = production.length >= 3 ? production[1] : null;
  return parts[0] !== moduleLayer || parts.length === 2 || (parts.length === 3 && parts.at(-1) === 'index.tsx');
}
export function readGroups(directory: string, sources = sourceDirectories({ design: directory })) {
  try {
    const data = JSON.parse(readFileSync(path.join(directory, 'gallery.json'), 'utf8')) as {
      groups: { title: string; assets: string[] }[];
    };
    if (
      !Array.isArray(data.groups) ||
      data.groups.some(group => typeof group.title !== 'string' || !Array.isArray(group.assets))
    ) {
      throw Error('Expected groups with title and assets (relative source paths).');
    }
    for (const group of data.groups)
      for (const asset of group.assets) {
        if (typeof asset !== 'string' || !isSourcePath(asset.replace(/\.svg$/i, '.tsx'), sources)) {
          throw Error(`Invalid source ${asset}; use files directly in ${sourceLocations(sources)}.`);
        }
      }
    return data.groups;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw new CliError('CONFIG_INVALID', `gallery.json: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}
export function rejectLegacy(config: Pick<ProjectConfig, 'root' | 'design' | 'sources'>, files?: string[]) {
  const directories = sourceDirectories(config).map(dir => path.join(config.design, dir));
  files ??= directories.flatMap(base => (existsSync(base) ? readdirSync(base).map(name => path.join(base, name)) : []));
  for (const file of files) {
    if (/\.svg$/i.test(file) && directories.includes(path.dirname(file))) {
      throw new CliError(
        'LEGACY_SOURCE',
        `${relative(config, file)}: convert this SVG source to TSX; move artwork to design/art/`,
      );
    }
  }
}
export function selectSources(
  config: Pick<ProjectConfig, 'root' | 'design' | 'sources' | 'arch' | 'kit'>,
  args: string[] = [],
  { write = true, additional = [] }: { write?: boolean; additional?: string[] } = {},
) {
  if (!args.length) rejectLegacy(config);
  const directories = sourceDirectories(config);
  readGroups(config.design, directories);
  const sources = [...new Set([...listSources(config.design, directories), ...archFiles(config.arch), ...additional])];
  const selected = !args.length
    ? sources
    : args.map(arg => {
        const fromRoot = path.resolve(config.root, arg);
        if (path.isAbsolute(arg)) {
          const root = realpathSync(config.root),
            file = existsSync(arg) ? realpathSync(arg) : path.resolve(arg);
          const relative = path.relative(root, file);
          if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
            throw new CliError(
              'SOURCE_NOT_FOUND',
              `Source ${arg} is outside the project root; choose a source inside ${config.root}.`,
            );
          const found = sources.find(
            source => (existsSync(source) ? realpathSync(source) : path.resolve(source)) === file,
          );
          if (found) return found;
        }
        if (arg.endsWith('.mmd') && sources.includes(fromRoot)) return fromRoot;
        let file =
          path.isAbsolute(arg) || fromRoot.startsWith(config.design + path.sep)
            ? fromRoot
            : path.resolve(config.design, arg);
        if (existsSync(file)) rejectLegacy(config, [file]);
        if (!file.endsWith('.tsx')) file += '.tsx';
        if (!sources.includes(file))
          throw new CliError(
            'SOURCE_NOT_FOUND',
            `Invalid source ${arg}; name a discovered .mmd file or a TSX file directly in ${directories.map(name => path.join(config.design, name) + '/').join(', ')}`,
          );
        return file;
      });
  if (
    write &&
    existsSync(config.design) &&
    (selected.some(file => !file.endsWith('.mmd')) ||
      (!args.length && existsSync(path.join(config.design, 'tokens.css'))))
  )
    refreshTypes(config);
  return selected;
}
export const relative = (config: Pick<ProjectConfig, 'root'>, file: string, paths = path) =>
  paths.relative(config.root, file).split(paths.sep).join('/');
export function loadTokens(config: Pick<ProjectConfig, 'design'>) {
  try {
    return parseTokens(readFileSync(path.join(config.design, 'tokens.css'), 'utf8'));
  } catch (error) {
    throw new CliError(
      'TOKENS_INVALID',
      `${error instanceof Error ? error.message : String(error)}; fix design/tokens.css or run adg init`,
      { cause: error },
    );
  }
}
