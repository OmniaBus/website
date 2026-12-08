// Runtime downloads from the CDN: timeout, size cap, sha256 check of content-addressed objects
// (ADR 0019 phase 1: HTTPS + sha256) and zstd decompression. Works in the browser and in Node.
import { decompress } from 'fzstd';
import {
  attributionUrl,
  catalogueFileUrl,
  catalogueIndexUrl,
  parseCatalogue,
  parseCatalogueIndex,
  parseModIndex,
  parseTileIndex,
  parseWorldHead,
  tileIndexUrl,
  MOD_INDEX_URL,
  WORLD_BASE,
  WORLD_HEAD_URL,
} from './cdn.js';

export class CdnError extends Error {
  constructor(message, { status = null } = {}) {
    super(message);
    this.name = 'CdnError';
    this.status = status;
  }
}

/** GET a URL as bytes, with a timeout and a size cap. */
export async function getBytes(url, { timeoutMs = 15000, maxBytes = 32 * 1024 * 1024, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetchImpl(url, { signal: ctrl.signal, credentials: 'omit', mode: 'cors' });
    } catch (err) {
      // Browsers report CORS refusals, DNS and connection failures all as a TypeError.
      throw new CdnError(ctrl.signal.aborted ? `${url}: timeout` : `${url}: ${err.message}`);
    }
    if (!res.ok) throw new CdnError(`${url}: HTTP ${res.status}`, { status: res.status });
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > maxBytes) throw new CdnError(`${url}: larger than ${maxBytes} bytes`);
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.length > maxBytes) throw new CdnError(`${url}: larger than ${maxBytes} bytes`);
    return body;
  } catch (err) {
    if (err instanceof CdnError) throw err;
    throw new CdnError(ctrl.signal.aborted ? `${url}: timeout` : `${url}: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

/** A content-addressed object: size and sha256 must match the reference. */
export async function getVerified(url, { sha256, size = null }, opts = {}) {
  const body = await getBytes(url, { maxBytes: size ?? undefined, ...opts });
  if (size !== null && body.length !== size) throw new CdnError(`${url}: size ${body.length}, expected ${size}`);
  if ((await sha256Hex(body)) !== sha256) throw new CdnError(`${url}: sha256 mismatch`);
  return body;
}

export function unzstd(bytes, maxRaw = 256 * 1024 * 1024) {
  const out = decompress(bytes);
  if (out.length > maxRaw) throw new CdnError(`decompressed size ${out.length} over ${maxRaw}`);
  return out;
}

export async function loadMods({ url = MOD_INDEX_URL, ...opts } = {}) {
  return parseModIndex(json(await getBytes(url, { timeoutMs: 10000, maxBytes: 20 * 1024 * 1024, ...opts })));
}

/** Head + tile index (+ catalogue country list and attribution when the head names them). */
export async function loadWorld({ base = WORLD_BASE, headUrl = base === WORLD_BASE ? WORLD_HEAD_URL : `${base}/latest/index-1.json`, ...opts } = {}) {
  const head = parseWorldHead(json(await getBytes(headUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024, ...opts })));
  const indexBytes = await getVerified(tileIndexUrl(head.tiles.sha256, base), head.tiles, { timeoutMs: 30000, ...opts });
  const index = parseTileIndex(json(unzstd(indexBytes)));
  // The catalogue list and the attribution are extras: the map still works without them.
  const extra = async (r, url, parse) => {
    if (!r) return null;
    try {
      return parse(json(await getVerified(url, r, opts)));
    } catch {
      return null;
    }
  };
  const [catalogue, attribution] = await Promise.all([
    extra(head.catalogue, head.catalogue && catalogueIndexUrl(head.catalogue.sha256, base), parseCatalogueIndex),
    extra(head.attribution, head.attribution && attributionUrl(head.attribution.sha256, base), (a) =>
      Array.isArray(a?.texts) ? a.texts.filter((t) => typeof t === 'string').map((t) => t.slice(0, 512)) : [],
    ),
  ]);
  return { head, index, catalogue, attribution: attribution ?? [] };
}

/** One country of the line catalogue (about 1.5 MB zstd for Austria). */
export async function loadCatalogueCountry(country, { base = WORLD_BASE, ...opts } = {}) {
  const bytes = await getVerified(catalogueFileUrl(country.file, base), { sha256: country.sha256, size: country.size }, {
    timeoutMs: 60000,
    ...opts,
  });
  return parseCatalogue(json(unzstd(bytes)));
}
