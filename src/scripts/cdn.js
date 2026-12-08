// Pure parsing of the CDN data the browser loads at runtime (no DOM, no network), so the same
// code runs in the page and in the unit tests (`node --test`, scripts/test/cdn.test.mjs).
//
// World: ADR 0019 of OmniaBus/omniabus (head latest/index-1.json, tile index, line catalogue).
// Mods: ADR 0015 mod index (docs/formats/mod-index-v0/ in OmniaBus/omniabus).

export const WORLD_BASE = 'https://cdn.omniabus.org';
export const MOD_BASE = 'https://cdn-mods.omniabus.org/v0';
export const MOD_INDEX_URL = `${MOD_BASE}/index.json`;
export const WORLD_HEAD_URL = `${WORLD_BASE}/latest/index-1.json`;

const SHA256 = /^[0-9a-f]{64}$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 4096) => (typeof v === 'string' ? v.slice(0, max) : null);
const int = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const httpsUrl = (v) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) ? v : null);

/** A reference to a content-addressed object: {sha256, size}. */
function ref(v, what) {
  if (!isObj(v) || typeof v.sha256 !== 'string' || !SHA256.test(v.sha256)) throw new Error(`${what}: no valid sha256`);
  return { sha256: v.sha256, size: int(v.size), rawSize: int(v.raw_size) };
}

// ---------------------------------------------------------------------------------------------
// Mods

/** Compare MAJOR.MINOR.PATCH[-pre] versions; a pre-release sorts before its release. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre] = String(v).split('+')[0].split(/-(.*)/s);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  // SemVer: dot-separated identifiers, numeric ones compared as numbers and lower than text.
  const xs = x.pre.split('.');
  const ys = y.pre.split('.');
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    if (xs[i] === undefined) return -1;
    if (ys[i] === undefined) return 1;
    const xn = /^\d+$/.test(xs[i]);
    const yn = /^\d+$/.test(ys[i]);
    if (xn && yn) {
      const d = Number(xs[i]) - Number(ys[i]);
      if (d) return d;
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (xs[i] !== ys[i]) {
      return xs[i] < ys[i] ? -1 : 1;
    }
  }
  return 0;
}

/** Validate the mod index and reduce it to one display row per package (newest usable version). */
export function parseModIndex(index, { base = MOD_BASE } = {}) {
  if (!isObj(index)) throw new Error('mod index is not an object');
  if (typeof index.index_version !== 'string' || !index.index_version.startsWith('0.')) {
    throw new Error(`unsupported index_version ${JSON.stringify(index.index_version)}`);
  }
  if (!isObj(index.packages)) throw new Error('mod index has no packages object');
  const packages = [];
  for (const [id, pkg] of Object.entries(index.packages)) {
    const versions = isObj(pkg?.versions) ? pkg.versions : {};
    const usable = Object.entries(versions)
      .filter(([, v]) => isObj(v) && !v.yanked && !v.withdrawn)
      .sort(([a], [b]) => compareVersions(b, a));
    if (!usable.length) continue;
    const [version, v] = usable[0];
    const sha = typeof v.sha256 === 'string' && SHA256.test(v.sha256) ? v.sha256 : null;
    packages.push({
      id: str(id, 200),
      name: str(v.name, 128) ?? id,
      version: str(version, 64),
      type: str(v.type, 32),
      kind: str(v.kind, 32),
      license: str(v.license, 512),
      authors: Array.isArray(v.authors) ? v.authors.filter((a) => typeof a === 'string').map((a) => a.slice(0, 256)).slice(0, 64) : [],
      description: str(v.description),
      homepage: httpsUrl(v.homepage),
      gameVersion: str(v.game_version, 64),
      size: int(v.size),
      archive: sha ? `${base}/packages/${sha}.zip` : null,
      versions: usable.length,
    });
  }
  packages.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return {
    indexVersion: index.index_version,
    release: Number.isInteger(index.release) ? index.release : null,
    generated: str(index.generated, 64),
    packages,
  };
}

