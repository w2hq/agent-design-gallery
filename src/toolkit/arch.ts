import { readFileSync, globSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import type { BuiltFrame } from './build.ts';
import type { ProjectConfig } from './config.ts';
import { parse, render } from 'pele';
import { parseTokens } from './tokens.ts';
import { launch, browserTask } from './browser.ts';
import { cleanup } from './results.ts';

const phases = ['progress', 'waiting', 'done', 'stopped', 'uncertain'];
const marks = ['experimental', 'temporary', 'gap'];
export const vocabulary = [...phases, ...marks];
const reserved = ['added', 'removed', 'changed'];

type Model = ReturnType<typeof parse>;
type StateGraph = {
  nodes: {
    id: string;
    label?: string;
    description: string[];
    parentId?: string;
    shape?: string;
    isGroup: boolean;
    cssClasses: string;
  }[];
  edges: { id: string; start: string; end: string; label: string; classes: string }[];
};
export type StateDiagram = Extract<Model, { type: 'state' }> & { graph: StateGraph };
type StateStatement = NonNullable<Extract<Model, { type: 'state' }>['rootDoc']>[number];
type ArchConfig = Pick<ProjectConfig, 'design'>;
type ArchProblem = { code: string; message: string; line: number | null; column: null };
export type ArchFrame = BuiltFrame & { note: string };
export interface ArchBuildOptions {
  snapshot?: Map<string, Buffer | null | undefined>;
  model?: Model | null;
  browser?: Browser | null;
}

export function sidecar(text = '') {
  const problems: ArchProblem[] = [],
    owners: string[] = [],
    ownerLines: number[] = [];
  let status,
    body = text.trim();
  const add = (code: string, message: string, line: number | null = null) =>
    problems.push({ code, message, line, column: null });
  if (/^---\r?\n/.test(text)) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
    if (!match)
      return {
        owners,
        ownerLines,
        body: '',
        problems: [{ code: 'ARCH_SIDECAR_INVALID', message: 'Unclosed sidecar frontmatter', line: 1, column: null }],
      };
    body = match[2].trim();
    let current;
    const keys = new Set();
    const scalar = (value: string) => {
      const quoted = /^(["'])(.*)\1$/.exec(value);
      return quoted ? quoted[2] : value;
    };
    for (const [index, raw] of match[1].split(/\r?\n/).entries()) {
      const line = index + 2;
      if (!raw.trim()) continue;
      const key = /^(owners|status):\s*(.*)$/.exec(raw);
      if (key) {
        current = key[1];
        if (keys.has(current)) add('ARCH_SIDECAR_INVALID', `Duplicate sidecar frontmatter key ${current}`, line);
        keys.add(current);
        if (current === 'status' && key[2].trim()) status = scalar(key[2].trim());
        else if (current === 'owners' && !key[2].trim()) continue;
        else
          add(
            'ARCH_SIDECAR_INVALID',
            `Invalid sidecar ${current}; use ${current === 'owners' ? 'an indented list' : 'a non-empty string'}`,
            line,
          );
      } else {
        const item = /^ +-[ \t]+(.+)$/.exec(raw);
        if (item && current === 'owners') {
          owners.push(scalar(item[1].trim()));
          ownerLines.push(line);
        } else add('ARCH_SIDECAR_INVALID', `Invalid sidecar frontmatter key or entry: ${raw.trim()}`, line);
      }
    }
  }
  for (const [index, owner] of owners.entries())
    if (path.isAbsolute(owner) || owner.split('/').includes('..') || owner.includes('\\'))
      add(
        'ARCH_OWNER_INVALID',
        `Invalid owners path ${owner}; use project-root-relative paths or globs`,
        ownerLines[index] ?? null,
      );
  return { owners, ownerLines, status, body, problems };
}

function statements(text: string) {
  let quote = '',
    comment = false,
    masked = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') {
      comment = false;
      masked += '\n';
      continue;
    }
    if (comment) {
      masked += ' ';
      continue;
    }
    if (quote) {
      if (c === '\\') {
        masked += '  ';
        i++;
        continue;
      }
      if (c === quote) quote = '';
      masked += ' ';
      continue;
    }
    if (c === '"' || (c === "'" && !/[\w]/.test(text[i - 1] ?? ''))) {
      quote = c;
      masked += ' ';
      continue;
    }
    if (c === '%' && text[i + 1] === '%') {
      comment = true;
      masked += ' ';
      continue;
    }
    masked += c;
  }
  return masked;
}
export function inspectArch(text: string, maxEdges = 30) {
  const problems: ArchProblem[] = [],
    classes = new Set<string>(),
    clean = statements(text);
  const add = (code: string, message: string, line: number | null = null) =>
    problems.push({ code, message, line, column: null });
  for (const match of clean.matchAll(/(?:^|[;\n])\s*(classDef|style|linkStyle)\b/g)) {
    const line = clean.slice(0, match.index + match[0].length).split('\n').length;
    add('ARCH_PAINT_FORBIDDEN', `Painting statement ${match[1]} at line ${line}; paint comes from tokens`, line);
  }
  const configRegions = [...text.matchAll(/%%\{[\s\S]*?\}%%/g), ...text.matchAll(/^---\r?\n[\s\S]*?\r?\n---/g)];
  for (const region of configRegions)
    for (const token of region[0].matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][\w-]*/g)) {
      const after = region[0].slice(token.index + token[0].length);
      if (!/^[ \t]*:/.test(after)) continue;
      const before = region[0].slice(0, token.index),
        lineStart = before.slice(before.lastIndexOf('\n') + 1);
      if (!/[{,]\s*$/.test(before) && !/^[ \t]*(?:-[ \t]+)?$/.test(lineStart)) continue;
      const key = token[0].replace(/^["']|["']$/g, '');
      if (/^(?:theme\w*|[\w-]*color[\w-]*|fill|stroke|background)$/i.test(key))
        add(
          'ARCH_PAINT_FORBIDDEN',
          `Painting directive/frontmatter key ${key} at line ${text.slice(0, region.index + token.index).split('\n').length}; paint comes from tokens`,
          text.slice(0, region.index + token.index).split('\n').length,
        );
    }
  let model;
  try {
    model = parse(text);
    // Why: Pele's state model puts only root edges in relations, whereas graph.edges flattens composite states.
    const inputs = model as Model &
      Partial<Record<'edges' | 'relations' | 'messages' | 'relationships' | 'rels' | 'links', unknown>> & {
        graph?: { edges?: unknown };
      };
    const count = (
      model.type === 'state'
        ? (model as StateDiagram).graph.edges
        : ([
            inputs.edges,
            inputs.relations,
            inputs.messages,
            inputs.relationships,
            inputs.rels,
            inputs.graph?.edges,
            inputs.links,
          ].find(Array.isArray) ?? [])
    ).length;
    if (count > maxEdges) add('ARCH_EDGE_LIMIT', `${count} edges/messages exceeds check.archMaxEdges (${maxEdges})`);
  } catch (error) {
    const syntax = error as Error & { line?: number };
    add('ARCH_SYNTAX', `Pele: ${syntax.message.replace(/\s+/g, ' ')} (line ${syntax.line ?? 1})`, syntax.line ?? null);
  }
  if (model?.type === 'flowchart' || model?.type === 'state') {
    const addClass = (value?: string | string[] | null) => {
      for (const name of (Array.isArray(value) ? value.join(' ') : (value ?? '')).split(/[ \t,]+/).filter(Boolean))
        classes.add(name);
    };
    if (model.type === 'flowchart') {
      for (const node of model.nodes.values()) addClass(node.classes);
      for (const item of [...model.edges, ...model.subgraphs]) addClass(item.classes);
    } else {
      const visit = (statements?: readonly StateStatement[]) => {
        for (const stmt of statements ?? []) {
          const item = stmt as Exclude<StateStatement, string> & {
            classes?: string[];
            styleClass?: string;
            state1?: { classes?: string[] };
            state2?: { classes?: string[] };
            doc?: StateStatement[];
          };
          if (item.stmt === 'applyClass') addClass(item.styleClass);
          addClass(item.classes);
          addClass(item.state1?.classes);
          addClass(item.state2?.classes);
          visit(item.doc);
        }
      };
      visit(model.rootDoc);
    }
    for (const match of clean.matchAll(/(?:^|[;\n])[ \t]*class[ \t]+[^ \t;\r\n]+[ \t]+([^;\r\n]+)/g))
      addClass(match[1]);
    for (const name of classes)
      if (!vocabulary.includes(name))
        add(
          'ARCH_CLASS_INVALID',
          `${reserved.includes(name) ? 'Reserved' : 'Unknown'} class ${name}; vocabulary: ${vocabulary.join(', ')} (added, removed, changed are reserved)`,
        );
  }
  return { model, classes: vocabulary.filter(name => classes.has(name)), problems };
}
export function ownerProblems(
  config: Pick<ProjectConfig, 'root'>,
  metadata: Pick<ReturnType<typeof sidecar>, 'owners' | 'ownerLines'>,
) {
  return metadata.owners.flatMap((owner, index) => {
    if (path.isAbsolute(owner) || owner.split('/').includes('..') || owner.includes('\\')) return [];
    const matches = globSync(owner, { cwd: config.root, exclude: ['**/node_modules/**', '**/.git/**'] });
    return matches.some(file => statSync(path.join(config.root, file), { throwIfNoEntry: false })?.isFile())
      ? []
      : [
          {
            code: 'ARCH_OWNER_INVALID',
            message: `Owners entry ${owner} matches no file`,
            line: metadata.ownerLines?.[index] ?? null,
            column: null,
          },
        ];
  });
}

const fallback: Record<string, string[]> = {
  progress: ['#6a5ad0', '#ab9fff'],
  waiting: ['#9a6700', '#e9b949'],
  done: ['#18794e', '#62c993'],
  stopped: ['#c42b37', '#ff808b'],
  uncertain: ['#737373', '#a3a3a3'],
  experimental: ['#6a5ad0', '#ab9fff'],
  temporary: ['#9a6700', '#e9b949'],
  gap: ['#c42b37', '#ff808b'],
};
const roles: Partial<Record<string, string>> = {
  waiting: 'warning',
  temporary: 'warning',
  done: 'success',
  stopped: 'danger',
  gap: 'danger',
  uncertain: 'text-tertiary',
};
function archStyles() {
  const defaults = (theme: number) =>
    vocabulary
      .map(
        name =>
          `--arch-${name}:${roles[name] ? `var(--${roles[name]}, ${fallback[name][theme]})` : fallback[name][theme]};`,
      )
      .join('');
  const shape = ':is(rect,path,polygon,circle,ellipse)';
  return `:root{${defaults(0)}}:root[data-theme="dark"]{${defaults(1)}}
[data-adg-arch]{--pele-bg:var(--surface,var(--canvas));--pele-fg:var(--text);--pele-muted:var(--text-secondary,var(--text));--pele-line:var(--text-tertiary,var(--text));--pele-surface:var(--surface-subtle,var(--canvas));--pele-surface-alt:var(--surface-subtle,var(--canvas));--pele-border:var(--border-strong,var(--border,var(--text)));--pele-accent:var(--accent,var(--text));--pele-font:var(--font-ui);--pele-font-mono:var(--font-mono);--pele-radius:8px;background:var(--pele-bg);color:var(--text);padding:24px;width:max-content;font:14px var(--font-ui)}
[data-adg-arch]>.pele{display:block;max-width:none!important}
.arch-legend{display:flex;align-items:center;gap:16px;margin-bottom:16px;white-space:nowrap}.arch-key{display:flex;align-items:center;gap:6px}.arch-swatch{box-sizing:border-box;width:16px;height:12px;border:1px solid var(--arch-color);background:color-mix(in srgb,var(--arch-color) 20%,var(--pele-bg));border-radius:3px}
${phases.map(name => `.pele-node.${name}>${shape}{fill:color-mix(in srgb,var(--arch-${name}) 20%,var(--pele-bg));stroke:var(--arch-${name})}`).join('\n')}
${marks.map(name => `.pele-node.${name}>${shape}{stroke:var(--arch-${name});stroke-width:${name === 'gap' ? '2.5' : '2'}px;stroke-dasharray:${name === 'experimental' ? '6 4' : name === 'temporary' ? '2 3' : 'none'}}`).join('\n')}
.arch-key.experimental .arch-swatch{border:2px dashed var(--arch-color);background:transparent}.arch-key.temporary .arch-swatch{border:2px dotted var(--arch-color);background:transparent}.arch-key.gap .arch-swatch{border-width:2.5px;background:transparent}`;
}

// Why: Pele's Node renderer is synchronous, so collect its text-width requests and measure them in Chromium first.
async function renderArch(
  model: Model,
  tokenSource: string,
  { browser: suppliedBrowser }: Pick<ArchBuildOptions, 'browser'> = {},
) {
  const requests = new Map<string, { text: string; size: number; style: number }>(),
    measured = new Map<string, number>();
  const key = (text: string, size: number, style: number) => JSON.stringify([text, size, style]);
  const browser = suppliedBrowser ?? (await launch());
  let page: Page | undefined, primary: unknown;
  try {
    return await browserTask(browser, async () => {
      page = await browser.newPage();
      await page.setContent(`<style>${tokenSource.replace(/<\/style/gi, '<\\/style')}</style>`);
      const fonts = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return { ui: style.getPropertyValue('--font-ui').trim(), mono: style.getPropertyValue('--font-mono').trim() };
      });
      for (let pass = 0; pass < 16; pass++) {
        const result = render(model, {
          fontFamily: fonts.ui,
          fontFamilyMono: fonts.mono,
          measurer: {
            width(text, size, style) {
              const id = key(text, size, style);
              if (!measured.has(id)) requests.set(id, { text, size, style });
              return measured.get(id) ?? text.length * size * 0.6;
            },
          },
        });
        if (!requests.size) return result;
        const widths = await page.evaluate(
          async requests => {
            const canvas = document.createElement('canvas').getContext('2d')!,
              widths = requests.map(() => 0);
            for (const theme of ['light', 'dark']) {
              document.documentElement.dataset.theme = theme;
              const style = getComputedStyle(document.documentElement),
                ui = style.getPropertyValue('--font-ui').trim(),
                mono = style.getPropertyValue('--font-mono').trim();
              await document.fonts.ready;
              requests.forEach(({ text, size, style }, i) => {
                canvas.font = `${style & 2 ? 'italic ' : ''}${style & 1 ? 'bold ' : ''}${size}px ${style & 4 ? mono : ui}`;
                widths[i] = Math.max(widths[i], canvas.measureText(text).width);
              });
            }
            return widths;
          },
          [...requests.values()],
        );
        [...requests.keys()].forEach((id, i) => measured.set(id, widths[i]));
        requests.clear();
      }
      throw Error('Pele label measurement did not settle after 16 passes');
    });
  } catch (cause) {
    primary = cause;
    throw cause;
  } finally {
    await cleanup(() => (suppliedBrowser ? page?.close() : browser.close()), primary);
  }
}

