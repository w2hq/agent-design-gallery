import { imageTokenKind, parseTokens, themeColorTokens } from '../toolkit/tokens.ts';
import { parse, type Rule } from 'postcss';
import { motionBoardCss, motionCards } from './motion-board.ts';
import { escape } from '../toolkit/html.ts';
import { boardCss, boardHeader, sectionMarkup, boardWidth, specimenWidth } from './board.ts';

const sizeTrackWidth = (specimenWidth - 32) / 2;

const tokenStyles = `
[data-adg-token-groups]{display:flex;flex-direction:column;gap:40px}
[data-adg-token-group]>h3{margin:0 0 16px;font-size:var(--text-body,13px);line-height:18px;font-weight:600}
[data-adg-token-grid]{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:32px 24px;align-items:start}
[data-adg-token]{min-width:0;margin:0}
[data-adg-token] code{display:block;font:var(--text-meta,12px)/17px var(--font-mono,ui-monospace,monospace);overflow-wrap:anywhere}
[data-adg-token] small{display:block;margin-top:2px;color:var(--text-tertiary,#777);font:var(--text-caption,11px)/16px var(--font-mono,ui-monospace,monospace);overflow-wrap:anywhere}
[data-adg-token-swatch]{display:flex;height:72px;margin-bottom:8px;overflow:hidden;border:1px solid var(--border,#deded9);border-radius:var(--radius-tile,var(--radius-row,8px))}
[data-adg-token-swatch]>span{flex:1;min-width:0}
[data-adg-image-grid]{grid-template-columns:repeat(4,minmax(0,1fr))}
[data-adg-image-swatch]{height:96px}
[data-adg-image-swatch]>span{background-repeat:no-repeat;background-size:100% 100%}
[data-adg-image-swatch]>[data-swatch-theme="dark"]{background-color:var(--adg-preview-dark)}
[data-adg-image-swatch]>[data-swatch-theme="light"]{background-color:var(--adg-preview-light)}
[data-adg-image-swatch="pattern"]>span{background-repeat:repeat;background-size:auto}
[data-adg-type-scale]{display:flex;flex-direction:column}
[data-adg-type-row]{display:grid;grid-template-columns:160px minmax(0,1fr) 160px;align-items:baseline;gap:24px;padding:16px 0;border-bottom:1px solid var(--border,#deded9)}
[data-adg-type-row="display"]{grid-template-columns:minmax(0,1fr) 160px;row-gap:8px}
[data-adg-type-row="display"]>code{grid-column:1/-1}
[data-adg-type-row]>small{text-align:right}
[data-adg-family-grid]{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px}
[data-adg-family]{padding:16px 20px;border-radius:var(--radius-card,var(--radius-menu,12px));background:var(--canvas,#f0f0ee)}
[data-adg-family-sample]{margin-bottom:8px;font-size:18px;line-height:26px;overflow-wrap:anywhere}
[data-adg-shape-grid]{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:24px 16px}
[data-adg-radius]{height:88px;width:88px;margin:0 auto 12px;border:1px solid var(--border-strong,var(--border,#ccc));background:var(--surface-subtle,var(--surface-section,#f5f5f2))}
[data-adg-shape-grid] [data-adg-token]{text-align:center}
[data-adg-shadow-grid]{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:32px;padding:40px;border-radius:var(--radius-card,var(--radius-menu,12px));background:var(--canvas,#f0f0ee)}
[data-adg-shadow]{height:120px;margin-bottom:16px;border-radius:var(--radius-card,var(--radius-menu,12px));background:var(--surface,#fff)}
[data-adg-size-list]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:28px 32px;align-items:start}
[data-adg-size-group]{--adg-size-maximum:var(--adg-size-maximum-light);--adg-size-scale:calc(${sizeTrackWidth}px / var(--adg-size-maximum))}
[data-adg-size-track]{height:16px;margin-bottom:10px;background:var(--canvas,#f0f0ee)}
[data-adg-size]{--adg-size-length:var(--adg-size-length-light);width:calc(var(--adg-size-length) * var(--adg-size-scale));height:100%;background:var(--action,var(--accent,#333))}
:where([data-theme="dark"]) [data-adg-size-group],[data-adg-board][data-theme="dark"] [data-adg-size-group]{--adg-size-maximum:var(--adg-size-maximum-dark)}
:where([data-theme="dark"]) [data-adg-size],[data-adg-board][data-theme="dark"] [data-adg-size]{--adg-size-length:var(--adg-size-length-dark)}
[data-adg-size-scale]{font-size:clamp(0px,calc((1 - var(--adg-size-scale)) * 100000px),var(--text-body,13px));font-weight:400;counter-reset:adg-size-scale round(calc(var(--adg-size-scale) * 100))}
[data-adg-size-scale]::after{content:" · " counter(adg-size-scale) "%"}
[data-adg-motion-grid]{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:32px 24px;align-items:start}
[data-adg-easing]{display:block;width:100%;height:128px;margin-bottom:12px;border-radius:var(--radius-card,var(--radius-menu,12px));background:var(--canvas,#f0f0ee);color:var(--text,#20201e)}
[data-adg-duration-track]{height:12px;margin:24px 0 20px;border-radius:var(--radius-keycap,6px);background:var(--canvas,#f0f0ee);overflow:hidden}
[data-adg-duration]{height:100%;min-width:2px;border-radius:var(--radius-keycap,6px);background:var(--action,var(--accent,#333))}
[data-adg-type-extras]{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px 24px}
`;

