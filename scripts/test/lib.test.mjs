import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { mergeChangelog, toChangelogEntries } from '../lib/changelog.mjs';
import { renderDoc, rewriteHref, slugFor } from '../lib/docs.mjs';
import { fetchBytes } from '../lib/http.mjs';
import { compareVersions, parseModIndex } from '../lib/mods.mjs';
import { captionFromFile, collectScreenshots, parseLfsPointer } from '../lib/screenshots.mjs';
import { runSource } from '../lib/source.mjs';
import { parseHead, parseReleaseIndex, tileBounds } from '../lib/world.mjs';

const sha = 'a'.repeat(64);

test('changelog keeps merged, human PRs and sorts newest first', () => {
  const pulls = [
    { number: 1, title: 'old', html_url: 'u1', merged_at: '2026-12-01T10:00:00Z', user: { login: 'p', type: 'User' } },
    { number: 2, title: 'closed unmerged', html_url: 'u2', merged_at: null, user: { login: 'p', type: 'User' } },
    { number: 3, title: 'bump', html_url: 'u3', merged_at: '2026-12-02T10:00:00Z', user: { login: 'dependabot[bot]', type: 'Bot' } },
    { number: 4, title: 'new', html_url: 'u4', merged_at: '2026-12-03T10:00:00Z', user: { login: 'p', type: 'User' } },
  ];
  const a = toChangelogEntries('OmniaBus/omniabus', pulls);
  assert.deepEqual(a.map((e) => e.number), [1, 4]);
  const merged = mergeChangelog([a, a, toChangelogEntries('OmniaBus/importer', [pulls[0]])]);
  assert.deepEqual(merged.map((e) => `${e.repo}#${e.number}`), ['OmniaBus/omniabus#4', 'OmniaBus/omniabus#1', 'OmniaBus/importer#1']);
  assert.deepEqual(toChangelogEntries('x', { message: 'rate limited' }), []);
});

test('doc slugs', () => {
  assert.equal(slugFor('decisions/0001-x.md'), 'decisions/0001-x');
  assert.equal(slugFor('decisions/README.md'), 'decisions');
  assert.equal(slugFor('README.md'), 'overview');
  assert.equal(slugFor('testing.md'), 'testing');
});

test('doc links are rewritten to site pages or GitHub, unsafe schemes dropped', () => {
  const slugs = new Set(['decisions', 'decisions/0001-x', 'decisions/0002-y', 'formats/tile-v0', 'testing']);
  const from = 'decisions/0001-x.md';
  assert.equal(rewriteHref('0002-y.md', from, slugs), '../0002-y/');
  assert.equal(rewriteHref('0002-y.md#context', from, slugs), '../0002-y/#context');
  assert.equal(rewriteHref('../formats/tile-v0.md', from, slugs), '../../formats/tile-v0/');
  assert.equal(rewriteHref('README.md', from, slugs), '../');
  assert.equal(rewriteHref('0001-x.md#a', from, slugs), './#a');
  assert.equal(rewriteHref('0001-x.md', 'decisions/README.md', slugs), '0001-x/');
  assert.equal(rewriteHref('../../tools/run_tests.sh', from, slugs), 'https://github.com/OmniaBus/omniabus/blob/main/tools/run_tests.sh');
  assert.equal(rewriteHref('../../game/', from, slugs), 'https://github.com/OmniaBus/omniabus/tree/main/game');
  assert.equal(rewriteHref('../../../etc/passwd', from, slugs), '');
  assert.equal(rewriteHref('#x', from, slugs), '#x');
  assert.equal(rewriteHref('https://example.org/a', from, slugs), 'https://example.org/a');
  assert.equal(rewriteHref('javascript:alert(1)', from, slugs), '');
  assert.equal(rewriteHref('JaVaScRiPt:alert(1)', from, slugs), '');
  assert.equal(rewriteHref('data:text/html,x', from, slugs), '');
  assert.equal(rewriteHref('//evil.example/x', from, slugs), '');
});

