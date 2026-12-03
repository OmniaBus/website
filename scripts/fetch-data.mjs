#!/usr/bin/env node
// Build-time data fetch. Writes .cache/data/<source>.json for the Astro pages.
// Never fails the build because of the network: every source falls back to the last good
// cached copy ("stale") or to an empty state ("unavailable"), which the pages render gracefully.
//
// Environment:
//   OMNIA_OFFLINE=1        no network, use cached data only (same as the --offline flag)
//   GITHUB_TOKEN           optional, raises the GitHub API rate limit (CI sets it)
//   OMNIA_MOD_INDEX_URL    override the mod index URL (testing)
//   OMNIA_CDN_BASE         override the world CDN base URL (testing)
//   OMNIA_WORLD_MAJORS     comma-separated format majors to look for (default "1")
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchChangelog } from './lib/changelog.mjs';
import { cloneDocs, renderDocsDir } from './lib/docs.mjs';
import { fetchMods, MOD_INDEX_URL } from './lib/mods.mjs';
import { collectScreenshots } from './lib/screenshots.mjs';
import { readCached, runSource, writeData } from './lib/source.mjs';
import { CDN_BASE, fetchWorld } from './lib/world.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, '.cache');
const dataDir = path.join(cacheDir, 'data');
const offline = process.env.OMNIA_OFFLINE === '1' || process.argv.includes('--offline');
const log = (msg) => console.log(`[fetch-data] ${msg}`);

const opts = { dataDir, offline, log };

async function main() {
  await mkdir(dataDir, { recursive: true });
  const httpCache = path.join(cacheDir, 'http');

  // Independent sources run in parallel, so slow ones do not add up.
  await Promise.all([
    runSource(
      'changelog',
      async () => {
        const previous = (await readCached(path.join(dataDir, 'changelog.json')))?.data ?? [];
        return fetchChangelog({ cacheDir: httpCache, log, previous });
      },
      opts,
    ),
    runSource('docs', async () => {
      const dir = path.join(cacheDir, 'omniabus');
      const commit = await cloneDocs(dir);
      const docs = await renderDocsDir(path.join(dir, 'docs'), { commit });
      if (!docs.length) throw new Error('no Markdown files under docs/');
      return { commit, docs };
    }, opts),
    runSource('mods', () => fetchMods({ url: process.env.OMNIA_MOD_INDEX_URL || MOD_INDEX_URL }), opts),
    runSource('world', () =>
      fetchWorld({
        base: process.env.OMNIA_CDN_BASE || CDN_BASE,
        majors: (process.env.OMNIA_WORLD_MAJORS || '1').split(',').map((s) => s.trim()).filter(Boolean),
      }),
      opts,
    ),
  ]);
  const screenshots = await collectScreenshots(path.join(root, 'public', 'screenshots'), { offline, log });
  await writeData(dataDir, 'screenshots', { status: 'ok', fetchedAt: new Date().toISOString(), data: screenshots });
  await writeData(dataDir, 'build', { status: 'ok', fetchedAt: new Date().toISOString(), data: { builtAt: new Date().toISOString() } });
}

main().catch((err) => {
  // Network problems are handled per source above; anything reaching here is a bug.
  console.error('[fetch-data] unexpected error:', err);
  process.exitCode = 1;
});