function tokenHeadings(css: string) {
  const root = parse(css).nodes.find((node): node is Rule => node.type === 'rule' && node.selector === ':root')!;
  const lines = css.split('\n');
  const headings = new Map<string, string>();
  let heading;
  for (const node of root.nodes) {
    if (node.type === 'comment' && /^\s*\/\*.*\*\/\s*$/.test(lines[node.source!.start!.line - 1]))
      heading = node.text.trim();
    if (node.type === 'decl' && heading) headings.set(node.prop, heading);
  }
  return headings;
}

function tokenGroups(headings: ReadonlyMap<string, string>, names: string[]) {
  const groups = new Map<string, string[]>();
  for (const name of names) {
    const title = headings.get(name) ?? name.slice(2).split('-')[0];
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title)!.push(name);
  }
  return groups;
}

function resolvedValue(name: string, values: ReadonlyMap<string, string>, seen = new Set<string>()): string {
  if (seen.has(name)) return values.get(name) ?? '';
  const visited = new Set([...seen, name]);
  return (values.get(name) ?? '').replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)/g, (match, reference, fallback) =>
    values.has(reference) ? resolvedValue(reference, values, visited) : (fallback ?? match),
  );
}

function caption(name: string, light: string, dark: string) {
  return `<code>${escape(name)}</code><small>Light: ${escape(light)}</small>${light !== dark ? `<small>Dark: ${escape(dark)}</small>` : ''}`;
}

function sizeLength(value: string) {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(px|rem|em|vh|vw|%)?$/.exec(value);
  if (!match || (!match[2] && Number(match[1]) !== 0)) return null;
  const number = Math.max(0, Number(match[1]));
  if (match[2] === '%') return `${(number / 100) * sizeTrackWidth}px`;
  if (match[2] === 'em') return `${number * 16}px`;
  return `${number}${match[2] ?? 'px'}`;
}

