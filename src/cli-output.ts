import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';

export const errorCatalog = {
  USAGE_INVALID: [2, 'help', 'Read command arguments.'],
  CONFIG_INVALID: [2, 'check', 'Recheck after fixing configuration.'],
  TOKENS_INVALID: [2, 'check', 'Recheck after repairing tokens.css.'],
  OWNER_MAP_INVALID: [2, 'check', 'Recheck after repairing implementation.json.'],
  OWNER_COLOR_INVALID: [2, 'owner-help', 'Supply an absolute supported CSS color or query a token name.'],
  OWNER_INPUT_NOT_FOUND: [2, 'owner-help', 'Choose an existing in-project file or directory.'],
  OWNER_UNSETTLED: [2, 'owner', 'Stabilize the named frame and resources before repeating the query.'],
  INSPECT_IDENTITY_CONFLICT: [2, 'owner', 'Give repeated instances unique keys or anchors, then repeat the query.'],
  INSPECT_FRAME_AMBIGUOUS: [2, 'inspect', 'Select one of the reported source/frame candidates.'],
  INSPECT_ELEMENT_NOT_FOUND: [
    2,
    'inspect-full',
    'Read the current full frame and choose an observed element identity.',
  ],
  INSPECT_PART_NOT_FOUND: [2, 'inspect-full', 'Read the current frame and choose an observed defining part.'],
  INSPECT_SOURCE_UNSUPPORTED: [2, 'inspect-help', 'Choose a discovered TSX design source.'],
  INSPECT_UNSETTLED: [2, 'inspect', 'Stabilize the named frame and resources before retrying.'],
  INSPECT_INPUT_CHANGED: [2, 'inspect', 'Finish concurrent input edits before retrying.'],
  OWNER_INDEX_CHANGED: [2, 'owner', 'Finish concurrent input edits before repeating the query.'],
  IMPACT_INPUT_NOT_FOUND: [2, 'impact-help', 'Choose an existing design input, registered part or declared token.'],
  IMPACT_INPUT_CHANGED: [2, 'impact', 'Finish concurrent input edits before repeating the query.'],
  MIGRATION_REQUIRED: [2, 'migrate', 'Migrate the legacy project.'],
  MIGRATION_CONFLICT: [2, 'migration', 'Inspect migration inputs before resolving the conflict.'],
  VERSION_UNSATISFIED: [2, 'install', 'Install a version satisfying project requires.'],
  DIRECTORY_NOT_FOUND: [2, 'help', 'Choose an existing directory.'],
  PROJECT_NOT_FOUND: [2, 'migrate-help', 'Select the project root.'],
  SOURCE_NOT_FOUND: [2, 'check-help', 'Choose a discovered source inside the project.'],
  FRAME_NOT_FOUND: [2, 'render-help', 'Choose a declared frame in the selected sources.'],
  ROOT_NOT_REGISTERED: [2, 'roots', 'Read registered roots.'],
  LEGACY_SOURCE: [2, 'check', 'Recheck after converting the SVG source to TSX.'],
  SOURCE_BUILD_FAILED: [2, 'check', 'Read source diagnostics after repairing the source.'],
  SOURCE_HYGIENE_UNAVAILABLE: [2, 'check', 'Restore the configured source scanner and rerun the check.'],
  GIT_UNAVAILABLE: [2, 'git-version', 'Verify Git after installing it.'],
  GIT_BASE_INVALID: [2, 'git', 'Inspect the project repository and base revision.'],
  DIFF_BASE_DEPENDENCIES_UNAVAILABLE: [
    2,
    'diff',
    'Restore the reported historical import or its installed dependency before retrying.',
  ],
  DIFF_FAILED: [
    1,
    'diff',
    'Review the reported artifacts, then repeat the comparison after resolving the differences.',
  ],
  DIFF_REFERENCE_INVALID: [2, 'diff', 'Repair the Frame parent reference or selector, then repeat the comparison.'],
  DIFF_UNSETTLED: [2, 'diff', 'Stabilize the reported part or parent target, then repeat the comparison.'],
  DIFF_SNAPSHOT_UNSUPPORTED: [
    2,
    'diff',
    'Supply a static presentation with attributable paint, then repeat the comparison.',
  ],
  CHECK_FAILED: [1, 'check', 'Recheck after fixing findings.'],
  COMPARE_FAILED: [1, 'compare', 'Compare again after reviewing the reports.'],
  PLAYWRIGHT_UNAVAILABLE: [2, 'install', 'Restore the packaged browser dependency.'],
  CHROMIUM_UNAVAILABLE: [2, 'chromium', "Install Chromium matching ADG's Playwright."],
  BROWSER_FAILED: [2, 'chromium', 'Repair Chromium before retrying.'],
  RENDER_FAILED: [2, 'check', 'Inspect frame execution diagnostics.'],
  COMPARE_TARGET_NOT_FOUND: [2, 'compare', 'Retry after repairing the fixture target.'],
  COMPARE_ADAPTER_FAILED: [2, 'compare', 'Retry after repairing the adapter callback.'],
  COMPARE_UNSETTLED: [2, 'compare', 'Retry after stabilizing fixture readiness.'],
  STATE_INVALID: [2, 'help', 'Inspect the reported state file before retrying.'],
  COMMENT_NOT_FOUND: [2, 'comments', 'List open threads to choose an existing comment.'],
  COMMENT_FORBIDDEN: [2, 'comments', 'Read the comment thread to check who authored the message.'],
  HUB_KEY_INVALID: [2, 'rotate', 'Replace the invalid key; existing access will expire.'],
  SERVICE_UNSUPPORTED: [2, 'serve-help', 'Use a foreground hub on this platform.'],
  SERVICE_FAILED: [2, 'logs', 'Inspect service diagnostics before retrying.'],
  WATCH_FAILED: [2, 'check', 'Inspect project inputs before reopening the viewer.'],
  SHUTDOWN_FAILED: [2, 'help', 'Inspect the reported resource before retrying.'],
  PORT_IN_USE: [2, 'help', 'Choose an unused port.'],
  NETWORK_FAILED: [2, 'compare', 'Retry after restoring fixture connectivity.'],
  AUTH_REQUIRED: [2, 'compare', 'Retry after providing fixture access.'],
  IO_FAILED: [2, 'help', 'Repair access to the reported path before retrying.'],
  MOTION_EDGE_NOT_FOUND: [2, 'motion-check', 'List motion edges with adg check --transitions --read-only --json.'],
  MOTION_COVERAGE_FAILED: [1, 'motion-coverage', 'Repeat the motion adoption audit after addressing findings.'],
  SCULTA_UNAVAILABLE: [2, 'help', 'Install the optional Sculta CLI or pass its executable with --bin.'],
  SCULTA_FAILED: [2, 'help', 'Check the Sculta script and engine diagnostics before retrying.'],
  GALLERY_PROJECT_INVALID: [2, 'help', 'Use the configured ADG project root and check its AAL binding.'],
  GALLERY_REVIEW_INVALID: [2, 'gallery-list', 'Select a saved review in this project.'],
  GALLERY_MEDIA_MISSING: [
    2,
    'gallery-capture',
    'Capture the missing sides and check the new review before submitting.',
  ],
  GALLERY_CONFIG_INVALID: [2, 'help', 'Check the gallery forwarding settings.'],
  AAL_FAILED: [2, 'aal-help', 'Check AAL availability and its submission contract.'],
  INTERNAL_ERROR: [2, 'version', 'Record the runtime version with the diagnostic.'],
};

