// Runtime CDN code of the Mods and Map pages (src/scripts/cdn*.js). The fixtures are cut from
// the live data of cdn.omniabus.org (generation 5, 2026-12-08): three Linz tiles of the tile
// index and lines 1 (Passau), 33 and 38 (Linz) of the Austrian line catalogue.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  buildDate,
  compareVersions,
  decodeTileList,
  lineCoverage,
  parseCatalogue,
  parseCatalogueIndex,
  parseModIndex,
  parseTileIndex,
  parseWorldHead,
  searchCountries,
  searchLines,
  tileBounds,
} from '../../src/scripts/cdn.js';
import { CdnError, catalogueLoader, getBytes, loadCatalogueCountry, loadMods, loadWorld, unzstd } from '../../src/scripts/cdn-fetch.js';

const sha = 'a'.repeat(64);
const fixture = (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url));
const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
const hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A fake fetch over a map of URL -> bytes (or a status number). */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const r = routes[url];
    if (r === undefined) return new Response('not found', { status: 404 });
    if (typeof r === 'number') return new Response('x', { status: r });
    if (r instanceof Error) throw r;
    return new Response(r, { status: 200 });
  };
  impl.calls = calls;
  return impl;
}

test('version ordering', () => {
  assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
  assert.ok(compareVersions('1.0.0-rc.1', '1.0.0') < 0);
  assert.ok(compareVersions('1.0.0-rc.10', '1.0.0-rc.2') > 0, 'numeric identifiers compare as numbers');
  assert.ok(compareVersions('1.0.0-1', '1.0.0-alpha') < 0, 'numeric identifiers sort before text');
  assert.ok(compareVersions('1.0.0-alpha', '1.0.0-alpha.1') < 0, 'fewer identifiers sort first');
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('mod index: newest usable version per package, size and archive, unsafe homepage dropped', () => {
  const v = (extra = {}) => ({
    sha256: sha,
    size: 302214,
    manifest_sha256: sha,
    format_version: '0.2',
    name: 'Linz AG city bus (12 m)',
    type: 'vehicle',
    kind: 'bus',
    license: 'CC-BY-SA-4.0 AND MIT',
    authors: ['OmniaBus contributors'],
    dependencies: {},
    ...extra,
  });
  const parsed = parseModIndex({
    index_version: '0.1',
    release: 1796650967,
    generated: '2026-12-07T13:42:47Z',
    future_field: true,
    packages: {
      'omniabus.bus-linz-ag': {
        versions: {
          '0.1.0': v({ homepage: 'https://github.com/OmniaBus/bus-linz-ag#readme' }),
          '0.3.0': v({ yanked: true }),
          '0.2.0': v({ homepage: 'javascript:alert(1)', sha256: 'B'.repeat(64) }),
        },
      },
      'x.gone': { versions: { '1.0.0': { sha256: sha, size: 1, manifest_sha256: sha, format_version: '0.1', withdrawn: true, withdrawn_reason: 'r' } } },
    },
  });
  assert.equal(parsed.packages.length, 1);
  const p = parsed.packages[0];
  assert.equal(p.version, '0.2.0');
  assert.equal(p.homepage, null);
  assert.equal(p.archive, null, 'no archive link without a valid lowercase sha256');
  assert.equal(p.size, 302214);
  assert.equal(p.versions, 2);
  assert.equal(parsed.release, 1796650967);
  const one = parseModIndex({ index_version: '0.1', packages: { a: { versions: { '1.0.0': v() } } } });
  assert.equal(one.packages[0].archive, `https://cdn-mods.omniabus.org/v0/packages/${sha}.zip`);
  assert.throws(() => parseModIndex({ index_version: '1.0', packages: {} }));
  assert.throws(() => parseModIndex([]));
  assert.throws(() => parseModIndex({ index_version: '0.1' }));
});

test('world head: required fields, optional catalogue, unknown fields ignored', () => {
  const head = {
    format: 'omniabus-world-head',
    format_version: 1,
    major: 1,
    generation: 5,
    generated: '2026-12-08T19:56:49Z',
    min_game: '0.2.0',
    tiles: { sha256: sha, size: 42037, raw_size: 142824 },
    attribution: { sha256: sha, size: 326 },
    something_new: 1,
  };
  const h = parseWorldHead(head);
  assert.equal(h.generation, 5);
  assert.equal(h.minGame, '0.2.0');
  assert.deepEqual(h.tiles, { sha256: sha, size: 42037, rawSize: 142824 });
  assert.equal(h.catalogue, null);
  assert.throws(() => parseWorldHead({ ...head, format: 'omniabus-world' }));
  assert.throws(() => parseWorldHead({ ...head, major: 2 }));
  assert.throws(() => parseWorldHead({ ...head, tiles: { sha256: 'nothex' } }));
  assert.throws(() => parseWorldHead({ ...head, tiles: undefined, shards: {} }), /sharded/);
});

test('tile index: tiles with sizes and build dates, retired tiles, malformed ids skipped', async () => {
  const raw = json(unzstd(await fixture('tiles.json.zst')));
  raw.tiles['14/99999/1'] = raw.tiles['14/8842/5674'];
  raw.tiles.bogus = {};
  const idx = parseTileIndex(raw);
  assert.equal(idx.generation, 5);
  assert.deepEqual(idx.tiles.map((t) => t.id), ['14/8842/5673', '14/8842/5674', '14/8843/5674']);
  const t = idx.tiles.find((x) => x.id === '14/8843/5674');
  assert.equal(t.v, 3);
  assert.equal(t.fmt, '0.9');
  assert.deepEqual(t.cc, ['AT']);
  assert.ok(t.size > 0 && t.rawSize > t.size);
  assert.ok(t.parts.includes('ground.bin'));
  assert.deepEqual(t.bounds, tileBounds(14, 8843, 5674));
  assert.ok(t.bounds.west > 14.2 && t.bounds.east < 14.4 && t.bounds.south > 48.24 && t.bounds.north < 48.37, 'inside the Linz area');
  assert.equal(buildDate(t.build), '2026-12-08');
  assert.equal(buildDate('weird'), null);
  assert.ok(idx.builds[t.build].osmSnapshots.length === 1);
  assert.deepEqual(idx.retired.map((r) => [r.id, r.lastV]), [['14/8840/5673', 2]]);
  assert.throws(() => parseTileIndex({ ...raw, format: 'x' }));
  assert.throws(() => parseTileIndex({ ...raw, format_version: 2 }));
});

test('tile bounds and delta-coded tile lists', () => {
  const b = tileBounds(14, 8842, 5674);
  assert.ok(b.west < b.east && b.south < b.north);
  assert.ok(Math.abs(b.east - b.west - 360 / 2 ** 14) < 1e-12);
  assert.deepEqual(decodeTileList([8842, 5674, -1, 0, 2, 0, 0, -1]), ['14/8842/5674', '14/8841/5674', '14/8843/5674', '14/8843/5673']);
  assert.deepEqual(decodeTileList([1, 2, 3]), ['14/1/2'], 'a trailing odd value is ignored');
  assert.deepEqual(decodeTileList(null), []);
});

test('line catalogue: country list, lines, stops, search ranking, coverage', async () => {
  const ci = parseCatalogueIndex({
    format: 'omniabus-line-catalogue-index',
    format_version: '0.1',
    snapshot: '20261205T021000Z',
    countries: [
      { cc: 'AT', name: 'Österreich', names: { en: 'Austria' }, lines: 2774, file: `${sha}.AT.json.zst`, sha256: sha, size: 1, raw_size: 2 },
      { cc: 'XX', file: '../evil.zst', sha256: sha },
    ],
  });
  assert.deepEqual(ci.countries.map((c) => c.cc), ['AT']);
  assert.equal(ci.countries[0].names.en, 'Austria');
  assert.throws(() => parseCatalogueIndex({ format: 'x' }));

  const cat = parseCatalogue(json(unzstd(await fixture('catalogue-AT.json.zst'))));
  assert.equal(cat.cc, 'AT');
  const l38 = cat.lines.find((l) => l.id === 'r1148642');
  assert.equal(l38.ref, '38');
  assert.equal(l38.colour, '#DE7A36');
  assert.equal(l38.region, 'Linz');
  assert.equal(l38.variants.length, 2);
  const up = l38.variants.find((v) => v.relation === 32260);
  assert.equal(up.from, 'Rudolfstraße');
  assert.equal(up.climbM, 47);
  assert.equal(up.stops.length, 12);
  assert.ok(up.stops.every((s) => s.lat > 48.3 && s.lat < 48.36 && s.lon > 14.27 && s.lon < 14.3));
  assert.equal(up.tiles[0], '14/8842/5674');
  assert.ok(l38.bbox.south < l38.bbox.north && l38.bbox.west < l38.bbox.east);

  assert.deepEqual(searchLines(cat.lines, '38').map((l) => l.ref), ['38'], 'exact ref');
  assert.equal(searchLines(cat.lines, '3')[0].ref, '33', 'ref prefix before matches in names');
  assert.deepEqual(searchLines(cat.lines, 'jager im tal').map((l) => l.id), ['r1148642'], 'accents folded');
  assert.deepEqual(searchLines(cat.lines, 'Harbach').map((l) => l.id).includes('r1148642'), true, 'stop names are searchable');
  assert.deepEqual(searchLines(cat.lines, 'passau 1').map((l) => l.id), ['r2609'], 'all words must match');
  assert.deepEqual(searchLines(cat.lines, '   '), []);

  // The downhill variant's 21 tiles are a subset of the uphill variant's 22.
  const down = l38.variants.find((v) => v.relation === 1148636);
  const cov = lineCoverage(l38, new Set(down.tiles));
  assert.deepEqual(cov, { total: up.tiles.length, built: down.tiles.length, drivable: 1 }, 'only the downhill variant is fully built');
  assert.equal(lineCoverage(l38, new Set(l38.variants.flatMap((v) => v.tiles))).drivable, 2);
});

test('loadWorld: head -> verified tile index -> catalogue list; extras may fail', async () => {
  const base = 'https://cdn.test';
  const tiles = await fixture('tiles.json.zst');
  const catIndex = new TextEncoder().encode(
    JSON.stringify({ format: 'omniabus-line-catalogue-index', format_version: '0.1', snapshot: 's', countries: [] }),
  );
  const head = (extra = {}) =>
    JSON.stringify({
      format: 'omniabus-world-head',
      format_version: 1,
      major: 1,
      generation: 5,
      generated: 'g',
      min_game: '0.2.0',
      tiles: { sha256: hex(tiles), size: tiles.length },
      catalogue: { sha256: hex(catIndex), size: catIndex.length },
      attribution: { sha256: sha, size: 3 },
      ...extra,
    });
  const routes = {
    [`${base}/latest/index-1.json`]: head(),
    [`${base}/index/1/${hex(tiles)}.tiles.json.zst`]: tiles,
    [`${base}/catalogue/0/${hex(catIndex)}.index.json`]: catIndex,
    // attribution missing (404): only an extra
  };
  const w = await loadWorld({ base, fetchImpl: fakeFetch(routes) });
  assert.equal(w.head.generation, 5);
  assert.equal(w.index.tiles.length, 3);
  assert.equal(w.catalogue.snapshot, 's');
  assert.equal(w.catalogueFailed, false);
  assert.deepEqual(w.attribution, []);

  // A catalogue list that fails to load is a failure, not "no catalogue published".
  const noCat = { ...routes, [`${base}/catalogue/0/${hex(catIndex)}.index.json`]: 503 };
  const w2 = await loadWorld({ base, fetchImpl: fakeFetch(noCat) });
  assert.equal(w2.catalogue, null);
  assert.equal(w2.catalogueFailed, true);
  const w3 = await loadWorld({ base, fetchImpl: fakeFetch({ ...routes, [`${base}/latest/index-1.json`]: head({ catalogue: undefined }) }) });
  assert.equal(w3.catalogue, null);
  assert.equal(w3.catalogueFailed, false, 'a head without a catalogue is "not published"');

  // A tampered tile index is refused.
  const bad = { ...routes, [`${base}/latest/index-1.json`]: head({ tiles: { sha256: sha, size: tiles.length } }) };
  bad[`${base}/index/1/${sha}.tiles.json.zst`] = tiles;
  await assert.rejects(loadWorld({ base, fetchImpl: fakeFetch(bad) }), /sha256 mismatch/);
  // No head, or the network refuses (as a browser does for a missing CORS header).
  await assert.rejects(loadWorld({ base, fetchImpl: fakeFetch({}) }), (e) => e instanceof CdnError && e.status === 404);
  await assert.rejects(
    loadWorld({ base, fetchImpl: fakeFetch({ [`${base}/latest/index-1.json`]: new TypeError('Failed to fetch') }) }),
    (e) => e instanceof CdnError && /Failed to fetch/.test(e.message),
  );
});

test('loadCatalogueCountry verifies and parses one country file', async () => {
  const base = 'https://cdn.test';
  const bytes = await fixture('catalogue-AT.json.zst');
  const country = { cc: 'AT', file: `${hex(bytes)}.AT.json.zst`, sha256: hex(bytes), size: bytes.length };
  const routes = { [`${base}/catalogue/0/${country.file}`]: bytes };
  const cat = await loadCatalogueCountry(country, { base, fetchImpl: fakeFetch(routes) });
  assert.equal(cat.lines.length, 3);
  await assert.rejects(loadCatalogueCountry({ ...country, size: bytes.length + 1 }, { base, fetchImpl: fakeFetch(routes) }));
});

test('loadMods and getBytes: HTTP errors carry the status, size cap, timeout', async () => {
  const url = 'https://mods.test/v0/index.json';
  const body = JSON.stringify({ index_version: '0.1', packages: {} });
  assert.deepEqual((await loadMods({ url, fetchImpl: fakeFetch({ [url]: body }) })).packages, []);
  await assert.rejects(loadMods({ url, fetchImpl: fakeFetch({ [url]: 503 }) }), (e) => e.status === 503);
  await assert.rejects(getBytes(url, { maxBytes: 5, fetchImpl: fakeFetch({ [url]: body }) }), /larger than/);
  const hang = (u, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(getBytes(url, { timeoutMs: 20, fetchImpl: hang }), /timeout/);
});

test('public/licenses/third-party.txt carries the licence texts of the bundled packages', async () => {
  const notice = await readFile(new URL('../../public/licenses/third-party.txt', import.meta.url), 'utf8');
  for (const pkg of ['leaflet', 'fzstd']) {
    const root = new URL(`../../node_modules/${pkg}/`, import.meta.url);
    const { version } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
    assert.ok(notice.includes(`${pkg} ${version} `), `${pkg} ${version} named (regenerate the file after an update)`);
    assert.ok(notice.includes((await readFile(new URL('LICENSE', root), 'utf8')).trim()), `${pkg} licence text verbatim`);
  }
});

test('line search loads only the catalogue countries with built tiles', () => {
  const c = (cc) => ({ cc });
  const countries = [c('AT'), c('DE'), c('IT')];
  assert.deepEqual(searchCountries(countries, [{ cc: ['AT'] }, { cc: ['AT', 'DE'] }]).map((x) => x.cc), ['AT', 'DE']);
  assert.deepEqual(searchCountries(countries, [{ cc: ['ZZ'] }]).map((x) => x.cc), ['AT', 'DE', 'IT'], 'no match: search all');
  assert.deepEqual(searchCountries([], [{ cc: ['AT'] }]), []);
});

test('catalogueLoader retries only failed countries and reports them as missing', async () => {
  const calls = [];
  let deFails = true;
  const load = async (c) => {
    calls.push(c.cc);
    if (c.cc === 'DE' && deFails) throw new Error('503');
    return { lines: [{ id: `r-${c.cc}` }, { id: 'r-shared' }] };
  };
  const next = catalogueLoader([{ cc: 'AT' }, { cc: 'DE' }], load);
  const first = await next();
  assert.deepEqual(first.missing, ['DE']);
  assert.deepEqual(first.lines.map((l) => l.id), ['r-AT', 'r-shared']);
  deFails = false;
  const second = await next();
  assert.deepEqual(second.missing, []);
  assert.deepEqual(second.lines.map((l) => l.id), ['r-AT', 'r-shared', 'r-DE']);
  await next();
  assert.deepEqual(calls, ['AT', 'DE', 'DE'], 'loaded countries are not fetched again');

  const failing = catalogueLoader([{ cc: 'AT' }], async () => {
    throw new Error('offline');
  });
  await assert.rejects(failing(), /offline/, 'nothing loaded: the search reports an error');
});
