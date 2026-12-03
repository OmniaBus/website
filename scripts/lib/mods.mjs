// Mods page: the compact mod index of ADR 0015 (draft schema docs/formats/mod-index-v0/
// in OmniaBus/omniabus PR #10), index_version 0.x.
import { fetchJson } from './http.mjs';

export const MOD_INDEX_URL = 'https://cdn-mods.omniabus.org/v0/index.json';

const str = (v, max = 4096) => (typeof v === 'string' ? v.slice(0, max) : null);
const httpsUrl = (v) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) ? v : null);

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

/** Validate the index shape and reduce it to one display row per package (newest usable version). */
export function parseModIndex(index) {
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw new Error('mod index is not an object');
  if (typeof index.index_version !== 'string' || !index.index_version.startsWith('0.')) {
    throw new Error(`unsupported index_version ${JSON.stringify(index.index_version)}`);
  }
  if (!index.packages || typeof index.packages !== 'object' || Array.isArray(index.packages)) {
    throw new Error('mod index has no packages object');
  }
  const packages = [];
  for (const [id, pkg] of Object.entries(index.packages)) {
    const versions = pkg && typeof pkg.versions === 'object' && !Array.isArray(pkg.versions) ? pkg.versions : {};
    const usable = Object.entries(versions)
      .filter(([, v]) => v && typeof v === 'object' && !v.yanked && !v.withdrawn)
      .sort(([a], [b]) => compareVersions(b, a));
    if (!usable.length) continue;
    const [version, v] = usable[0];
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

export async function fetchMods({ url = MOD_INDEX_URL } = {}) {
  return { url, ...parseModIndex(await fetchJson(url, { timeoutMs: 10000, maxBytes: 20 * 1024 * 1024 })) };
}
