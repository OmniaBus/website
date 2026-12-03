// Map/CDN status: the phase-1 world head and release index on cdn.omniabus.org
// (ADR 0016 draft, OmniaBus/omniabus PR #11; grid from ADR 0012 draft, PR #8).
import { FetchError, fetchBytes, fetchJson, sha256Hex } from './http.mjs';

export const CDN_BASE = 'https://cdn.omniabus.org';
const SHA256 = /^[0-9a-f]{64}$/;

/** WebMercator (slippy-map) tile -> WGS84 bounds in degrees. */
export function tileBounds(z, x, y) {
  const n = 2 ** z;
  const lon = (i) => (i / n) * 360 - 180;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return { west: lon(x), east: lon(x + 1), north: lat(y), south: lat(y + 1) };
}

export function parseHead(head, major) {
  if (!head || typeof head !== 'object') throw new Error('head is not an object');
  if (head.channel !== undefined && head.channel !== 'world') throw new Error(`unexpected channel ${head.channel}`);
  const sha = head.release_index?.sha256;
  if (typeof sha !== 'string' || !SHA256.test(sha)) throw new Error('head has no valid release_index.sha256');
  return {
    major,
    release: Number.isInteger(head.release) ? head.release : null,
    generated: typeof head.generated === 'string' ? head.generated.slice(0, 64) : null,
    releaseIndexSha256: sha,
    mirrors: Array.isArray(head.mirrors) ? head.mirrors.length : 0,
  };
}

export function parseReleaseIndex(ri) {
  if (!ri || typeof ri !== 'object' || !ri.regions || typeof ri.regions !== 'object') {
    throw new Error('release index has no regions object');
  }
  const regions = [];
  for (const [key, val] of Object.entries(ri.regions)) {
    const m = /^(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/.exec(key);
    if (!m) continue;
    const [z, x, y] = m.slice(1).map(Number);
    if (x >= 2 ** z || y >= 2 ** z) continue;
    regions.push({ key, z, x, y, size: Number.isInteger(val?.size) ? val.size : null, bounds: tileBounds(z, x, y) });
  }
  regions.sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
  const packs = ri.packs && typeof ri.packs === 'object' ? Object.keys(ri.packs).length : 0;
  return { regions, packs };
}

export async function fetchWorld({ base = CDN_BASE, majors = ['1'] } = {}) {
  const channels = [];
  for (const major of majors) {
    let head;
    try {
      head = parseHead(await fetchJson(`${base}/latest/world-${major}.json`, { timeoutMs: 10000, maxBytes: 1024 * 1024 }), major);
    } catch (err) {
      if (err.status === 404) continue; // this format major is not published
      throw err;
    }
    const url = `${base}/releases/${major}/${head.releaseIndexSha256}.json`;
    try {
      const { body } = await fetchBytes(url, { timeoutMs: 20000, maxBytes: 50 * 1024 * 1024 });
      if (sha256Hex(body) !== head.releaseIndexSha256) throw new Error('sha256 mismatch');
      channels.push({ ...head, ...parseReleaseIndex(JSON.parse(body.toString('utf8'))) });
    } catch (err) {
      // A published head whose release index is missing or broken is an error, not "not published".
      throw new Error(`${url}: ${err.message}`);
    }
  }
  if (!channels.length) throw new FetchError('no world head published', { status: 404 });
  return { base, channels };
}
