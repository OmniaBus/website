import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fetchChangelog, mergeChangelog, toChangelogEntries } from '../lib/changelog.mjs';
import { renderDoc, rewriteHref, slugFor } from '../lib/docs.mjs';
import { fetchBytes, githubJson, sha256Hex } from '../lib/http.mjs';
import { pickReleases } from '../lib/releases.mjs';
import { captionFromFile, collectScreenshots, parseLfsPointer } from '../lib/screenshots.mjs';
import { runSource } from '../lib/source.mjs';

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
  assert.equal(rewriteHref('0001-x.md', 'decisions/README.md', slugs), './0001-x/');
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
  assert.deepEqual(shots[0].caption, { de: 'a', en: 'a' }, 'without captions.json the file name is the caption');
  await writeFile(path.join(dir, 'captions.json'), JSON.stringify({ '01-a.png': { de: 'Stadt', en: '' } }));
  const captioned = await collectScreenshots(dir, { offline: true, log: () => {} });
  assert.deepEqual(captioned[0].caption, { de: 'Stadt', en: 'a' }, 'per-language captions, file name as fallback');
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
  assert.deepEqual(await read(), { status: 'unavailable', reason: 'error', fetchedAt: null, data: null });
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

/** Replace global fetch for one test: routes maps URL -> Response factory (or function of url). */
function stubFetch(t, handler) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  return calls;
}
const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

test('doc titles and anchors follow GitHub', () => {
  const r = renderDoc('# Tile `format_version` [v0](x.md)\n\n## Main\n\n## A  B: c_d', 'a.md', new Set());
  assert.equal(r.title, 'Tile format_version v0');
  assert.equal(r.titleId, 'tile-format_version-v0', 'the title keeps its GitHub anchor');
  const dup = renderDoc('# Context\n\n## Context', 'a.md', new Set());
  assert.equal(dup.titleId, 'context');
  assert.ok(dup.html.includes('id="context-1"'), 'a later heading does not reuse the title id');
  assert.ok(r.html.includes('id="main"'), 'a heading named Main keeps its GitHub anchor');
  assert.ok(r.html.includes('id="a--b-c_d"'), 'every space becomes a dash, underscores stay');
  const slugs = new Set(['decisions/javascript:alert(1)']);
  const href = rewriteHref('./javascript:alert(1).md', 'decisions/README.md', slugs);
  assert.ok(href.startsWith('./'), `relative page links never look like a scheme: ${href}`);
});

test('fetchBytes follows https redirects and refuses any http hop', async (t) => {
  const redirect = (location) => new Response(null, { status: 302, headers: { location } });
  stubFetch(t, (url) => {
    if (url === 'https://h/a') return redirect('https://h/b');
    if (url === 'https://h/b') return new Response('done');
    if (url === 'https://h/down') return redirect('http://h/middle'); // https -> http -> https
    if (url === 'https://h/loop') return redirect('/loop');
    if (url === 'https://h/away') return redirect('https://other.example/x');
    if (url === 'https://other.example/x') return new Response('moved');
    return new Response('?', { status: 500 });
  });
  assert.equal((await fetchBytes('https://h/a')).body.toString(), 'done');
  await assert.rejects(fetchBytes('https://h/down'), /non-https/);
  await assert.rejects(fetchBytes('https://h/loop'), /too many redirects/);
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return realFetch(url, init);
  };
  await fetchBytes('https://h/away', { headers: { Authorization: 'Bearer secret', 'If-None-Match': '"e"' } });
  globalThis.fetch = realFetch;
  assert.equal(calls[0].headers.Authorization, 'Bearer secret');
  assert.equal(calls[1].headers.Authorization, undefined, 'token is not sent to another origin');
  assert.equal(calls[1].headers['If-None-Match'], undefined);
});

test('githubJson revalidates with the ETag and reuses the cached body on 304', async (t) => {
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'gh-'));
  let first = true;
  const calls = stubFetch(t, () => {
    if (first) {
      first = false;
      return json([{ n: 1 }], 200, { etag: '"abc"' });
    }
    return new Response(null, { status: 304 });
  });
  assert.deepEqual(await githubJson('https://api.github.com/x', { cacheDir }), [{ n: 1 }]);
  assert.deepEqual(await githubJson('https://api.github.com/x', { cacheDir }), [{ n: 1 }]);
  assert.equal(calls[1].init.headers['If-None-Match'], '"abc"');
});

test('changelog follows pages until a short page', async (t) => {
  const pr = (n) => ({ number: n, title: `t${n}`, html_url: `u${n}`, merged_at: `2026-12-0${(n % 9) + 1}T00:00:00Z`, user: { login: 'p', type: 'User' } });
  const calls = stubFetch(t, (url) => {
    const page = Number(new URL(url).searchParams.get('page'));
    const base = (page - 1) * 100;
    return json(Array.from({ length: page === 1 ? 100 : 3 }, (_, i) => pr(base + i + 1)));
  });
  const entries = await fetchChangelog({ log: () => {} });
  assert.equal(entries.length, 2 * 103, 'two repos x (100 + 3) PRs');
  assert.equal(calls.length, 4, 'stops after the short second page per repo');
});

