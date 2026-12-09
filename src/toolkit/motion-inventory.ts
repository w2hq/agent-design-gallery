import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { parse as parseJs, parseExpression } from '@babel/parser';
import { generate, parse as parseCss, walk } from 'css-tree';
import { parseFragment } from 'parse5';
import scss from 'postcss-scss';
import { loadMotionPatterns, motionPatternFile } from './motion-patterns.ts';
import { readMotion } from './motion.ts';
import { relative } from './project.ts';
import { bindClassNames, classContexts, possibleTailwind, scanTailwind } from './motion-classes.ts';

import type {
  Node as BabelNode,
  CallExpression,
  OptionalCallExpression,
  MemberExpression,
  OptionalMemberExpression,
  FunctionDeclaration,
  FunctionExpression,
  ArrowFunctionExpression,
  ObjectMethod,
  ClassMethod,
  JSXAttribute,
  TemplateLiteral,
  StringLiteral,
  Expression,
  ImportSpecifier,
} from '@babel/types';
import type { ParserPlugin } from '@babel/parser';
import type { CssNode, WalkContext } from 'css-tree';
import type { AtRule, ChildNode, Container, Document, Rule } from 'postcss';
import type { DefaultTreeAdapterTypes } from 'parse5';
import type { ProjectConfig } from './config.ts';
import type { MotionIgnore, MotionLocator } from './motion-patterns.ts';
import type { MotionRecord, MotionFrameRef } from './motion.ts';
import type { MotionSiteRecorder, MotionClassScope } from './motion-classes.ts';

type MotionProblem = (message: string, line?: number | null) => void;
type ParserError = Error & { reason?: string; line?: number; loc?: { line: number } };
type FunctionNode = FunctionDeclaration | FunctionExpression | ArrowFunctionExpression | ObjectMethod | ClassMethod;
type Member = MemberExpression | OptionalMemberExpression;
type ScriptScope = MotionClassScope & { parent: ScriptScope | null; names: Map<string, BabelNode | null> };
type ScriptSite = { node: BabelNode | null | undefined; lexical: ScriptScope | null };
type MotionConsumer =
  | (MotionFrameRef & { type: 'frame'; line?: undefined })
  | (MotionFrameRef & { type: 'edge'; id: string; sidecar: string; line: number })
  | { type: 'code'; source: string; match: string; line: number; parameters?: string[] };
interface ScanIssue {
  code: string;
  source: string;
  message: string;
  line: number | null;
  column: null;
  match?: string;
  within?: string;
  parameters?: string[];
}
interface MotionSite {
  match: string;
  line: number;
  within: string[];
  required: boolean;
  parameters?: string[];
}
interface IgnoredSite {
  source: string;
  line: number;
  match: string;
  within?: string;
  reason: string;
  parameters?: string[];
}

const extension = /\.(?:[cm]?[jt]sx?|css|scss|vue|html?)$/i;
const excluded = new Set([
  'node_modules',
  'vendor',
  'dist',
  'build',
  'out',
  'coverage',
  'output',
  'test',
  'tests',
  '__tests__',
]);
const codeFile = (name: string) =>
  extension.test(name) &&
  !/\.(?:d\.ts|(?:spec|test)\.[cm]?[jt]sx?)$/.test(name) &&
  !name.split('/').some((part: string) => part.startsWith('.') || excluded.has(part));
const keyName = (input: unknown) => {
  const node = input as { name?: string; value?: string } | null | undefined;
  return node?.name ?? node?.value;
};
const none = /^(?:none|initial|unset|inherit|revert(?:-layer)?|0(?:m?s)?)(?:\s*!important)?$/i;
const cssMotion = /^(?:-webkit-)?(?:animation|transition)(?:-[a-z-]+)?$/i;
const jsxMotion = new Set([
  'layout',
  'layoutId',
  'animate',
  'whileHover',
  'whileTap',
  'whileDrag',
  'whileFocus',
  'whileInView',
  'exit',
  'variants',
]);
const importsFromMotion = /^(?:motion(?:\/(?:react(?:-client)?|mini))?|framer-motion)$/;
const motionExports = new Set(['AnimatePresence', 'animate', 'useAnimate', 'useSpring', 'spring']);
const possibleMotion = /animat|transition|keyframes|framer-motion|['"]motion(?:\/|['"])|spring|data-/i;
const possibleScript = (text: string) => possibleMotion.test(text) || possibleTailwind.test(text);
const keyframes = /^(?:-webkit-)?keyframes$/i;
const reducedTiming = (query: string, value: string) =>
  /prefers-reduced-motion:\s*reduce/.test(query) && /^(?:0(?:\.0+)?m?s|0?\.01ms)$/.test(value);

function codeFiles(config: Pick<ProjectConfig, 'root'>) {
  try {
    const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], {
      cwd: config.root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return [...new Set(output.split('\0').filter(codeFile))]
      .filter(name => lstatSync(path.join(config.root, name), { throwIfNoEntry: false }) !== undefined)
      .sort();
  } catch {
    const visit = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        if (entry.name.startsWith('.') || excluded.has(entry.name)) return [];
        const full = path.join(directory, entry.name);
        return entry.isDirectory() ? visit(full) : [relative(config, full)];
      });
    return visit(config.root).filter(codeFile).sort();
  }
}

