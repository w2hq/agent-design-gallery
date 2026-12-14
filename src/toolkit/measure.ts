import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { CliError, asCliError, type ArgumentValues } from '../cli-output.ts';
import { loadConfig } from './config.ts';
import { selectSources } from './project.ts';
import { buildSource } from './build.ts';
import { browserTask, launch, loadFrame, readyResources } from './browser.ts';
import { resolveThemes, type Theme } from './theme.ts';
import { measureSpatial, validateSpatialOptions, type SpatialOptions } from './spatial.ts';
import { sceneViewport } from './scene-provider.ts';

function invalid(message: string): never {
  throw new CliError('USAGE_INVALID', message);
}

function shifts(values: ArgumentValues) {
  if (values.sweep !== undefined) {
    const match = /^(-?\d+),(-?\d+),(\d+)$/.exec(String(values.sweep));
    if (values.shift || !match || Number(match[3]) < 1 || Number(match[3]) > 64)
      invalid('Use either --shift=dx,dy repeatedly or --sweep=dx,dy,count with count from 1 to 64.');
    return Array.from({ length: Number(match[3]) }, (_, i) => ({
      dx: Number(match[1]) * (i + 1),
      dy: Number(match[2]) * (i + 1),
    }));
  }
  return ((values.shift ?? []) as string[]).map(value => {
    if (!/^-?\d+,-?\d+$/.test(value)) invalid('Use --shift=dx,dy in whole CSS pixels.');
    const [dx, dy] = value.split(',').map(Number);
    return { dx, dy };
  });
}

async function observe(
  cwd: string,
  source: string | undefined,
  values: ArgumentValues,
  theme: Theme,
  options: SpatialOptions,
) {
  if (typeof values.prototype === 'string') {
    const file = path.resolve(cwd, values.prototype);
    const viewport = sceneViewport(values.viewport);
    if (!/\.html?$/i.test(file) || !viewport) invalid('Use a trusted .html prototype and a viewport up to 4096x4096.');
    const html = await readFile(file);
    if (!html.length) invalid('Choose a non-empty HTML prototype.');
    const { measurePrototype } = await import('./scene-capture.ts');
    return {
      prototype: file,
      viewport,
      ...(await measurePrototype(html, viewport, theme, options)),
    };
  }
  const config = await loadConfig(cwd);
  if (typeof values.scene === 'string') {
    const { selectScenes } = await import('./scene-commands.ts');
    const { openWorkingScene } = await import('./scene-revision.ts');
    const [scene] = selectScenes(config, [values.scene]);
    const worker = await openWorkingScene(config);
    try {
      return { scene: scene.id, ...(await worker.measure(scene, theme, options)) };
    } finally {
      await worker.close();
    }
  }
  const [file] = selectSources(config, [source!], { write: false });
  if (!file.endsWith('.tsx')) invalid('Select a TSX source with --frame.');
  const built = await buildSource(config, file, { write: false, allowLegacy: false });
  const frame = built.frames.find(item => item.name === values.frame);
  if (!frame) throw new CliError('FRAME_NOT_FOUND', 'Unknown frame ' + values.frame);
  const browser = await launch();
  try {
    return await browserTask(browser, async () => {
      const page = await browser.newPage({ timezoneId: 'UTC', locale: 'en-US' });
      await loadFrame(page, frame, theme);
      await page.evaluate(readyResources as () => Promise<void>);
      return { source: file, frame: frame.name, ...(await measureSpatial(page, options)) };
    });
  } finally {
    await browser.close();
  }
}

export async function measure(cwd: string, args: string[], values: ArgumentValues) {
  const { a, b, prototype, scene, frame, expect } = values;
  if (
    args.length + Number(prototype !== undefined) + Number(scene !== undefined) !== 1 ||
    Boolean(args.length) !== (frame !== undefined) ||
    (!prototype && values.viewport !== undefined) ||
    (values.expand && !values.sweep) ||
    Object.values(values).some(value => typeof value === 'string' && !value.trim()) ||
    typeof a !== 'string' ||
    typeof b !== 'string'
  )
    invalid('Choose a prototype, scene or TSX frame, plus two CSS selectors --a and --b. Run adg measure --help.');
  const themes = resolveThemes(String(values.theme ?? 'system'));
  if (themes.length !== 1) invalid('Use a single theme for measurement.');
  if (expect !== undefined && !/^[a-f0-9]{64}$/.test(String(expect)))
    invalid('Use the fingerprint from a previous measurement for --expect.');
  const options: SpatialOptions = {
    a,
    b,
    aHide: values['a-hide'] as string | undefined,
    bHide: values['b-hide'] as string | undefined,
    threshold: Number(values.threshold ?? 32),
    shifts: shifts(values),
  };
  validateSpatialOptions(options);
  const theme = themes[0];
  try {
    const data = await observe(cwd, args[0], values, theme, options);
    const clear = data.trials.find(trial => !trial.clipped && trial.overlapPixels === 0);
    const trials =
      values.sweep && !values.expand
        ? data.trials.filter((trial, i, all) => {
            const previous = all[i - 1],
              next = all[i + 1];
            return [previous, next].some(
              adjacent => !adjacent || adjacent.relation !== trial.relation || adjacent.clipped !== trial.clipped,
            );
          })
        : data.trials;
    return {
      ...data,
      trialCount: data.trials.length,
      trials,
      theme,
      ...(expect === undefined ? {} : { stale: data.fingerprint !== expect }),
      firstNonOverlappingTrial: clear ? { dx: clear.dx, dy: clear.dy } : null,
    };
  } catch (error) {
    throw asCliError(error, 'RENDER_FAILED');
  }
}
