import { CliError } from '../cli-output.ts';
import { parse } from 'postcss';
import type { CssSyntaxError, Rule } from 'postcss';

export interface Tokens {
  light: Map<string, string>;
  dark: Map<string, string>;
}
export function tokenLocations(css: string) {
  let maps: Map<string, number>[] = [];
  try {
    maps = parse(css)
      .nodes.filter(node => node.type === 'rule')
      .map(
        rule =>
          new Map(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.source!.start!.line])),
      );
  } catch {}
  return { light: maps[0] ?? new Map<string, number>(), dark: maps[1] ?? new Map<string, number>() };
}
export function parseTokens(css: string) {
  let blocks;
  try {
    blocks = parse(css).nodes.filter(node => node.type !== 'comment');
  } catch (error) {
    throw new CliError('TOKENS_INVALID', `tokens.css: ${(error as CssSyntaxError).reason ?? (error as Error).message}`);
  }
  if (
    blocks.length !== 2 ||
    (blocks[0] as Rule).selector !== ':root' ||
    (blocks[1] as Rule).selector !== ':root[data-theme="dark"]'
  ) {
    throw new CliError(
      'TOKENS_INVALID',
      'tokens.css needs exactly :root and :root[data-theme="dark"] blocks; fix the token source',
    );
  }
  const maps = (blocks as Rule[]).map(block => {
    const map = new Map<string, string>();
    let previousLine;
    const nodes = block.nodes.filter(node => node.type !== 'comment');
    for (const [index, node] of nodes.entries()) {
      const { line } = node.source!.start!;
      if (
        node.type !== 'decl' ||
        !/^--[\w-]+$/.test(node.prop) ||
        !node.value.trim() ||
        node.important ||
        line === previousLine ||
        node.source!.end!.line !== line ||
        map.has(node.prop) ||
        (index === nodes.length - 1 && !block.raws.semicolon)
      )
        throw new CliError(
          'TOKENS_INVALID',
          `Invalid token declaration on line ${line}; put each unique token on its own line`,
        );
      previousLine = line;
      map.set(node.prop, node.value.trim());
    }
    return map;
  });
  for (const key of ['--font-ui', '--font-mono', '--canvas', '--text']) {
    if (!maps[0].has(key)) throw new CliError('TOKENS_INVALID', `tokens.css is missing ${key}; add it to :root`);
  }
  for (const key of maps[1].keys())
    if (!maps[0].has(key))
      throw new CliError('TOKENS_INVALID', `Dark token ${key} has no light value; add it to :root`);
  return { light: maps[0], dark: maps[1] };
}

const namedColors = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato transparent turquoise violet wheat white whitesmoke yellow yellowgreen'.split(
    ' ',
  ),
);
function isColorTokenValue(tokens: Tokens, value: string, seen = new Set()) {
  const alias = /^var\((--[\w-]+)\)$/.exec(value);
  if (alias) {
    if (seen.has(alias[1])) return false;
    seen.add(alias[1]);
    return isColorTokenValue(tokens, tokens.light.get(alias[1]) ?? '', seen);
  }
  return (
    namedColors.has(value.toLowerCase()) ||
    /^(#|rgba?\(|hsla?\(|oklch\(|oklab\(|lab\(|lch\(|color\(|color-mix\(|light-dark\(|--alpha\(|(?:transparent|black|white|red|blue|green|rebeccapurple|orange|purple|pink|gray|grey|yellow|cyan|magenta|currentColor)$)/i.test(
      value,
    )
  );
}
export function themeColorTokens(tokens: Tokens) {
  return [...tokens.light].flatMap(([token, value]) =>
    isColorTokenValue(tokens, value) ? [{ token, themeVar: '--color-' + token.slice(2) }] : [],
  );
}
export function imageTokenKind(tokens: Tokens, value: string) {
  const seen = new Set();
  for (let alias; (alias = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value));) {
    if (seen.has(alias[1])) return null;
    seen.add(alias[1]);
    value = tokens.light.get(alias[1]) ?? '';
  }
  if (/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(value)) return 'gradient';
  if (/^(?:url|image-set)\(/i.test(value)) return 'pattern';
  return null;
}
export function expressiveThemeTokens(tokens: Tokens) {
  return [...tokens.light].flatMap(([token, value]) => {
    const family = /^--(?:family|font)-(display(?:-[\w-]+)?)$/.exec(token);
    const size = /^--(?:font-size|text)-(display-[\w-]+)$/.exec(token);
    const themeVar = imageTokenKind(tokens, value)
      ? '--background-image-' + token.slice(2)
      : family
        ? '--font-' + family[1]
        : size
          ? '--text-' + size[1]
          : null;
    return themeVar ? [{ token, themeVar }] : [];
  });
}
export function themeCss(tokens: Tokens, { mode = 'strict' } = {}) {
  const expressive = new Map(expressiveThemeTokens(tokens).map(({ token, themeVar }) => [token, themeVar]));
  const declarations = [...tokens.light].flatMap(([key, value]) => {
    const theme = isColorTokenValue(tokens, value)
      ? '--color-' + key.slice(2)
      : (expressive.get(key) ??
        (/^(--font-|--radius-|--shadow-)/.test(key) ||
        (key.startsWith('--text-') && /^[-.\d]+(?:px|rem|em|ch)$/.test(value))
          ? key
          : null));
    return theme ? [`${theme}:var(${key});`] : [];
  });
  const directive = `@theme inline reference { ${declarations.join('\n')} }`;
  if (mode === 'tailwind-kit') return directive;
  return `@theme { --color-*:initial; --text-*:initial; --font-*:initial; --radius-*:initial; --shadow-*:initial; --inset-shadow-*:initial; --drop-shadow-*:initial; --text-shadow-*:initial; }\n${directive}`;
}
