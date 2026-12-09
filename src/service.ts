import { moduleURL } from './module-url.ts';
import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { readFile, writeFile, mkdir, rm, realpath, rename, readdir, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { defaultStateDirectory } from './hub/registry.ts';
import { hubPublicOrigin } from './hub/project-link.ts';
import { CliError } from './cli-output.ts';
import { commandFailure } from './toolkit/results.ts';

const SERVICE_LABEL = 'org.agent-design-gallery.hub';
const execute = promisify(execFile);

type RunCommand = (command: string, args: string[]) => Promise<{ stdout: string }>;

interface ServiceOptions {
  platform?: NodeJS.Platform;
  home?: string;
  run?: RunCommand;
  nodePath?: string;
  cliPath?: string;
  uid?: number;
  output?: (message: string) => void;
}

interface ServiceValues {
  'state-dir'?: string;
  'public-origin'?: string;
  port?: string | number;
  json?: boolean;
}

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function launchErrorMessage(error: unknown) {
  if (
    error &&
    typeof error === 'object' &&
    'stderr' in error &&
    typeof error.stderr === 'string' &&
    error.stderr.trim()
  )
    return error.stderr.trim();
  return errorMessage(error);
}

// Why: Homebrew prunes old Cellar versions on upgrade; prefer its stable opt symlink.
export function stableNodePath(nodePath = process.execPath) {
  let resolved = nodePath;
  try {
    resolved = realpathSync(nodePath);
  } catch {}
  const match = /^(.+?)\/Cellar\/([^/]+)\/[^/]+(\/bin\/[^/]+)$/.exec(resolved);
  if (match) {
    for (const candidate of [`${match[1]}/opt/${match[2]}${match[3]}`, `${match[1]}${match[3]}`]) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return existsSync(resolved) ? resolved : existsSync(nodePath) ? nodePath : 'node';
}
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const characters = Object.fromEntries(Object.entries(entities).map(([key, value]) => [value, key]));
const xml = (value: string) => String(value).replace(/[&<>"']/g, character => entities[character]);
const unxml = (value: string) => value.replace(/&(amp|lt|gt|quot|apos);/g, entity => characters[entity]);

interface LaunchAgentOptions {
  nodePath: string;
  cliPath: string;
  stateDirectory: string;
  port?: number;
  publicOrigin?: string | null;
}

function renderLaunchAgent({ nodePath, cliPath, stateDirectory, port = 4310, publicOrigin }: LaunchAgentOptions) {
  const args = [nodePath, cliPath, 'serve', '--port', String(port), '--state-dir', stateDirectory];
  const environment = publicOrigin
    ? `\n  <key>EnvironmentVariables</key><dict>\n    <key>ADG_PUBLIC_ORIGIN</key><string>${xml(publicOrigin)}</string>\n  </dict>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key><array>${args.map(arg => `<string>${xml(arg)}</string>`).join('')}</array>${environment}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(path.join(stateDirectory, 'service.stdout.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(path.join(stateDirectory, 'service.stderr.log'))}</string>
</dict></plist>
`;
}

function launchArguments(plist: string | null) {
  const array = plist?.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1] ?? '';
  return [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(match => unxml(match[1]));
}
function launchPublicOrigin(plist: string | null) {
  const environment = plist?.match(/<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/)?.[1];
  const value = environment?.match(/<key>ADG_PUBLIC_ORIGIN<\/key>\s*<string>([\s\S]*?)<\/string>/)?.[1];
  return value === undefined ? undefined : unxml(value);
}
const readOptional = async (file: string) => {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
    return null;
  }
};

async function job(run: RunCommand, args: string[]) {
  try {
    return await run('/bin/launchctl', args);
  } catch (cause) {
    throw new CliError('SERVICE_FAILED', errorMessage(cause), { cause });
  }
}
async function loadedJob(run: RunCommand, target: string) {
  try {
    return (await run('/bin/launchctl', ['print', target])).stdout;
  } catch (cause) {
    if ([3, 113].some(code => code === errorCode(cause))) return null;
    throw new CliError('SERVICE_FAILED', `Cannot inspect ${SERVICE_LABEL}: ${launchErrorMessage(cause)}`, {
      cause,
    });
  }
}
function statusData(status: string | null, installedPlist: string | null, agentFile: string, stateDirectory: string) {
  return {
    label: SERVICE_LABEL,
    installed: installedPlist !== null,
    loaded: status !== null,
    state: status?.match(/^\s*state = (.+)$/m)?.[1] ?? null,
    pid: Number(status?.match(/^\s*pid = (\d+)$/m)?.[1]) || null,
    plist: agentFile,
    stateDirectory,
    publicOrigin: launchPublicOrigin(installedPlist) ?? null,
    logs: {
      stdout: path.join(stateDirectory, 'service.stdout.log'),
      stderr: path.join(stateDirectory, 'service.stderr.log'),
    },
  };
}

async function migrateService(
  values: ServiceValues,
  { home, run, nodePath, cliPath, uid, output }: Required<Omit<ServiceOptions, 'platform' | 'uid'>> & { uid?: number },
) {
  const oldLabel = 'org.svg-design-gallery.hub';
  const agents = path.join(home, 'Library', 'LaunchAgents');
  const oldAgent = path.join(agents, `${oldLabel}.plist`),
    newAgent = path.join(agents, `${SERVICE_LABEL}.plist`);
  const installed = await readOptional(oldAgent),
    args = launchArguments(installed);
  const argument = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const base = process.env.XDG_STATE_HOME || path.join(home, '.local/state');
  const oldState = path.resolve(argument('--state-dir') ?? path.join(base, 'svg-design-gallery'));
  const newState = path.resolve(values['state-dir'] ?? path.join(home, '.agent-design-gallery'));
  const data = {
    complete: false,
    from: { label: oldLabel, stateDirectory: oldState, plist: oldAgent },
    to: { label: SERVICE_LABEL, stateDirectory: newState, plist: newAgent },
    changes: [] as { action: string; path: string; from: string | null }[],
    keyPrefixUpdated: false,
    references: [] as string[],
    service: null as ReturnType<typeof statusData> | null,
  };
  const warnings = [];
  try {
    const exists = async (file: string) =>
      (await lstat(file).catch(error => {
        if (errorCode(error) !== 'ENOENT') throw error;
        return null;
      })) !== null;
    if (await exists(newState))
      throw new CliError(
        'MIGRATION_CONFLICT',
        `Migration target already exists: ${newState}; move it aside before running adg service migrate.`,
      );
    if (await exists(newAgent))
      throw new CliError(
        'MIGRATION_CONFLICT',
        `LaunchAgent already exists: ${newAgent}; inspect it before running adg service migrate.`,
      );
    let oldInfo;
    try {
      oldInfo = await lstat(oldState);
    } catch (cause) {
      if (errorCode(cause) === 'ENOENT' || errorCode(cause) === 'ENOTDIR')
        throw new CliError('DIRECTORY_NOT_FOUND', errorMessage(cause), { cause });
      throw cause;
    }
    if (!oldInfo.isDirectory()) throw new CliError('DIRECTORY_NOT_FOUND', `Hub state is not a directory: ${oldState}`);
    const executable = stableNodePath(await realpath(nodePath)),
      entry = await realpath(cliPath);
    const port = Number(argument('--port') ?? 4310);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new CliError('STATE_INVALID', 'Invalid port in the old LaunchAgent; correct it before migration.');
    const oldKey = await readOptional(path.join(oldState, 'hub.key'));
    if (oldKey !== null && !/^(?:sdg|adg)_[a-f0-9]{64}$/.test(oldKey.trim()))
      throw new CliError('STATE_INVALID', 'Invalid hub key file; correct it before migration.');
    const domain = `gui/${uid}`,
      oldTarget = `${domain}/${oldLabel}`;
    let loaded = false;
    try {
      await run('/bin/launchctl', ['print', oldTarget]);
      loaded = true;
    } catch (cause) {
      if (![3, 113].some(code => code === errorCode(cause)))
        throw new CliError('SERVICE_FAILED', errorMessage(cause), { cause });
    }
    if (loaded) {
      await job(run, ['bootout', oldTarget]);
      output(`Stopped ${oldLabel}`);
    }
    await mkdir(path.dirname(newState), { recursive: true });
    await rename(oldState, newState);
    data.changes.push({ action: 'renamed', path: newState, from: oldState });
    output(`Moved ${oldState} -> ${newState}`);
    if (oldKey?.trim().startsWith('sdg_')) {
      await writeFile(path.join(newState, 'hub.key'), oldKey.replace('sdg_', 'adg_'), { mode: 0o600 });
      data.changes.push({ action: 'updated', path: path.join(newState, 'hub.key'), from: null });
      data.keyPrefixUpdated = true;
      output('Updated hub key prefix; use adg serve --print-key when updating browser access.');
    }
    await mkdir(agents, { recursive: true });
    const plist = renderLaunchAgent({ nodePath: executable, cliPath: entry, stateDirectory: newState, port });
    await writeFile(newAgent, plist);
    data.changes.push({ action: 'created', path: newAgent, from: null });
    if (installed !== null) {
      await rm(oldAgent);
      data.changes.push({ action: 'deleted', path: oldAgent, from: null });
      output(`Removed ${oldAgent}`);
    }
    output(`Created ${newAgent}`);
    await job(run, ['bootstrap', domain, newAgent]);
    output(`Started ${SERVICE_LABEL}`);
    data.service = statusData(await loadedJob(run, `${domain}/${SERVICE_LABEL}`), plist, newAgent, newState);
    output(`Other LaunchAgents referencing ${oldState}:`);
    for (const name of (await readdir(agents)).sort()) {
      if (!name.endsWith('.plist') || name === `${SERVICE_LABEL}.plist`) continue;
      const file = path.join(agents, name),
        content = await readFile(file, 'utf8');
      if (unxml(content).includes(oldState)) {
        data.references.push(file);
        output(file);
        if (!warnings.length)
          warnings.push({
            code: 'MIGRATION_REFERENCES_REMAIN',
            message: `Other LaunchAgents still reference ${oldState}.`,
            next: [],
          });
      }
    }
    if (!data.references.length) output('None.');
    data.complete = true;
    return { data, warnings };
  } catch (cause) {
    if (cause instanceof CliError) cause.context.stateDirectory = newState;
    if (!data.changes.length) throw cause;
    throw commandFailure(cause, data, warnings);
  }
}

export async function service(
  action: string,
  values: ServiceValues = {},
  {
    platform = process.platform,
    home = homedir(),
    run = execute,
    nodePath = process.execPath,
    cliPath = fileURLToPath(moduleURL('./cli', import.meta.url)),
    uid = process.getuid?.(),
    output = console.log,
  }: ServiceOptions = {},
) {
  if (platform !== 'darwin')
    throw new CliError('SERVICE_UNSUPPORTED', 'adg service is supported only on macOS (LaunchAgent).');
  if (!['install', 'uninstall', 'status', 'logs', 'migrate'].includes(action))
    throw new CliError(
      'USAGE_INVALID',
      'Expected adg service install|uninstall|status|logs|migrate; run adg service --help.',
    );
  if (action === 'migrate') return migrateService(values, { home, run, nodePath, cliPath, uid, output });
  const agentFile = path.join(home, 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`);
  const installedPlist = await readOptional(agentFile),
    installedArgs = launchArguments(installedPlist);
  const argument = (flag: string) =>
    installedArgs.includes(flag) ? installedArgs[installedArgs.indexOf(flag) + 1] : undefined;
  const stateDirectory = path.resolve(values['state-dir'] ?? argument('--state-dir') ?? defaultStateDirectory);
  const domain = `gui/${uid}`,
    target = `${domain}/${SERVICE_LABEL}`;
  const stdout = path.join(stateDirectory, 'service.stdout.log'),
    stderr = path.join(stateDirectory, 'service.stderr.log');
  if (action === 'logs') {
    const logs = [];
    for (const [stream, file] of [
      ['stdout', stdout],
      ['stderr', stderr],
    ]) {
      const content = await readOptional(file),
        lines = content?.trimEnd().split('\n').slice(-200) ?? [];
      logs.push({ stream, path: file, exists: content !== null, lines: content?.trimEnd() ? lines : [] });
      if (!values.json && content !== null) output(`${file}\n${lines.join('\n')}`);
    }
    return { data: { label: SERVICE_LABEL, stateDirectory, logs } };
  }
  if (action === 'status') {
    const data = statusData(await loadedJob(run, target), installedPlist, agentFile, stateDirectory);
    if (!values.json) output(JSON.stringify(data, null, 2));
    return { data };
  }
  if (action === 'uninstall') {
    if ((await loadedJob(run, target)) !== null) await job(run, ['bootout', target]);
    await rm(agentFile, { force: true });
    output(`Uninstalled ${SERVICE_LABEL}. State and logs retained in ${stateDirectory}.`);
    return { data: { label: SERVICE_LABEL, plist: agentFile, stateDirectory, retained: true } };
  }
  const port = Number(values.port ?? argument('--port') ?? 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new CliError('USAGE_INVALID', '--port must be an integer from 1 to 65535.');
  const publicOrigin = hubPublicOrigin(
    values['public-origin'] ?? launchPublicOrigin(installedPlist),
    '--public-origin',
  );
  const executable = stableNodePath(await realpath(nodePath)),
    entry = await realpath(cliPath);
  const plist = renderLaunchAgent({ nodePath: executable, cliPath: entry, stateDirectory, port, publicOrigin });
  const previous = installedPlist === null ? null : await loadedJob(run, target);
  if (previous !== null && installedPlist === plist) {
    output(`${SERVICE_LABEL} is already installed and loaded.`);
    return { data: { service: statusData(previous, plist, agentFile, stateDirectory), port } };
  }
  const bootstrap = async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run('/bin/launchctl', ['bootstrap', domain, agentFile]);
      } catch (cause) {
        // Why: macOS launchd can still be releasing the previous job asynchronously after launchctl bootout returns (errno 5).
        if (previous === null || errorCode(cause) !== 5 || attempt === 5) throw cause;
        await delay(100 * 2 ** attempt);
      }
    }
  };
  await mkdir(path.dirname(agentFile), { recursive: true });
  await mkdir(stateDirectory, { recursive: true });
  await Promise.all([stdout, stderr].map(file => writeFile(file, '', { flag: 'a' })));
  if (previous !== null) await job(run, ['bootout', target]);
  try {
    await writeFile(agentFile, plist);
    await bootstrap();
  } catch (cause) {
    let message = `Cannot install ${SERVICE_LABEL}: ${launchErrorMessage(cause)}`;
    try {
      if (installedPlist === null) await rm(agentFile, { force: true });
      else {
        await writeFile(agentFile, installedPlist);
        if (previous !== null) await bootstrap();
      }
    } catch (restore) {
      message += ` Could not restore the previous service: ${errorMessage(restore)}`;
    }
    throw new CliError('SERVICE_FAILED', message, { cause });
  }
  output(`Installed ${SERVICE_LABEL}. Logs: ${stdout} and ${stderr}.`);
  return { data: { service: statusData(await loadedJob(run, target), plist, agentFile, stateDirectory), port } };
}