test('screenshots: LFS pointers are resolved online and verified', async (t) => {
  const real = Buffer.from('\x89PNG real image bytes');
  const pointer = (buf) => Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${sha256Hex(buf)}\nsize ${buf.length}\n`);
  const dir = await mkdtemp(path.join(tmpdir(), 'shots-'));
  await writeFile(path.join(dir, '01-good.png'), pointer(real));
  await writeFile(path.join(dir, '02-bad.png'), pointer(Buffer.from('something else')));
  stubFetch(t, () => new Response(real));
  const shots = await collectScreenshots(dir, { log: () => {} });
  assert.deepEqual(shots.map((s) => s.file), ['01-good.png'], 'a mismatching object is skipped');
  assert.deepEqual(await readFile(path.join(dir, '01-good.png')), real);
  assert.ok(parseLfsPointer(await readFile(path.join(dir, '02-bad.png'))), 'the bad pointer stays untouched');
});

test('runSource records why a source is unavailable', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'data-'));
  const read = async (n) => JSON.parse(await readFile(path.join(dataDir, `${n}.json`), 'utf8'));
  const failWith = (status) => async () => {
    throw Object.assign(new Error('x'), { status });
  };
  await runSource('a', failWith(404), { dataDir });
  await runSource('b', failWith(500), { dataDir });
  await runSource('c', failWith(404), { dataDir, offline: true });
  assert.equal((await read('a')).reason, 'not-published');
  assert.equal((await read('b')).reason, 'error');
  assert.equal((await read('c')).reason, 'offline');
});

test('heading ids stay unique even when a heading looks like a suffixed duplicate', () => {
  const r = renderDoc('## Foo\n\n## Foo\n\n## Foo-1\n\n## Site main', 'a.md', new Set());
  const ids = [...r.html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['foo', 'foo-1', 'foo-1-1', 'site-main-1']);
});

test('doc links: percent-encoding and directory links', () => {
  const slugs = new Set(['decisions', 'my file']);
  assert.equal(rewriteHref('my%20file.md', 'testing.md', slugs), '../my%20file/');
  assert.equal(rewriteHref('decisions/', 'testing.md', slugs), '../decisions/');
  assert.equal(rewriteHref('../game/', 'testing.md', slugs), 'https://github.com/OmniaBus/omniabus/tree/main/game');
  assert.equal(rewriteHref('bad%E0%A4%A.md', 'testing.md', slugs), '');
});

test('changelog keeps one repo when the other fails, fails when both do', async (t) => {
  let failAll = false;
  stubFetch(t, (url) =>
    failAll || url.includes('/importer/')
      ? new Response('down', { status: 502 })
      : json([{ number: 1, title: 't', html_url: 'u', merged_at: '2026-12-01T00:00:00Z', user: { login: 'p', type: 'User' } }]),
  );
  const entries = await fetchChangelog({ log: () => {} });
  assert.deepEqual(entries.map((e) => e.repo), ['OmniaBus/omniabus']);
  const previous = [{ repo: 'OmniaBus/importer', number: 7, title: 'old', url: 'u', mergedAt: '2026-11-30T00:00:00Z', author: 'p' }];
  const withCache = await fetchChangelog({ log: () => {}, previous });
  assert.deepEqual(withCache.map((e) => `${e.repo}#${e.number}`), ['OmniaBus/omniabus#1', 'OmniaBus/importer#7'], 'failed repo keeps its cached entries');
  failAll = true;
  await assert.rejects(fetchChangelog({ log: () => {} }), /HTTP 502/);
});

const release = (tag, version, extra = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: tag.startsWith('test-'),
  published_at: '2027-01-10T02:40:00Z',
  html_url: `https://github.com/OmniaBus/omniabus/releases/tag/${tag}`,
  assets: ['windows-x86_64.zip', 'linux-x86_64.zip', 'macos-universal.zip', 'source.tar.gz'].map((n) => ({
    name: `OmniaBus-${version}-${n}`,
    size: 5,
    digest: `sha256:${sha}`,
    browser_download_url: `https://github.com/OmniaBus/omniabus/releases/download/${tag}/OmniaBus-${version}-${n}`,
  })),
  ...extra,
});

test('download page: newest complete release per channel', () => {
  const broken = release('test-120', '0.4.0-test.120');
  broken.assets.pop();
  const picked = pickReleases([
    release('test-99', '0.4.0-test.99'),
    release('test-112', '0.4.0-test.112'),
    broken,
    release('test-130', '0.4.0-test.130', { draft: true }),
    release('v0.3.0', '0.3.0'),
    release('v0.4.0', '0.4.0', { published_at: '2027-02-01T00:00:00Z' }),
    release('v0.5.0-rc1', '0.5.0', { published_at: '2027-03-01T00:00:00Z' }),
  ]);
  assert.equal(picked.test.version, '0.4.0-test.112');
  assert.equal(picked.stable.version, '0.4.0');
  assert.deepEqual(Object.keys(picked.stable.files), ['windows-x86_64', 'linux-x86_64', 'macos-universal', 'source']);
  assert.equal(picked.test.files['linux-x86_64'].sha256, sha);
});

test('download page: nothing published, foreign links', () => {
  assert.deepEqual(pickReleases([]), { stable: null, test: null });
  assert.deepEqual(pickReleases({ message: 'rate limited' }), { stable: null, test: null });
  const foreign = release('v0.4.0', '0.4.0');
  foreign.assets[0].browser_download_url = 'https://evil.example/OmniaBus.zip';
  assert.equal(pickReleases([foreign]).stable, null);
});

test('download page: files of another version never appear under a release', () => {
  const leftover = release('v0.4.0', '0.4.0');
  const old = release('v0.3.0', '0.3.0').assets.find((a) => a.name.includes('linux'));
  leftover.assets.push(old); // the list order must not matter
  assert.equal(pickReleases([leftover]).stable.files['linux-x86_64'].version, '0.4.0');
  leftover.assets = leftover.assets.filter((a) => a === old || !a.name.includes('linux'));
  assert.equal(pickReleases([leftover]).stable, null);
  assert.equal(pickReleases([release('test-112', '0.4.0-test.111')]).test, null);
  const mixed = release('test-112', '0.4.0-test.112');
  mixed.assets[0] = release('test-112', '0.5.0-test.112').assets[0];
  assert.equal(pickReleases([mixed]).test, null);
});