export type ErrorCode = keyof typeof errorCatalog;
export type ArgumentValues = Record<string, string | string[] | boolean | undefined>;

export interface ErrorContext {
  command?: string;
  project?: string;
  stateDirectory?: string;
  values?: ArgumentValues;
  positionals?: string[];
  inspectCatalog?: boolean;
  inspectSources?: string[];
  gitCause?: string;
  failureCode?: ErrorCode;
  [field: string]: unknown;
}

interface ErrorOptions<T> {
  data?: T | null;
  cause?: unknown;
  context?: ErrorContext;
  warnings?: unknown[];
  humanReported?: boolean;
}

export class CliError<T = unknown> extends Error {
  declare code: ErrorCode;
  declare data: T | null;
  declare context: ErrorContext;
  declare warnings: unknown[];
  declare humanReported: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    { data = null, cause, context = {}, warnings = [], humanReported = false }: ErrorOptions<T> = {},
  ) {
    super(message, { cause });
    this.name = 'CliError';
    this.code = code;
    this.data = data;
    this.context = context;
    this.warnings = warnings;
    this.humanReported = humanReported;
  }
}

const canonicalCommands = new Set([
  'scene',
  'scene list',
  'scene check',
  'scene render',
  'comments migrate',
  'comments',
  'open',
  'link',
  'serve',
  'root',
  'service',
  'skill',
  'migrate',
  'init',
  'types',
  'check',
  'render',
  'compare',
  'diff',
  'review',
  'gallery',
  'gallery list',
  'gallery export',
  'gallery submit',
  'gallery status',
  'gallery connect',
  'gallery disconnect',
  'owner',
  'impact',
  'inspect',
  'measure',
  'sculta',
  'motion',
  'comments list',
  'comments read',
  'comments reply',
  'comments resolve',
  'root add',
  'root remove',
  'root list',
  'root scan',
  'service install',
  'service uninstall',
  'service status',
  'service logs',
  'service migrate',
  'skill list',
  'skill path',
  'skill install',
  'help',
  'version',
  'adg',
]);
const playwrightVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies
  .playwright;

