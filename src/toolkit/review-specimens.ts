import * as css from 'css-tree';
import { parseFragment, serialize } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
const { embeddedArtStylesheet } = (await import('../../public/art-styles.js' as string)) as {
  embeddedArtStylesheet: (href?: string) => string | null;
};

const staticMotionLayer = 'adg-review-static';
const staticMotionRule = `@layer ${staticMotionLayer}{*,*::before,*::after{animation:none!important}}`;

export type StyleSpec = (number | [first: number, count: number] | [rule: string, children: StyleSpec])[];
export interface Specimen {
  template: number;
  style: number;
  width: number;
  height: number;
  framed?: boolean;
  extraStyles?: number[];
}
export interface AttributeTable {
  name: string;
  marker: string;
  values: string[];
}
interface SpecimenFrame {
  name: string;
  html: string;
  kitResources?: string;
  width?: number | null;
  height?: number | null;
}
interface SpecimenSource {
  frames: SpecimenFrame[];
  css: string;
  cssAfterTokens?: string;
}
export type SpecimenBuilds = Record<'before' | 'after', ReadonlyMap<string, SpecimenSource>>;
type Fragment = DefaultTreeAdapterTypes.DocumentFragment;
type Element = DefaultTreeAdapterTypes.Element;
type Child = DefaultTreeAdapterTypes.ChildNode;
type Parent = DefaultTreeAdapterTypes.ParentNode;
type Attribute = Element['attrs'][number];
type MarkupNode = DefaultTreeAdapterTypes.Node & {
  attrs?: Attribute[];
  tagName?: string;
  childNodes?: Child[];
  content?: Fragment;
};

function embeddedStylesheet(node: MarkupNode) {
  if (
    node.tagName !== 'link' ||
    node.attrs!.some(attr => attr.name === 'disabled') ||
    node.attrs!.find(attr => attr.name === 'rel')?.value.toLowerCase() !== 'stylesheet'
  )
    return null;
  const href = node.attrs!.find(attr => attr.name === 'href');
  const text = embeddedArtStylesheet(href?.value);
  return text === null ? null : { href: href!, text };
}