// ---------------------------------------------------------------------------------------------
// World: head, tile index, line catalogue (ADR 0019)

/** WebMercator (slippy-map) tile -> WGS84 bounds in degrees. */
export function tileBounds(z, x, y) {
  const n = 2 ** z;
  const lon = (i) => (i / n) * 360 - 180;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return { west: lon(x), east: lon(x + 1), north: lat(y), south: lat(y + 1) };
}

/** latest/index-1.json. Unknown fields are ignored; catalogue and overview are optional. */
export function parseWorldHead(head) {
  if (!isObj(head)) throw new Error('head is not an object');
  if (head.format !== 'omniabus-world-head') throw new Error(`unexpected head format ${JSON.stringify(head.format)}`);
  if (head.major !== 1) throw new Error(`unsupported major ${JSON.stringify(head.major)}`);
  if (head.shards !== undefined && head.tiles === undefined) {
    // Sharded indexes (ADR 0019 §3) are not read by the website yet.
    throw new Error('sharded tile index is not supported by this page yet');
  }
  return {
    generation: int(head.generation),
    generated: str(head.generated, 64),
    minGame: str(head.min_game, 32),
    tiles: ref(head.tiles, 'head.tiles'),
    catalogue: head.catalogue === undefined ? null : ref(head.catalogue, 'head.catalogue'),
    attribution: head.attribution === undefined ? null : ref(head.attribution, 'head.attribution'),
  };
}

export const tileIndexUrl = (sha, base = WORLD_BASE) => `${base}/index/1/${sha}.tiles.json.zst`;
export const catalogueIndexUrl = (sha, base = WORLD_BASE) => `${base}/catalogue/0/${sha}.index.json`;
export const catalogueFileUrl = (file, base = WORLD_BASE) => `${base}/catalogue/0/${file}`;
export const attributionUrl = (sha, base = WORLD_BASE) => `${base}/attribution/${sha}.json`;

