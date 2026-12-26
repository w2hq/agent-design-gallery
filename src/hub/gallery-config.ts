import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from '../cli-output.ts';
import { hubAddress, hubPublicOrigin } from './project-link.ts';
import { registeredProjects } from './registry.ts';

const configFile = (stateDirectory: string) => path.join(stateDirectory, 'gallery.json');
const validPort = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535;

export async function galleryPort(stateDirectory: string): Promise<number | undefined> {
  try {
    const handle = await open(
      configFile(stateDirectory),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await handle.stat();
      if (info.isFile() && info.size <= 1024) {
        const config = JSON.parse(await handle.readFile('utf8'));
        if (config && Object.keys(config).length === 1 && validPort(config.port)) return config.port;
      }
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
  }
  throw new CliError(
    'GALLERY_CONFIG_INVALID',
    'Cannot read gallery.json. Run adg gallery disconnect --confirm or reconnect with a valid port.',
  );
}

export async function galleryConfig(
  stateDirectory: string,
  action: 'connect' | 'disconnect' | 'status',
  input?: string,
) {
  const file = configFile(stateDirectory);
  if (action === 'connect') {
    const port = Number(input);
    if (!input || !/^\d+$/.test(input) || !validPort(port))
      throw new CliError('USAGE_INVALID', 'Set --port to a local AAL port from 1024 to 65535.');
    await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
    const temporary = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify({ port }) + '\n', { flag: 'wx', mode: 0o600 });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  } else if (action === 'disconnect') {
    await rm(file, { force: true });
  }
  const port = await galleryPort(stateDirectory);
  const publicOrigin = await hubAddress(stateDirectory)
    .then(hub => (hub && hub.publicOrigin !== hub.localOrigin ? hubPublicOrigin(hub.publicOrigin) : null))
    .catch(() => null);
  const status = { enabled: port !== undefined, port: port ?? null, publicOrigin };
  if (action !== 'status') return status;
  const projects = (await registeredProjects(stateDirectory)).flatMap(({ slug, path }) =>
    slug && /^[\w-]+$/.test(slug) ? [{ slug, path }] : [],
  );
  return { ...status, projects };
}
