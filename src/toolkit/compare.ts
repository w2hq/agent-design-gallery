import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Browser, Page } from 'playwright';
import { launch, loadFrame } from './browser.ts';
import { checkControlClipping, type ControlChecks } from './control-checks.ts';
import { implementationTexts } from './document.ts';
import { matchTexts, textDelta } from './text.ts';
import { selectSources, relative, isStudySource } from './project.ts';
import { buildSource } from './build.ts';
import { viewport, type CompareOptions, type CompareFixture, type ProjectConfig } from './config.ts';
import { CliError, classifyError } from '../cli-output.ts';
import { commandFailure, cleanup, emptySelection } from './results.ts';
import { withImpacted } from './impact-selection.ts';
import { openWorkingScene } from './scene-revision.ts';
import { compareFixtureUrl, resolveFixture } from './compare-fixture.ts';

type TextBox = { text: string; x: number; y: number; width: number; height: number; order?: number; anchor?: string };
type TextMeasurement = { box: { x: number; y: number; width: number; height: number }; texts: TextBox[] };
type CompareFrame = Parameters<typeof loadFrame>[1] & {
  name: string;
  fixture?: string;
  capture?: {
    region?: string;
    selector?: string;
    page?: boolean;
    viewport?: string;
    origin?: string;
    clicks?: string[];
  };
};
type Selection = Parameters<typeof withImpacted>[2];
type CompareCliOptions = Selection & {
  all?: boolean;
  impacted?: boolean;
  region?: string;
  selector?: string;
  page?: boolean;
  origin?: string;
  viewport?: string;
  click?: string[];
  fixture?: string;
  'no-screenshots'?: boolean;
};
type CompareSession = Parameters<Parameters<typeof withImpacted>[4]>[0];
type Binding = { port?: number; origin?: string };
type Clock = { now?: () => number; sleep?: (ms: number) => Promise<unknown> };
type CompareDeps = {
  launchBrowser?: typeof launch;
  clock?: Clock;
  log?: (message: string) => void;
  session?: CompareSession;
};
type Measurement = ReturnType<typeof compareReport> & {
  settled: boolean;
  controlChecks: { design: ControlChecks; implementation: ControlChecks };
};
type Report = Measurement & { attention: ReturnType<typeof reviewNotes> };

function reviewNotes({ size, matched, missing, extra, settled, controlChecks }: Measurement) {
  const notes: { code: string; message: string }[] = [];
  if (!settled) notes.push({ code: 'unsettled', message: 'Text boxes did not settle.' });
  if (size.design.some((value, i) => value !== size.implementation[i]))
    notes.push({
      code: 'capture-size-mismatch',
      message: `Design ${size.design.join('×')} vs implementation ${size.implementation.join('×')}.`,
    });
  if (!matched && Boolean(missing.length) !== Boolean(extra.length)) {
    const side = missing.length ? 'implementation' : 'design';
    notes.push({
      code: `${side}-no-text`,
      message: `No text measured on the ${side} side. Check readiness and capture bounds.`,
    });
  }
  for (const side of ['design', 'implementation'] as const) {
    const checks = controlChecks[side];
    if (checks.unavailable)
      notes.push({ code: `${side}-checks-unavailable`, message: `Could not measure ${side} controls.` });
    const count = checks.findings.filter(f => f.kind === 'control-clipping').length;
    if (count)
      notes.push({ code: `${side}-control-clipping`, message: `Possible clipping in ${count} ${side} control(s).` });
  }
  return notes;
}
const notesText = (report: Report) => report.attention.map(note => note.message).join(' ');
type CapturePaths = { design?: string; implementation?: string; overlay?: string; report: string; html: string };
type CompareData = {
  project: string;
  complete: boolean;
  impact: CompareSession['selection'] | null;
  all: boolean;
  comparisons: (Omit<Report, 'asset'> & { source: string; theme: string; paths: CapturePaths })[];
  skipped: { source: string; frame: string; reason: string }[];
  summary: { frames: number; matched: number; offsets: number; missing: number; extra: number };
  indexPath: string | null;
  summaryPath: string | null;
};
type CompareOutcome = { data: CompareData; warnings: unknown[] };
type CompareWarning = { code: string; message: string; next: { argv: string[]; reason: string }[] };
type Method = 'start' | 'fixture' | 'ready' | 'texts';