function normalizeFamily(value: string) {
  return value
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parseArtStylesheet(text: string) {
  try {
    const ast = css.parse(text) as css.StyleSheet;
    const fontFaces = new Map<string, string[]>();
    const properties: string[] = [];
    const remaining: css.CssNode[] = [];
    ast.children.forEach(node => {
      if (node.type === 'Atrule' && node.name.toLowerCase() === 'font-face' && node.block) {
        let family = '';
        css.walk(node.block, {
          visit: 'Declaration',
          enter(decl) {
            if ((decl as css.Declaration).property.toLowerCase() === 'font-family')
              family = normalizeFamily(css.generate((decl as css.Declaration).value));
          },
        });
        const list = fontFaces.get(family) ?? [];
        list.push(css.generate(node));
        fontFaces.set(family, list);
      } else if (node.type === 'Atrule' && node.name.toLowerCase() === 'property') {
        properties.push(css.generate(node));
      } else {
        remaining.push(node);
      }
    });
    return { fontFaces, properties, remaining, unparseable: false };
  } catch {
    return { fontFaces: new Map<string, string[]>(), properties: [], remaining: [], unparseable: true };
  }
}

function rle(ids: number[]) {
  const out: (number | [number, number])[] = [];
  for (const id of ids) {
    const prev = out.at(-1);
    if (Array.isArray(prev) && prev[0] + prev[1] === id) prev[1]++;
    else if (typeof prev === 'number' && prev + 1 === id) out[out.length - 1] = [prev, 2];
    else out.push(id);
  }
  return out;
}

export function restoreSpecimenAttributes<Root extends ParentNode>(root: Root, tables: AttributeTable[]): Root {
  for (const { name, marker, values } of tables) {
    for (const element of root.querySelectorAll(`[${marker}]`)) {
      const value = values[parseInt(element.getAttribute(marker)!, 36)];
      element.setAttribute(name, value);
      element.removeAttribute(marker);
    }
  }
  for (const template of root.querySelectorAll('template')) restoreSpecimenAttributes(template.content, tables);
  return root;
}

function internAttributes(fragments: Fragment[]) {
  const buckets = [
    { name: 'class', marker: 'data-rc', entries: new Map<string, Attribute[]>() },
    { name: 'src', marker: 'data-ri', entries: new Map<string, Attribute[]>() },
  ];
  const used = new Set();
  function visit(node: MarkupNode) {
    for (const attr of node.attrs ?? []) {
      used.add(attr.name);
      const bucket = buckets.find(({ name }) => name === attr.name);
      if (
        !bucket ||
        attr.namespace ||
        (attr.name === 'src' && (node.tagName !== 'img' || !attr.value.startsWith('data:image/')))
      )
        continue;
      const hits = bucket.entries.get(attr.value) ?? [];
      hits.push(attr);
      bucket.entries.set(attr.value, hits);
    }
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  }
  fragments.forEach(visit);
  const tables = [];
  for (const bucket of buckets) {
    const { name, entries } = bucket;
    let marker = bucket.marker;
    while (used.has(marker)) marker += '-';
    const values = [];
    const references = [];
    let saved = 0;
    for (const [value, hits] of entries) {
      if (hits.length < 2) continue;
      const reference = values.length.toString(36);
      const encoded = JSON.stringify(value).replaceAll('<', '\u003c');
      const serialized = value.replace(
        /[&" ]/g,
        c => ({ '&': '&amp;', '"': '&quot;', ' ': '&nbsp;' })[c as '&' | '"' | ' '],
      );
      const gain =
        hits.length * Buffer.byteLength(name + serialized) -
        hits.length * (marker.length + reference.length) -
        Buffer.byteLength(encoded) -
        1;
      if (gain <= 0) continue;
      saved += gain;
      values.push(value);
      references.push({ hits, reference });
    }
    if (saved <= Buffer.byteLength(JSON.stringify({ name, marker, values: [] }))) continue;
    tables.push({ name, marker, values });
    for (const { hits, reference } of references)
      for (const attr of hits) {
        attr.name = marker;
        attr.value = reference;
      }
  }
  return tables;
}

export function compileSpecimens({
  built,
  theme,
  inlineArt = false,
}: {
  built: SpecimenBuilds | null;
  theme: string;
  inlineArt?: boolean;
}) {
  const properties = new Set<string>();
  const styleChunks: string[] = [],
    chunkMap = new Map<string, number>();
  const styles: StyleSpec[] = [],
    scopedStyles = new Map<string, number>(),
    rawStyles = new Map<string, number>();
  const templates: string[] = [],
    pending: {
      index: number;
      descriptor: Specimen;
      fragment: Fragment;
      frame: SpecimenFrame;
      source: SpecimenSource;
      artLinks: ArtLink[];
      authoredStyle: boolean;
    }[] = [];
  type ArtLink = {
    node: Child;
    parent: Parent | null;
    href: Attribute;
    media: string | null;
    text: string;
    parsed: ReturnType<typeof parseArtStylesheet>;
  };
  let finalized = false,
    attributes: AttributeTable[] = [];

  function walk(
    node: MarkupNode,
    visit: (node: MarkupNode, parent: Parent | null) => void,
    parent: Parent | null = null,
  ) {
    visit(node, parent);
    for (const child of node.childNodes ?? []) walk(child, visit, node as Parent);
  }

  function scopedUnits<Ast extends css.CssNode>(ast: Ast) {
    css.walk(ast, {
      visit: 'Dimension',
      enter(node, item) {
        if (/^[sld]?v(w|h|min|max)$/i.test((node as css.Dimension).unit)) {
          const unit = (node as css.Dimension).unit.toLowerCase().replace(/^[sld]/, '');
          item!.data = (
            css.parse(`calc(${(node as css.Dimension).value} * var(--review-${unit}))`, {
              context: 'value',
            }) as css.Value
          ).children.first!;
        }
      },
    });
    return ast;
  }

  function scopeAst(ast: css.StyleSheet) {
    scopedUnits(ast);
    css.walk(ast, (node, item, list) => {
      if (node.type === 'Atrule' && node.name === 'property') {
        properties.add(css.generate(node));
        list!.remove(item!);
      } else if (node.type === 'PseudoClassSelector' && ['root', 'host'].includes(node.name) && !node.children) {
        item!.data = { type: 'ClassSelector', name: 'review-root' };
      } else if (node.type === 'TypeSelector' && ['html', 'body'].includes(node.name)) {
        node.name = node.name === 'html' ? 'review-document' : 'review-body';
      }
    });
    return ast;
  }

  function internChunk(text: string) {
    let id = chunkMap.get(text);
    if (id === undefined) {
      id = styleChunks.length;
      styleChunks.push(text);
      chunkMap.set(text, id);
    }
    return id;
  }

  function storeStyle(source: string, raw = false) {
    const indexes = raw ? rawStyles : scopedStyles;
    if (indexes.has(source)) return indexes.get(source)!;
    let spec: StyleSpec;
    try {
      const ast = raw ? (css.parse(source) as css.StyleSheet) : scopeAst(css.parse(source) as css.StyleSheet);
      spec = [];
      ast.children.forEach(node => {
        if (node.type === 'Atrule' && node.name === 'layer' && node.block) {
          const head = '@layer' + (node.prelude ? ' ' + css.generate(node.prelude) : '');
          const ids: number[] = [];
          node.block.children.forEach(child => ids.push(internChunk(css.generate(child))));
          spec.push([head, rle(ids)]);
        } else {
          spec.push(internChunk(css.generate(node)));
        }
      });
    } catch {
      spec = [internChunk(source)];
    }
    const index = styles.length;
    styles.push(spec);
    indexes.set(source, index);
    return index;
  }

  function scopeInlineStyles(node: MarkupNode) {
    const style = node.attrs?.find(attr => attr.name === 'style');
    if (style && /[\d.]v(?:h|w|min|max)\b|[\d.][sld]v(?:h|w|min|max)\b/i.test(style.value)) {
      style.value = css.generate(scopedUnits(css.parse(style.value, { context: 'declarationList' })));
    }
  }

  function compileFrame(
    ref: { source: string; frame: string } | null | undefined,
    size: { width: number; height: number } | null | undefined,
    side: 'before' | 'after',
    sourceBuilt = built,
  ) {
    if (!ref) return null;
    const source = sourceBuilt![side].get(ref.source);
    const frame = source?.frames.find(frame => frame.name === ref.frame);
    if (!frame || !size) throw Error(`Missing ${side} source for ${ref.source}#${ref.frame}`);
    const fragment = parseFragment((frame.kitResources ?? '') + frame.html);
    const artLinks: ArtLink[] = [];
    let authoredStyle = false;
    walk(fragment, (node, parent) => {
      if (node.tagName === 'style') authoredStyle = true;
      const art = embeddedStylesheet(node);
      if (!art) return;
      const media = node.attrs!.find(attr => attr.name === 'media')?.value?.trim() || null;
      artLinks.push({
        node: node as Child,
        parent,
        href: art.href,
        media,
        text: art.text,
        parsed: parseArtStylesheet(art.text),
      });
    });
    const index = pending.length;
    const descriptor: Specimen = { template: index, style: 0, width: size.width, height: size.height };
    pending.push({ index, descriptor, fragment, frame, source: source!, artLinks, authoredStyle });
    return descriptor;
  }

  function finalize() {
    if (finalized) return;
    finalized = true;

    const familySignatures = new Map<string, Set<string>>();
    for (const record of pending) {
      const perFrame = new Map<string, string[]>();
      for (const link of record.artLinks) {
        if (link.parsed.unparseable || link.media) continue;
        for (const [family, rules] of link.parsed.fontFaces) {
          const list = perFrame.get(family) ?? [];
          list.push(...rules);
          perFrame.set(family, list);
        }
      }
      for (const [family, rules] of perFrame) {
        const signature = [...new Set(rules)].sort((a, b) => (a < b ? -1 : Number(a > b))).join('\n');
        let seen = familySignatures.get(family);
        if (!seen) {
          seen = new Set();
          familySignatures.set(family, seen);
        }
        seen.add(signature);
      }
    }
    const conflictingFamilies = new Set(
      [...familySignatures].filter(([family, seen]) => !family || seen.size > 1).map(([family]) => family),
    );

    for (const record of pending) {
      const { descriptor, fragment, source, artLinks, authoredStyle } = record;
      const hasConflict = artLinks.some(
        link =>
          link.parsed.unparseable ||
          (link.media && link.parsed.fontFaces.size > 0) ||
          [...link.parsed.fontFaces.keys()].some(family => !family || conflictingFamilies.has(family)),
      );
      const framed = inlineArt && (hasConflict || authoredStyle);

      if (framed) {
        for (const link of artLinks) {
          link.href.name = 'data-review-style';
          link.href.value = String(storeStyle(link.text, true));
        }
        descriptor.framed = true;
      } else {
        const extraStyles = [];
        for (const link of artLinks) {
          if (hasConflict) continue;
          if (link.parent?.childNodes) {
            const position = link.parent.childNodes.indexOf(link.node);
            if (position !== -1) link.parent.childNodes.splice(position, 1);
          }
          for (const rule of link.parsed.properties) properties.add(rule);
          for (const rules of link.parsed.fontFaces.values()) for (const rule of rules) properties.add(rule);
          if (link.parsed.remaining.length) {
            const rawRemaining = link.parsed.remaining.map(node => css.generate(node)).join('');
            const scopedRemaining = link.media ? `@media ${link.media}{${rawRemaining}}` : rawRemaining;
            extraStyles.push(storeStyle(scopedRemaining, false));
          }
        }
        if (extraStyles.length) descriptor.extraStyles = extraStyles;
        walk(fragment, scopeInlineStyles);
      }

      const defaults = source.cssAfterTokens;
      const stylesheet =
        defaults && source.css.endsWith(defaults)
          ? source.css.slice(0, -defaults.length) + defaults.replaceAll(';background:var(--canvas)', '')
          : source.css;
      // Why: In CSS Cascade Layers, !important declarations in earlier layers override later layers and unlayered specimen rules.
      descriptor.style = storeStyle(`@layer ${staticMotionLayer};${stylesheet}\n${staticMotionRule}`, framed);
    }
    attributes = internAttributes(pending.map(record => record.fragment));
    for (const { index, frame, fragment, descriptor } of pending) {
      const widthStyle = frame.width ? `width:${frame.width}px;` : 'width:max-content;';
      const heightStyle = frame.height ? `height:${frame.height}px;` : '';
      const name = frame.name.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      const body = `<div data-adg-frame="${name}" style="${widthStyle}${heightStyle}">${serialize(fragment)}</div>`;
      const content = descriptor.framed
        ? body
        : `<review-document class="review-root" data-theme="${theme}"><review-body>${body}</review-body></review-document>`;
      templates.push(`<template id="frame-${index}">${content}</template>`);
    }
  }

  return {
    compileFrame,
    assets: () => {
      finalize();
      return { properties: [...properties], styleChunks, styles, templates, attributes };
    },
  };
}