function scanCss(
  source: string,
  record: MotionSiteRecorder,
  problem: MotionProblem,
  firstLine = 1,
  context?: string,
  location?: string[],
) {
  const errors: (Error & { line: number })[] = [];
  const ast = parseCss(source, {
    context: context ?? 'stylesheet',
    positions: true,
    onParseError: error => errors.push(error as Error & { line: number }),
  });
  if (errors.length && !context) {
    // Why: css-tree rejects valid CSS nesting and tool directives, so fall back to postcss-scss to recover rules.
    try {
      scanStylesheet(source, record, firstLine, location);
      return;
    } catch {}
  }
  for (const error of errors) problem(error.message, firstLine + error.line - 1);
  const lineOf = (node: CssNode) => firstLine + node.loc!.start.line - 1;
  const seen = new Set();
  walk(ast, {
    enter(this: WalkContext, node: CssNode) {
      if (node.type === 'Atrule' && keyframes.test(node.name) && node.prelude)
        record('keyframes:' + generate(node.prelude), lineOf(node), location);
      if (node.type !== 'Declaration' || !cssMotion.test(node.property) || none.test(generate(node.value))) return;
      if (this.atrule?.name === 'media' && reducedTiming(generate(this.atrule.prelude!), generate(node.value))) return;
      const selector = this.rule?.prelude ? generate(this.rule.prelude) : null;
      const name = node.property
        .replace(/^-webkit-/i, '')
        .toLowerCase()
        .split('-')[0];
      const match = selector ? 'css:' + selector : 'style:' + name;
      const line = this.rule ? lineOf(this.rule) : lineOf(node);
      const id = JSON.stringify([match, this.rule?.loc!.start.offset ?? node.loc!.start.offset]);
      if (!seen.has(id)) {
        seen.add(id);
        record(match, line, location);
      }
    },
  });
}

function scanStylesheet(source: string, record: MotionSiteRecorder, firstLine = 1, location?: string[]) {
  const ast = scss.parse(source);
  const lineOf = (node: ChildNode) => firstLine + node.source!.start!.line - 1;
  const seen = new Set();
  ast.walk(node => {
    if (node.type === 'atrule' && keyframes.test(node.name) && node.params)
      record('keyframes:' + node.params, lineOf(node), location);
    if (node.type !== 'decl' || !cssMotion.test(node.prop) || none.test(node.value)) return;
    let rule: Rule | undefined;
    for (let parent: Container | Document | undefined = node.parent; parent; parent = parent.parent) {
      if (
        parent.type === 'atrule' &&
        (parent as AtRule).name === 'media' &&
        reducedTiming((parent as AtRule).params, node.value)
      )
        return;
      if (parent.type === 'rule') rule ??= parent as Rule;
    }
    const site = rule ?? node;
    if (seen.has(site)) return;
    seen.add(site);
    let selector = rule?.selector;
    if (selector)
      try {
        selector = generate(parseCss(selector, { context: 'selectorList' }));
      } catch {}
    record(selector ? 'css:' + selector : 'style:' + node.prop, lineOf(site), location);
  });
}

const functionNode = /^(?:Function(?:Declaration|Expression)|ArrowFunctionExpression|(?:Object|Class)Method)$/;
const member = (node: BabelNode | null | undefined): node is Member =>
  ['MemberExpression', 'OptionalMemberExpression'].includes(node?.type as string);
