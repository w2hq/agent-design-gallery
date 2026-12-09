import { execFileSync } from 'node:child_process';
import { globSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseJs, type ParserPlugin } from '@babel/parser';
import { tokenize, tokenTypes } from 'css-tree';
import { Input, type CssSyntaxError } from 'postcss';
import tokenizeScss from 'postcss-scss/lib/scss-tokenize';
import { CliError } from '../cli-output.ts';

const extensions = {
  javascript: ['.js', '.jsx', '.mjs', '.cjs'],
  typescript: ['.ts', '.tsx', '.mts', '.cts'],
  go: ['.go'],
  astro: ['.astro'],
  vue: ['.vue'],
  css: ['.css'],
  scss: ['.scss'],
};
const lintDirectives = ['eslint', 'oxlint'].flatMap(linter =>
  ['', '-line', '-next-line', '-file'].map(suffix => linter + '-disable' + suffix),
);
const directives = new Set([...lintDirectives, '@ts-ignore', '@ts-expect-error', '@ts-nocheck', 'nolint']);
const tsDirective = /^@ts-(?:ignore|expect-error|nocheck(?=[:\s]|$))/i;
const lintDirective = /^(?:eslint|oxlint)-disable(?:-next-line|-line|-file)?(?=\s|$)/;
const noLint = /^nolint(?=[:\s]|$)/;
const lineBreak = /\r\n|[\n\r\u2028\u2029]/;
const goScanner = fileURLToPath(new URL('./source-comments.go', import.meta.url));

type Language = keyof typeof extensions;
type FileSelection = 'git' | 'tracked' | 'filesystem';

interface Allowance {
  file: string;
  directive: string;
  reason: string;
}

interface SourceHygienePolicy {
  languages: Language[];
  files: FileSelection;
  include?: string[];
  exclude: string[];
  allow: Allowance[];
}

interface Position {
  line: number;
  column: number;
}

interface Finding extends Position {
  code: string;
  source: string;
  message: string;
  directive?: string;
}

type Comment = (raw: string, offset: number) => void;
type ParseProblem = (message: string, offset?: number) => void;
type VueCompiler = Pick<typeof import('@vue/compiler-dom'), 'NodeTypes' | 'parse'>;
type AstroParser = (typeof import('@astrojs/compiler-rs'))['parse'];

const plainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const projectPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  !!value.trim() &&
  !/[\\\0]/.test(value) &&
  !path.posix.isAbsolute(value) &&
  !path.win32.isAbsolute(value) &&
  !value.split('/').includes('..');

export function normalizeSourceHygiene(value: unknown): SourceHygienePolicy | undefined {
  if (value === undefined) return undefined;
  function invalid(field?: string): never {
    throw new CliError(
      'CONFIG_INVALID',
      'Invalid check.sourceHygiene' + (field ? '.' + field : '') + ' in ADG config.',
    );
  }
  if (!plainObject(value)) invalid();
  const { languages, files = 'git', include, exclude = [], allow = [] } = value;
  for (const key of Object.keys(value))
    if (!['languages', 'files', 'include', 'exclude', 'allow'].includes(key)) invalid(key);
  if (
    !Array.isArray(languages) ||
    !languages.length ||
    !languages.every((name): name is Language => typeof name === 'string' && Object.hasOwn(extensions, name))
  )
    invalid('languages');
  if (files !== 'git' && files !== 'tracked' && files !== 'filesystem') invalid('files');
  if (include !== undefined && (!Array.isArray(include) || !include.length || !include.every(projectPath)))
    invalid('include');
  if (!Array.isArray(exclude) || !exclude.every(projectPath)) invalid('exclude');
  if (
    !Array.isArray(allow) ||
    !allow.every(
      (entry): entry is Allowance =>
        plainObject(entry) &&
        projectPath(entry.file) &&
        typeof entry.directive === 'string' &&
        directives.has(entry.directive) &&
        typeof entry.reason === 'string' &&
        !!entry.reason.trim(),
    )
  )
    invalid('allow');
  return { languages, files, include, exclude, allow };
}

function sourceFiles(root: string, policy: SourceHygienePolicy) {
  const { files, include, exclude, languages } = policy;
  const suffixes = new Set(languages.flatMap(language => extensions[language]));
  const matches = (file: string, patterns: string[]) => patterns.some(pattern => path.posix.matchesGlob(file, pattern));
  const gitArgs = ['ls-files', '-z', '--cached', '--deduplicate'];
  if (files === 'git') gitArgs.push('--others', '--exclude-standard');
  const candidates =
    files === 'filesystem'
      ? globSync(include ?? ['**/*'], { cwd: root })
      : execFileSync('git', [...gitArgs, '--', '.'], {
          cwd: root,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        }).split('\0');
  return [...new Set(candidates.map(file => file.split(path.sep).join('/')))]
    .sort()
    .filter(
      file =>
        suffixes.has(path.posix.extname(file)) &&
        (files === 'filesystem' || !include || matches(file, include)) &&
        !matches(file, exclude) &&
        lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile(),
    );
}