export function sanitize(text: string) {
  return stripVTControlCharacters(text)
    .replace(/\b(?:adg|sdg|aal|agt)_[a-f0-9]{64}\b/gi, '[REDACTED]')
    .replace(/(\bBearer\s+)[^\s"'<>]+/gi, '$1[REDACTED]')
    .replace(/(\b(?:X-(?:ADG|SDG)-Key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}<>]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1[REDACTED]@')
    .replace(/([?&](?:key|token|access_token|api_key|authorization)=)[^&#\s"'<>]*/gi, '$1[REDACTED]');
}

function helpArgv(command = 'adg') {
  return [
    'adg',
    ...(canonicalCommands.has(command) && !['adg', 'help', 'version'].includes(command) ? command.split(' ') : []),
    '--help',
    '--json',
  ];
}

export function nextActions(code: ErrorCode, context: ErrorContext = {}): { argv: string[]; reason: string }[] {
  const [, recovery, defaultReason] = errorCatalog[code];
  let reason = defaultReason;
  if (context.inspectCatalog)
    return nextActions('INSPECT_UNSETTLED', {
      ...context,
      inspectCatalog: false,
      command: 'inspect',
      values: context.values?.['state-dir'] ? { 'state-dir': context.values['state-dir'] } : {},
    });
  if (code === 'INSPECT_FRAME_AMBIGUOUS' && context.inspectSources?.length) {
    return context.inspectSources.map(
      source => nextActions('INSPECT_UNSETTLED', { ...context, inspectSources: undefined, positionals: [source] })[0],
    );
  }
  const state = context.stateDirectory ? ['--state-dir', context.stateDirectory] : [];
  let argv;
  switch (recovery) {
    case 'gallery-list':
      argv = ['adg', 'gallery', 'list', '--json'];
      break;
    case 'gallery-capture':
      argv = helpArgv('review');
      break;
    case 'aal-help':
      if (typeof context.galleryCard === 'string' && typeof context.values?.project === 'string') {
        argv = ['aal', 'gallery', 'show', context.galleryCard, '--project', context.values.project, ...state, '--json'];
        reason = 'Read the existing card before deciding whether to restore or resubmit.';
      } else argv = ['aal', 'gallery', 'submit', '--help', '--json'];
      break;
    case 'motion-coverage':
      argv = ['adg', 'motion', '--coverage', '--json'];
      break;
    case 'motion-check':
      argv = ['adg', 'check', '--transitions', '--read-only', '--json'];
      break;
    case 'check':
      argv = [
        'adg',
        'check',
        context.values?.['source-only'] ? '--source-only' : '--read-only',
        '--json',
        ...(context.positionals?.length && context.command === 'check' ? ['--', ...context.positionals] : []),
      ];
      break;
    case 'install':
      argv = ['npm', 'install', '-g', '@whzxc/agent-design-gallery'];
      break;
    case 'migrate':
      argv = context.project ? ['adg', 'migrate', context.project, '--json'] : helpArgv('migrate');
      break;
    case 'migration':
      argv =
        context.command === 'service migrate' ? ['adg', 'service', 'status', ...state, '--json'] : helpArgv('migrate');
      break;
    case 'migrate-help':
      argv = helpArgv('migrate');
      break;
    case 'check-help':
      argv = helpArgv('check');
      break;
    case 'render-help':
      argv = helpArgv('render');
      break;
    case 'inspect-help':
      argv = helpArgv('inspect');
      break;
    case 'inspect':
    case 'inspect-full': {
      if (context.inspectCatalog) {
        argv = ['adg', 'inspect', '--json', ...(context.positionals?.length ? ['--', ...context.positionals] : [])];
        break;
      }
      if (context.command !== 'inspect') {
        argv = helpArgv('inspect');
        break;
      }
      const values = context.values ?? {};
      argv = ['adg', 'inspect'];
      for (const key of ['frame', 'theme', 'part', 'element', 'text', 'depth', 'fields', 'wrappers'])
        if (
          typeof values[key] === 'string' &&
          !(recovery === 'inspect-full' && ['part', 'element', 'text', 'depth'].includes(key))
        )
          argv.push(`--${key}=${values[key]}`);
      if (values.contains && recovery !== 'inspect-full') argv.push('--contains');
      if (values['state-dir']) argv.push(`--state-dir=${String(values['state-dir'])}`);
      argv.push('--json');
      if (context.positionals?.length) argv.push('--', ...context.positionals);
      break;
    }
    case 'owner-help':
      argv = helpArgv('owner');
      break;
    case 'impact-help':
      argv = helpArgv('impact');
      break;
    case 'impact': {
      if (
        context.command &&
        ['render', 'check', 'diff', 'compare'].includes(context.command) &&
        context.values?.impacted &&
        typeof context.values.base === 'string'
      ) {
        argv = ['adg', context.command, '--impacted'];
        for (const key of ['base', 'frame', 'theme', 'scale', 'out-dir', 'state-dir'])
          if (typeof context.values[key] === 'string') argv.push(`--${key}=${context.values[key]}`);
        if (context.values['read-only']) argv.push('--read-only');
        if (context.values['no-screenshots']) argv.push('--no-screenshots');
        if (context.values.explain) argv.push('--explain');
        argv.push('--json');
        if (context.positionals?.length) argv.push('--', ...context.positionals);
        break;
      }
      if (context.command !== 'impact') {
        argv = helpArgv('impact');
        break;
      }
      const values = context.values ?? {};
      argv = ['adg', 'impact'];
      for (const key of ['source', 'part', 'token', 'file', 'line', 'symbol', 'base', 'head', 'theme', 'state-dir']) {
        const input = values[key];
        const inputs = Array.isArray(input) ? input : typeof input === 'string' ? [input] : [];
        for (const value of inputs) argv.push(`--${key}=${value}`);
      }
      if (values.explain) argv.push('--explain');
      argv.push('--json');
      break;
    }
    case 'owner': {
      if (context.command === 'inspect') return nextActions('INSPECT_UNSETTLED', context);
      const values = context.values ?? {};
      if (
        context.command !== 'owner' ||
        !['file', 'text', 'color', 'token'].some(key => {
          const value = values[key];
          return typeof value === 'string' && value.trim();
        })
      ) {
        argv = helpArgv('owner');
        break;
      }
      argv = ['adg', 'owner'];
      for (const key of ['file', 'line', 'symbol', 'text', 'color', 'token', 'locale'])
        if (typeof values[key] === 'string') argv.push(`--${key}=${values[key]}`);
      if (values.contains) argv.push('--contains');
      for (const key of ['theme', 'state-dir'])
        if (typeof values[key] === 'string') argv.push(`--${key}=${values[key]}`);
      argv.push('--json');
      break;
    }
    case 'serve-help':
      argv = helpArgv('serve');
      break;
    case 'roots':
      argv = ['adg', 'root', 'list', ...state, '--json'];
      break;
    case 'comments':
      argv = ['adg', 'comments', ...state, '--json'];
      break;
    case 'rotate':
      argv = ['adg', 'serve', '--rotate-key', ...state, '--json'];
      break;
    case 'status':
      argv = ['adg', 'service', 'status', ...state, '--json'];
      break;
    case 'logs':
      argv = ['adg', 'service', 'logs', ...state, '--json'];
      break;
    case 'version':
      argv = ['adg', '--version', '--json'];
      break;
    case 'git-version':
      argv = ['git', '--version'];
      break;
    case 'git': {
      const operation =
        context.gitCause === 'revision'
          ? ['log', '-5', '--oneline']
          : context.gitCause === 'read'
            ? ['status', '--short']
            : ['rev-parse', '--show-toplevel'];
      argv = context.project ? ['git', '-C', context.project, ...operation] : helpArgv(context.command);
      break;
    }
    case 'chromium':
      argv = ['npx', `playwright@${playwrightVersion}`, 'install', 'chromium'];
      break;
    case 'diff': {
      const values = context.values ?? {};
      if (context.command !== 'diff' || typeof values.base !== 'string' || !values.base.trim()) {
        argv = helpArgv('diff');
        break;
      }
      argv = ['adg', 'diff'];
      for (const key of ['base', 'frame', 'theme', 'scale', 'out-dir']) {
        if (typeof values[key] === 'string') argv.push(`--${key}=${values[key]}`);
      }
      if (values.impacted) argv.push('--impacted');
      argv.push('--json');
      if (context.positionals?.length) argv.push('--', ...context.positionals);
      break;
    }
    case 'compare': {
      const values = context.values ?? {},
        sources = context.positionals ?? [];
      const base = typeof values.base === 'string' ? values.base : '';
      const validImpacted = values.impacted && base.trim();
      if (
        context.command !== 'compare' ||
        (!values.all && !validImpacted && (sources.length !== 1 || typeof values.frame !== 'string' || !values.frame))
      ) {
        argv = helpArgv(context.command);
        break;
      }
      argv = ['adg', 'compare'];
      if (values['out-dir']) argv.push(`--out-dir=${String(values['out-dir'])}`);
      if (values.all) {
        argv.push('--all');
        if (values['no-screenshots']) argv.push('--no-screenshots');
        argv.push('--json');
        if (sources.length) argv.push('--', ...sources);
        break;
      }
      if (validImpacted) {
        argv.push('--impacted', `--base=${base}`);
        for (const key of ['frame', 'state-dir'])
          if (typeof values[key] === 'string') argv.push(`--${key}=${values[key]}`);
        if (values['no-screenshots']) argv.push('--no-screenshots');
        if (values.explain) argv.push('--explain');
        argv.push('--json');
        if (sources.length) argv.push('--', ...sources);
        break;
      }
      for (const key of ['frame', 'fixture', 'region', 'selector', 'origin', 'viewport']) {
        if (typeof values[key] === 'string') argv.push(`--${key}=${values[key]}`);
      }
      if (values.page) argv.push('--page');
      for (const click of Array.isArray(values.click) ? values.click : []) argv.push(`--click=${click}`);
      if (values['no-screenshots']) argv.push('--no-screenshots');
      argv.push('--json', '--', sources[0]);
      break;
    }
    default:
      argv = helpArgv(context.command);
  }
  if (argv.some(value => sanitize(value) !== value))
    return [{ argv: helpArgv(context.command), reason: 'Read command arguments without exposing credentials.' }];
  return [{ argv, reason: String(reason) }];
}

const ioCodes = new Set([
  'EACCES',
  'EPERM',
  'ENOENT',
  'ENOTDIR',
  'EISDIR',
  'ENOSPC',
  'EROFS',
  'EEXIST',
  'EXDEV',
  'EMFILE',
  'ENFILE',
  'EIO',
]);
const networkCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
]);

export function classifyError(cause: unknown, context: ErrorContext = {}) {
  const raw = cause instanceof Error ? cause : null;
  const rawCode = raw && 'code' in raw ? String(raw.code) : '';
  let code: ErrorCode = 'INTERNAL_ERROR';
  if (raw instanceof CliError && Object.hasOwn(errorCatalog, raw.code)) code = raw.code;
  else if (rawCode === 'EADDRINUSE') code = 'PORT_IN_USE';
  else if (context.failureCode && Object.hasOwn(errorCatalog, context.failureCode)) code = context.failureCode;
  else if (ioCodes.has(rawCode)) code = 'IO_FAILED';
  else if (networkCodes.has(rawCode)) code = 'NETWORK_FAILED';
  const message = sanitize(raw?.message ?? (typeof cause === 'string' ? cause : 'Unexpected ADG error.'))
    .replace(/\s+/g, ' ')
    .trim();
  return {
    error: { code, message, next: nextActions(code, { ...context, ...(raw instanceof CliError ? raw.context : {}) }) },
    exitCode: Number(errorCatalog[code][0]),
    data: raw instanceof CliError ? raw.data : null,
    warnings: raw instanceof CliError ? raw.warnings : [],
  };
}

export function asCliError(cause: unknown, fallback: ErrorCode = 'INTERNAL_ERROR') {
  if (cause instanceof CliError) return cause;
  const classified = classifyError(cause);
  return new CliError(
    classified.error.code === 'INTERNAL_ERROR' ? fallback : classified.error.code,
    cause instanceof Error ? cause.message : String(cause),
    { cause },
  );
}

function sanitizedValue(value: unknown): unknown {
  if (typeof value === 'string') return sanitize(value);
  if (Array.isArray(value)) return value.map(sanitizedValue);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizedValue(item)]));
  return value;
}