const property = (node: Member) =>
  !node.computed || node.property.type === 'StringLiteral' ? keyName(node.property) : null;
const animationFrame = (node: BabelNode | null | undefined) =>
  (node?.type === 'Identifier' && node.name === 'requestAnimationFrame') ||
  (member(node) &&
    property(node) === 'requestAnimationFrame' &&
    ['window', 'globalThis', 'self'].includes(keyName(node.object)!));
const callbackNode = (init: BabelNode | null | undefined) =>
  init?.type === 'CallExpression' &&
  (keyName(init.callee) === 'useCallback' || (member(init.callee) && property(init.callee) === 'useCallback'))
    ? init.arguments[0]
    : init;

function scanJs(
  source: string,
  lang: string,
  record: MotionSiteRecorder,
  problem: MotionProblem,
  firstLine = 1,
  classExpressions: Expression[] = [],
) {
  const ts = /[cm]?tsx?$/.test(lang);
  const plugins: ParserPlugin[] = [
      ...(ts ? ['typescript' as const] : []),
      ...(!ts || lang === 'tsx' ? ['jsx' as const] : []),
    ],
    bindings = new Map<string, string>();
  const { program, errors } = parseJs(source, {
    sourceType: 'unambiguous',
    plugins,
    errorRecovery: true,
    startLine: firstLine,
  });
  const classes = classContexts(program.body);
  for (const error of errors!) problem(error.message, (error as ParserError).loc?.line);
  for (const node of program.body)
    if (node.type === 'ImportDeclaration' && importsFromMotion.test(node.source.value)) {
      for (const specifier of node.specifiers)
        bindings.set(
          specifier.local.name,
          specifier.type === 'ImportNamespaceSpecifier'
            ? '*'
            : (keyName((specifier as ImportSpecifier).imported) ?? 'motion'),
        );
    }
  const binding = (node: BabelNode | null | undefined) => {
    if (node?.type === 'Identifier' || node?.type === 'JSXIdentifier') return bindings.get(node.name);
    if (bindings.get(keyName((node as Member | null | undefined)?.object)!) === '*') {
      if (member(node)) return property(node);
      if (node!.type === 'JSXMemberExpression') return keyName(node.property);
    }
  };
  const motionTag = (node: BabelNode | null | undefined): boolean => {
    if (['motion', 'm', 'Reorder'].includes(binding(node)!)) return true;
    return node?.type === 'JSXMemberExpression' && motionTag(node.object);
  };
  const frameCalls: {
      name: string;
      lexical: ScriptScope | null;
      active: BabelNode | null;
      line: number;
      scopes: string[];
      callback?: BabelNode | null;
    }[] = [],
    classUses: ScriptSite[] = [],
    classCalls: (ScriptSite & { node: CallExpression | OptionalCallExpression })[] = [],
    literals: { node: StringLiteral | TemplateLiteral; scopes: string[]; parts: { text: string; line: number }[] }[] =
      [];
  let programScope!: ScriptScope;
  function visit(
    input: unknown,
    scopes: string[] = [],
    inMotion = false,
    inStyle = false,
    lexical: ScriptScope | null = null,
    active: BabelNode | null = null,
    parent: BabelNode | null = null,
  ) {
    const node = input as BabelNode | null | undefined;
    if (typeof node?.type !== 'string') return;
    const scope = /^(?:FunctionDeclaration|ClassDeclaration|VariableDeclarator|ObjectMethod|ClassMethod)$/.test(
      node.type,
    )
      ? keyName((node as { id?: BabelNode }).id ?? (node as { key?: BabelNode }).key)
      : null;
    if (typeof scope === 'string') scopes = [...scopes, scope];
    const {
      start: { line },
    } = node.loc!;
    const add = (match: string) => record(match, line, scopes);
    if (node.type === 'FunctionDeclaration' && node.id) {
      lexical!.names.set(node.id.name, node);
      bindClassNames(lexical!, node.id);
    }
    if (node.type === 'VariableDeclarator')
      bindClassNames(lexical!, node.id, (parent as { kind: string }).kind === 'const' ? node.init : null);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      const callback = callbackNode(node.init);
      lexical!.names.set(node.id.name, functionNode.test(callback?.type as string) ? callback! : null);
    }
    if (node.type === 'BlockStatement' || node.type === 'Program' || functionNode.test(node.type)) {
      lexical = { parent: lexical, names: new Map(), constants: new Map() };
      if (node.type === 'Program') programScope = lexical;
      if (functionNode.test(node.type)) {
        active = node;
        const fn = node as FunctionNode;
        const id = (fn as FunctionDeclaration).id;
        if (id) lexical!.names.set(id.name, node);
        for (const param of fn.params) if (param.type === 'Identifier') lexical!.names.set(param.name, null);
        for (const param of fn.params) bindClassNames(lexical!, param);
      }
    }
    if (node.type === 'JSXOpeningElement') {
      if (binding(node.name) === 'AnimatePresence') add('motion:AnimatePresence');
      for (const attr of node.attributes as JSXAttribute[]) {
        const name = keyName(attr.name);
        if (name === 'class' || name === 'className') classUses.push({ node: attr.value, lexical });
        if (
          motionTag(node.name) &&
          jsxMotion.has(name!) &&
          (attr.value as { expression?: { value?: boolean } } | null | undefined)?.expression?.value !== false
        )
          record('motion:' + name, attr.loc!.start.line, scopes);
        if (typeof name === 'string' && name.startsWith('data-'))
          record('attribute:' + name, attr.loc!.start.line, scopes, false);
        if (name === 'style' && typeof (attr.value as StringLiteral | null | undefined)?.value === 'string')
          scanCss(
            (attr.value as StringLiteral).value,
            record,
            problem,
            attr.loc!.start.line,
            'declarationList',
            scopes,
          );
      }
      inMotion ||= motionTag(node.name);
    }
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
      classCalls.push({ node, lexical });
      const name = binding(node.callee);
      if (motionExports.has(name!) && name !== 'AnimatePresence') add('motion:' + name);
      if (member(node.callee)) {
        const method = property(node.callee);
        if (method === 'animate' && name !== 'animate') add('web:animate');
        if (method === 'spring') record('call:spring', line, scopes, false);
      }
      if (animationFrame(node.callee) && node.arguments[0]?.type === 'Identifier')
        frameCalls.push({ name: node.arguments[0].name, lexical, active, line, scopes });
      inMotion ||= motionExports.has(name!);
    }
    if (node.type === 'ObjectProperty') {
      const name = keyName(node.key),
        value = node.value;
      if (name === 'class' || name === 'className') classUses.push({ node: value, lexical });
      if (name === 'type' && (value as { value?: unknown } | null)?.value === 'spring')
        record(
          'motion:spring',
          line,
          scopes,
          inMotion || (bindings.size > 0 && scopes.some(name => /spring|transition/i.test(name))),
        );
      if (
        typeof name === 'string' &&
        cssMotion.test(name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())) &&
        (typeof (value as { value?: unknown } | null)?.value === 'string'
          ? !none.test((value as StringLiteral).value)
          : inStyle || value?.type === 'TemplateLiteral')
      )
        add('style:' + name);
    }
    if (node.type === 'StringLiteral') literals.push({ node, scopes, parts: [{ text: node.value, line }] });
    if (node.type === 'TemplateLiteral') {
      let template = node.quasis[0].value.raw;
      for (const [index, part] of node.quasis.slice(1).entries())
        template +=
          'var(--dynamic)' + '\n'.repeat(part.loc!.start.line - node.quasis[index].loc!.end.line) + part.value.raw;
      const hasClasses = /<[a-z][^>]*\bclass\s*=/i.test(template);
      if (!hasClasses)
        literals.push({
          node,
          scopes,
          parts: node.quasis.map(part => ({
            text: part.value.cooked ?? part.value.raw,
            line: part.loc!.start.line,
          })),
        });
      if (hasClasses || /<style\b/i.test(template)) {
        scanMarkup(
          template,
          false,
          (match, at, within = [], required, parameters) =>
            record(match, line + at - 1, [...scopes, ...within], required, parameters),
          (message, at) => problem(message, at ? line + at - 1 : line),
          { interpolated: node.expressions.length > 0 },
        );
      } else if (
        /@(?:-webkit-)?keyframes\s|\b(?:animation|transition)\s*[-:]/i.test(template) &&
        template.includes('{')
      )
        scanCss(template, record, problem, line, undefined, scopes);
    }
    inStyle ||= node.type === 'JSXAttribute' && keyName(node.name) === 'style';
    for (const [key, child] of Object.entries(node)) {
      if (['loc', 'comments', 'tokens', 'errors', 'leadingComments', 'trailingComments', 'innerComments'].includes(key))
        continue;
      if (Array.isArray(child)) child.forEach(item => visit(item, scopes, inMotion, inStyle, lexical, active, node));
      else visit(child, scopes, inMotion, inStyle, lexical, active, node);
    }
  }
  visit(program);
  for (const node of classExpressions) {
    classUses.push({ node, lexical: programScope });
    visit(node, [], false, false, programScope);
  }
  for (const { node, lexical } of classUses) classes.mark(node, lexical);
  for (const { node, lexical } of classCalls) if (classes.helper(node.callee, lexical)) classes.mark(node, lexical);
  for (const { node, scopes, parts } of literals) scanTailwind(parts, record, scopes, classes.has(node));
  for (const call of frameCalls) {
    for (let scope = call.lexical; scope; scope = scope.parent) {
      if (!scope.names.has(call.name)) continue;
      call.callback = scope.names.get(call.name);
      break;
    }
  }
  const loops = new Set(
    frameCalls.filter(call => call.callback && call.callback === call.active).map(call => call.callback),
  );
  for (const { callback, line, scopes } of frameCalls)
    if (loops.has(callback)) record('web:requestAnimationFrame', line, scopes);
}