function tokenCategory(name: string, value: string, colours: ReadonlySet<string>) {
  if (colours.has(name)) return 'colour';
  if (/^--(?:font-size|text)-/.test(name) && /^[-.\d]+(?:px|rem|em)$/.test(value)) return 'type';
  if (/^--(?:font|family)-/.test(name) && !/^--font-(?:size|weight|stretch|style|tracking|line)/.test(name))
    return 'family';
  if (/^--(?:radius|round)-/.test(name)) return 'radius';
  if (/shadow/.test(name)) return 'shadow';
  if (/^(?:cubic-bezier\(|steps\(|linear\(|ease(?:-in|-out|-in-out)?$|linear$)/.test(value)) return 'easing';
  if (/^[\d.]+m?s$/.test(value)) return 'duration';
  if (/^--(?:line|weight|tracking|font-weight|font-line|letter-spacing)/.test(name)) return 'type-extra';
  return 'size';
}

function easingCurve(value: string) {
  const points = /^cubic-bezier\(\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*,\s*([\d.+-]+)\s*\)$/.exec(value);
  const presets: Record<string, number[]> = {
    ease: [0.25, 0.1, 0.25, 1],
    'ease-in': [0.42, 0, 1, 1],
    'ease-out': [0, 0, 0.58, 1],
    'ease-in-out': [0.42, 0, 0.58, 1],
  };
  const p = points ? points.slice(1).map(Number) : presets[value];
  let curve = 'M16 112 L112 16';
  if (p) curve = `M16 112 C${16 + p[0] * 96} ${112 - p[1] * 96} ${16 + p[2] * 96} ${112 - p[3] * 96} 112 16`;
  const steps = /^steps\(\s*(\d+)(?:\s*,\s*(start|end|jump-start|jump-end))?\s*\)$/.exec(value);
  if (steps) {
    const count = Math.min(100, Number(steps[1]));
    const start = steps[2] === 'start' || steps[2] === 'jump-start';
    curve = `M16 ${start ? 112 - 96 / count : 112}`;
    for (let i = 1; i <= count; i++)
      curve += ` H${16 + (i * 96) / count} V${112 - (Math.min(count, i + (start ? 1 : 0)) * 96) / count}`;
  }
  return `<svg data-adg-easing viewBox="0 0 128 128" role="img" aria-label="${escape(value)}"><path d="M16 16 V112 H112" fill="none" stroke="currentColor" opacity=".18"/><path d="${curve}" fill="none" stroke="currentColor" stroke-width="2.5"/></svg>`;
}

export function tokenBoard(
  source: string,
  css: string,
  {
    projectName = 'Design library',
    patterns,
    inventory,
    patternError,
    prefix = '',
    patternSource = source,
  }: {
    projectName?: string;
    patterns?: Parameters<typeof motionCards>[0] | null;
    inventory?: Parameters<typeof motionCards>[1];
    patternError?: unknown;
    prefix?: string;
    patternSource?: string;
  } = {},
) {
  const tokens = parseTokens(css);
  const darkValues = new Map([...tokens.light, ...tokens.dark]);
  const colours = new Set(themeColorTokens(tokens).map(({ token }) => token));
  const categories = new Map<string, string[]>();
  const images = new Map<string, string>();
  for (const [name, value] of tokens.light) {
    const image = imageTokenKind(tokens, value);
    if (image) images.set(name, image);
    const category = image ? 'image' : tokenCategory(name, resolvedValue(name, tokens.light), colours);
    if (!categories.has(category)) categories.set(category, []);
    categories.get(category)!.push(name);
  }
  const light = (name: string) => resolvedValue(name, tokens.light);
  const dark = (name: string) => resolvedValue(name, darkValues);
  const headings = tokenHeadings(css);
  const groups = (names: string[], render: (group: string[]) => string) =>
    `<div data-adg-token-groups>${[...tokenGroups(headings, names)]
      .map(([title, group]) => `<div data-adg-token-group><h3>${escape(title)}</h3>${render(group)}</div>`)
      .join('')}</div>`;
  const article = (name: string, content: string, attrs = '') =>
    `<article data-adg-token data-specimen="${escape(`${source}#${name}`)}"${attrs}>${content}</article>`;
  const abbreviatedValue = (value: string) => value.replace(/url\(["']?data:([^;,]+)[^)]*\)/gi, 'url(data:$1,…)');
  const label = (name: string) =>
    caption(
      name,
      abbreviatedValue(tokens.light.get(name)!),
      abbreviatedValue((tokens.dark.get(name) ?? tokens.light.get(name))!),
    );
  const section = (title: string, content: string) =>
    sectionMarkup({ title, source, content }).replace(
      `data-adg-section="${escape(source)}"`,
      `data-adg-section="${escape(`${source}#${title.toLowerCase()}`)}"`,
    );
  const sections = [];
  if (categories.has('colour')) {
    sections.push(
      section(
        'Colour',
        groups(
          categories.get('colour')!,
          names =>
            `<div data-adg-token-grid>${names
              .map(name =>
                article(
                  name,
                  `<div data-adg-token-swatch><span style="background:${escape(light(name))}"></span><span style="background:${escape(dark(name))}"></span></div>${label(name)}`,
                ),
              )
              .join('')}</div>`,
        ),
      ),
    );
  }
  if (images.size) {
    const swatch = (name: string, theme: string, value: (name: string) => string) =>
      `<span data-swatch-theme="${theme}" aria-label="${theme === 'light' ? 'Light' : 'Dark'}" style="background-image:${escape(value(name))}"></span>`;
    const canvas = `--adg-preview-light:${light('--canvas')};--adg-preview-dark:${dark('--canvas')}`;
    sections.push(
      section(
        'Images',
        groups(
          categories.get('image')!,
          names =>
            `<div data-adg-token-grid data-adg-image-grid>${names
              .map(name =>
                article(
                  name,
                  `<div data-adg-token-swatch data-adg-image-swatch="${images.get(name)}" style="${escape(canvas)}">${swatch(name, 'light', light)}${swatch(name, 'dark', dark)}</div>${label(name)}`,
                ),
              )
              .join('')}</div>`,
        ),
      ),
    );
  }
  if (categories.has('type') || categories.has('family') || categories.has('type-extra')) {
    const sizeRow = (name: string, group: string[]) => {
      const role = name.replace(/^--(?:font-size|text)-/, '');
      const line = [`--line-${role}`, `--line-height-${role}`, `--font-line-${role}`].find(key =>
        tokens.light.has(key),
      );
      const weight = [`--weight-${role}`, `--font-weight-${role}`].find(key => tokens.light.has(key));
      const displayFamily =
        /^display(?:-|$)/.test(role) &&
        [
          '--family-display',
          '--font-display',
          ...group.filter((key: string) => /^--(?:family|font)-display-/.test(key)),
        ].find(key => tokens.light.has(key));
      const family = [`--family-${role}`, `--font-${role}`].find(key => tokens.light.has(key)) ?? displayFamily;
      const style = `font-size:var(${name});line-height:${line ? `var(${line})` : '1.4'};font-weight:${weight ? `var(${weight})` : '400'}${family ? `;font-family:var(${family})` : ''}`;
      const metrics = [name, line, weight]
        .filter((key): key is string => Boolean(key))
        .map(key =>
          key === name
            ? escape(tokens.light.get(key))
            : `<span data-specimen="${escape(`${source}#${key}`)}">${escape(tokens.light.get(key))}</span>`,
        )
        .join(' / ');
      return article(
        name,
        `<code>${escape(name)}</code><span style="${escape(style)}">The quick brown fox</span><small>${metrics}</small>`,
        role.startsWith('display-') ? ' data-adg-type-row="display"' : ' data-adg-type-row',
      );
    };
    const paired = new Set(
      (categories.get('type') ?? []).flatMap((name: string) => {
        const role = name.replace(/^--(?:font-size|text)-/, '');
        return [
          `--line-${role}`,
          `--line-height-${role}`,
          `--font-line-${role}`,
          `--weight-${role}`,
          `--font-weight-${role}`,
        ];
      }),
    );
    const extras = (categories.get('type-extra') ?? []).filter(name => !paired.has(name));
    const names = [...tokens.light.keys()].filter(
      name =>
        categories.get('type')?.includes(name) || categories.get('family')?.includes(name) || extras.includes(name),
    );
    sections.push(
      section(
        'Type',
        groups(names, group => {
          const sizes = group
            .filter(name => categories.get('type')?.includes(name))
            .map(name => sizeRow(name, group))
            .join('');
          const families = group
            .filter(name => categories.get('family')?.includes(name))
            .map(name =>
              article(
                name,
                `<div data-adg-family-sample style="font-family:var(${escape(name)})">Aa Bb 0123</div>${label(name)}`,
                ' data-adg-family',
              ),
            )
            .join('');
          const remaining = group
            .filter(name => extras.includes(name))
            .map(name => article(name, label(name)))
            .join('');
          return `${sizes ? `<div data-adg-type-scale>${sizes}</div>` : ''}${families ? `<div data-adg-family-grid>${families}</div>` : ''}${remaining ? `<div data-adg-type-extras>${remaining}</div>` : ''}`;
        }),
      ),
    );
  }
  if (categories.has('radius'))
    sections.push(
      section(
        'Shape',
        groups(
          categories.get('radius')!,
          names =>
            `<div data-adg-shape-grid>${names.map(name => article(name, `<div data-adg-radius style="border-radius:var(${escape(name)})"></div>${label(name)}`)).join('')}</div>`,
        ),
      ),
    );
  if (categories.has('shadow'))
    sections.push(
      section(
        'Elevation',
        groups(
          categories.get('shadow')!,
          names =>
            `<div data-adg-shadow-grid>${names.map(name => article(name, `<div data-adg-shadow style="--hub-color:var(--accent,var(--text,#333));box-shadow:var(${escape(name)})"></div>${label(name)}`)).join('')}</div>`,
        ),
      ),
    );
  if (categories.has('size')) {
    const sizeGroups = [...tokenGroups(headings, categories.get('size')!)]
      .map(([title, names]) => {
        const lengths = names.map(name => ({ name, light: sizeLength(light(name)), dark: sizeLength(dark(name)) }));
        const maximum = (theme: 'light' | 'dark') =>
          `max(${sizeTrackWidth}px,${
            lengths
              .map(length => length[theme])
              .filter(Boolean)
              .join(',') || '0px'
          })`;
        const scale = `--adg-size-maximum-light:${maximum('light')};--adg-size-maximum-dark:${maximum('dark')}`;
        const bars = lengths
          .map(length => {
            const preview =
              length.light === null
                ? ''
                : `<div data-adg-size-track><div data-adg-size style="--adg-size-length-light:${length.light};--adg-size-length-dark:${length.dark ?? length.light}"></div></div>`;
            return article(length.name, preview + label(length.name));
          })
          .join('');
        return `<div data-adg-token-group data-adg-size-group style="${escape(scale)}"><h3>${escape(title)}<span data-adg-size-scale></span></h3><div data-adg-size-list>${bars}</div></div>`;
      })
      .join('');
    sections.push(section('Sizing', `<div data-adg-token-groups>${sizeGroups}</div>`));
  }
  const cards = patterns
    ? motionCards(patterns, inventory!, patternSource, prefix)
    : {
        adopted: patternError ? `<p role="status">${escape(patternError)}</p>` : '',
        notAdopted: '',
      };
  if (cards.adopted || cards.notAdopted || categories.has('easing') || categories.has('duration')) {
    const milliseconds = (name: string) => parseFloat(light(name)) * (light(name).endsWith('ms') ? 1 : 1000);
    const names = [...tokens.light.keys()].filter(
      name => categories.get('easing')?.includes(name) || categories.get('duration')?.includes(name),
    );
    sections.push(
      section(
        'Motion',
        cards.adopted +
          groups(names, group => {
            const maximum = Math.max(
              1,
              ...group.filter(name => categories.get('duration')?.includes(name)).map(milliseconds),
            );
            return `<div data-adg-motion-grid>${group
              .map(name =>
                article(
                  name,
                  categories.get('easing')?.includes(name)
                    ? easingCurve(light(name)) + label(name)
                    : `<div data-adg-duration-track><div data-adg-duration style="width:${(milliseconds(name) / maximum) * 100}%"></div></div>${label(name)}`,
                ),
              )
              .join('')}</div>`;
          }) +
          cards.notAdopted,
      ),
    );
  }
  const body = `<main data-adg-board>${boardHeader({ title: 'Tokens', projectName, layer: 'Tokens', number: 1, sourceCount: 1, frameCount: tokens.light.size, countLabel: 'tokens' })}${sections.join('')}</main>`;
  const declarations = (values: ReadonlyMap<string, string>) =>
    [...values].map(([name, value]) => `${name}:${value};`).join('\n');
  const scopedTokens = `[data-adg-board]{${declarations(tokens.light)}}
:where([data-theme="dark"]) [data-adg-board], [data-adg-board][data-theme="dark"]{${declarations(tokens.dark)}}`;
  return {
    key: source,
    source,
    name: 'Tokens',
    layer: 'Tokens',
    kind: 'board',
    width: boardWidth,
    height: null,
    sourceCount: 1,
    frameCount: tokens.light.size,
    body,
    css: `${scopedTokens}\n${boardCss}\n${tokenStyles}\n${motionBoardCss}`,
  };
}