const TILE_ID = /^(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/;

function parseTileId(id) {
  const m = TILE_ID.exec(id);
  if (!m) return null;
  const [z, x, y] = m.slice(1).map(Number);
  return x < 2 ** z && y < 2 ** z ? { z, x, y } : null;
}

/** Build date from a build id like "b20261208-0015-a1" -> "2026-12-08", else null. */
export function buildDate(b) {
  const m = /^b(\d{4})(\d{2})(\d{2})-/.exec(b ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** The decompressed tile index (omniabus-tile-index v1). */
export function parseTileIndex(index) {
  if (!isObj(index) || index.format !== 'omniabus-tile-index') throw new Error('not an omniabus-tile-index');
  if (index.format_version !== 1) throw new Error(`unsupported tile index format_version ${JSON.stringify(index.format_version)}`);
  if (!isObj(index.tiles)) throw new Error('tile index has no tiles object');
  const builds = {};
  for (const [b, info] of Object.entries(isObj(index.builds) ? index.builds : {})) {
    const snapshots = [];
    for (const area of Object.values(isObj(info?.inputs) ? info.inputs : {})) {
      for (const o of Array.isArray(area?.osm) ? area.osm : []) if (typeof o?.snapshot === 'string') snapshots.push(o.snapshot.slice(0, 32));
    }
    builds[b] = { importer: str(info?.importer, 128), osmSnapshots: [...new Set(snapshots)].sort() };
  }
  const tiles = [];
  for (const [id, e] of Object.entries(index.tiles)) {
    const pos = parseTileId(id);
    if (!pos || !isObj(e)) continue;
    let size = 0;
    let rawSize = 0;
    const parts = [];
    for (const [name, p] of Object.entries(isObj(e.parts) ? e.parts : {})) {
      size += int(p?.size) ?? 0;
      rawSize += int(p?.raw_size) ?? 0;
      parts.push(name.slice(0, 64));
    }
    tiles.push({
      id,
      ...pos,
      v: int(e.v),
      fmt: str(e.fmt, 16),
      minGame: str(e.min_game, 32),
      cc: Array.isArray(e.cc) ? e.cc.filter((c) => typeof c === 'string').map((c) => c.slice(0, 2)) : [],
      build: str(e.b, 64),
      size,
      rawSize,
      parts: parts.sort(),
      bounds: tileBounds(pos.z, pos.x, pos.y),
    });
  }
  tiles.sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
  const retired = [];
  for (const [id, lastV] of Object.entries(isObj(index.retired) ? index.retired : {})) {
    const pos = parseTileId(id);
    if (pos) retired.push({ id, ...pos, lastV: int(lastV), bounds: tileBounds(pos.z, pos.x, pos.y) });
  }
  return { generation: int(index.generation), tiles, retired, builds };
}

/** Catalogue tile lists are [x0, y0, dx1, dy1, ...] (z14, deltas after the first) -> "14/x/y" ids. */
export function decodeTileList(list) {
  const ids = [];
  if (!Array.isArray(list)) return ids;
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < list.length; i += 2) {
    if (!Number.isInteger(list[i]) || !Number.isInteger(list[i + 1])) break;
    x = i === 0 ? list[i] : x + list[i];
    y = i === 0 ? list[i + 1] : y + list[i + 1];
    ids.push(`14/${x}/${y}`);
  }
  return ids;
}

/** catalogue/0/<sha>.index.json: the country list. */
export function parseCatalogueIndex(index) {
  if (!isObj(index) || index.format !== 'omniabus-line-catalogue-index') throw new Error('not a line catalogue index');
  if (typeof index.format_version !== 'string' || !index.format_version.startsWith('0.')) {
    throw new Error(`unsupported catalogue format_version ${JSON.stringify(index.format_version)}`);
  }
  const countries = [];
  for (const c of Array.isArray(index.countries) ? index.countries : []) {
    if (!isObj(c) || typeof c.cc !== 'string' || typeof c.file !== 'string' || !/^[0-9a-f]{64}\.[A-Z]{2}\.json\.zst$/.test(c.file)) continue;
    if (typeof c.sha256 !== 'string' || !SHA256.test(c.sha256)) continue;
    countries.push({
      cc: c.cc.slice(0, 2),
      name: str(c.name, 128) ?? c.cc,
      names: isObj(c.names) ? Object.fromEntries(Object.entries(c.names).filter(([, v]) => typeof v === 'string')) : {},
      lines: int(c.lines),
      file: c.file,
      sha256: c.sha256,
      size: int(c.size),
      rawSize: int(c.raw_size),
    });
  }
  return { snapshot: str(index.snapshot, 64), countries };
}

const e6 = (v) => (Number.isInteger(v) ? v / 1e6 : null);
const fold = (s) => s.toLocaleLowerCase('de').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** One country file (omniabus-line-catalogue 0.x) -> lines ready for search and drawing. */
export function parseCatalogue(cat) {
  if (!isObj(cat) || cat.format !== 'omniabus-line-catalogue') throw new Error('not a line catalogue');
  if (typeof cat.format_version !== 'string' || !cat.format_version.startsWith('0.')) {
    throw new Error(`unsupported catalogue format_version ${JSON.stringify(cat.format_version)}`);
  }
  const stops = (Array.isArray(cat.stops) ? cat.stops : []).map((s) =>
    Array.isArray(s) ? { name: str(s[0], 256) ?? '', lat: e6(s[1]), lon: e6(s[2]) } : { name: '', lat: null, lon: null },
  );
  const regions = (Array.isArray(cat.regions) ? cat.regions : []).map((r) => str(r?.name, 128) ?? '');
  const lines = [];
  for (const l of Array.isArray(cat.lines) ? cat.lines : []) {
    if (!isObj(l) || typeof l.id !== 'string') continue;
    const bb = Array.isArray(l.bbox) && l.bbox.length === 4 && l.bbox.every(Number.isInteger) ? l.bbox : null;
    const variants = [];
    for (const v of Array.isArray(l.variants) ? l.variants : []) {
      if (!isObj(v)) continue;
      const vStops = (Array.isArray(v.stops) ? v.stops : []).map((i) => stops[i]).filter((s) => s && s.lat !== null && s.lon !== null);
      variants.push({
        relation: int(v.relation),
        name: str(v.name, 256) ?? '',
        from: str(v.from, 256) ?? '',
        to: str(v.to, 256) ?? '',
        lengthM: int(v.length_m),
        climbM: int(v.climb_m),
        issues: Array.isArray(v.issues) ? v.issues.filter((i) => typeof i === 'string') : [],
        stops: vStops,
        tiles: decodeTileList(v.tiles),
      });
    }
    const region = Number.isInteger(l.region) && l.region >= 0 ? regions[l.region] ?? '' : '';
    const line = {
      id: l.id.slice(0, 32),
      mode: str(l.mode, 16) ?? '',
      ref: str(l.ref, 64) ?? '',
      name: str(l.name, 256) ?? '',
      network: str(l.network, 256) ?? '',
      operator: str(l.operator, 256) ?? '',
      colour: typeof l.colour === 'string' && /^#[0-9A-Fa-f]{6}$/.test(l.colour) ? l.colour : null,
      region,
      lengthM: int(l.length_m),
      stopCount: int(l.stop_count),
      bbox: bb ? { south: bb[0] / 1e6, west: bb[1] / 1e6, north: bb[2] / 1e6, east: bb[3] / 1e6 } : null,
      variants,
    };
    const words = [line.ref, line.name, line.network, line.operator, region];
    for (const v of variants) words.push(v.from, v.to, ...v.stops.map((s) => s.name));
    line.search = fold(words.join('\n'));
    line.refKey = fold(line.ref);
    lines.push(line);
  }
  return { cc: str(cat.cc, 2), snapshot: str(cat.snapshot, 64), lines };
}

/** Lines matching every word of the query; exact ref first, then ref prefix, then the rest. */
export function searchLines(lines, query, limit = 50) {
  const q = fold(String(query ?? '').trim());
  if (!q) return [];
  const words = q.split(/\s+/);
  const rank = (l) => (l.refKey === q ? 0 : l.refKey.startsWith(q) ? 1 : words.some((w) => l.refKey === w) ? 2 : 3);
  return lines
    .filter((l) => words.every((w) => l.search.includes(w)))
    .map((l) => [rank(l), l])
    .sort(
      ([ra, a], [rb, b]) =>
        ra - rb || a.ref.localeCompare(b.ref, 'de', { numeric: true }) || a.name.localeCompare(b.name, 'de') || a.id.localeCompare(b.id),
    )
    .slice(0, limit)
    .map(([, l]) => l);
}

/**
 * How many of a line's tiles (all variants, route + 1 ring) are built in the tile index. A variant
 * is drivable when all of its tiles are built (ADR 0019 §5: the game downloads them on demand).
 */
export function lineCoverage(line, builtIds) {
  const all = new Set(line.variants.flatMap((v) => v.tiles));
  let built = 0;
  for (const id of all) if (builtIds.has(id)) built++;
  const drivable = line.variants.filter((v) => v.tiles.length > 0 && v.tiles.every((id) => builtIds.has(id))).length;
  return { total: all.size, built, drivable };
}

/**
 * Catalogue countries worth downloading for the line search: those with built tiles (only their
 * lines can be drivable). The worldwide catalogue (ADR 0017) would be far too big to load whole;
 * without any built tile in a listed country, all countries are searched.
 */
export function searchCountries(countries, tiles) {
  const built = new Set(tiles.flatMap((t) => t.cc));
  const withTiles = countries.filter((c) => built.has(c.cc));
  return withTiles.length ? withTiles : countries;
}
