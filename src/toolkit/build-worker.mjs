import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { captureFrameOrigins } from './runtime.mjs';
import { releaseVendorLeases } from './kit/vendor.mjs';
import { buildSource } from './build.mjs';
import { entryTokenReachability } from './token-reachability.mjs';
import { createEligibilityChecker } from './impact-eligibility.mjs';
import { frameDocument } from './frame-document.mjs';
import { sourceFacts } from './source-facts.mjs';
import { createArchBrowser } from './arch-browser.mjs';

const archBrowser = createArchBrowser();
let shuttingDown = false;

parentPort.on('message', async ({ id, config, name, type }) => {
  if (type === 'shutdown') {
    shuttingDown = true;
    try {
      await Promise.all([archBrowser.close(), releaseVendorLeases()]);
    } finally {
      parentPort.postMessage({ type: 'closed' });
      parentPort.close();
    }
    return;
  }
  if (shuttingDown) return;
  try {
    const origins = config.frameOrigins && captureFrameOrigins();
    const snapshot = new Map();
    const build = async browser =>
      config.overlay && name.endsWith('.mmd')
        ? (await import('./arch-overlay.mjs')).buildOverlay(config, path.join(config.root, name), {
            base: config.overlay,
            browser,
            snapshot,
          })
        : buildSource(config, path.join(name.endsWith('.mmd') ? config.root : config.design, name), {
            write: false,
            snapshot,
            browser,
            allowLegacy: config.allowLegacy ?? true,
          });
    const built = await (name.endsWith('.mmd') ? archBrowser.run(build) : build());
    const frames = JSON.parse(JSON.stringify(built.frames.map(({ document: _document, ...frame }) => frame)));
    if (origins)
      built.frames.forEach((frame, i) => {
        const origin = origins.get(frame);
        if (origin)
          frames[i].declaration = {
            source: path.relative(config.root, path.resolve(origin.fileName)),
            line: origin.lineNumber,
            column: origin.columnNumber,
          };
      });
    const physicalRoot = realpathSync(config.root);
    const designRoot = realpathSync(config.design);
    const designRelative = file => {
      const base =
        file === physicalRoot || file.startsWith(physicalRoot + path.sep) || file.startsWith(designRoot + path.sep)
          ? designRoot
          : config.design;
      return path.relative(base, file).split(path.sep).join('/');
    };
    const dependencies = [...new Set(built.dependencies.map(designRelative))].sort();
    const dependencyHashes = Object.fromEntries(
      dependencies.map(name => {
        const designFile = path.resolve(designRoot, name),
          rawFile = path.resolve(config.design, name);
        const bytes = snapshot.has(designFile) ? snapshot.get(designFile) : snapshot.get(rawFile);
        if (bytes === undefined) throw Error(`Missing snapshot bytes for dependency ${name}`);
        return [
          name,
          createHash('sha256')
            .update(bytes === null ? 'missing\0' : 'present\0')
            .update(bytes ?? '')
            .digest('hex'),
        ];
      }),
    );
    let proofInputs, facts, proofHash;
    if (config.proofInputs) {
      const eligible = createEligibilityChecker().withCss(built.css.replace(/<\/style/gi, '<\\/style'));
      const scan = entryTokenReachability(
        (built.cssBeforeTokens + built.cssAfterTokens).replace(/<\/style/gi, '<\\/style'),
        built.tokenCss,
      );
      proofInputs = frames.map(frame => {
        const reach = scan(frameDocument(frame, 'light', ''));
        return {
          frame: frame.name,
          reasons: eligible(frame.html),
          themes: ['light', 'dark'].map(theme => ({ theme, ...reach(theme) })),
        };
      });
      proofHash = createHash('sha256')
        .update(JSON.stringify([built.css, built.cssBeforeTokens, built.tokenCss, built.cssAfterTokens, frames]))
        .digest('hex');
      const source = path.relative(config.root, path.join(config.design, name)).split(path.sep).join('/');
      facts = sourceFacts(config, source, { ...built, frames, dependencies });
    }
    if (!shuttingDown)
      parentPort.postMessage({
        id,
        result: {
          ...(built.observationDynamic ? { observationDynamic: true } : {}),
          frames,
          ...(proofInputs ? { proofInputs, facts, proofHash, impactDynamic: built.impactDynamic } : {}),
          parts: built.parts ?? [],
          css: built.css,
          ...(built.tokenCss !== undefined
            ? {
                tokenCss: built.tokenCss,
                cssWithoutTokens: built.cssWithoutTokens,
                cssBeforeTokens: built.cssBeforeTokens,
                cssAfterTokens: built.cssAfterTokens,
              }
            : {}),
          ...(config.overlay ? { baseBlob: built.baseBlob } : {}),
          imports: built.imports,
          dependencies,
          dependencyHashes,
        },
        esm: built.esm,
        heapBytes: process.memoryUsage().heapUsed,
      });
  } catch (error) {
    const diagnostics = error.errors ?? error.cause?.errors ?? [];
    // Why: esbuild wraps onLoad transform errors under error.errors[].detail.errors rather than top-level location.
    const location =
      diagnostics.find(item => item.location)?.location ??
      diagnostics.find(item => item.detail?.errors?.[0]?.location)?.detail.errors[0].location;
    if (!shuttingDown)
      parentPort.postMessage({
        id,
        error: { message: error.message, stack: error.stack, code: error.code, context: error.context, location },
        heapBytes: process.memoryUsage().heapUsed,
      });
  }
});
