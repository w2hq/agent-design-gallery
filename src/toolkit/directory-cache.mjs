import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rename, unlink, rm, stat } from 'node:fs/promises';

const missing = error => ['ENOENT', 'ENOTDIR'].includes(error.code);
const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};
const remove = file =>
  unlink(file).catch(error => {
    if (!missing(error)) throw error;
  });

async function lease(directory) {
  const file = path.join(directory, `${process.pid}-${randomUUID()}.lease`);
  try {
    await writeFile(file, '', { flag: 'wx' });
    try {
      await stat(path.join(directory, '.evict'));
    } catch (error) {
      if (!missing(error)) throw error;
      await stat(file);
      return { file, close: () => remove(file) };
    }
    await remove(file);
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return null;
}

async function trim(root, limit) {
  const names = await readdir(root);
  await Promise.all(
    names.flatMap(name => {
      const abandoned = /^(?:stage|discard)-([1-9]\d*)-[a-f0-9-]+$/.exec(name);
      return abandoned && !alive(Number(abandoned[1]))
        ? [rm(path.join(root, name), { recursive: true, force: true })]
        : [];
    }),
  );
  const entries = (
    await Promise.all(
      names
        .filter(name => /^[a-f0-9]{64}$/.test(name))
        .map(async name => {
          const directory = path.join(root, name);
          try {
            return { directory, time: (await stat(directory)).mtimeMs };
          } catch (error) {
            if (missing(error)) return null;
            throw error;
          }
        }),
    )
  )
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
  let count = entries.length;
  for (const { directory } of entries) {
    if (count <= limit) break;
    const marker = path.join(directory, '.evict');
    try {
      await writeFile(marker, String(process.pid), { flag: 'wx' });
    } catch (error) {
      if (missing(error)) continue;
      if (error.code !== 'EEXIST') throw error;
      const pid = await readFile(marker, 'utf8').catch(error => {
        if (!missing(error)) throw error;
      });
      if (/^[1-9]\d*$/.test(pid) && !alive(Number(pid))) await remove(marker);
      continue;
    }
    let detached = false;
    try {
      const leases = (await readdir(directory)).flatMap(name => {
        const match = /^([1-9]\d*)-[a-f0-9-]+\.lease$/.exec(name);
        return match ? [{ name, pid: Number(match[1]) }] : [];
      });
      if (leases.some(({ pid }) => alive(pid))) continue;
      const discarded = path.join(root, `discard-${process.pid}-${randomUUID()}`);
      await rename(directory, discarded);
      detached = true;
      count--;
      await rm(discarded, { recursive: true, force: true });
    } finally {
      if (!detached) await remove(marker);
    }
  }
}

export async function openCachedDirectory(root, key, limit, create) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = path.join(root, key);
  let entry = await lease(directory);
  if (!entry) {
    const staging = path.join(root, `stage-${process.pid}-${randomUUID()}`);
    await mkdir(staging, { mode: 0o700 });
    try {
      await create(staging);
      try {
        await rename(staging, directory);
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    entry = await lease(directory);
    if (!entry) throw Object.assign(Error('Cache entry was concurrently evicted.'), { code: 'CACHE_EVICTED' });
  }
  try {
    await trim(root, limit);
  } catch (error) {
    await entry.close();
    throw error;
  }
  return { directory, ...entry };
}
