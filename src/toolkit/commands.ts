import type { Browser, BrowserContext, Page } from 'playwright';
import type { ProjectConfig } from './config.ts';
import type { IndexedFrame, IndexedBuild } from './project-index.ts';
import type { RectEdges } from './frame-primitives.ts';
import type { GitRevision } from './arch-git.ts';
import type { ImpactRow } from './impact.ts';
import { readExplore, resolveExplore, exploreFile, type ExploreAction } from '../explore.ts';
import { libraryInventory } from './library-inventory.ts';
import { labelResolver } from './motion-label.ts';
import { mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { availableParallelism } from 'node:os';
import { motionSummary, motionRows, readMotion, unownedMotionSidecars, type MotionRecord } from './motion.ts';
import { scanMotion } from './motion-inventory.ts';
import { loadMotionPatterns } from './motion-patterns.ts';
import { deadEndFindings } from './motion-flows.ts';
import { motionEvaluator } from './motion-check.ts';
import { sourceMotion } from './motion-css.ts';
import { openProjectIndex } from './project-index.ts';
import { buildSource } from './build.ts';
import {
  selectSources,
  relative,
  loadTokens,
  sourceDirectories,
  archFiles,
  featureFolderProblems,
  readGroups,
  listSources,
  isFeatureInternal,
  isStudySource,
} from './project.ts';
import { importDirectionViolations, singleConsumerComponents, chapterWarnings } from './asset-rules.ts';
import { launch, loadFrame, loadAnalysisFrame, browserTask, runBrowserJobs, type BrowserJobResult } from './browser.ts';
import { CliError, classifyError } from '../cli-output.ts';
import { commandFailure, cleanup, emptySelection } from './results.ts';
import { loadImplementationMap, validateImplementationMap } from './implementation-map.ts';
import { captureExemptionKey, inspectCaptureExemptions } from './capture-exemptions.ts';
import { compareFixtureUrl } from './compare-fixture.ts';
import { withImpacted } from './impact-selection.ts';
import { mappingFacts, frameOwners } from './source-facts.ts';
import { resolveThemes, systemTheme, type Theme } from './theme.ts';
import { withPaintOcclusion } from './paint-occlusion.ts';
import { kitThemeTokenFindings } from './kit/config.ts';

type CommandConfig = Omit<ProjectConfig, 'check'> & { check: ProjectConfig['check'] & { redundantFrames?: boolean } };
type Session = Parameters<Parameters<typeof withImpacted>[4]>[0];
type Log = (message: string) => void;
type CommandOptions = Parameters<typeof withImpacted>[2] & {
  impacted?: boolean;
  json?: boolean;
  transitions?: boolean;
  'read-only'?: boolean;
  'source-only'?: boolean;
  'motion-only'?: boolean;
  'motion-details'?: boolean;
  inventory?: boolean;
};
type Problem = {
  code: string;
  message: string;
  line?: number | null;
  column?: number | null;
  transition?: string | null;
  pointer?: string;
};
type Finding = Problem & { source: string; frame?: string | null; theme?: string | null; warning?: boolean };
type Warning = { code: string; message: string; next?: { argv: string[]; reason: string }[] };
type CheckBuilt = {
  frames: IndexedFrame[];
  imports: string[];
  dependencies?: string[];
  parts?: string[];
  css?: string;
  tokenCss?: string;
  cssBeforeTokens?: string;
  proofInputs?: IndexedBuild['proofInputs'];
};
type Job =
  | { publish: () => void; frame?: never; reusable?: never }
  | {
      publish?: never;
      file: string;
      frame: IndexedFrame;
      theme: Theme;
      architecture: boolean;
      reusable?: boolean;
      study: boolean;
      tokenCss?: string;
    };
type InspectOptions = { tokenNames: string[]; tokenCss?: string; kit: boolean; study: boolean; expressive: boolean };
type CheckData = {
  project: string;
  readOnly: boolean;
  complete: boolean;
  impact: Session['selection'] | null;
  sources: string[];
  summary: {
    sources: number;
    frames: number;
    evaluations: number;
    problems: number;
    captureExemptions?: number;
    staleCaptureExemptions?: number;
  };
  findings: Finding[];
  proposed: { source: string; frame: string; scope: string }[];
  compareCoverage?: Record<
    'surfaceFrames' | 'covered' | 'exempt' | 'missing' | 'invalid' | 'specimen' | 'host',
    number
  >;
  inventory?: Awaited<ReturnType<typeof libraryInventory>>;
  sourceHygiene?: { files: number; findings: number };
  motionPatterns?: Record<string, number>;
  timings?: Record<string, number>;
  captureExemptions?: ReturnType<typeof inspectCaptureExemptions>['active'];
};
type CaptureJob = { source: string; frame: IndexedFrame; theme: Theme; target: string };
type RenderCapture = {
  source: string;
  frame: string;
  theme: Theme;
  path: string;
  scale: number;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
};
type RenderData = {
  project: string;
  outputDirectory: string;
  complete: boolean;
  impact: Session['selection'] | null;
  base: Pick<GitRevision, 'rev' | 'sha'> | null;
  themes: Theme[];
  captures: RenderCapture[];
  deleted: string[];
  sourcesWithoutCaptures: { source: string; reason: string; ownerIndex: string | null }[];
};
type BuildDiagnostic = Error & { code?: string; errors?: { detail?: Error & { code?: string } }[] };
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function frameStructure(frame: Pick<IndexedFrame, 'html'>) {
  return frame.html
    .replace(/>[^<]*</g, '><')
    .replace(/\s(?:aria-label|aria-description|title|placeholder|value)="[^"]*"/g, '')
    .replace(/\sdata-adg-keys="[^"]*"/g, '')
    .replace(/\sdata-adg-kit(?:="[^"]*")?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function frameOwnsPart(frame: IndexedFrame, source: string, part: string) {
  return (frame.owners ?? frameOwners(frame.html)).some(owner => owner.source === source && owner.export === part);
}

function proposedFrame(source: string, frame: IndexedFrame) {
  return frame.proposed ? { source, frame: frame.name, scope: frame.proposed } : null;
}
const studyFontBudget = 100 * 1024;
function embeddedStudyFontBytes(frames: readonly Pick<IndexedFrame, 'html'>[]) {
  const fonts = new Set(
    frames.flatMap(frame =>
      [...frame.html.matchAll(/data:font\/woff2;base64,([a-z0-9+/]+=*)/gi)].map(match => match[1]),
    ),
  );
  return [...fonts].reduce((size, font) => size + Buffer.from(font, 'base64').length, 0);
}
const inspectFrame = withPaintOcclusion(function inspectFrame(
  paintOcclusion,
  { tokenNames, tokenCss, kit, study, expressive }: InspectOptions,
) {
  const frame = document.querySelector('[data-adg-frame]')!,
    box = frame.getBoundingClientRect(),
    problems = new Map<string, Problem>();
  const add = (code: string, message: string) => problems.set(message, { code, message, line: null, column: null });
  if (frame.children.length !== 1 || [...frame.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()))
    add('FRAME_ROOT_INVALID', 'Frame needs exactly one root element');
  const cssParts = (value: string, separator: RegExp) => {
    const parts = [];
    let start = 0,
      depth = 0,
      quote = '';
    for (let i = 0; i < value.length; i++) {
      const char = value[i];
      if (char === '\\') {
        i++;
        continue;
      }
      if (quote) {
        if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'") quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
      else if (depth === 0 && separator.test(char)) {
        if (value.slice(start, i).trim()) parts.push(value.slice(start, i).trim());
        start = i + 1;
      }
    }
    if (value.slice(start).trim()) parts.push(value.slice(start).trim());
    return parts;
  };
  const gradient = /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i;
  const colorFunctions = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^)]*\)|#[\da-f]{3,8}\b/gi;
  let paletteDocument = document,
    paletteFrame: HTMLIFrameElement | undefined;
  if (expressive) {
    paletteFrame = document.createElement('iframe');
    paletteFrame.style.cssText =
      'position:fixed!important;visibility:hidden!important;width:0!important;height:0!important;border:0!important';
    document.body.append(paletteFrame);
    paletteDocument = paletteFrame.contentDocument!;
    paletteDocument.documentElement.dataset.theme = document.documentElement.dataset.theme!;
    const sheet = paletteDocument.createElement('style');
    sheet.textContent = tokenCss as string;
    paletteDocument.head.append(sheet);
  }
  const sample = paletteDocument.createElement('i');
  paletteDocument.body.append(sample);
  const paletteStyle = (el: Element) => paletteDocument.defaultView!.getComputedStyle(el);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', {
    colorSpace: 'srgb',
    colorType: 'float16',
    willReadFrequently: true,
  } as CanvasRenderingContext2DSettings)!;
  context.globalCompositeOperation = 'copy';
  const normalized = new Map<string, number[]>();
  const normalize = (value: string) => {
    if (!normalized.has(value)) {
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      // Why: float16 Canvas2D pixels preserve un-premultiplied RGB channels at low opacity, avoiding 8-bit premultiplication loss.
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1, { colorSpace: 'srgb', pixelFormat: 'rgba-float16' }).data;
      normalized.set(value, [r, g, b].map(channel => Math.round(channel * 255)).concat(a));
    }
    return normalized.get(value)!;
  };
  const colors: number[][] = [],
    gradients = new Set<string>(),
    colorValues = new Map<string, string>();
  for (const name of tokenNames) {
    const value = paletteStyle(paletteDocument.documentElement).getPropertyValue(name).trim();
    if (CSS.supports('color', value)) {
      sample.style.color = value;
      const computed = paletteStyle(sample).color;
      colorValues.set(name, computed);
      colors.push(normalize(computed));
      continue;
    }
    if (CSS.supports('background-image', value)) {
      sample.style.backgroundImage = value;
      for (const image of cssParts(paletteStyle(sample).backgroundImage, /,/))
        if (gradient.test(image)) gradients.add(image);
      continue;
    }
    for (const color of value.match(colorFunctions) ?? []) {
      sample.style.color = color;
      colors.push(normalize(paletteStyle(sample).color));
    }
  }
  sample.remove();
  paletteFrame?.remove();
  let mixes: number[][] | undefined;
  const tokenMixes = () => {
    if (mixes) return mixes;
    mixes = [];
    const inspect = (style: CSSStyleDeclaration) => {
      for (const property of Array.from(style)) {
        const value = style.getPropertyValue(property).trim();
        if (!/^color-mix\(/i.test(value) || !value.endsWith(')')) continue;
        const parts = cssParts(value.slice(10, -1), /,/);
        if (parts.length !== 3) continue;
        const inputs = parts.slice(1).map(input => {
          const match = /^(?:var\(\s*(--[\w-]+)\s*\)|(transparent))(\s+[\d.]+%)?$/i.exec(input);
          if (!match) return null;
          const color = match[1] ? colorValues.get(match[1]) : match[2];
          return color ? color + (match[3] ?? '') : null;
        });
        if (!inputs.every(Boolean)) continue;
        const resolved = `color-mix(${parts[0]}, ${inputs.join(', ')})`;
        if (CSS.supports('color', resolved)) mixes!.push(normalize(resolved));
      }
    };
    const walk = (rules: CSSRuleList) => {
      for (const rule of rules as Iterable<CSSRule & { style?: CSSStyleDeclaration; cssRules?: CSSRuleList }>) {
        if (rule.style) inspect(rule.style);
        if (rule.cssRules) walk(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      walk(rules);
    }
    for (const node of frame.querySelectorAll('[style]')) inspect((node as HTMLElement | SVGElement).style);
    return mixes;
  };
  const checkPaint = (value: string, isShadow = false, allowMix = true) => {
    if (!value || value === 'none' || value.startsWith('url(')) return;
    const paint = normalize(value),
      alpha = paint[3];
    if (alpha === 0) return;
    if (
      kit &&
      isShadow &&
      alpha < 1 &&
      ((paint[0] <= 2 && paint[1] <= 2 && paint[2] <= 2) || (paint[0] >= 253 && paint[1] >= 253 && paint[2] >= 253))
    )
      return;
    const matches = colors.some(color =>
      alpha < 1
        ? paint.slice(0, 3).every((channel, i) => Math.abs(channel - color[i]) <= 2)
        : paint.every((channel, i) => channel === color[i]),
    );
    if (!matches && !(allowMix && tokenMixes().some(color => paint.every((channel, i) => channel === color[i]))))
      add('TOKEN_COLOR_MISMATCH', `Color ${value} matches no token`);
  };
  const checkGradients = (background: string) => {
    for (const layer of cssParts(background, /,/)) {
      const image = cssParts(layer, /\s/)[0];
      if (gradients.has(image)) continue;
      if (/^(?:image-set|cross-fade)\(/i.test(image)) {
        checkGradients(image.slice(image.indexOf('(') + 1, image.lastIndexOf(')')));
        continue;
      }
      if (!gradient.test(image)) continue;
      const end = image.lastIndexOf(')');
      for (const stop of cssParts(image.slice(image.indexOf('(') + 1, end), /,/)) {
        const color = cssParts(stop, /\s/)[0];
        if (CSS.supports('color', color)) checkPaint(color, false, false);
      }
    }
  };
  const inspectPaint = (s: CSSStyleDeclaration, svgGeometry = false) => {
    checkPaint(s.color);
    checkPaint(s.backgroundColor);
    for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const)
      if (parseFloat(s[`border${side}Width`]) > 0) checkPaint(s[`border${side}Color`]);
    if (s.outlineStyle !== 'none') checkPaint(s.outlineColor);
    if (svgGeometry) {
      checkPaint(s.fill);
      checkPaint(s.stroke);
    }
    if (s.backgroundImage !== 'none') checkGradients(s.backgroundImage);
    for (const value of (s.boxShadow + ' ' + s.textShadow).match(colorFunctions) ?? []) checkPaint(value, true);
  };
  const outside = (r: RectEdges) =>
    r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1;
  const styles = new Map<Element, CSSStyleDeclaration>(),
    bounds = new Map<Element, DOMRect>();
  const style = (el: Element) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el)!;
  };
  const rectFor = (el: Element) => {
    if (!bounds.has(el)) bounds.set(el, el.getBoundingClientRect());
    return bounds.get(el)!;
  };
  const intersect = (a: RectEdges, b: RectEdges) => ({
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top),
    bottom: Math.min(a.bottom, b.bottom),
  });
  const nonempty = (r: RectEdges) => r.right > r.left && r.bottom > r.top;
  const clipped = (rect: RectEdges, start: Element | null) => {
    let visible = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    for (let p = start; p; p = p.parentElement) {
      const ps = style(p),
        pr = rectFor(p);
      // Why: CSS overflow does not clip non-replaced inline boxes, and clientLeft/Top/Width/Height measure padding-box unlike border-box DOMRect.
      if (!(p instanceof HTMLElement && ps.display === 'inline')) {
        const sx = pr.width / ((p as HTMLElement).offsetWidth || p.clientWidth || pr.width || 1);
        const sy = pr.height / ((p as HTMLElement).offsetHeight || p.clientHeight || pr.height || 1);
        const left = pr.left + p.clientLeft * sx,
          top = pr.top + p.clientTop * sy;
        if (ps.overflowX !== 'visible')
          visible = {
            ...visible,
            left: Math.max(visible.left, left),
            right: Math.min(visible.right, left + p.clientWidth * sx),
          };
        if (ps.overflowY !== 'visible')
          visible = {
            ...visible,
            top: Math.max(visible.top, top),
            bottom: Math.min(visible.bottom, top + p.clientHeight * sy),
          };
      }
      if (p === frame) break;
    }
    return visible;
  };
  const paint = paintOcclusion(style, value => normalize(value)[3]);
  const lines: { rect: RectEdges; label: string; el: HTMLElement | SVGElement }[] = [];
  for (const el of [frame, ...frame.querySelectorAll('*')]) {
    const s = style(el),
      r = rectFor(el);
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || (tag === 'style' && !study && !expressive))
      add('MARKUP_FORBIDDEN', `Forbidden <${tag}> in output`);
    for (const attr of el.attributes)
      if (/^on/i.test(attr.name) || attr.name === 'classname')
        add('MARKUP_FORBIDDEN', `Forbidden attribute ${attr.name} in output`);
    const isKitEl = kit && el.hasAttribute('data-adg-kit');
    if (!study && !expressive && !el.closest('[data-free]') && !isKitEl) {
      const authored = (el.getAttribute('class') ?? '') + ' ' + (el.getAttribute('style') ?? '');
      if ([...authored.matchAll(/(-?(?:\d*\.)?\d+)px\b/g)].some(m => !Number.isInteger(Number(m[1]))))
        add('FRACTIONAL_LENGTH', 'Fractional pixel length outside data-free');
      for (const [, property] of (el.getAttribute('style') ?? '').matchAll(/(?:^|;)\s*([-\w]+)\s*:/g))
        if (!['width', 'height'].includes(property) && !property.startsWith('--'))
          add('STYLE_FORBIDDEN', `Style ${property} outside data-free; use layout classes`);
    }
    if (s.display === 'none' || s.visibility === 'hidden' || r.width === 0 || r.height === 0) continue;
    const visibleBox = clipped(r, el.parentElement);
    if (nonempty(visibleBox) && outside(visibleBox)) add('FRAME_OVERFLOW', 'Content overflows the frame');
    paint.addCover(el, intersect(visibleBox, box));
    if (!study && !el.closest('[data-brand]')) {
      inspectPaint(
        s,
        el instanceof SVGElement && /^(path|rect|circle|ellipse|polygon|polyline|line|text)$/.test(el.localName),
      );
      if (expressive)
        for (const pseudo of ['::before', '::after', '::marker']) {
          const ps = getComputedStyle(el, pseudo);
          if (
            ps.display !== 'none' &&
            ps.visibility !== 'hidden' &&
            (pseudo === '::marker' ? s.display === 'list-item' : !['none', 'normal'].includes(ps.content))
          )
            inspectPaint(ps);
        }
    }
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !node.textContent!.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 1) continue;
        const label = node.textContent!.trim().replace(/\s+/g, ' ');
        const visible = clipped(rect, el);
        if (!nonempty(visible)) continue;
        if (outside(visible)) add('TEXT_OUTSIDE_FRAME', `Text leaves frame: ${label}`);
        if (
          visible.left < r.left - 1 ||
          visible.right > r.right + 1 ||
          (visible.top + visible.bottom) / 2 < r.top - 1 ||
          (visible.top + visible.bottom) / 2 > r.bottom + 1
        )
          add('TEXT_OVERFLOW', `Text overflows its box: ${label}`);
        const inFrame = intersect(visible, box);
        if (nonempty(inFrame)) lines.push({ rect: inFrame, label, el: el as HTMLElement | SVGElement });
      }
    }
  }
  paint.read(
    frame,
    lines.map(line => line.el),
    occluded => {
      for (let i = 0; i < lines.length; i++)
        for (let j = i + 1; j < lines.length; j++) {
          const a = lines[i],
            b = lines[j];
          if (a.el === b.el) continue;
          const overlap = intersect(a.rect, b.rect);
          if (
            overlap.right - overlap.left > 1 &&
            overlap.bottom - overlap.top > 2 &&
            !occluded(a.el, overlap) &&
            !occluded(b.el, overlap)
          )
            add('TEXT_OVERLAP', `Text overlaps: ${a.label} / ${b.label}`);
        }
    },
  );
  return [...problems.values()];
});
export async function check(
  config: CommandConfig,
  args: string[] = [],
  options: CommandOptions = {},
  log: Log = console.log,
  error: Log = console.error,
  { launchBrowser = launch, session }: { launchBrowser?: typeof launch; session?: Session } = {},
): Promise<{ data: CheckData; warnings: unknown[] }> {
  if (options.impacted && !session)
    return withImpacted(config, args, options, 'check', selected =>
      check(config, args, options, log, error, { launchBrowser, session: selected }),
    );
  const started = performance.now(),
    write = !options['read-only'] && !options['source-only'];
  const data: CheckData = {
    project: config.root,
    readOnly: !write,
    complete: false,
    impact: session?.selection ?? null,
    sources: [],
    summary: { sources: 0, frames: 0, evaluations: 0, problems: 0 },
    findings: [],
    proposed: [],
  };
  const compareCoverage =
    typeof config.compare?.fixture === 'function'
      ? { surfaceFrames: 0, covered: 0, exempt: 0, missing: 0, invalid: 0, specimen: 0, host: 0 }
      : null;
  if (compareCoverage) data.compareCoverage = compareCoverage;
  const invalidFixtures = new Set();
  const warnings: Warning[] = [],
    humanProblems = new Set<string>(),
    findingKeys = new Set(),
    graph: Record<string, { uses: string[] }> = {};
  let browser: Browser | null | undefined,
    primary: CliError | undefined,
    readOnlyIndex: Awaited<ReturnType<typeof openProjectIndex>> | undefined;
  const add = (
    problem: Problem,
    file: string,
    frame: string | null = null,
    theme: string | null = null,
    source = relative(config, file),
  ) => {
    const finding = { ...problem, source, frame, theme };
    const key = JSON.stringify(finding);
    if (!findingKeys.has(key)) {
      findingKeys.add(key);
      data.findings.push(finding);
    }
    const location =
      problem.code === 'SOURCE_HYGIENE_PARSE_FAILED' || problem.code === 'SOURCE_SUPPRESSION'
        ? `${source}:${problem.line}:${problem.column}`
        : relative(config, file);
    humanProblems.add(`${location}: ${frame === null ? '' : `${frame}: ${theme}: `}${problem.message}`);
    data.summary.problems = data.findings.length;
  };
  const failed = (cause: unknown) => {
    const failure =
      cause instanceof CliError ? cause : new CliError('SOURCE_BUILD_FAILED', (cause as Error).message, { cause });
    if (!primary) primary = failure;
    else warnings.push(classifyError(failure).error);
  };
  const emit = ({ source, frame, theme, warning, ...problem }: Finding) => {
    if (warning) {
      warnings.push({
        code: problem.code,
        message:
          source +
          ': ' +
          (problem.transition ?? frame ?? '') +
          (theme ? ' (' + theme + ')' : '') +
          ' ' +
          problem.message,
        next: [],
      });
      if (!options.json) log('WARNING ' + warnings.at(-1)!.message);
    } else add(problem, path.join(config.root, source), frame ?? null, theme ?? null);
  };
  try {
    const sourcePolicy = config.check?.sourceHygiene;
    if (options['source-only'] && !sourcePolicy)
      throw new CliError('CONFIG_INVALID', 'Set check.sourceHygiene in the ADG config to select source files.');
    if (sourcePolicy && !args.length && !options['motion-only']) {
      const { scanSourceHygiene } = await import('./source-hygiene.ts');
      const scan = await scanSourceHygiene(config.root, sourcePolicy as Parameters<typeof scanSourceHygiene>[1]);
      data.sourceHygiene = { files: scan.files, findings: scan.findings.length };
      for (const finding of scan.findings) emit(finding);
      const message = `Source hygiene checked ${scan.files} files (${scan.findings.length} findings).`;
      log(message);
      if (options['source-only']) {
        for (const problem of humanProblems) error(problem);
        data.complete = true;
        if (scan.findings.length) throw new CliError('CHECK_FAILED', message, { data, warnings, humanReported: true });
        return { data, warnings };
      }
    }
    const motion = session?.views[1].motion ?? readMotion(config);
    if (!args.length && !session) {
      const inventory = scanMotion(config, loadMotionPatterns(config), motion);
      const issues = options['motion-details'] ? inventory.issues : inventory.issues.slice(0, 16);
      data.motionPatterns = {
        animations: inventory.animations,
        unmapped: inventory.unmapped,
        unused: inventory.unused,
        unscannedFiles: inventory.issues.filter(issue => issue.code === 'MOTION_SCAN_FAILED').length,
        ignoredSites: inventory.ignored.length,
        staleIgnores: inventory.staleIgnores.length,
        findings: inventory.issues.length,
        omitted: inventory.issues.length - issues.length,
      };
      for (const { source, ...issue } of issues) {
        if (config.check?.strictMotion && issue.code !== 'MOTION_IGNORE_STALE')
          add(issue, path.join(config.root, source));
        else {
          const message = source + (issue.line ? ':' + issue.line : '') + ': ' + issue.message;
          warnings.push({ code: issue.code, message, next: [] });
          if (!options.json) log('WARNING ' + message);
        }
      }
      if (data.motionPatterns.omitted && !options.json)
        log(data.motionPatterns.omitted + ' more motion inventory findings. Use --motion-details for all locations.');
      if (options['motion-only']) {
        for (const finding of motion.findings) emit(finding);
        for (const finding of deadEndFindings(motion, motion.records, config.check?.strictMotion)) emit(finding);
        for (const problem of humanProblems) error(problem);
        data.complete = true;
        const message =
          'Motion inventory: ' +
          inventory.animations +
          ' animation sites, ' +
          inventory.unmapped +
          ' unmapped, ' +
          inventory.unused +
          ' unused patterns, ' +
          data.motionPatterns.unscannedFiles +
          ' unscanned files, ' +
          data.motionPatterns.ignoredSites +
          ' ignored sites, ' +
          inventory.staleIgnores.length +
          ' stale ignores.';
        log(message);
        if (data.findings.length) throw new CliError('CHECK_FAILED', message, { data, warnings, humanReported: true });
        return { data, warnings };
      }
    }
    const directories = sourceDirectories(config);
    const explore = !session && !args.length ? await readExplore(config.design, config.sceneProvider) : null;
    const groups = readGroups(config.design, directories);
    const chapterSources = listSources(config.design, directories);
    const chapterFiles = chapterSources.map(file => relative({ root: config.design }, file));
    const chapters = chapterWarnings(chapterFiles, groups, directories);
    const brief = path.join(config.design, 'direction.md');
    if (chapterFiles.some(isStudySource) && !statSync(brief, { throwIfNoEntry: false })?.isFile())
      chapters.push({
        code: 'DIRECTION_BRIEF_MISSING',
        message: `${relative(config, brief)}: Write an art-direction brief before exploring studies.`,
        next: [],
      });
    warnings.push(...chapters);
    if (!options.json) for (const warning of chapters) log(`WARNING ${warning.message}`);
    const mapping = await loadImplementationMap(config);
    const files = session
      ? session.sources.map((source: string) => path.join(config.root, source)).filter(existsSync)
      : selectSources(config, args, { write });
    data.sources = files.map(file => relative(config, file));
    data.summary.sources = files.length;
    if (config.check?.strictLayers === true)
      for (const problem of featureFolderProblems(config.design, sourceDirectories(config)))
        add({ code: problem.code, message: problem.message, line: null, column: null }, problem.file);
    const selectedRecord = (r: MotionRecord) =>
      (!args.length || [r.owner, r.edge?.to?.source].some(src => data.sources.includes(src!))) &&
      (!options.frame ||
        [r.edge?.from, r.edge?.to].some(ref => ref?.frame === options.frame && data.sources.includes(ref!.source))) &&
      (!session || session.motionIds.has(r.edge?.id) || !r.valid);
    const records = motion.records.filter(selectedRecord);
    const cssFindings = new Map<string, Finding>();
    const scopeFiles = new Set(records.map(r => r.source));
    const inScope = (sidecar: string) =>
      !args.length || scopeFiles.has(sidecar) || data.sources.includes(sidecar.replace(/\.motion\.json$/, '.tsx'));
    for (const source of unownedMotionSidecars(config, chapterSources, motion.files))
      if (inScope(source))
        emit({
          code: 'MOTION_SCHEMA',
          source,
          pointer: '',
          message: 'Motion sidecar has no owning TSX entry.',
          line: 1,
          column: 1,
        });
    for (const finding of motion.findings) if (inScope(finding.source)) emit(finding);
    for (const finding of deadEndFindings(motion, records, config.check?.strictMotion)) emit(finding);
    const tokens = files.length ? loadTokens(config) : null;
    if (config.kit && tokens) {
      for (const finding of kitThemeTokenFindings(config, tokens)) {
        add(
          { code: finding.code, message: finding.message, line: finding.line, column: finding.column },
          path.join(config.root, finding.source),
        );
      }
    }
    const arch = files.some((file: string) => file.endsWith('.mmd')) ? await import('./arch.ts') : null;
    let page: Page | undefined;
    const planned = new Map<string, PromiseSettledResult<IndexedBuild>>();
    if (!session && !write && files.some((file: string) => file.endsWith('.tsx'))) {
      const prepareMs = performance.now() - started,
        indexStarted = performance.now();
      readOnlyIndex = await openProjectIndex(config, { fresh: true, persist: false, persistBuilds: true });
      const indexMs = performance.now() - indexStarted,
        buildStarted = performance.now();
      const sources = files.filter((file: string) => file.endsWith('.tsx')).map(file => relative(config, file));
      const outcomes = await Promise.allSettled(sources.map(source => readOnlyIndex!.materialize(source)));
      sources.forEach((source, i) => planned.set(source, outcomes[i]));
      await readOnlyIndex.releaseMaterializers();
      data.timings = { prepareMs, indexMs, materializeMs: performance.now() - buildStarted, proofMs: 0 };
    }
    const workStarted = performance.now();
    type MappingBuild = NonNullable<
      Parameters<NonNullable<Parameters<typeof validateImplementationMap>[2]['getBuild']>>[0]
    >;
    type MappingSource =
      | ReturnType<typeof mappingFacts>
      | Parameters<typeof mappingFacts>[0]
      | Promise<Parameters<typeof mappingFacts>[0]>;
    const builtSources = new Map<MappingBuild, MappingSource>(),
      allBuilt = new Map<string, CheckBuilt>(),
      failedSources = new Map<string, unknown>();
    const jobs: Job[] = [];
    let planningFailure: unknown;
    try {
      for (const file of files) {
        const architecture = file.endsWith('.mmd');
        if (architecture) {
          const side = file.replace(/\.mmd$/, '.md');
          const metadata = arch!.sidecar(existsSync(side) ? readFileSync(side, 'utf8') : '');
          const validation = arch!.inspectArch(readFileSync(file, 'utf8'), config.check?.archMaxEdges ?? 30).problems;
          const sidecarProblems = [...metadata.problems, ...arch!.ownerProblems(config, metadata)];
          if (validation.length || sidecarProblems.length)
            jobs.push({
              publish() {
                for (const problem of validation) add(problem, file);
                for (const problem of sidecarProblems) add(problem, file, null, null, relative(config, side));
              },
            });
          if (validation.length || sidecarProblems.length) continue;
        }
        let built: CheckBuilt;
        try {
          if (session && !architecture) built = session.views[1].built.get(relative(config, file))!;
          else if (
            session &&
            !session.chosen.some(
              row =>
                row.source === relative(config, file) && session.themes.some(theme => session.scheduled(row, theme)),
            )
          )
            continue;
          else if (planned.has(relative(config, file))) {
            const outcome = planned.get(relative(config, file))!;
            if (outcome.status === 'rejected') throw outcome.reason;
            built = outcome.value;
          } else {
            browser ??= await launchBrowser();
            built = await buildSource(config, file, { allowLegacy: false, write: session ? false : write, browser });
          }
        } catch (cause) {
          const diagnostic = cause as BuildDiagnostic;
          const legacy = diagnostic.errors?.find(item => item.detail?.code === 'LEGACY_SOURCE');
          if (legacy) throw legacy.detail;
          if (
            ['PLAYWRIGHT_UNAVAILABLE', 'CHROMIUM_UNAVAILABLE', 'BROWSER_FAILED', 'LEGACY_SOURCE'].includes(
              diagnostic.code!,
            )
          )
            throw cause;
          failedSources.set(relative(config, file), cause);
          jobs.push({
            publish() {
              failed(cause);
              for (const message of diagnostic.message.split('\n'))
                humanProblems.add(
                  `${relative(config, file)}: ${architecture ? '' : '-: '}${message.replace(/\s+/g, ' ')}`,
                );
            },
          });
          continue;
        }
        data.summary.frames += built.frames.length;
        const source = relative(config, file);
        allBuilt.set(source, built);
        for (const frame of built.frames) {
          if (frame.proposed) data.proposed.push(proposedFrame(source, frame)!);
          if (!compareCoverage || frame.fixture === undefined) continue;
          try {
            compareFixtureUrl(config.compare, await config.compare.fixture!(frame.fixture));
          } catch (cause) {
            invalidFixtures.add(frame);
            add(
              {
                code: 'COMPARE_FIXTURE_INVALID',
                message: `Fix compare fixture ${JSON.stringify(frame.fixture)}: ${(cause as Error | null)?.message ?? String(cause)}`,
                line: null,
                column: null,
              },
              file,
              frame.name,
            );
          }
        }
        if (mapping.present && !architecture)
          builtSources.set(
            relative(config, file),
            mappingFacts({ parts: built.parts, frames: built.frames as Omit<IndexedFrame, 'document'>[] }),
          );
        const designSource = relative({ root: config.design }, file);
        const study = isStudySource(designSource);
        if (study) {
          const bytes = embeddedStudyFontBytes(built.frames);
          if (bytes > studyFontBudget)
            emit({
              code: 'STUDY_FONT_BUDGET_EXCEEDED',
              source,
              warning: true,
              message: `Embedded WOFF2 totals ${bytes} bytes; the study budget is ${studyFontBudget} bytes.`,
            });
        }
        graph[designSource] = { uses: built.imports };
        for (const frame of built.frames)
          for (const theme of session?.themes ?? (['light', 'dark'] as const)) {
            if (session && options.frame && frame.name !== options.frame) continue;
            const lintMotion =
              !session ||
              session.assessments.get(JSON.stringify([relative(config, file), frame.name, theme]))?.candidate ||
              session.views[0].config.check?.strictMotion !== config.check?.strictMotion ||
              !session.views[0].tokenBytes!.equals(session.views[1].tokenBytes!);
            if (!architecture && lintMotion)
              for (const message of sourceMotion(built, frame, tokens!, theme, { skipKit: !!config.kit })) {
                const key = JSON.stringify([file, frame.name, message]);
                if (cssFindings.has(key)) cssFindings.get(key)!.theme = null;
                else
                  cssFindings.set(key, {
                    code: 'MOTION_SOURCE_CSS',
                    source: relative(config, file),
                    frame: frame.name,
                    theme,
                    message,
                    line: null,
                    column: null,
                    warning: !config.check?.strictMotion,
                  });
              }
            if (
              session &&
              !session.scheduled({ source: relative(config, file), frame: frame.name } as ImpactRow, theme)
            )
              continue;
            const reusable =
              !architecture && built.proofInputs?.some(item => item.frame === frame.name && !item.reasons.length);
            jobs.push({
              file,
              frame,
              theme,
              architecture,
              reusable,
              study,
              tokenCss: frame.expressive ? built.tokenCss : undefined,
            });
          }
      }
    } catch (error) {
      planningFailure = error;
    }

    const unmatched = new Set<ExploreAction>();
    if (explore && !failedSources.size && !planningFailure) {
      const entries = new Map<string, IndexedFrame[]>();
      for (const [name, built] of allBuilt) {
        const source = relative({ root: config.design }, path.join(config.root, name));
        if (name.endsWith('.tsx') && !isFeatureInternal(source, directories)) entries.set(source, built.frames);
      }
      const { gallery, issues } = resolveExplore(explore, entries, groups);
      for (const action of gallery.actions) unmatched.add(action);
      for (const message of issues)
        add({ code: 'EXPLORE_REFERENCE_INVALID', message }, path.join(config.design, exploreFile));
    }
    if (jobs.length) {
      const tokenNames = tokens ? [...tokens.light.keys()] : [];
      const pages: Page[] = [];
      const needsBrowser = jobs.some(job => !job.publish);
      let frameContext: Promise<BrowserContext> | undefined;
      if (needsBrowser) {
        try {
          browser ??= await launchBrowser();
        } catch (error) {
          planningFailure ??= error;
        }
      }
      const concurrency = Math.min(8, availableParallelism());
      const groups: Job[][] = [];
      for (const job of jobs) {
        const last = groups.at(-1);
        if (job.reusable && last?.length === 1 && last[0].frame === job.frame) last.push(job);
        else groups.push([job]);
      }
      const evaluate = async (job: Job, worker: number, reuseDocument: boolean) => {
        if (job.publish || !browser) return;
        const { frame, theme, architecture, study, tokenCss } = job;
        const shared = typeof browser.newContext === 'function';
        if (shared) frameContext ??= browserTask(browser, () => browser!.newContext());
        const target = (pages[worker] ??= await browserTask(browser, async () =>
          shared ? (await frameContext!).newPage() : browser!.newPage(),
        ));
        if (shared) await loadAnalysisFrame(target, frame, theme, { reuseDocument });
        else await loadFrame(target, frame, theme);
        if (unmatched.size && theme === 'light') {
          const source = relative({ root: config.design }, job.file);
          const candidates = [...unmatched].filter(
            a => a.from === '*' || a.from === source + '#' + frame.name || a.from === source + '#*',
          );
          if (candidates.length) {
            const matches = await browserTask(browser, () =>
              target.evaluate(
                selectors =>
                  selectors.map(selector => {
                    try {
                      return !!document.querySelector(selector);
                    } catch {
                      return false;
                    }
                  }),
                candidates.map(a => a.selector),
              ),
            );
            candidates.forEach((action, i) => {
              if (matches[i]) unmatched.delete(action);
            });
          }
        }
        return browserTask(browser, () =>
          target.evaluate(
            (architecture ? arch!.inspectArchLabels : inspectFrame) as (args: InspectOptions | undefined) => Problem[],
            architecture
              ? undefined
              : {
                  tokenNames: study ? [] : tokenNames,
                  tokenCss,
                  kit: !!config.kit,
                  study,
                  expressive: Boolean(frame.expressive),
                },
          ),
        );
      };
      try {
        await runBrowserJobs(
          groups,
          concurrency,
          async (group, worker) => {
            const results: BrowserJobResult<Awaited<ReturnType<typeof evaluate>>>[] = [];
            for (const [index, job] of group.entries()) {
              try {
                results.push({ value: await evaluate(job, worker, index > 0 && !results[0].error) });
              } catch (error) {
                results.push({ error });
              }
            }
            return results;
          },
          (group, { value: results }) => {
            for (const [index, job] of group.entries()) {
              if (job.publish) {
                job.publish();
                continue;
              }
              const { file, frame, theme } = job,
                { value, error } = results![index];
              if (error) {
                failed(error);
                humanProblems.add(
                  `${relative(config, file)}: ${frame.name}: ${theme}: ${(error as Error).message.replace(/\s+/g, ' ')}`,
                );
              } else if (value) {
                for (const finding of value) add(finding, file, frame.name, theme);
                data.summary.evaluations++;
              }
            }
          },
        );
      } finally {
        await cleanup(async () => (await frameContext?.catch(() => null))?.close(), planningFailure ?? primary);
      }
    }
    if (planningFailure) throw planningFailure;
    for (const action of unmatched)
      add(
        {
          code: 'EXPLORE_REFERENCE_INVALID',
          message: 'No matching element in ' + action.from + ': ' + action.selector,
        },
        path.join(config.design, exploreFile),
      );
    const moments = new Set(
      [...(session?.views[1].built ?? allBuilt).values()].flatMap(built =>
        built.frames.flatMap(frame => (frame.expressive ? [frame.expressive] : [])),
      ),
    );
    const expressiveBudget = config.check?.expressiveBudget ?? 3;
    if (moments.size > expressiveBudget) {
      const message = `Project declares ${moments.size} expressive moments (budget ${expressiveBudget}): ${[...moments].sort(lexical).join(', ')}.`;
      warnings.push({ code: 'EXPRESSIVE_BUDGET_EXCEEDED', message, next: [] });
      if (!options.json) log(`WARNING ${message}`);
    }
    for (const finding of cssFindings.values()) emit(finding);
    let validatedMap = null;
    if (mapping.present) {
      validatedMap = await validateImplementationMap(config, mapping, {
        sources: chapterSources.map(file => relative(config, file)),
        selected: args.length ? [...new Set([...data.sources, ...records.map(r => r.owner)])] : undefined,
        getBuild: (source: string) => {
          if (failedSources.has(source)) throw failedSources.get(source);
          if (!builtSources.has(source))
            builtSources.set(
              source,
              (session?.views[1].built.get(source) ??
                buildSource(config, path.join(config.root, source), {
                  write: false,
                  allowLegacy: false,
                })) as MappingSource,
            );
          return builtSources.get(source)! as
            | Parameters<typeof mappingFacts>[0]
            | Promise<Parameters<typeof mappingFacts>[0]>;
        },
        onFinding: ({ code, message, line, column, frame, pointer, target }) =>
          add(
            {
              code,
              message,
              line,
              column,
              ...(code === 'MOTION_BINDING' ? { pointer, transition: target!.transition } : {}),
            },
            mapping.file,
            frame,
          ),
      });
    }
    if (records.some(r => r.valid)) {
      const evaluate = motionEvaluator(config, {
        flows: motion.flows,
        themes: session?.themes,
        bindings: validatedMap?.transitionBindings,
        hasMap: mapping.present,
        getBuild: source => (allBuilt.get(source) ?? session?.views[1].built.get(source))!,
        getPage: async () => {
          browser ??= await launchBrowser();
          return (page ??= await browser.newPage());
        },
      });
      const origins = new Set(
        records.filter(r => r.valid).map(r => JSON.stringify([r.edge.from.source, r.edge.from.frame])),
      );
      const peers = motion.records.filter(
        r => r.valid && !records.includes(r) && origins.has(JSON.stringify([r.edge.from.source, r.edge.from.frame])),
      );
      for (const peer of peers) await evaluate(peer);
      for (const record of records.filter(r => r.valid)) {
        try {
          for (const finding of (await evaluate(record)).findings) emit(finding);
        } catch (cause) {
          failed(cause);
        }
      }
    }
    const rows = motionRows(records);
    if (options.transitions) {
      const actionName = labelResolver(config, source => {
        const built = allBuilt.get(source) ?? session?.views[1].built.get(source);
        if (built) return built;
        const file = path.join(config.root, source);
        if (chapterFiles.includes(path.relative(config.design, file).split(path.sep).join('/')))
          return buildSource(config, file, { write: false });
        return undefined!;
      });
      const edges = await Promise.all(
        rows.map(async record => ({
          id: record.edge.id,
          label: await actionName(record),
          ...(record.edge.proposed ? { proposed: record.edge.proposed } : {}),
        })),
      );
      motionSummary(data, edges, true);
    } else motionSummary(data, rows);
    await cleanup(() => browser?.close(), primary);
    browser = null;
    if (config.check?.importDirection !== false)
      for (const { source, target, from, to, sameLayer, featureBoundary } of importDirectionViolations(
        graph,
        sourceDirectories(config),
        { strictLayers: config.check?.strictLayers === true },
      )) {
        add(
          {
            code: 'IMPORT_DIRECTION',
            message: `import ${target} violates import direction (${from} -> ${to}); ${featureBoundary ? (sameLayer ? 'module files may import only within their own feature folder' : 'surfaces must import a module feature through its index.tsx') : sameLayer ? 'same-layer imports are allowed only in the lowest layer' : 'import from the same or a lower layer in sources'}`,
            line: null,
            column: null,
          },
          path.join(config.design, source),
        );
      }
    const exemptFrames = new Set();
    if (mapping.captureExemptions?.length) {
      const exemptions = inspectCaptureExemptions(config, mapping, {
        sources: chapterSources.map(file => relative(config, file)),
        built: session?.views[1].built ?? allBuilt,
        bindings: validatedMap!.bindings,
        selected: session?.sources ?? (args.length ? data.sources : undefined),
      });
      const stale = exemptions.findings.filter(finding => finding.code === 'OWNER_CAPTURE_EXEMPTION_STALE');
      data.captureExemptions = exemptions.active;
      data.summary.captureExemptions = exemptions.active.length;
      data.summary.staleCaptureExemptions = stale.length;
      for (const entry of exemptions.active) {
        exemptFrames.add(captureExemptionKey(entry));
        log(`CAPTURE EXEMPT ${entry.source}#${entry.frame} (${entry.reason})`);
      }
      for (const finding of exemptions.findings)
        emit({ ...finding, warning: finding.code === 'OWNER_CAPTURE_EXEMPTION_STALE' });
      log(`Capture exemptions: ${exemptions.active.length} active, ${stale.length} stale.`);
    }
    const production = directories.filter(name => name !== 'studies');
    const top = production.at(-1);
    if (compareCoverage) {
      const policy = config.check?.compareFixtures;
      for (const [source, built] of allBuilt) {
        const layer = path.relative(config.design, path.join(config.root, source)).split(path.sep)[0];
        if (layer !== top) continue;
        const baseFrames = session?.views[0].built.get(source)?.frames;
        for (const frame of built.frames) {
          if (frame.proposed || (options.frame !== undefined && options.frame !== frame.name)) continue;
          if (frame.kind === 'specimen' || frame.kind === 'host') {
            compareCoverage[frame.kind]++;
            continue;
          }
          const exempt = exemptFrames.has(captureExemptionKey({ source, frame: frame.name }));
          const missing = !exempt && (!frame.fixture || !frame.capture);
          compareCoverage.surfaceFrames++;
          compareCoverage[
            invalidFixtures.has(frame) ? 'invalid' : exempt ? 'exempt' : missing ? 'missing' : 'covered'
          ]++;
          if (!missing || config.check?.lifecycle === true || policy === false) continue;
          const required =
            policy === 'error' ||
            (policy !== 'warn' && session && !baseFrames?.some(previous => previous.name === frame.name));
          const metadata =
            !frame.fixture && !frame.capture ? 'fixture and capture' : !frame.fixture ? 'fixture' : 'capture';
          emit({
            code: 'COMPARE_FIXTURE_MISSING',
            source,
            frame: frame.name,
            warning: !required,
            line: null,
            column: null,
            message: `Add ${metadata}, set kind="specimen" or kind="host" with a note, declare a temporary capture exemption, or mark the frame as proposed.`,
          });
        }
      }
    }
    if (config.check?.lifecycle === true && mapping.present && validatedMap) {
      const active = validatedMap.bindings.filter(binding => binding.active);
      const hasBinding = (source: string, part: string | null = null) =>
        active.some(
          binding =>
            binding.design.source === source &&
            (part === null ? binding.design.part === undefined : binding.design.part === part),
        );
      for (const [source, built] of allBuilt) {
        const designSource = path.relative(config.design, path.join(config.root, source)).split(path.sep).join('/');
        const layer = designSource.split('/')[0];
        if (!production.includes(layer)) continue;
        for (const part of built.parts ?? []) {
          const frames = built.frames.filter(frame => frameOwnsPart(frame, designSource, part));
          if (layer !== top && !hasBinding(source, part) && !frames.some(frame => frame.proposed))
            add(
              {
                code: 'OWNER_PART_UNBOUND',
                message: `Exported part ${part} has no implementation binding or proposed frame; add a binding or mark a review frame with proposed`,
                line: null,
                column: null,
              },
              path.join(config.root, source),
            );
        }
        if (layer === top && !hasBinding(source))
          add(
            {
              code: 'OWNER_SURFACE_UNBOUND',
              message: `Surface source has no whole-source implementation binding; add a binding without part`,
              line: null,
              column: null,
            },
            path.join(config.root, source),
          );
        if (layer === top)
          for (const frame of built.frames) {
            if (
              frame.proposed ||
              frame.kind === 'specimen' ||
              frame.kind === 'host' ||
              (frame.fixture && frame.capture) ||
              exemptFrames.has(captureExemptionKey({ source, frame: frame.name }))
            )
              continue;
            add(
              {
                code: 'OWNER_SURFACE_FRAME_UNCAPTURED',
                message: `Surface frame ${frame.name} needs fixture and capture, kind="specimen" or kind="host" with a note, a temporary capture exemption, or a proposed review scope`,
                line: null,
                column: null,
              },
              path.join(config.root, source),
              frame.name,
            );
          }
      }
    }
    if (options.inventory && !failedSources.size) {
      data.inventory = await libraryInventory(config, allBuilt, validatedMap);
      const { entries, internal, supportFiles, organization } = data.inventory.summary;
      if (!options.json)
        log(
          `Library: ${entries} entries, ${internal} internal sources, ${supportFiles} support files. Frames: ${organization.primary} primary, ${organization.contextual} contextual, ${organization.variants} local variants, ${organization.samples} samples. ${data.inventory.candidates.variantSets.length} possible variant sets. Use --json for details.`,
        );
    }
    if (config.check?.singleConsumer !== false) {
      for (const warning of singleConsumerComponents(
        graph,
        sourceDirectories(config),
        Object.fromEntries(
          [...allBuilt].map(([source, built]) => [
            path.relative(config.design, path.join(config.root, source)).split(path.sep).join('/'),
            built.parts ?? [],
          ]),
        ),
      )) {
        warnings.push({ code: warning.code, message: warning.message, next: [] });
        if (!options.json) log(`WARNING ${warning.message}`);
      }
    }
    if (config.check?.redundantFrames !== false) {
      for (const [source, built] of allBuilt) {
        const byStructure = new Map<string, string[]>();
        for (const frame of built.frames) {
          const key = frameStructure(frame);
          const list = byStructure.get(key) ?? [];
          list.push(frame.name);
          byStructure.set(key, list);
        }
        for (const frames of byStructure.values())
          if (frames.length > 1)
            warnings.push({
              code: 'REDUNDANT_FRAME',
              message: `${source}: frames ${frames.join(', ')} have identical structure apart from text, locale and geometry.`,
              next: [],
            });
      }
    }
    for (const problem of humanProblems) error(problem);
    const message = `Design check ${humanProblems.size ? 'failed' : 'passed'} for ${files.length} sources${humanProblems.size ? `: ${humanProblems.size} problems` : ''}.`;
    for (const item of data.proposed) log(`PROPOSED ${item.source}#${item.frame} (${item.scope})`);
    for (const warning of warnings.filter(warning => warning.code === 'REDUNDANT_FRAME'))
      log(`WARNING ${warning.message}`);
    log(message);
    if (data.timings) {
      data.timings.workMs = performance.now() - workStarted;
      const generationStarted = performance.now();
      await readOnlyIndex!.verifyInputs();
      data.timings.generationMs = performance.now() - generationStarted;
      data.timings.totalMs = performance.now() - started;
    }
    if (!files.length) emptySelection(warnings);
    if (primary) {
      primary.humanReported = true;
      throw primary;
    }
    data.complete = true;
    if (data.findings.length) throw new CliError('CHECK_FAILED', message, { data, warnings, humanReported: true });
    return { data, warnings };
  } catch (cause) {
    primary = commandFailure(cause, data, warnings);
    throw primary;
  } finally {
    try {
      if (browser) await cleanup(() => browser!.close(), primary);
    } finally {
      await cleanup(() => readOnlyIndex?.close(), primary);
    }
  }
}

