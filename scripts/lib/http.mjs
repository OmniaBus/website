// Small HTTP helpers for the build-time data fetch: hard timeouts, a size cap and
// conditional GitHub requests (a 304 does not count against the API rate limit).
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const USER_AGENT = 'omniabus-website-build (+https://omniabus.org)';
const MAX_REDIRECTS = 5;

export class FetchError extends Error {
  constructor(message, { status, rateLimited = false } = {}) {
    super(message);
    this.name = 'FetchError';
    this.status = status;
    this.rateLimited = rateLimited;
  }
}

/**
 * GET a URL and return { status, headers, body: Buffer }.
 * Throws FetchError on network errors, timeouts, non-2xx/304 answers and bodies over maxBytes.
 */
export async function fetchBytes(url, { timeoutMs = 15000, maxBytes = 5 * 1024 * 1024, headers = {} } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  let res;
  let hopHeaders = { 'User-Agent': USER_AGENT, ...headers };
  // Redirects are followed by hand so that every hop must be https (no downgrade anywhere).
  for (let current = url, hop = 0; ; hop++) {
    if (!/^https:\/\//.test(current)) throw new FetchError(`${url}: refusing non-https URL ${current}`);
    try {
      res = await fetch(current, { headers: hopHeaders, redirect: 'manual', signal });
    } catch (err) {
      throw new FetchError(`${url}: ${err.name === 'TimeoutError' ? `timeout after ${timeoutMs} ms` : err.message}`);
    }
    if (![301, 302, 303, 307, 308].includes(res.status)) break;
    const location = res.headers.get('location');
    await res.body?.cancel();
    if (!location || hop >= MAX_REDIRECTS) throw new FetchError(`${url}: bad or too many redirects`);
    const next = new URL(location, current);
    // Like fetch's own redirect handling: credentials never follow to another origin.
    if (next.origin !== new URL(current).origin) {
      const { Authorization, authorization, 'If-None-Match': _etag, ...rest } = hopHeaders;
      hopHeaders = rest;
    }
    current = next.href;
  }
  if (res.status === 304) return { status: 304, headers: res.headers, body: Buffer.alloc(0) };
  if (!res.ok) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    const rateLimited = res.status === 429 || (res.status === 403 && remaining === '0');
    await res.body?.cancel();
    throw new FetchError(`${url}: HTTP ${res.status}${rateLimited ? ' (rate limited)' : ''}`, {
      status: res.status,
      rateLimited,
    });
  }
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    await res.body?.cancel();
    throw new FetchError(`${url}: body of ${declared} bytes exceeds limit ${maxBytes}`);
  }
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > maxBytes) throw new FetchError(`${url}: body exceeds limit ${maxBytes}`);
      chunks.push(chunk);
    }
  } catch (err) {
    if (err instanceof FetchError) throw err;
    throw new FetchError(`${url}: ${err.name === 'TimeoutError' ? `timeout after ${timeoutMs} ms` : err.message}`);
  }
  return { status: res.status, headers: res.headers, body: Buffer.concat(chunks) };
}

export async function fetchJson(url, options) {
  const { body } = await fetchBytes(url, options);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch (err) {
    throw new FetchError(`${url}: invalid JSON (${err.message})`);
  }
}

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * GitHub REST GET with an on-disk ETag cache. Uses GITHUB_TOKEN when set (CI), works
 * anonymously otherwise (60 requests/hour; 304 answers are free).
 */
export async function githubJson(url, { cacheDir, timeoutMs = 15000 } = {}) {
  const cacheFile = cacheDir ? path.join(cacheDir, `${sha256Hex(Buffer.from(url)).slice(0, 32)}.json`) : null;
  let cached = null;
  if (cacheFile) {
    try {
      cached = JSON.parse(await readFile(cacheFile, 'utf8'));
    } catch {
      cached = null;
    }
  }
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  if (cached?.etag) headers['If-None-Match'] = cached.etag;
  const res = await fetchBytes(url, { timeoutMs, headers, maxBytes: 10 * 1024 * 1024 });
  if (res.status === 304 && cached) return cached.data;
  let data;
  try {
    data = JSON.parse(res.body.toString('utf8'));
  } catch (err) {
    throw new FetchError(`${url}: invalid JSON (${err.message})`);
  }
  const etag = res.headers.get('etag');
  if (cacheFile && etag) {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(cacheFile, JSON.stringify({ etag, data }));
  }
  return data;
}