type OutputSink = (text: string) => void;
type WriteCallback = (error?: Error | null) => void;

const humanOutput = new AsyncLocalStorage<OutputSink>();
export async function withHumanOutput<T>(work: () => T | Promise<T>, stderr: OutputSink): Promise<T> {
  const streams: { write: NodeJS.WriteStream['write'] }[] = [process.stdout, process.stderr];
  const originals = streams.map(stream => stream.write);
  for (const [index, stream] of streams.entries()) {
    function redirect(chunk: string | Uint8Array, encoding?: BufferEncoding | WriteCallback, callback?: WriteCallback) {
      const sink = humanOutput.getStore();
      const done = typeof encoding === 'function' ? encoding : callback;
      if (!sink) {
        if (typeof encoding === 'string') return originals[index].call(stream, chunk, encoding, done);
        return Reflect.apply(originals[index], stream, [chunk, done]) as boolean;
      }
      sink(
        sanitize(
          typeof chunk === 'string'
            ? chunk
            : Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding : 'utf8'),
        ),
      );
      done?.();
      return true;
    }
    stream.write = redirect;
  }
  try {
    return await humanOutput.run(stderr, work);
  } finally {
    for (const [index, stream] of streams.entries()) stream.write = originals[index];
  }
}

export async function withHumanOutputMapping<T>(work: () => T | Promise<T>, transform: (text: string) => string) {
  const sink = humanOutput.getStore() ?? process.stderr.write.bind(process.stderr);
  return withHumanOutput(work, text => sink(transform(text)));
}