export async function render(
  config: ProjectConfig,
  args: string[] = [],
  options: CommandOptions = {},
  log: Log = console.log,
  {
    launchBrowser = launch,
    session,
    readSystemTheme = systemTheme,
  }: { launchBrowser?: typeof launch; session?: Session; readSystemTheme?: typeof systemTheme } = {},
): Promise<{ data: RenderData; warnings: unknown[] }> {
  const themes = resolveThemes(options.theme ?? 'system', readSystemTheme);
  options = { ...options, theme: themes.length === 2 ? 'both' : themes[0] };
  if (options.impacted && !session)
    return withImpacted(config, args, options, 'render', selected =>
      render(config, args, options, log, { launchBrowser, session: selected }),
    );
  const output = options['out-dir'] ? path.resolve(config.root, options['out-dir']) : config.output;
  const data: RenderData = {
    project: config.root,
    outputDirectory: output,
    complete: false,
    impact: session?.selection ?? null,
    base: null,
    themes,
    captures: [],
    deleted: [],
    sourcesWithoutCaptures: [],
  };
  const warnings: Warning[] = [],
    completed: RenderCapture[] = [],
    failures: { index: number; failure: CliError }[] = [];
  let browser: Browser | null | undefined, primary: CliError | undefined;
  try {
    const scale = Number(options.scale ?? 2);
    if (!(Number.isFinite(scale) && scale > 0))
      throw new CliError('USAGE_INVALID', 'Invalid --scale; use a positive number');
    if (options['out-dir'] === '') throw new CliError('USAGE_INVALID', 'Set --out-dir to a directory.');
    let base: GitRevision | undefined,
      additional: string[] = [];
    if (!session && options.base !== undefined && (!args.length || args.some(arg => arg.endsWith('.mmd')))) {
      const git = await import('./arch-git.ts');
      base = await git.resolveBase(config, options.base);
      additional = await git.baseArchFiles(config, base);
      data.base = { rev: base.rev, sha: base.sha };
    } else if (!session && options.base !== undefined)
      warnings.push({ code: 'USAGE_INVALID', message: '--base applies only to architecture sources.', next: [] });
    if (session) {
      const { base } = session.selection.query as { base: Pick<GitRevision, 'rev' | 'sha'> };
      data.base = { rev: base.rev, sha: base.sha };
    }
    if (session)
      data.deleted = [...new Set(session.chosen.filter(row => row.status === 'removed').map(row => row.source))];
    const selected = session
      ? [
          ...new Set(
            session.chosen
              .filter(row => row.after && themes.some(theme => session.scheduled(row, theme)))
              .map(row => path.join(config.root, row.source)),
          ),
        ]
      : selectSources(config, args, { additional });
    const currentArchitecture = base ? new Set(archFiles(config.arch)) : null;
    const files = selected.filter(file => {
      if (!existsSync(file) || (base && file.endsWith('.mmd') && !currentArchitecture!.has(file))) {
        data.deleted.push(relative(config, file));
        return false;
      }
      return true;
    });
    if (!selected.length && (!session || !session.selection.coverage.expectedRows)) emptySelection(warnings);
    const captures: CaptureJob[] = [],
      authored = new Map<string, { frames: IndexedFrame[] }>();
    const sources = sourceDirectories(config);
    for (const file of files.filter(file => !file.endsWith('.mmd'))) {
      const source = relative(config, file);
      const built =
        session?.views[1].built.get(source) ??
        (await buildSource(config, file, {
          allowLegacy: false,
          write: !session,
          allowEmpty: args.length > 0,
        }));
      authored.set(file, built);
      if (!args.length || built.frames.length) continue;
      const sourceName = relative({ root: config.design }, file);
      const internal = isFeatureInternal(sourceName, sources);
      const owner = path.join(path.dirname(file), 'index.tsx');
      const ownerIndex =
        internal && statSync(owner, { throwIfNoEntry: false })?.isFile() ? relative(config, owner) : null;
      data.sourcesWithoutCaptures.push({ source, reason: internal ? 'feature-internal' : 'no-frames', ownerIndex });
      const message = `${source} registers no frames.${ownerIndex ? ` Render ${ownerIndex} to capture this feature.` : ''}`;
      warnings.push({
        code: 'SOURCE_WITHOUT_CAPTURES',
        message,
        next: ownerIndex
          ? [
              {
                argv: ['adg', 'render', ownerIndex, '--json'],
                reason: 'Capture the frames declared by the feature entry.',
              },
            ]
          : [{ argv: ['adg', 'render', '--help'], reason: 'Choose a source that declares frames.' }],
      });
      if (!options.json) log(message);
    }
    for (const file of files) {
      const source = relative(config, file);
      let built = authored.get(file) ?? session?.views[1].built.get(source);
      if (!built) {
        browser ??= await launchBrowser();
        built = base
          ? await (await import('./arch-overlay.ts')).buildOverlay(config, file, { base, browser })
          : await buildSource(config, file, { allowLegacy: false, write: !session, browser });
      }
      for (const frame of built.frames.filter(frame => !options.frame || frame.name === options.frame))
        for (const theme of themes) {
          if (session && !session.scheduled({ source, frame: frame.name } as ImpactRow, theme)) continue;
          const outputSource = file.endsWith('.mmd') ? source : path.relative(config.design, file);
          const target = path.join(
            output,
            outputSource.replace(/\.(?:tsx|mmd)$/, ''),
            `${encodeURIComponent(frame.name)}-${theme}.png`,
          );
          captures.push({ source, frame, theme, target });
        }
    }
    if (!session && options.frame && !captures.length && !data.deleted.length)
      throw new CliError('FRAME_NOT_FOUND', `Unknown frame ${String(options.frame)}; choose a declared frame`);
    if (captures.length) browser ??= await launchBrowser();
    let next = 0;
    await Promise.allSettled(
      Array.from({ length: Math.min(4, availableParallelism(), captures.length) }, async () => {
        while (next < captures.length) {
          const index = next++,
            { source, frame, theme, target } = captures[index];
          let page: Page | undefined, failure: CliError | undefined;
          try {
            // Why: Playwright's browser.newPage() opens an isolated context so Chromium image resampling state cannot leak across frames and alter PNG bytes.
            page = await browserTask(browser, () => browser!.newPage({ deviceScaleFactor: scale }));
            await loadFrame(page, frame, theme);
            mkdirSync(path.dirname(target), { recursive: true });
            const { box, png } = await browserTask(browser, async () => {
              const element = page!.locator('[data-adg-frame]');
              const box = await element.boundingBox();
              if (!box) throw Error('Frame has no visible bounds.');
              return { box, png: await element.screenshot({ path: target }) };
            });
            completed[index] = {
              source,
              frame: frame.name,
              theme,
              path: target,
              scale,
              width: box.width,
              height: box.height,
              pixelWidth: png.readUInt32BE(16),
              pixelHeight: png.readUInt32BE(20),
            };
          } catch (cause) {
            failure = commandFailure(cause, data, warnings);
            failures.push({ index, failure });
            throw failure;
          } finally {
            if (page)
              await cleanup(() => page!.close(), failure).catch(cause => {
                failures.push({ index, failure: commandFailure(cause, data, warnings) });
                throw cause;
              });
          }
        }
      }),
    );
    data.captures = completed.filter(Boolean);
    failures.sort((a, b) => a.index - b.index);
    if (failures.length) {
      for (const { failure } of failures.slice(1)) warnings.push(classifyError(failure).error);
      throw failures[0].failure;
    }
    if (!options.json) for (const capture of data.captures) log(relative(config, capture.path));
    await cleanup(() => browser?.close(), null);
    browser = null;
    data.complete = true;
    return { data, warnings };
  } catch (cause) {
    data.captures = completed.filter(Boolean);
    primary = commandFailure(cause, data, warnings);
    throw primary;
  } finally {
    if (browser) await cleanup(() => browser!.close(), primary);
  }
}