function commentDirective(line: string, kind: string) {
  const content = kind === 'block' ? line.replace(/^\s*\**\s*/, '') : line.trimStart();
  const decorated = content.replace(/^[/*][/*\s]*/, '');
  const match =
    kind === 'go'
      ? noLint.exec(decorated)
      : (lintDirective.exec(content) ??
        (kind === 'markup' ? null : (tsDirective.exec(decorated) ?? noLint.exec(decorated))));
  if (match) return { directive: match[0].toLowerCase(), columnOffset: line.length - match.input.length };
}

function inspectComment(
  raw: string,
  position: Position,
  report: (directive: string, position: Position) => void,
  language?: Language,
) {
  const markup = raw.startsWith('<!--');
  const block = raw.startsWith('/*');
  const kind = language === 'go' ? 'go' : markup ? 'markup' : block ? 'block' : 'line';
  const open = markup ? 4 : 2;
  const close = markup && raw.endsWith('-->') ? 3 : block && raw.endsWith('*/') ? 2 : 0;
  const content = raw.slice(open, close ? -close : undefined);
  const lines = content.split(language === 'go' ? '\n' : lineBreak);
  for (const [index, line] of lines.entries()) {
    const result = commentDirective(line, kind);
    if (result)
      report(result.directive, {
        line: position.line + index,
        column: (index ? 1 : position.column + open) + result.columnOffset,
      });
  }
}

function positionAt(source: string) {
  const starts = [0];
  for (const match of source.matchAll(new RegExp(lineBreak.source, 'g'))) starts.push(match.index + match[0].length);
  return (offset: number) => {
    let low = 0,
      high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >>> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle;
    }
    return { line: low + 1, column: offset - starts[low] + 1 };
  };
}

function scriptComments(
  source: string,
  extension: string,
  declaration: boolean,
  comment: Comment,
  parseProblem: ParseProblem,
) {
  const plugins: ParserPlugin[] = ['decorators-legacy', 'deprecatedImportAssert'];
  if (extensions.typescript.includes(extension)) plugins.push(['typescript', { dts: declaration }]);
  if (extension.endsWith('x')) plugins.push('jsx');
  try {
    const parsed = parseJs(source, {
      sourceType: 'unambiguous',
      plugins,
      attachComment: false,
      errorRecovery: true,
      allowReturnOutsideFunction: true,
      allowUndeclaredExports: true,
    });
    for (const error of parsed.errors ?? []) parseProblem(error.message, error.pos);
    for (const { start, end } of parsed.comments ?? []) {
      if (start == null || end == null) continue;
      const raw = source.slice(start, end);
      if (raw.startsWith('//') || raw.startsWith('/*')) comment(raw, start);
    }
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !('code' in error) ||
      (error.code !== 'BABEL_PARSER_SYNTAX_ERROR' && error.code !== 'BABEL_PARSER_SOURCETYPE_MODULE_REQUIRED')
    )
      throw error;
    parseProblem(error.message, 'pos' in error && typeof error.pos === 'number' ? error.pos : undefined);
  }
}

function styleComments(source: string, extension: string, comment: Comment, parseProblem: ParseProblem) {
  if (extension === '.css') {
    tokenize(source, (type, start, end) => {
      if (type === tokenTypes.Comment) comment(source.slice(start, end), start);
    });
    return;
  }
  const input = new Input(source);
  const offset = source.length - input.css.length;
  const tokens = tokenizeScss(input);
  try {
    while (!tokens.endOfFile()) {
      const [type, raw, start] = tokens.nextToken();
      if (type === 'comment') comment(raw, offset + start);
    }
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'CssSyntaxError') throw error;
    const syntaxError = error as CssSyntaxError;
    parseProblem(syntaxError.reason, offset + (syntaxError.input?.offset ?? 0));
  }
}