function scanMarkup(
  source: string,
  vue: boolean,
  record: MotionSiteRecorder,
  problem: MotionProblem,
  { interpolated = false } = {},
) {
  const tree = parseFragment(source, { sourceCodeLocationInfo: true });
  const scripts: { body: string; lang: string; firstLine: number; setup: boolean }[] = [],
    classExpressions: Expression[] = [];
  function visit(input: DefaultTreeAdapterTypes.Node) {
    const node = input as Partial<
      DefaultTreeAdapterTypes.Element & { content?: DefaultTreeAdapterTypes.DocumentFragment }
    >;
    const tag = node.tagName;
    const at = node.sourceCodeLocation;
    const attr = (name: string) => node.attrs?.find(entry => entry.name === name)?.value;
    if (vue && attr('v-pre') !== undefined) return;
    if (vue && at && /^(?:transition|transition-?group)$/.test(tag!)) {
      const component = tag === 'transition' ? 'Transition' : 'TransitionGroup';
      record('vue:' + component + (attr('name') ? ':' + attr('name') : ''), at.startLine);
    }
    if (at?.startTag && (tag === 'style' || (tag === 'script' && attr('src') === undefined))) {
      if (!at.endTag) {
        problem('Unclosed <' + tag + '> block.', at.startLine);
        return;
      }
      const body = source.slice(at.startTag.endOffset, at.endTag.startOffset);
      const firstLine = at.startTag.endLine;
      const lang = attr('lang')?.toLowerCase();
      const type = attr('type')?.toLowerCase();
      if (tag === 'style') {
        if (interpolated && !possibleMotion.test(body)) return;
        if (lang === 'scss') {
          try {
            scanStylesheet(body, record, firstLine);
          } catch (error) {
            const failure = error as ParserError;
            problem(failure.reason ?? failure.message, firstLine + (failure.line ?? 1) - 1);
          }
        } else if ((!lang || lang === 'css') && (!type || type === 'text/css'))
          scanCss(body, record, problem, firstLine);
        else problem('Unsupported style syntax: ' + (lang ?? type) + '.', at.startLine);
      } else if (lang && !/^(?:[cm]?[jt]sx?)$/.test(lang)) {
        problem('Unsupported script syntax: ' + lang + '.', at.startLine);
      } else if (!type || /^(?:module|(?:text|application)\/(?:java|ecma)script)$/.test(type)) {
        if (vue) scripts.push({ body, lang: lang ?? 'js', firstLine, setup: attr('setup') !== undefined });
        else if (possibleScript(body)) scanJs(body, lang ?? 'js', record, problem, firstLine);
      }
    }
    const inline = attr('style');
    if (inline && possibleMotion.test(inline))
      scanCss(inline, record, problem, at!.attrs?.style?.startLine ?? at!.startLine, 'declarationList');
    for (const { name, value } of node.attrs ?? []) {
      const line = at?.attrs?.[name]?.startLine ?? at?.startLine;
      if (line === undefined) continue;
      if (name === 'class') {
        const text = interpolated ? value.replaceAll(/\S*var\(--dynamic\)\S*/g, '') : value;
        scanTailwind([{ text, line }], record, [], true);
      }
      if (vue && (name === ':class' || name === 'v-bind:class') && value.trim()) {
        try {
          classExpressions.push(parseExpression(value, { plugins: ['typescript'], startLine: line }));
        } catch (error) {
          problem((error as ParserError).message, (error as ParserError).loc?.line ?? line);
        }
      }
    }
    for (const child of node.content?.childNodes ?? node.childNodes ?? []) visit(child);
  }
  visit(tree);
  if (!scripts.length && classExpressions.length) scanJs('', 'ts', record, problem, 1, classExpressions);
  const bindings = scripts.find(script => script.setup) ?? scripts[0];
  for (const script of scripts)
    if (possibleScript(script.body) || (script === bindings && classExpressions.length))
      scanJs(script.body, script.lang, record, problem, script.firstLine, script === bindings ? classExpressions : []);
}