interface OutputOptions {
  json?: boolean;
  command: string;
  revealKey?: boolean;
  stdout?: OutputSink;
  stderr?: OutputSink;
}

interface Envelope {
  schemaVersion: 2;
  command: string;
  ok: boolean;
  data: unknown;
  warnings: unknown[];
  error: ReturnType<typeof classifyError>['error'] | null;
}

export function createOutput({
  json,
  command,
  revealKey = false,
  stdout = text => {
    process.stdout.write(text);
  },
  stderr = text => {
    process.stderr.write(text);
  },
}: OutputOptions) {
  const emit = (envelope: Envelope) => {
    const clean = sanitizedValue(envelope) as Envelope;
    const data = envelope.data;
    if (
      json &&
      revealKey &&
      command === 'serve' &&
      envelope.ok &&
      data &&
      typeof data === 'object' &&
      'action' in data &&
      data.action === 'print-key' &&
      'key' in data &&
      typeof data.key === 'string' &&
      /^adg_[a-f0-9]{64}$/.test(data.key) &&
      clean.data &&
      typeof clean.data === 'object'
    ) {
      Object.assign(clean.data, { key: data.key });
    }
    stdout(`${JSON.stringify(clean)}\n`);
  };
  const log = (text: string) => (json ? stderr : stdout)(`${sanitize(text)}\n`);
  return {
    log,
    progress: (text: string) => stderr(`${sanitize(text)}\n`),
    success(data: unknown, warnings: unknown[] = []) {
      emit({ schemaVersion: 2, command, ok: true, data: data ?? null, warnings, error: null });
    },
    failure(cause: unknown, context: ErrorContext = {}) {
      const failure = classifyError(cause, { ...context, command });
      if (json)
        emit({
          schemaVersion: 2,
          command,
          ok: false,
          data: failure.data,
          warnings: failure.warnings,
          error: failure.error,
        });
      else if (!(cause instanceof CliError && cause.humanReported)) stderr(`adg: ${failure.error.message}\n`);
      return failure.exitCode;
    },
  };
}
