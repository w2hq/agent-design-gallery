import type { CssNode } from 'css-tree';
import type { DefaultTreeAdapterTypes } from 'parse5';
import type { Tokens } from './tokens.ts';
import { parse, generate, walk, ident, lexer } from 'css-tree';
import { parseFragment } from 'parse5';
import { resolveMotionToken } from './motion.ts';

interface MotionStylesheet {
  cssBeforeTokens?: string;
  css?: string;
}
interface MotionMarkup {
  html: string;
  expressive?: string | boolean;
}
type CssProperty = [property: string, value: string];
type MotionDeclaration = [property: string, value: string, origin: string, utility: boolean];
const sheetCache = new WeakMap<MotionStylesheet, Map<string, CssProperty[]>>();
const frameCache = new WeakMap<MotionStylesheet, WeakMap<MotionMarkup, Map<boolean, MotionDeclaration[]>>>();
const governed =
  /^(?:-webkit-)?(?:transition|animation)(?:$|-(?:duration|delay|timing-function|property|name)$)|^--tw-(?:duration|ease)$/;
function declarations(
  ast: CssNode,
  emit: (classes: string[], prop: string, value: string) => void,
  classes: string[] = [],
) {
  if (!classes.length && ast.type === 'Rule' && ast.prelude!.type === 'SelectorList') {
    for (const selector of ast.prelude!.children) {
      let first: string | undefined;
      walk(selector, {
        visit: 'ClassSelector',
        enter(node) {
          first ??= ident.decode(node.name);
        },
      });
      if (first) classes = [...classes, first];
    }
  }
  if (ast.type === 'Declaration') {
    const prop = ast.property.startsWith('--') ? ast.property : ast.property.toLowerCase();
    if (governed.test(prop)) emit(classes, prop, generate(ast.value));
  }
  for (const child of (ast as { children?: Iterable<CssNode> }).children ?? []) declarations(child, emit, classes);
  const { block } = ast as { block?: CssNode | null };
  if (block) declarations(block, emit, classes);
}
function utilities(built: MotionStylesheet) {
  if (sheetCache.has(built)) return sheetCache.get(built)!;
  const rules = new Map<string, CssProperty[]>();
  const css = built.cssBeforeTokens ?? built.css ?? '';
  if (/(?:transition|animation|--tw-(?:duration|ease))\s*[-:]/i.test(css)) {
    declarations(parse(css), (classes, prop, value) => {
      for (const cls of classes) {
        if (!rules.has(cls)) rules.set(cls, []);
        rules.get(cls)!.push([prop, value]);
      }
    });
  }
  sheetCache.set(built, rules);
  return rules;
}
function split(value: string, separator: RegExp) {
  let depth = 0,
    start = 0;
  const parts = [];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++;
    if (value[i] === ')') depth--;
    if (!depth && separator.test(value[i])) {
      if (i > start) parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  if (start < value.length) parts.push(value.slice(start));
  return parts.map(p => p.trim()).filter(Boolean);
}

function motionDeclarations(built: MotionStylesheet, frame: MotionMarkup, skipKit: boolean) {
  let frames = frameCache.get(built);
  if (!frames) {
    frames = new WeakMap();
    frameCache.set(built, frames);
  }
  let variants = frames.get(frame);
  if (!variants) {
    variants = new Map();
    frames.set(frame, variants);
  }
  if (variants.has(skipKit)) return variants.get(skipKit)!;
  const rules = utilities(built),
    found: MotionDeclaration[] = [];
  function visit(input: DefaultTreeAdapterTypes.Node) {
    const node = input as Partial<DefaultTreeAdapterTypes.Element>;
    if (frame.expressive && node.tagName === 'style') {
      const sheet = parse(
        node.childNodes!.map(child => (child as Partial<DefaultTreeAdapterTypes.TextNode>).value ?? '').join(''),
      );
      walk(sheet, {
        visit: 'Atrule',
        enter(rule) {
          if (/^(?:-webkit-)?keyframes$/i.test(rule.name))
            found.push(['animation-name', generate(rule.prelude!), '<style>', false]);
        },
      });
      declarations(sheet, (_, prop, value) => found.push([prop, value, '<style>', false]));
      return;
    }
    const isKitNode = skipKit && node.attrs?.some(attr => attr.name === 'data-adg-kit');
    if (!isKitNode)
      for (const { name, value } of node.attrs ?? []) {
        if (name === 'class')
          for (const cls of value.split(/\s+/))
            for (const [prop, v] of rules.get(cls) ?? []) found.push([prop, v, cls, true]);
        if (name === 'style' && /(?:transition|animat|--tw-(?:duration|ease))/i.test(value))
          declarations(parse(value, { context: 'declarationList' }), (_, prop, v) =>
            found.push([prop, v, 'style', false]),
          );
      }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(parseFragment(frame.html));
  variants.set(skipKit, found);
  return found;
}

export function sourceMotion(
  built: MotionStylesheet,
  frame: MotionMarkup,
  tokens: Tokens,
  theme: string,
  { skipKit = false } = {},
) {
  if (!/(?:animat|transition|duration|delay|ease|timing-function|keyframes)/i.test(frame.html)) return [];
  const messages = new Set<string>();
  function check(prop: string, value: string, origin: string, utility = false) {
    const finding = (reason: string) => messages.add(origin + ' (' + prop + ': ' + value + '): ' + reason);
    const name = prop.replace(/^-webkit-/, '');
    const duration = name.endsWith('duration') || name.endsWith('delay'),
      easing = name.endsWith('timing-function') || name === '--tw-ease';
    const active =
      name === 'animation' || name === 'animation-name' || name === 'transition-property' || name === 'transition';
    if (active && !/^(none|initial|unset)$/i.test(value)) finding('Declare the motion on a frame edge.');
    if (name === 'animation' && /^var\(--animate-[\w-]+\)$/.test(value)) return;
    if (!duration && !easing && !['animation', 'transition'].includes(name)) return;
    for (const item of split(value, /,/)) {
      const list = duration || easing ? [item] : split(item, /\s/);
      for (const word of list) {
        if (utility && /^var\(--tw-(duration|ease),/.test(word)) continue;
        let kind = duration ? 'duration' : easing ? 'easing' : null;
        const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(word);
        if (ref && !kind) {
          if (['duration', 'easing'].some(k => resolveMotionToken(tokens, theme, ref[1], k).value !== null)) continue;
          finding('Shorthand variable must resolve to a project timing token.');
          continue;
        }
        if (!kind && (/^[+-]?(?:\d|\.\d).*m?s$/i.test(word) || lexer.matchType('easing-function', word).matched))
          kind = 'timing';
        if (kind && !(ref && resolveMotionToken(tokens, theme, ref[1], kind).value !== null))
          finding('Use a project motion token for ' + kind + '.');
      }
    }
  }
  for (const declaration of motionDeclarations(built, frame, skipKit)) check(...declaration);
  return [...messages];
}
