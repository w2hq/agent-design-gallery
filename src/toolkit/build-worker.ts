import type { Browser } from 'playwright';
import type { PartialMessage } from 'esbuild';
import type { ProjectConfig } from './config.ts';
import type { GitRevision } from './arch-git.ts';
import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { captureFrameOrigins } from './runtime.ts';
import { releaseVendorLeases } from './kit/vendor.ts';
import { buildSource, type AuthoredFrame, type BuildConfig, type BuiltSource } from './build.ts';
import { entryTokenReachability } from './token-reachability.ts';
import { createEligibilityChecker } from './impact-eligibility.ts';
import { frameDocument } from './frame-document.ts';
import { sourceFacts } from './source-facts.ts';
import { createArchBrowser } from './arch-browser.ts';

type WorkerConfig = BuildConfig &
  Partial<Pick<ProjectConfig, 'arch' | 'check'>> & {
    overlay?: GitRevision;
    allowLegacy?: boolean;
    frameOrigins?: boolean;
    proofInputs?: boolean;
    environmentRoot?: string;
  };
export type WorkerRequest = { id: number; config: WorkerConfig; name: string; type?: undefined };
type Frame = AuthoredFrame & { declaration?: { source: string; line: number; column: number } };
interface BuildDiagnostic extends Omit<PartialMessage, 'detail'> {
  detail?: { errors?: BuildDiagnostic[] };
}
type BuildError = Error & {
  code?: string;
  context?: Record<string, unknown>;
  errors?: BuildDiagnostic[];
  cause?: { errors?: BuildDiagnostic[] };
};
type ProofInput = {
  frame: string;
  reasons: ReturnType<ReturnType<ReturnType<typeof createEligibilityChecker>['withCss']>>;
  themes: ({ theme: string } & ReturnType<ReturnType<ReturnType<typeof entryTokenReachability>>>)[];
};
type WorkerError = {
  message: string;
  stack?: string;
  code?: string;
  context?: Record<string, unknown>;
  location?: PartialMessage['location'];
};
export type WorkerBuild = Omit<BuiltSource, 'frames' | 'parts' | 'esm' | 'cssAfterTokens'> & {
  frames: Frame[];
  parts: string[];
  cssAfterTokens?: string;
  dependencyHashes: Record<string, string>;
  inputHash?: string;
  proofInputs?: ProofInput[];
  facts?: ReturnType<typeof sourceFacts<Frame>>;
  proofHash?: string;
};
export type WorkerResponse = {
  id: number;
  heapBytes: number;
  esm?: boolean;
  result?: WorkerBuild;
  error?: WorkerError;
};

const port = parentPort!;
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const archBrowser = createArchBrowser();
let shuttingDown = false;

port.on('message', async (message: WorkerRequest | { type: 'shutdown' }) => {
  if (message.type === 'shutdown') {
    shuttingDown = true;
    try {
      await Promise.all([archBrowser.close(), releaseVendorLeases()]);
    } finally {
      port.postMessage({ type: 'closed' });
      port.close();
    }
    return;
  }
  if (shuttingDown) return;
  const { id, config, name } = message;
  try {
    const origins = config.frameOrigins && captureFrameOrigins();
    const snapshot = new Map<string, Buffer | null | undefined>();
    const build = async (browser?: Browser): Promise<BuiltSource> =>
      config.overlay && name.endsWith('.mmd')
        ? (await import('./arch-overlay.ts')).buildOverlay(config, path.join(config.root, name), {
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
    const frames = JSON.parse(
      JSON.stringify(built.frames.map(({ document: _document, ...frame }) => frame)),
    ) as Frame[];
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
    const designRelative = (file: string) => {
      const base =
        file === physicalRoot || file.startsWith(physicalRoot + path.sep) || file.startsWith(designRoot + path.sep)
          ? designRoot
          : config.design;
      return path.relative(base, file).split(path.sep).join('/');
    };
    const dependencies = [...new Set(built.dependencies.map(designRelative))].sort(lexical);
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
    let proofInputs: ProofInput[] | undefined, facts: WorkerBuild['facts'], proofHash: string | undefined;
    if (config.proofInputs) {
      const eligible = createEligibilityChecker().withCss(built.css.replace(/<\/style/gi, '<\\/style'));
      const scan = entryTokenReachability(
        (built.cssBeforeTokens! + built.cssAfterTokens).replace(/<\/style/gi, '<\\/style'),
        built.tokenCss!,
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
      port.postMessage({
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
      } satisfies WorkerResponse);
  } catch (error) {
    const failure = error as BuildError;
    const diagnostics = failure.errors ?? failure.cause?.errors ?? [];
    // Why: esbuild wraps onLoad transform errors under error.errors[].detail.errors rather than top-level location.
    const location =
      diagnostics.find(item => item.location)?.location ??
      diagnostics.find(item => item.detail?.errors?.[0]?.location)?.detail!.errors![0].location;
    if (!shuttingDown)
      port.postMessage({
        id,
        error: {
          message: failure.message,
          stack: failure.stack,
          code: failure.code,
          context: failure.context,
          location,
        },
        heapBytes: process.memoryUsage().heapUsed,
      } satisfies WorkerResponse);
  }
});
