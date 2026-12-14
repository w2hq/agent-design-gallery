import { execFile } from 'node:child_process';
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { CliError, type ArgumentValues } from '../cli-output.ts';

const execute = promisify(execFile);
const formats = ['png', 'glb', 'svg'] as const;
const views = ['quad', 'front', 'back', 'right', 'left', 'top', 'iso'];

function outputs(directory: string, name: string) {
  const file = (ext: string) => path.join(directory, name + '.' + ext);
  return { png: file('png'), glb: file('glb'), svg: file('svg') };
}

async function evaluate(bin: string, source: string, view: string, size: number, files: ReturnType<typeof outputs>) {
  const missing = `Cannot run ${bin}. Install sculta-3d or pass --bin=<path to sculta>.`;
  if (path.isAbsolute(bin) && !statSync(bin, { throwIfNoEntry: false })?.isFile())
    throw new CliError('SCULTA_UNAVAILABLE', missing);
  const args = [
    'eval',
    '--scene',
    '--strict',
    '--critique',
    '--json',
    '--view',
    view,
    '--size',
    String(size),
    '--out',
    files.glb,
    '--render',
    files.png,
    '--draw',
    files.svg,
    source,
  ];
  const script = bin.endsWith('.mjs');
  const task = execute(script ? process.execPath : bin, script ? [bin, ...args] : args, {
    cwd: path.dirname(source),
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
    windowsHide: true,
  });
  task.child.stdin?.end();
  const { stdout, stderr } = await task.catch(cause => {
    if (cause.killed) throw new CliError('SCULTA_FAILED', 'Sculta exceeded the two-minute export deadline.', { cause });
    if (['ENOENT', 'EACCES', 'ENOEXEC'].includes(cause.code))
      throw new CliError('SCULTA_UNAVAILABLE', missing, { cause });
    const detail = [cause.stderr, cause.stdout].filter(Boolean).join('\n').trim() || cause.message;
    throw new CliError('SCULTA_FAILED', `Sculta failed: ${detail}`, { cause });
  });
  let observation;
  try {
    observation = JSON.parse(stdout);
  } catch (cause) {
    throw new CliError('SCULTA_FAILED', 'Expected JSON from sculta eval --json.', { cause });
  }
  if (!observation?.ok || typeof observation.text !== 'string')
    throw new CliError('SCULTA_FAILED', observation?.error || 'Missing Sculta observation.');
  const messages = [observation.text];
  // The native CLI serializes findings but omits the WASM CLI's lint.critique string.
  for (const { severity, code, part, message } of observation.lint?.findings ?? [])
    messages.push(`lint[${String(severity).toUpperCase()}|${code}]: ${part}: ${message}`);
  const diagnostics = [...messages, stderr.trim()].filter(Boolean).join('\n');
  return { observation, diagnostics };
}

export async function sculta(args: string[], values: ArgumentValues, cwd = process.cwd()) {
  const { view = 'quad', size = '512', bin, 'out-dir': out } = values;
  if (args.length !== 1 || path.extname(args[0]) !== '.sculta' || typeof out !== 'string' || !out.trim())
    throw new CliError('USAGE_INVALID', 'Specify one .sculta file and --out-dir=<directory>.');
  if (typeof view !== 'string' || !views.includes(view))
    throw new CliError('USAGE_INVALID', `Use --view=${views.join('|')}.`);
  if (typeof size !== 'string' || !/^\d+$/.test(size) || Number(size) < 128 || Number(size) > 2048)
    throw new CliError('USAGE_INVALID', 'Use an integer --size from 128 to 2048.');
  if (bin !== undefined && (typeof bin !== 'string' || !bin.trim()))
    throw new CliError('USAGE_INVALID', 'Use --bin=<path to sculta>.');
  const source = path.resolve(cwd, args[0]),
    directory = path.resolve(cwd, out);
  // Native Sculta treats a comma in --out as a second output destination.
  if (directory.includes(',')) throw new CliError('USAGE_INVALID', 'Choose an output directory without commas.');
  if (!statSync(source, { throwIfNoEntry: false })?.isFile())
    throw new CliError('IO_FAILED', `Expected a Sculta source file at ${source}.`);
  const target = outputs(directory, path.parse(source).name);
  for (const file of Object.values(target)) {
    const old = lstatSync(file, { throwIfNoEntry: false });
    if (!old) continue;
    if (!old.isFile()) throw new CliError('IO_FAILED', `Expected a regular file at ${file}.`);
    if (values.force !== true)
      throw new CliError(
        'IO_FAILED',
        `${file} already exists. Choose another --out-dir or use --force to replace the exports.`,
      );
  }
  mkdirSync(directory, { recursive: true });
  const stage = mkdtempSync(path.join(directory, '.adg-sculta-'));
  const files = outputs(stage, 'model'),
    previous = outputs(stage, 'previous');
  let keep = false;
  try {
    const result = await evaluate(bin ? path.resolve(cwd, bin) : 'sculta', source, view, Number(size), files);
    for (const key of formats) {
      const file = lstatSync(files[key], { throwIfNoEntry: false });
      if (!file?.isFile() || !file.size) throw new CliError('SCULTA_FAILED', `Missing Sculta ${key} output.`);
    }
    const undo: (() => void)[] = [];
    try {
      for (const key of formats) {
        if (values.force === true && lstatSync(target[key], { throwIfNoEntry: false })?.isFile()) {
          renameSync(target[key], previous[key]);
          undo.push(() => renameSync(previous[key], target[key]));
        }
        copyFileSync(files[key], target[key], constants.COPYFILE_EXCL);
        undo.push(() => rmSync(target[key]));
      }
    } catch (error) {
      try {
        for (const restore of undo.reverse()) restore();
      } catch (cause) {
        keep = true;
        throw new CliError('IO_FAILED', `Could not restore all outputs. Recover originals from ${stage}.`, { cause });
      }
      throw error;
    }
    return { source, view, size: Number(size), ...target, ...result };
  } finally {
    if (!keep) rmSync(stage, { recursive: true, force: true });
  }
}