export function scanMotion(
  config: ProjectConfig,
  catalog = loadMotionPatterns(config),
  graph: { records: MotionRecord[] } = readMotion(config),
  { mappedOnly = false } = {},
) {
  const declaration = relative(config, path.join(config.design, motionPatternFile));
  const consumers = new Map<string, MotionConsumer[]>([...catalog.patterns.keys()].map(id => [id, []]));
  const issues: ScanIssue[] = [],
    ignored: IgnoredSite[] = [];
  const issue = (code: string, source: string, message: string, line: number | null = null) =>
    issues.push({ code, source, message, line, column: null });
  const mappings = new Map<string, (MotionLocator & { id: string; hits: number })[]>();
  const exclusions = new Map<string, MotionIgnore[]>(),
    matchedExclusions = new Set(),
    unscanned = new Set();
  for (const ref of catalog.ignore ?? []) {
    if (!exclusions.has(ref.file)) exclusions.set(ref.file, []);
    exclusions.get(ref.file)!.push(ref);
  }
  for (const [id, pattern] of catalog.patterns) {
    for (const frame of pattern.frames ?? []) {
      const file = path.join(config.root, frame.source);
      if (file.startsWith(config.design + path.sep) && existsSync(file))
        consumers.get(id)!.push({ type: 'frame', ...frame });
      else
        issue(
          'MOTION_CONSUMER_MISSING',
          declaration,
          id + ' frame source does not exist in the design directory: ' + frame.source + '.',
        );
    }
    for (const ref of pattern.consumers ?? []) {
      if (!mappings.has(ref.file)) mappings.set(ref.file, []);
      mappings.get(ref.file)!.push({ ...ref, id, hits: 0 });
    }
  }
  for (const record of graph.records) {
    if (!record.valid || !record.pattern) continue;
    consumers.get(record.pattern.id)?.push({
      type: 'edge',
      id: record.edge.id,
      ...record.edge.from,
      sidecar: record.source,
      line: record.locations[record.pointer + '/pattern']?.line ?? record.locations[record.pointer]?.line ?? 1,
    });
  }
  const root = realpathSync(config.root);
  const tokens = relative(config, path.join(config.design, 'tokens.css'));
  const kitUiDirs = config.kit?.ui ?? [];
  let animations = 0,
    unmapped = 0,
    unused = 0;
  for (const name of mappedOnly ? [...mappings.keys()].filter(codeFile).sort() : codeFiles(config)) {
    if (name === tokens) continue;
    if (
      !mappedOnly &&
      kitUiDirs.some((dir: string) => name === dir || name.startsWith(dir + '/')) &&
      !mappings.has(name)
    )
      continue;
    // Why: Git paths always use '/', so a literal backslash in a tracked filename cannot be opened by that name on Windows.
    if (path.sep === '\\' && name.includes('\\')) {
      if (!mappedOnly) issue('MOTION_SCAN_FAILED', name, 'Git source path contains a literal backslash.');
      unscanned.add(name);
      continue;
    }
    const full = path.join(root, name);
    const sites = new Map<string, MotionSite>();
    const record: MotionSiteRecorder = (match, line, within = [], required = true, parameters) => {
      const key = JSON.stringify([match, line, within]);
      if (!sites.has(key) || required) sites.set(key, { match, line, within, required, parameters });
    };
    let failed = false;
    const problem = (message: string, line: number | null = null) => {
      if (!failed && !mappedOnly)
        issue('MOTION_SCAN_FAILED', name, 'Could not fully scan source: ' + message.split('\n')[0], line);
      unscanned.add(name);
      failed = true;
    };
    try {
      const info = lstatSync(full);
      if (!info.isFile() || realpathSync(full) !== full) {
        problem('Expected a regular file without symlinks.');
        continue;
      }
      const source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(full));
      const lang = path.extname(name).slice(1).toLowerCase();
      if (['vue', 'html', 'htm'].includes(lang)) scanMarkup(source, lang === 'vue', record, problem);
      else if (lang === 'css') {
        if (possibleMotion.test(source)) scanCss(source, record, problem);
      } else if (lang === 'scss') {
        if (possibleMotion.test(source)) scanStylesheet(source, record);
      } else if (possibleScript(source)) scanJs(source, lang, record, problem);
    } catch (error) {
      const failure = error as ParserError;
      problem(failure.reason ?? failure.message, failure.line ?? failure.loc?.line);
    }
    const refs = mappings.get(name) ?? [];
    for (const { match, line, within, required, parameters } of sites.values()) {
      const details = parameters?.length ? { parameters } : {};
      const matches = (ref: MotionLocator) => ref.match === match && (!ref.within || within.includes(ref.within));
      const hits = refs.filter(matches);
      const skipped = exclusions.get(name)?.filter(matches) ?? [];
      for (const exclusion of skipped) matchedExclusions.add(exclusion);
      if (!hits.length && required) {
        const [exclusion] = skipped;
        if (exclusion) {
          ignored.push({
            source: name,
            line,
            match,
            ...details,
            ...(exclusion.within && { within: exclusion.within }),
            reason: exclusion.reason,
          });
          continue;
        }
        unmapped++;
        if (!mappedOnly)
          issues.push({
            code: 'MOTION_UNMAPPED',
            source: name,
            line,
            column: null,
            message: 'Map ' + match + (within.length ? ' within ' + within.at(-1) : '') + ' to a motion pattern.',
            match,
            ...details,
            ...(within.length && { within: within.at(-1) }),
          });
      }
      if (required || hits.length) animations++;
      for (const ref of hits) ref.hits++;
      for (const id of new Set(hits.map(ref => ref.id)))
        consumers.get(id)!.push({ type: 'code', source: name, line, match, ...details });
    }
  }
  for (const [file, refs] of mappings)
    for (const ref of refs)
      if (!ref.hits)
        issue(
          'MOTION_CONSUMER_MISSING',
          declaration,
          ref.id + ' consumer did not match ' + file + ' (' + ref.match + ').',
        );
  for (const id of catalog.declared)
    if (!consumers.get(id)!.length && !catalog.variants.get(id)?.some(variant => consumers.get(variant)!.length)) {
      unused++;
      issue('MOTION_UNUSED', declaration, 'Pattern ' + id + ' has no consumers.');
    }
  const staleIgnores = mappedOnly
    ? []
    : (catalog.ignore ?? []).filter(ref => !matchedExclusions.has(ref) && !unscanned.has(ref.file));
  for (const { file, match, within } of staleIgnores)
    issue(
      'MOTION_IGNORE_STALE',
      declaration,
      'Ignore no longer matches a site: ' + file + ' ' + match + (within ? ' within ' + within : '') + '.',
    );
  return { consumers, issues, animations, unmapped, unused, ignored, staleIgnores };
}

export function motionCodeExcerpt(
  config: ProjectConfig,
  catalog: ReturnType<typeof loadMotionPatterns>,
  source: string,
  line: number,
) {
  if (!source || !Number.isSafeInteger(line) || line < 1) return null;
  const isEdge = source.endsWith('.motion.json');
  const graph = isEdge ? readMotion(config) : { records: [] };
  const linked = [...scanMotion(config, catalog, graph, { mappedOnly: true }).consumers.values()].flat();
  if (
    !linked.some(
      ref =>
        ref.line === line &&
        (isEdge ? ref.type === 'edge' && ref.sidecar === source : ref.type === 'code' && ref.source === source),
    )
  )
    return null;
  const full = path.join(realpathSync(config.root), source);
  if (realpathSync(full) !== full) return null;
  const lines = readFileSync(full, 'utf8').split(/\r?\n/);
  return lines
    .slice(Math.max(0, line - 4), line + 3)
    .map((text, index) => [Math.max(1, line - 3) + index, text.slice(0, 500)]);
}