function vueComments({ NodeTypes, parse }: VueCompiler, source: string, comment: Comment, parseProblem: ParseProblem) {
  const root = parse(source, {
    parseMode: 'sfc',
    comments: true,
    onError: error => parseProblem(error.message, error.loc?.start.offset),
  });
  const nodes = [...root.children];
  for (const node of nodes) {
    if (node.type === NodeTypes.COMMENT) comment(node.loc.source, node.loc.start.offset);
    if (node.type !== NodeTypes.ELEMENT) continue;
    const attribute = (name: string) => {
      const prop = node.props.find(prop => prop.type === NodeTypes.ATTRIBUTE && prop.name === name);
      return prop?.type === NodeTypes.ATTRIBUTE ? prop.value?.content : undefined;
    };
    const script = node.tag === 'script',
      style = node.tag === 'style';
    if (!script && !style) {
      nodes.push(...node.children);
      continue;
    }
    const scriptType = attribute('type');
    if (script && scriptType && !/^(?:module|(?:application|text)\/(?:java|ecma)script)$/.test(scriptType)) continue;
    const extension = '.' + (attribute('lang') ?? (script ? 'js' : 'css'));
    const supported = script ? [...extensions.javascript, ...extensions.typescript] : ['.css', '.scss'];
    if (!supported.includes(extension)) continue;
    for (const child of node.children) {
      const start = child.loc.start.offset;
      const nestedComment: Comment = (raw, offset) => comment(raw, start + offset);
      const nestedProblem: ParseProblem = (message, offset = 0) => parseProblem(message, start + offset);
      if (script) scriptComments(child.loc.source, extension, false, nestedComment, nestedProblem);
      else styleComments(child.loc.source, extension, nestedComment, nestedProblem);
    }
  }
}

function astroComments(parse: AstroParser, source: string, comment: Comment, parseProblem: ParseProblem) {
  const { ast, diagnostics } = parse(source);
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'error') {
      const span = diagnostic.labels[0];
      const offset = span ? Buffer.from(source).subarray(0, span.start).toString().length : 0;
      parseProblem(diagnostic.text, offset);
    }
  }
  if (!ast) return;
  for (const { start, end } of ast.comments) comment(source.slice(start, end), start);
  const nodes: unknown[] = [ast];
  for (const node of nodes) {
    if (!plainObject(node)) continue;
    if (node.type === 'AstroComment' && typeof node.start === 'number')
      comment(source.slice(node.start, typeof node.end === 'number' ? node.end : undefined), node.start);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) nodes.push(...child.filter(item => plainObject(item) && typeof item.type === 'string'));
      else if (plainObject(child) && typeof child.type === 'string') nodes.push(child);
    }
  }
}

export async function scanSourceHygiene(root: string, policy: SourceHygienePolicy) {
  const findings: Finding[] = [];
  const allowed = new Set(policy.allow.map(({ file, directive }) => JSON.stringify([file, directive])));
  const add = (source: string, directive: string, position: Position) => {
    if (!allowed.has(JSON.stringify([source, directive]))) {
      findings.push({
        code: 'SOURCE_SUPPRESSION',
        source,
        directive,
        ...position,
        message: 'Remove suppression directive ' + directive + '.',
      });
    }
  };
  const problem = (source: string, message: string, position: Position) => {
    findings.push({
      code: 'SOURCE_HYGIENE_PARSE_FAILED',
      source,
      ...position,
      message: 'Cannot scan source comments: ' + message,
    });
  };
  try {
    const files = sourceFiles(root, policy);
    const parseAstro = files.some(file => file.endsWith('.astro'))
      ? (await import('@astrojs/compiler-rs')).parse
      : null;
    const vue = files.some(file => file.endsWith('.vue')) ? await import('@vue/compiler-dom') : null;
    const goFiles = [];
    for (const file of files) {
      const extension = path.posix.extname(file);
      if (extension === '.go') {
        goFiles.push(file);
        continue;
      }
      const source = readFileSync(path.join(root, file), 'utf8');
      const location = positionAt(source);
      const comment: Comment = (raw, offset) =>
        inspectComment(raw, location(offset), (directive, position) => add(file, directive, position));
      const parseProblem: ParseProblem = (message, offset = 0) => problem(file, message, location(offset));
      if (extension === '.vue') vueComments(vue!, source, comment, parseProblem);
      else if (extension === '.astro') astroComments(parseAstro!, source, comment, parseProblem);
      else if (extension === '.css' || extension === '.scss') styleComments(source, extension, comment, parseProblem);
      else scriptComments(source, extension, /\.d\.[cm]?ts$/.test(file), comment, parseProblem);
    }
    if (goFiles.length) {
      const scanned = execFileSync('go', ['run', goScanner], {
        cwd: root,
        env: { ...process.env, GO111MODULE: 'off', GOWORK: 'off' },
        input: JSON.stringify(goFiles),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      for (const line of scanned.trimEnd().split('\n').filter(Boolean)) {
        const { file, text, message, ...position } = JSON.parse(line) as Position & {
          file: string;
          text: string;
          message?: string;
        };
        if (message) problem(file, message, position);
        else inspectComment(text, position, (directive, location) => add(file, directive, location), 'go');
      }
    }
    findings.sort(
      (a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0) || a.line - b.line || a.column - b.column,
    );
    return { files: files.length, findings };
  } catch (cause) {
    throw new CliError(
      'SOURCE_HYGIENE_UNAVAILABLE',
      'Cannot scan project source comments: ' + (cause instanceof Error ? cause.message : String(cause)),
      {
        cause,
      },
    );
  }
}