export async function buildArch(
  config: ArchConfig,
  file: string,
  { snapshot, model: overlayModel, browser }: ArchBuildOptions = {},
) {
  const dependencies: string[] = [],
    read = (name: string) => {
      dependencies.push(name);
      let bytes = snapshot?.get(name);
      if (!snapshot?.has(name))
        try {
          bytes = readFileSync(name);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !name.endsWith('.md')) throw error;
          bytes = null;
        }
      snapshot?.set(name, bytes);
      return bytes?.toString('utf8') ?? '';
    };
  const text = read(file),
    metadata = sidecar(read(file.replace(/\.mmd$/, '.md'))),
    tokenSource = read(path.join(config.design, 'tokens.css'));
  parseTokens(tokenSource);
  const checked = inspectArch(text, Infinity);
  const problems = [...checked.problems, ...metadata.problems];
  if (problems.length) throw Error(problems.map(problem => problem.message).join('\n'));
  const result = await renderArch((overlayModel ?? checked.model)!, tokenSource, { browser });
  const legend = checked.classes.length
    ? `<div class="arch-legend">${checked.classes.map(name => `<span class="arch-key ${name}" style="--arch-color:var(--arch-${name})"><i class="arch-swatch"></i>${name}</span>`).join('')}</div>`
    : '';
  const html = `<section data-adg-arch>${legend}${result.svg}</section>`;
  const cssAfterTokens =
    '\nhtml,body{margin:0;font-family:var(--font-ui);color:var(--text);background:var(--canvas)}[data-adg-frame]{display:flex;width:max-content}';
  const css = `${archStyles()}\n${tokenSource}${cssAfterTokens}`;
  const note = [
    metadata.body,
    metadata.owners.length ? `Owners: ${metadata.owners.join(', ')}` : '',
    metadata.status ? `Status: ${metadata.status}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const frame: ArchFrame = {
    frame: true,
    name: 'default',
    html,
    note,
    document: theme =>
      `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div data-adg-frame="default">${html}</div></body></html>`,
  };
  return { frames: [frame], css, cssAfterTokens, imports: [] as string[], dependencies };
}

export function inspectArchLabels() {
  const problems: ArchProblem[] = [];
  for (const node of document.querySelectorAll('.pele-node')) {
    const shapes = [...node.children].filter(el =>
      ['rect', 'path', 'polygon', 'circle', 'ellipse'].includes(el.localName),
    );
    if (!shapes.length) continue;
    const shape = shapes[0] as SVGGeometryElement,
      box = shape.getBoundingClientRect();
    for (const text of node.querySelectorAll('text,foreignObject')) {
      if (text.closest('.pele-node') !== node) continue;
      const r = text.getBoundingClientRect();
      const matrix = shape.getScreenCTM()?.inverse();
      const inside =
        matrix &&
        [
          [r.left + 1, r.top + 1],
          [r.right - 1, r.top + 1],
          [r.left + 1, r.bottom - 1],
          [r.right - 1, r.bottom - 1],
        ].every(([x, y]) => shape.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix)));
      if (
        !inside ||
        r.left < box.left - 1 ||
        r.right > box.right + 1 ||
        r.top < box.top - 1 ||
        r.bottom > box.bottom + 1
      )
        problems.push({
          code: 'ARCH_LABEL_OVERFLOW',
          message: `Label overflows node ${(node as SVGElement).dataset.id}: ${text.textContent!.trim()}`,
          line: null,
          column: null,
        });
    }
  }
  return problems;
}
