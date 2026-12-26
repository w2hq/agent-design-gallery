import { spawnSync } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { CliError } from './cli-output.ts';
import { galleryConfig } from './hub/gallery-config.ts';
import { defaultStateDirectory } from './state-directory.ts';
import { galleryExport, galleryList, galleryProject } from './toolkit/gallery-review.ts';

type Options = {
  project?: string;
  port?: string;
  'state-dir'?: string;
  confirm?: boolean;
  stdin?: boolean;
  thumbnails?: boolean;
};

function usage(reason: string): never {
  throw new CliError('USAGE_INVALID', reason + ' Run adg gallery --help.');
}

async function submission(review: string) {
  if (process.stdin.isTTY) usage('Pipe a JSON object on stdin.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 16 * 1024) usage('Submission JSON exceeds 16 KiB.');
    chunks.push(chunk);
  }
  let input;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    usage('Expected valid UTF-8 JSON on stdin.');
  }
  if (
    !input ||
    typeof input.version !== 'string' ||
    !input.version.trim() ||
    !Object.entries(input).every(
      ([name, value]) =>
        (name === 'assignee' && value === null) ||
        (['version', 'title', 'focus', 'assignee'].includes(name) && typeof value === 'string'),
    )
  )
    usage('Supply version and optionally title, focus and assignee. The review comes from the command argument.');
  return JSON.stringify({ ...input, review });
}

function aal(cwd: string, state: string | undefined, args: string[], input?: string) {
  const command = args.slice(0, 2).join(' ');
  const result = spawnSync('aal', [...args, ...(state ? ['--state-dir', state] : []), '--json'], {
    cwd,
    input,
    encoding: 'utf8',
    timeout: 90_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, ADG_GALLERY_SUBMIT: '1' },
  });
  if (result.error && 'code' in result.error && result.error.code === 'ENOENT')
    throw new CliError('AAL_FAILED', 'Cannot run aal. Install AAL with gallery support and check PATH.');
  let reply;
  try {
    reply = JSON.parse(result.stdout);
    if (reply?.schemaVersion !== 1 || reply.command !== command || typeof reply.ok !== 'boolean') throw new Error();
  } catch {
    throw new CliError(
      'AAL_FAILED',
      'Invalid response from aal ' + command + '. Check aal gallery list before retrying a submission.',
    );
  }
  if (result.status !== 0 || !reply.ok || !reply.data) {
    const code = reply.error?.code;
    const aalCode = typeof code === 'string' && /^[A-Z][A-Z_0-9]{0,63}$/.test(code) ? code : undefined;
    const message = typeof reply.error?.message === 'string' ? ' ' + reply.error.message : '';
    const { id, revision } = reply.data ?? {};
    const card =
      aalCode === 'CONFLICT' && typeof id === 'string' && /^[\w-]{1,80}$/.test(id) && Number.isSafeInteger(revision)
        ? { id, revision }
        : undefined;
    throw new CliError('AAL_FAILED', 'AAL ' + command + ' failed.' + message, {
      data: aalCode && { aalCode, ...card },
      context: { galleryCard: card?.id },
    });
  }
  return reply;
}

async function submit(cwd: string, project: string, sha256: string, state?: string) {
  const input = await submission(sha256);
  const { data } = aal(cwd, state, ['project', 'list']);
  const repo = Array.isArray(data) && data.find(row => row?.slug === project)?.repo_path;
  if (
    typeof repo !== 'string' ||
    !repo ||
    (await realpath(path.resolve(cwd, repo.replace(/^~(?=$|\/)/, homedir()))).catch(() => undefined)) !== cwd
  )
    throw new CliError(
      'GALLERY_PROJECT_INVALID',
      'Run in the repository bound to this AAL project. Check aal project list --json.',
    );
  const reply = aal(cwd, state, ['gallery', 'submit', '--project', project, '--stdin', '--confirm'], input);
  if (reply.data.review !== sha256 || reply.data.project !== project || typeof reply.data.id !== 'string')
    throw new CliError('AAL_FAILED', 'AAL returned an unexpected card. Check aal gallery list before retrying.');
  return { data: reply.data, warnings: reply.warnings };
}

export async function gallery(cwd: string, [action, sha256, ...extra]: string[], options: Options) {
  const { port, project, confirm, stdin, 'state-dir': state } = options;
  if (extra.length || (state !== undefined && !state.trim())) usage('Unexpected arguments or empty --state-dir.');
  if (action !== 'submit' && (project !== undefined || stdin)) usage('Only submit takes --project and --stdin.');
  if (action !== 'list' && options.thumbnails) usage('Only list takes --thumbnails.');
  if (action !== 'connect' && port !== undefined) usage('Only connect takes --port.');
  if (['submit', 'connect', 'disconnect'].includes(action) !== !!confirm)
    usage('Use --confirm for submit, connect and disconnect only.');
  if (action === 'connect' || action === 'disconnect' || action === 'status') {
    if (sha256 !== undefined) usage('Unexpected review argument.');
    return { data: await galleryConfig(path.resolve(cwd, state ?? defaultStateDirectory), action, port) };
  }
  if (action !== 'submit' && state !== undefined) usage('List and export use the current project only.');
  if (action === 'list' && sha256 === undefined)
    return { data: await galleryList(await galleryProject(cwd), !!options.thumbnails) };
  if (!['export', 'submit'].includes(action) || !sha256) usage('Choose a gallery action and its arguments.');
  if (action === 'submit') {
    if (!stdin || !project || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(project))
      usage('Supply --project=<slug> --stdin --confirm to submit.');
    if (process.env.ADG_GALLERY_SUBMIT) throw new CliError('AAL_FAILED', 'Recursive gallery submission refused.');
  }
  const { root, output } = await galleryProject(cwd);
  const data = await galleryExport(output, sha256);
  if (action === 'export') return { data };
  return submit(root, project!, sha256, state);
}
