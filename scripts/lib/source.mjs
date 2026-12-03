// One data source with fallback: fresh data ("ok"), else the last good copy ("stale"),
// else an empty state ("unavailable") that the page renders as its fallback. An unavailable
// source records why: "not-published" (HTTP 404, e.g. the mod index is not live yet),
// "offline" or "error".
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function readCached(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export async function writeData(dataDir, name, value) {
  const file = path.join(dataDir, `${name}.json`);
  await writeFile(`${file}.tmp`, JSON.stringify(value));
  await rename(`${file}.tmp`, file);
}

export async function runSource(name, fn, { dataDir, offline = false, log = () => {} }) {
  let reason = 'offline';
  if (!offline) {
    try {
      const data = await fn();
      await writeData(dataDir, name, { status: 'ok', fetchedAt: new Date().toISOString(), data });
      log(`${name}: ok`);
      return 'ok';
    } catch (err) {
      log(`${name}: failed (${err.message})`);
      reason = err.status === 404 ? 'not-published' : 'error';
    }
  }
  const cached = await readCached(path.join(dataDir, `${name}.json`));
  if (cached?.data != null) {
    await writeData(dataDir, name, { ...cached, status: 'stale' });
    log(`${name}: using cached data from ${cached.fetchedAt}`);
    return 'stale';
  }
  await writeData(dataDir, name, { status: 'unavailable', reason, fetchedAt: null, data: null });
  log(`${name}: unavailable, page shows its fallback`);
  return 'unavailable';
}