function compareReport(
  asset: string,
  frame: string,
  fixture: string,
  design: TextMeasurement,
  implementation: TextMeasurement,
) {
  const { pairs, missing, extra } = matchTexts(design.texts, implementation.texts);
  const rows = pairs
    .map(([d, i]) => ({ text: d.text, ...textDelta(d, i) }))
    .map(row => ({ ...row, off: Math.max(Math.abs(row.dx), Math.abs(row.dy), Math.abs(row.dw)) }));
  return {
    asset,
    frame,
    fixture,
    size: {
      design: [Math.round(design.box.width), Math.round(design.box.height)],
      implementation: [Math.round(implementation.box.width), Math.round(implementation.box.height)],
    },
    matched: rows.length,
    offBy2px: rows.filter(row => row.off > 2).sort((a, b) => b.off - a.off),
    missing: missing.map(m => m.text),
    extra: extra.map(e => e.text),
  };
}
const cell = (value: string | number) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const themeIcons = {
  monitor:
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>',
  sun: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  moon: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
};
const compareThemeStyles = `:root{color-scheme:light;--page:#f4f4f4;--panel:#ffffff;--sunken:#eaeaea;--line:#d4d4d4;--ink:#1c1c1a;--muted:#5b5b57;--accent:#284b9e}
:root[data-theme="dark"]{color-scheme:dark;--page:#12141a;--panel:#1b1f27;--sunken:#242934;--line:#313846;--ink:#eff3f9;--muted:#a5b0c2;--accent:#afc4ff}
body{font:13px/1.5 system-ui,-apple-system,sans-serif;margin:24px;background:var(--page);color:var(--ink)}
a{color:var(--accent)}.page-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}.page-head h1{margin:0}
.theme-trigger{display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--ink);cursor:pointer;flex:none}
.theme-trigger:hover,.theme-trigger[aria-expanded="true"]{background:var(--sunken)}
.theme-menu{position:fixed;margin:0;padding:4px;width:148px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);box-shadow:0 8px 24px rgb(0 0 0 / 18%)}
.theme-menu button{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--ink);cursor:pointer;font:inherit;text-align:left}
.theme-menu button:hover{background:var(--sunken)}.theme-menu button svg{flex:none;color:var(--muted)}
.theme-menu button .theme-check{margin-left:auto;display:inline-flex;opacity:0}.theme-menu button .theme-check svg{color:var(--accent)}
.theme-menu button[aria-checked="true"] .theme-check{opacity:1}
.row{display:flex;gap:16px;align-items:flex-start;overflow:auto}figure{margin:0}figcaption{color:var(--muted);margin-bottom:4px}
img{display:block;max-width:none;border:1px solid var(--line)}table{border-collapse:collapse;margin-top:24px}
td,th{padding:4px 10px;border-bottom:1px solid var(--line);text-align:left}td.n{font-family:ui-monospace,monospace;text-align:right}`;
const compareThemeControl = `<button type="button" class="theme-trigger" popovertarget="compare-theme-menu" aria-label="Theme: System" aria-expanded="false" aria-haspopup="menu" title="Theme: System" data-theme-trigger>${themeIcons.monitor}</button>
<div id="compare-theme-menu" class="theme-menu" popover role="menu" aria-label="Theme" data-theme-menu>
  <button type="button" role="menuitemradio" data-theme-choice="system" aria-checked="true">${themeIcons.monitor}<span>System</span><span class="theme-check">${themeIcons.check}</span></button>
  <button type="button" role="menuitemradio" data-theme-choice="light" aria-checked="false">${themeIcons.sun}<span>Light</span><span class="theme-check">${themeIcons.check}</span></button>
  <button type="button" role="menuitemradio" data-theme-choice="dark" aria-checked="false">${themeIcons.moon}<span>Dark</span><span class="theme-check">${themeIcons.check}</span></button>
</div>`;
const compareThemeInit = `<script>(()=>{try{const s=localStorage.getItem('adg-theme');const p=s==='light'||s==='dark'||s==='system'?s:'system';const r=p==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p;const d=document.documentElement;d.dataset.themePreference=p;d.dataset.theme=r;d.style.colorScheme=r;}catch{}})();</script>`;
const compareThemeScript = `<script>(()=>{const media=matchMedia('(prefers-color-scheme: dark)');const labels={system:'System',light:'Light',dark:'Dark'};const trigger=document.querySelector('[data-theme-trigger]');const menu=document.querySelector('[data-theme-menu]');const read=()=>{try{const s=localStorage.getItem('adg-theme');return s==='light'||s==='dark'||s==='system'?s:'system';}catch{return 'system';}};let pref=read();const apply=next=>{pref=next==='light'||next==='dark'||next==='system'?next:'system';const resolved=pref==='system'?(media.matches?'dark':'light'):pref;const d=document.documentElement;d.dataset.themePreference=pref;d.dataset.theme=resolved;d.style.colorScheme=resolved;const text='Theme: '+labels[pref];if(trigger){trigger.setAttribute('aria-label',text);trigger.title=text;}for(const btn of document.querySelectorAll('[data-theme-choice]')){const active=btn.dataset.themeChoice===pref;btn.setAttribute('aria-checked',String(active));if(active&&trigger){const svg=btn.querySelector('svg');if(svg)trigger.replaceChildren(svg.cloneNode(true));}}};apply(pref);media.addEventListener('change',()=>{if(pref==='system')apply('system');});window.addEventListener('storage',e=>{if(e.key==='adg-theme')apply(read());});if(menu&&trigger){const items=[...menu.querySelectorAll('[data-theme-choice]')];const place=()=>{const r=trigger.getBoundingClientRect();menu.style.top=Math.round(r.bottom+6)+'px';menu.style.left=Math.max(8,Math.round(r.right-menu.offsetWidth))+'px';};menu.addEventListener('toggle',e=>{trigger.setAttribute('aria-expanded',String(e.newState==='open'));if(e.newState==='open')place();});window.addEventListener('resize',()=>{if(menu.matches(':popover-open'))place();});menu.addEventListener('click',e=>{const b=e.target.closest('[data-theme-choice]');if(!b)return;try{localStorage.setItem('adg-theme',b.dataset.themeChoice);}catch{}apply(b.dataset.themeChoice);menu.hidePopover();trigger.focus({preventScroll:true});});menu.addEventListener('keydown',e=>{const i=items.indexOf(document.activeElement);const n=e.key==='ArrowDown'?items[i<0?0:(i+1)%items.length]:e.key==='ArrowUp'?items[i<=0?items.length-1:i-1]:e.key==='Home'?items[0]:e.key==='End'?items.at(-1):null;if(!n)return;e.preventDefault();n.focus();});}})();</script>`;
function reportHtml(report: Report, screenshots = true) {
  const fmt = (value: number) => (value > 0 ? '+' : '') + value.toFixed(1);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${cell(report.asset)} ${cell(report.frame)}</title>${compareThemeInit}<style>${compareThemeStyles}</style></head><body>
<div class="page-head"><h1>${cell(report.asset)} · ${cell(report.frame)} vs ${cell(report.fixture)}</h1>${compareThemeControl}</div><p>Matched ${report.matched} texts. ${report.offBy2px.length} differ by more than 2px. ${report.missing.length} missing in implementation. ${report.extra.length} extra in implementation.</p>
${report.attention.length ? `<p>${cell(notesText(report))}</p>` : ''}
${screenshots ? `<div class="row">${['design', 'implementation', 'overlay'].map(name => `<figure><figcaption>${name}</figcaption><img src="${name}.png"></figure>`).join('')}</div>` : ''}
<table><tr><th>Text</th><th>dx</th><th>dy</th><th>dw</th></tr>${report.offBy2px.map(row => `<tr><td>${cell(row.text)}</td><td class="n">${fmt(row.dx)}</td><td class="n">${fmt(row.dy)}</td><td class="n">${fmt(row.dw)}</td></tr>`).join('')}</table>
<h2>Missing in implementation</h2><p>${report.missing.map(cell).join(' · ') || 'None'}</p><h2>Extra in implementation</h2><p>${report.extra.map(cell).join(' · ') || 'None'}</p>${compareThemeScript}</body></html>`;
}
async function overlay(page: Page, target: string) {
  const images = ['design', 'implementation'].map(
    name => `data:image/png;base64,${readFileSync(path.join(target, `${name}.png`)).toString('base64')}`,
  );
  const data = await page.evaluate(async sources => {
    const [a, b] = await Promise.all(
      sources.map(
        (src: string) =>
          new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = reject;
            image.src = src;
          }),
      ),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(a.width, b.width);
    canvas.height = Math.min(a.height, b.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(a, 0, 0);
    const first = context.getImageData(0, 0, canvas.width, canvas.height);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(b, 0, 0);
    const second = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < first.data.length; i += 4) {
      for (let c = 0; c < 3; c++) first.data[i + c] = Math.round((first.data[i + c] + second.data[i + c]) / 2);
      first.data[i + 3] = 255;
    }
    context.putImageData(first, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }, images);
  writeFileSync(path.join(target, 'overlay.png'), Buffer.from(data, 'base64'));
}
const safeName = (value: string | number | boolean) => encodeURIComponent(value).replace(/\./g, '%2E');
async function settle(
  read: () => Promise<TextMeasurement>,
  { now: monotonicNow = () => performance.now(), sleep = delay }: Clock = {},
) {
  const started = monotonicNow();
  let previous,
    changed = started;
  for (;;) {
    const implementation = await read();
    const state = JSON.stringify({
      box: implementation.box,
      texts: implementation.texts.map(({ text, x, y, width, height }) => ({ text, x, y, width, height })),
    });
    const now = monotonicNow();
    if (state !== previous) {
      previous = state;
      changed = now;
    }
    if (now - changed >= 300) return { implementation, settled: true };
    if (now - started >= 5000) return { implementation, settled: false };
    await sleep(Math.min(50, 5000 - (now - started)));
  }
}
async function adapterCall<M extends Method>(
  adapter: CompareOptions,
  method: M,
  ...args: Parameters<NonNullable<CompareOptions[M]>>
): Promise<Awaited<ReturnType<NonNullable<CompareOptions[M]>>>> {
  try {
    return (await Reflect.apply(adapter[method]!, adapter, args)) as Awaited<
      ReturnType<NonNullable<CompareOptions[M]>>
    >;
  } catch (cause) {
    if (cause instanceof CliError) throw cause;
    const code = classifyError(cause).error.code;
    throw new CliError(code === 'INTERNAL_ERROR' ? 'COMPARE_ADAPTER_FAILED' : code, (cause as Error).message, {
      cause,
    });
  }
}

export interface ComparisonTarget {
  capture?: TextMeasurement['box'];
  selector?: string;
  region?: string;
  clicks: string[];
  screenshots: boolean;
}

export async function readComparison(app: Page, settings: ComparisonTarget, adapter?: CompareOptions, clock?: Clock) {
  for (const name of settings.clicks) {
    let control;
    for (const role of [
      'button',
      'radio',
      'tab',
      'checkbox',
      'switch',
      'menuitem',
      'menuitemradio',
      'option',
      'link',
    ] as const) {
      const candidate = app.getByRole(role, { name, exact: true }).filter({ visible: true }).first();
      if (await candidate.count()) {
        control = candidate;
        break;
      }
    }
    if (!control) {
      throw new CliError('COMPARE_TARGET_NOT_FOUND', `No visible control matches --click=${JSON.stringify(name)}`);
    }
    await control.click();
  }
  await app.evaluate(() => document.fonts.ready);
  const { capture } = settings;
  const panel = capture
    ? app.locator('html')
    : settings.selector
      ? app.locator(settings.selector).first()
      : app
          .getByRole('region', { name: settings.region, exact: true })
          .or(app.getByRole('dialog', { name: settings.region, exact: true }))
          .first();
  if (!capture) {
    if (!(await panel.count())) throw new CliError('COMPARE_TARGET_NOT_FOUND', 'Frame capture target does not exist.');
    await panel.scrollIntoViewIfNeeded();
  }
  const { implementation, settled } = await settle(async () => {
    const result: TextMeasurement = await panel.evaluate(implementationTexts, capture);
    if (adapter?.texts) {
      const additional = await adapterCall(adapter, 'texts', app),
        box = result.box;
      if (
        !Array.isArray(additional) ||
        additional.some(
          t =>
            typeof t.text !== 'string' ||
            !(['x', 'y', 'width', 'height'] as const).every(key => Number.isFinite(t[key])),
        )
      )
        throw new CliError(
          'CONFIG_INVALID',
          'compare.texts must return text boxes in page coordinates; fix adg.config.mjs',
        );
      result.texts.push(
        ...additional
          .filter(
            t =>
              t.x >= box.x &&
              t.y >= box.y &&
              t.x + t.width <= box.x + box.width &&
              t.y + t.height <= box.y + box.height,
          )
          .map(t => ({
            ...t,
            order: undefined,
            x: t.x - box.x,
            y: t.y - box.y,
          })),
      );
    }
    return result;
  }, clock);

  const checks = await checkControlClipping(panel, capture);
  const png = settings.screenshots
    ? capture
      ? await app.screenshot({ clip: capture })
      : await panel.screenshot()
    : undefined;
  return { implementation, settled, checks, png };
}
export type ComparisonResult = Awaited<ReturnType<typeof readComparison>>;
type SceneWorker = Awaited<ReturnType<typeof openWorkingScene>>;

async function compareFrame(
  config: ProjectConfig,
  file: string,
  definition: CompareFrame,
  options: CompareCliOptions,
  data: CompareData,
  {
    ensureBrowser,
    ensureServer,
    ensureScenes,
    clock,
    log,
    output,
  }: {
    ensureBrowser: () => Promise<Browser>;
    ensureServer: () => Promise<Binding>;
    ensureScenes: () => Promise<SceneWorker>;
    clock?: Clock;
    log: (message: string) => void;
    output: string;
  },
) {
  const adapter = config.compare,
    frame = definition.name;
  if (!adapter.fixture)
    throw new CliError('CONFIG_INVALID', 'Compare needs compare.fixture(name); add it to adg.config.mjs');
  if ([options.region, options.selector, options.page].filter(Boolean).length > 1)
    throw new CliError('USAGE_INVALID', 'Choose --region, --selector or --page');
  const settings: NonNullable<CompareFrame['capture']> = { ...definition.capture };
  if (options.region || options.selector || options.page) {
    delete settings.region;
    delete settings.selector;
    delete settings.page;
  }
  for (const key of ['region', 'selector', 'page', 'origin', 'viewport'] as const)
    if (options[key] !== undefined) Object.assign(settings, { [key]: options[key] });
  settings.clicks = options.click ?? settings.clicks ?? [];
  const browser = await ensureBrowser();
  let sheet: Page | undefined, app: Page | undefined, overlayPage: Page | undefined;
  try {
    const fixtureName = options.fixture ?? definition.fixture;
    if (!fixtureName) throw new CliError('CONFIG_INVALID', 'Frame needs a fixture; supply --fixture or Frame fixture');
    const fixture = resolveFixture(config, await adapterCall(adapter, 'fixture', fixtureName));
    // Why: Fresh browser context per capture prevents Chromium image resampling state from leaking across frames and altering PNG bytes.
    sheet = await browser.newPage({
      colorScheme: fixture.theme,
      locale: fixture.locale,
      timezoneId: fixture.timezone,
      reducedMotion: 'reduce',
    });
    const frameBox = await loadFrame(sheet, definition, fixture.theme);
    let design = await sheet.locator('[data-adg-frame] > :first-child').evaluate(implementationTexts);
    const size = 'scene' in fixture ? fixture.scene : viewport(settings.viewport ?? adapter.viewport);
    if ('scene' in fixture && settings.viewport && settings.viewport !== size.width + 'x' + size.height)
      throw new CliError('CONFIG_INVALID', 'Compare viewport must match the registered scene viewport.');
    const origin = (settings.origin ?? '0 0').trim().split(/\s+/).map(Number);
    if (
      settings.page &&
      (origin.length !== 2 ||
        !origin.every(Number.isFinite) ||
        origin.some((n: number) => n < 0) ||
        origin[0] + frameBox.width > size.width ||
        origin[1] + frameBox.height > size.height)
    )
      throw new CliError('CONFIG_INVALID', 'Frame does not fit capture viewport; fix origin or viewport');
    if (!settings.page && !settings.region && !settings.selector)
      throw new CliError('CONFIG_INVALID', 'Frame needs capture; supply --page, --region or --selector');
    await sheet.emulateMedia({ colorScheme: fixture.theme, reducedMotion: 'reduce' });
    await sheet.evaluate((theme: string) => document.documentElement.setAttribute('data-theme', theme), fixture.theme);
    design = await sheet.locator('[data-adg-frame] > :first-child').evaluate(implementationTexts);
    const target = path.join(
      output,
      `${path
        .relative(config.design, file)
        .replace(/\.tsx$/, '')
        .split(path.sep)
        .join('-')}-${safeName(frame)}-${safeName(fixtureName)}`,
    );
    mkdirSync(target, { recursive: true });
    const screenshots = !options['no-screenshots'];
    const designChecks = checkControlClipping(sheet.locator('[data-adg-frame]'), frameBox);
    if (screenshots) await sheet.screenshot({ path: path.join(target, 'design.png'), clip: frameBox });
    const compareUrl = async (fixture: CompareFixture) => {
      const serverBinding = await ensureServer();
      const url = compareFixtureUrl(adapter, fixture, { ...serverBinding, requireBound: true });
      app = await browser.newPage({
        viewport: size,
        colorScheme: fixture.theme,
        reducedMotion: 'reduce',
        locale: fixture.locale,
        timezoneId: fixture.timezone,
      });
      for (const pattern of adapter.block ?? []) await app.route(pattern, route => route.abort());
      await app.addInitScript(
        ({ clock, theme }) => {
          const original = Date,
            fixed = original.parse(clock);
          function FixedDate(...values: unknown[]) {
            if (!new.target) return new original(fixed).toString();
            return Reflect.construct(original, values.length ? values : [fixed], new.target);
          }
          Object.setPrototypeOf(FixedDate, original);
          FixedDate.prototype = original.prototype;
          FixedDate.now = () => fixed;
          globalThis.Date = FixedDate as DateConstructor;
          const apply = () => document.documentElement?.setAttribute('data-theme', theme);
          if (document.documentElement) apply();
          else {
            const observer = new MutationObserver(() => {
              if (document.documentElement) {
                apply();
                observer.disconnect();
              }
            });
            observer.observe(document, { childList: true });
          }
          document.addEventListener('DOMContentLoaded', apply, { once: true });
        },
        { clock: fixture.clock, theme: fixture.theme },
      );
      let response;
      try {
        response = await app.goto(url, { waitUntil: 'load' });
      } catch (cause) {
        throw new CliError(browser.isConnected() ? 'NETWORK_FAILED' : 'BROWSER_FAILED', (cause as Error).message, {
          cause,
        });
      }
      if ([401, 403].includes(response?.status() as number))
        throw new CliError('AUTH_REQUIRED', `Fixture navigation was refused with HTTP ${response!.status()}.`);
      if (adapter.ready) await adapterCall(adapter, 'ready', app, fixtureName);
      return readComparison(app, selection, adapter, clock);
    };
    const selection = {
      capture: settings.page
        ? { x: origin[0], y: origin[1], width: frameBox.width, height: frameBox.height }
        : undefined,
      clicks: settings.clicks,
      selector: settings.selector,
      region: settings.region,
      screenshots,
    };
    const { implementation, settled, checks, png } =
      'scene' in fixture
        ? await (await ensureScenes()).compare(fixture.scene, fixture.theme, selection)
        : await compareUrl(fixture);
    if (png) {
      writeFileSync(
        path.join(target, 'implementation.png'),
        typeof png === 'string' ? Buffer.from(png, 'base64') : png,
      );
      overlayPage = await browser.newPage();
      await overlay(overlayPage, target);
    }
    const measurement = {
      ...compareReport(relative(config, file), frame, fixtureName, { ...design, box: frameBox }, implementation),
      settled,
      controlChecks: { design: await designChecks, implementation: checks },
    };
    const report = { ...measurement, attention: reviewNotes(measurement) };
    writeFileSync(path.join(target, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    writeFileSync(path.join(target, 'index.html'), reportHtml(report, screenshots));
    const paths = {
      ...(screenshots
        ? {
            design: path.join(target, 'design.png'),
            implementation: path.join(target, 'implementation.png'),
            overlay: path.join(target, 'overlay.png'),
          }
        : {}),
      report: path.join(target, 'report.json'),
      html: path.join(target, 'index.html'),
    };
    const { asset, ...measured } = report;
    data.comparisons.push({ source: asset, ...measured, theme: fixture.theme, paths });
    data.summary.frames++;
    data.summary.matched += report.matched;
    data.summary.offsets += report.offBy2px.length;
    data.summary.missing += report.missing.length;
    data.summary.extra += report.extra.length;
    if (!data.all && !options.impacted) data.indexPath = paths.html;
    log(
      `${relative(config, paths.html)}: matched ${report.matched}, ${report.offBy2px.length} off by >2px, ${report.missing.length} missing, ${report.extra.length} extra.`,
    );
    if (report.attention.length) log(notesText(report));
    return { ...report, report: path.relative(output, paths.html) };
  } catch (cause) {
    throw commandFailure(cause, data, [], browser.isConnected() ? 'RENDER_FAILED' : 'BROWSER_FAILED');
  } finally {
    await Promise.allSettled([sheet?.close(), app?.close(), overlayPage?.close()]);
  }
}

export async function compare(
  config: ProjectConfig,
  args: string[] = [],
  options: CompareCliOptions = {},
  { launchBrowser = launch, clock, log = console.log, session }: CompareDeps = {},
): Promise<CompareOutcome> {
  if (options.impacted && !session)
    return withImpacted(config, args, options, 'compare', selected =>
      compare(config, args, options, { launchBrowser, clock, log, session: selected }),
    );
  const data: CompareData = {
    project: config.root,
    complete: false,
    impact: session?.selection ?? null,
    all: !!options.all,
    comparisons: [],
    skipped: [],
    summary: { frames: 0, matched: 0, offsets: 0, missing: 0, extra: 0 },
    indexPath: null,
    summaryPath: null,
  };
  const warnings: CompareWarning[] = [],
    reports: (Report & { report: string })[] = [];
  let browser: Browser | undefined,
    stop: (() => unknown) | undefined,
    started = false,
    serverBinding: Binding = { port: config.compare?.port },
    primary: unknown;
  let scenes: SceneWorker | undefined;
  const ensureScenes = async () => (scenes ??= await openWorkingScene(config));
  const ensureBrowser = async () => {
    if (!browser) browser = await launchBrowser();
    return browser;
  };
  const ensureServer = async () => {
    if (started || !config.compare?.start) return serverBinding;
    started = true;
    const handle = await adapterCall(config.compare, 'start', { port: config.compare.port, root: config.root });
    if (typeof handle === 'function') {
      stop = handle;
      serverBinding = { port: config.compare.port };
      return serverBinding;
    }
    if (!handle || typeof handle !== 'object' || typeof handle.stop !== 'function') {
      throw new CliError(
        'CONFIG_INVALID',
        'compare.start must return a stop function or { stop, port?, url? }; fix adg.config.mjs',
      );
    }
    stop = handle.stop;
    if (handle.url !== undefined) {
      let parsed;
      try {
        parsed = new URL(handle.url);
      } catch {
        parsed = null;
      }
      if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
        throw new CliError('CONFIG_INVALID', 'compare.start url must be a valid HTTP or HTTPS URL; fix adg.config.mjs');
      }
      serverBinding = { origin: parsed.href, port: handle.port ?? (parsed.port ? Number(parsed.port) : undefined) };
      return serverBinding;
    }
    if (handle.port !== undefined && (!Number.isInteger(handle.port) || handle.port < 1 || handle.port > 65535)) {
      throw new CliError('CONFIG_INVALID', 'compare.start port must be an integer from 1 to 65535; fix adg.config.mjs');
    }
    serverBinding = { port: handle.port ?? config.compare.port };
    return serverBinding;
  };
  try {
    if (options['out-dir'] !== undefined && !options['out-dir'].trim())
      throw new CliError('USAGE_INVALID', 'Set --out-dir to a directory.');
    const output =
      options['out-dir'] === undefined
        ? path.join(config.output, 'compare')
        : path.resolve(config.root, options['out-dir']);
    const requestedFrames =
      options.frame === undefined
        ? null
        : [...new Set((Array.isArray(options.frame) ? options.frame : [options.frame]).filter(v => v !== undefined))];
    if (requestedFrames?.some(name => typeof name !== 'string' || !name.trim())) {
      throw new CliError('USAGE_INVALID', 'Choose a non-empty --frame name.');
    }
    const multiFrame = requestedFrames !== null && requestedFrames.length > 1;
    const batch = !!options.all || !!session || multiFrame;
    const activeFrames = session
      ? new Set(
          session.chosen
            .filter(row => row.after && session.themes.some(theme => session.scheduled(row, theme)))
            .map(row => JSON.stringify([row.source, row.frame])),
        )
      : null;
    const files = session
      ? session.sources
          .filter((source: string) => !source.endsWith('.mmd'))
          .map((source: string) => path.join(config.root, source))
          .filter(existsSync)
      : selectSources(config, args);
    const matchedRequested = new Set();
    for (const file of files) {
      const sourceRel = relative(config, file);
      const built = session?.views[1].built.get(sourceRel) ?? (await buildSource(config, file, { allowLegacy: false }));
      const frames =
        requestedFrames !== null ? built.frames.filter(frame => requestedFrames.includes(frame.name)) : built.frames;
      for (const frame of frames) matchedRequested.add(frame.name);
      if (!batch && requestedFrames && !frames.length)
        throw new CliError('FRAME_NOT_FOUND', `Unknown frame ${requestedFrames[0]}; choose a declared frame`);
      for (const frame of frames) {
        if (activeFrames && !activeFrames.has(JSON.stringify([sourceRel, frame.name]))) continue;
        if (batch && !frame.fixture) {
          data.skipped.push({ source: sourceRel, frame: frame.name, reason: 'no_fixture' });
          if (!warnings.some(warning => warning.code === 'COMPARE_FRAMES_SKIPPED'))
            warnings.push({
              code: 'COMPARE_FRAMES_SKIPPED',
              message: 'Frames without fixtures were skipped.',
              next: [],
            });
          continue;
        }
        const frameOptions = batch
          ? { frame: frame.name, 'no-screenshots': options['no-screenshots'] }
          : { ...options, frame: frame.name };
        reports.push(
          await compareFrame(config, file, frame, frameOptions, data, {
            ensureBrowser,
            ensureServer,
            ensureScenes,
            clock,
            log,
            output,
          }),
        );
        if (!data.comparisons.at(-1)!.settled)
          throw new CliError('COMPARE_UNSETTLED', 'Comparison text boxes did not settle within 5 seconds.', {
            humanReported: true,
          });
      }
    }
    if (multiFrame && !session) {
      const missingFrame = requestedFrames.find(name => !matchedRequested.has(name));
      if (missingFrame) throw new CliError('FRAME_NOT_FOUND', `Unknown frame ${missingFrame}; choose a declared frame`);
    }
    if (
      data.skipped.length &&
      !data.comparisons.length &&
      data.skipped.every(item =>
        isStudySource(path.relative(config.design, path.join(config.root, item.source)).split(path.sep).join('/')),
      )
    ) {
      const warning = warnings.find(item => item.code === 'COMPARE_FRAMES_SKIPPED');
      if (warning) {
        warning.message =
          'Study frames under studies/ have no runtime compare fixtures; verify them with adg render --theme=both and adg review.';
        warning.next = [
          {
            argv: ['adg', 'render', '--theme=both', '--json'],
            reason: 'Render study frames in both themes for visual comparison.',
          },
        ];
      }
    }
    if (options.all || ((options.impacted || multiFrame) && reports.length)) {
      const target = output;
      mkdirSync(target, { recursive: true });
      writeFileSync(path.join(target, 'summary.json'), JSON.stringify(reports, null, 2) + '\n');
      data.summaryPath = path.join(target, 'summary.json');
      writeFileSync(
        path.join(target, 'index.html'),
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Design comparisons</title>${compareThemeInit}<style>${compareThemeStyles}</style></head><body><div class="page-head"><h1>Design comparisons</h1>${compareThemeControl}</div><table><tr><th>Source</th><th>Frame</th><th>Matched</th><th>Offsets</th><th>Missing</th><th>Extra</th><th>Review</th></tr>${reports.map(r => `<tr><td>${cell(r.asset)}</td><td><a href="${cell(r.report)}">${cell(r.frame)}</a></td><td>${r.matched}</td><td>${r.offBy2px.length}</td><td>${r.missing.length}</td><td>${r.extra.length}</td><td>${cell(notesText(r))}</td></tr>`).join('')}</table>${compareThemeScript}</body></html>`,
      );
      data.indexPath = path.join(target, 'index.html');
    }
    if (!data.comparisons.length) emptySelection(warnings);
    data.complete = true;
    if (data.summary.offsets || data.summary.missing || data.summary.extra)
      throw new CliError('COMPARE_FAILED', 'Comparison found text or position differences.', {
        data,
        warnings,
        humanReported: true,
      });
    return { data, warnings };
  } catch (cause) {
    primary = commandFailure(cause, data, warnings);
    throw primary;
  } finally {
    try {
      if (browser)
        await cleanup(() => browser!.close(), primary).catch(cause => {
          primary = commandFailure(cause, data, warnings);
          throw primary;
        });
    } finally {
      try {
        if (typeof stop === 'function') await cleanup(stop, primary);
      } finally {
        if (scenes) await cleanup(() => scenes!.close(), primary);
      }
    }
  }
}