test('renderDoc extracts title/status, escapes raw HTML, adds unique heading ids', () => {
  const md = [
    '# ADR 0001: Engine',
    '',
    '- **Status:** Accepted',
    '- **Date:** 2026-12-02',
    '',
    '## Context',
    '',
    'Text <script>alert(1)</script> and [x](javascript:alert(1)) and [y](0002-y.md).',
    '',
    '<img src=x onerror=alert(1)>',
    '',
    '## Context',
    '',
    '![diagram](img/d.png)',
  ].join('\n');
  const r = renderDoc(md, 'decisions/0001-x.md', new Set(['decisions/0002-y']));
  assert.equal(r.title, 'ADR 0001: Engine');
  assert.equal(r.status, 'Accepted');
  assert.equal(r.date, '2026-12-02');
  assert.ok(!r.html.includes('<h1'), 'title is rendered by the page, not the body');
  assert.ok(r.html.includes('<h2 id="context">'));
  assert.ok(r.html.includes('<h2 id="context-1">'));
  assert.ok(!r.html.includes('<script'));
  assert.ok(!r.html.includes('<img'));
  assert.ok(!/href="javascript:/i.test(r.html));
  assert.ok(r.html.includes('href="../0002-y/"'));
  assert.ok(r.html.includes('href="https://github.com/OmniaBus/omniabus/blob/main/docs/decisions/img/d.png"'));
});

test('version ordering', () => {
  assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
  assert.ok(compareVersions('1.0.0-rc.1', '1.0.0') < 0);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('mod index: newest usable version per package, unsafe homepage dropped', () => {
  const v = (extra = {}) => ({
    sha256: sha,
    size: 10,
    manifest_sha256: sha,
    format_version: '0.1',
    name: 'Linz AG Citaro',
    type: 'vehicle',
    kind: 'bus',
    license: 'CC-BY-SA-4.0',
    authors: ['A'],
    dependencies: {},
    ...extra,
  });
  const parsed = parseModIndex({
    index_version: '0.1',
    release: 1700000000,
    generated: '2026-12-03T10:00:00Z',
    packages: {
      'omniabus.linz-ag': {
        versions: {
          '1.0.0': v({ homepage: 'https://example.org/bus' }),
          '1.2.0': v({ yanked: true }),
          '1.1.0': v({ homepage: 'javascript:alert(1)' }),
        },
      },
      'x.gone': { versions: { '1.0.0': { sha256: sha, size: 1, manifest_sha256: sha, format_version: '0.1', withdrawn: true, withdrawn_reason: 'r' } } },
    },
  });
  assert.equal(parsed.packages.length, 1);
  const p = parsed.packages[0];
  assert.equal(p.version, '1.1.0');
  assert.equal(p.homepage, null);
  assert.equal(p.versions, 2);
  assert.throws(() => parseModIndex({ index_version: '1.0', packages: {} }));
  assert.throws(() => parseModIndex([]));
  assert.throws(() => parseModIndex({ index_version: '0.1' }));
});

test('world: head and release index parsing, tile bounds', () => {
  const b = tileBounds(8, 138, 88);
  assert.ok(b.west < 14.3 && b.east > 14.3, 'Linz lies in z8 tile 138/88');
  assert.ok(b.south < 48.3 && b.north > 48.3);
  const head = parseHead({ format: 'head-v0', channel: 'world', major: 1, release: 7, release_index: { sha256: sha, size: 5 }, generated: 'g', mirrors: [] }, '1');
  assert.equal(head.release, 7);
  assert.throws(() => parseHead({ release_index: { sha256: 'nothex' } }, '1'));
  assert.throws(() => parseHead({ channel: 'mods', release_index: { sha256: sha } }, '1'));
  const ri = parseReleaseIndex({ regions: { '8/138/88': { sha256: sha, size: 1234 }, bogus: {}, '8/999/1': {} }, packs: { a: {}, b: {} } });
  assert.deepEqual(ri.regions.map((r) => r.key), ['8/138/88']);
  assert.equal(ri.packs, 2);
  assert.throws(() => parseReleaseIndex({}));
});

test('LFS pointers and screenshot captions', async () => {
  const ptr = Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${sha}\nsize 12345\n`);
  assert.deepEqual(parseLfsPointer(ptr), { oid: sha, size: 12345 });
  assert.equal(parseLfsPointer(Buffer.from('\x89PNG....')), null);
  assert.equal(captionFromFile('03-harbach-evening.webp'), 'harbach evening');

  const dir = await mkdtemp(path.join(tmpdir(), 'shots-'));
  await writeFile(path.join(dir, '01-a.png'), Buffer.from('\x89PNGreal'));
  await writeFile(path.join(dir, '02-b.png'), ptr);
  await writeFile(path.join(dir, 'notes.txt'), 'x');
  const shots = await collectScreenshots(dir, { offline: true, log: () => {} });
  assert.deepEqual(shots.map((s) => s.file), ['01-a.png'], 'unresolved pointers are skipped offline');
  assert.deepEqual(await collectScreenshots(path.join(dir, 'missing'), { log: () => {} }), []);
  assert.equal((await readFile(path.join(dir, '02-b.png'))).length, ptr.length);
});

test('fetchBytes enforces https, size cap, timeout and reports rate limits', async (t) => {
  await assert.rejects(fetchBytes('http://example.org/'), /non-https/);
  // fetchBytes only accepts https, so the remaining paths go through a stubbed global fetch.
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const respond = (status, body, headers = {}) =>
    (globalThis.fetch = async () => new Response(body, { status, headers }));

  respond(200, 'x'.repeat(100));
  await assert.rejects(fetchBytes('https://h/', { maxBytes: 10 }), /exceeds limit/);
  respond(200, 'ok');
  assert.equal((await fetchBytes('https://h/')).body.toString(), 'ok');
  respond(403, 'no', { 'x-ratelimit-remaining': '0' });
  await assert.rejects(fetchBytes('https://h/'), (err) => err.rateLimited === true && err.status === 403);
  respond(404, 'no');
  await assert.rejects(fetchBytes('https://h/'), (err) => err.status === 404 && !err.rateLimited);
  globalThis.fetch = async (_url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout's timer is unref'd
  await assert.rejects(fetchBytes('https://h/', { timeoutMs: 50 }), /timeout after 50 ms/);
  clearTimeout(keepAlive);
});

test('runSource falls back to the last good copy, then to unavailable', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'data-'));
  const read = async () => JSON.parse(await readFile(path.join(dataDir, 'x.json'), 'utf8'));
  const fail = async () => {
    throw new Error('network down');
  };
  assert.equal(await runSource('x', fail, { dataDir }), 'unavailable');
  assert.deepEqual(await read(), { status: 'unavailable', fetchedAt: null, data: null });
  assert.equal(await runSource('x', async () => [1], { dataDir }), 'ok');
  const ok = await read();
  assert.equal(ok.status, 'ok');
  assert.equal(await runSource('x', fail, { dataDir }), 'stale');
  assert.deepEqual(await read(), { ...ok, status: 'stale' });
  let called = false;
  assert.equal(
    await runSource('x', async () => {
      called = true;
    }, { dataDir, offline: true }),
    'stale',
  );
  assert.equal(called, false, 'offline mode does not fetch');
});
