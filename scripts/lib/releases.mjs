// Packages of the game: the newest Stabil and the newest Test release of OmniaBus/omniabus
// (ADR 0021: tags v<X.Y.Z> and test-<build>).
import { githubJson } from './http.mjs';

const REPO_URL = 'https://github.com/OmniaBus/omniabus/';
export const PLATFORMS = ['windows-x86_64', 'linux-x86_64', 'macos-universal'];

/** Does a file of this version belong to the release? v0.4.0: 0.4.0; test-112: 0.4.0-test.112. */
const belongs = (tag, version) => (tag.startsWith('v') ? version === tag.slice(1) : version.endsWith(`-test.${tag.slice(5)}`));

/**
 * One release as the page needs it, or null if files are missing, belong to another release or
 * differ in their version (never offer half a release).
 */
function toRelease(r) {
  const files = {};
  for (const a of Array.isArray(r.assets) ? r.assets : []) {
    const m = /^OmniaBus-(\d+\.\d+\.\d+(?:-test\.\d+)?)-([a-z0-9_-]+)\.(?:zip|tar\.gz)$/.exec(a.name ?? '');
    if (!m || !String(a.browser_download_url).startsWith(`${REPO_URL}releases/download/`)) continue;
    if (!belongs(r.tag_name, m[1])) continue;
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '')?.[1] ?? null;
    files[m[2]] = { version: m[1], name: a.name, url: a.browser_download_url, size: a.size, sha256 };
  }
  if (![...PLATFORMS, 'source'].every((p) => files[p])) return null;
  if (new Set(Object.values(files).map((f) => f.version)).size !== 1) return null;
  return { version: files[PLATFORMS[0]].version, publishedAt: r.published_at, page: r.html_url, files };
}

/** {stable, test}: each the newest complete release or null. */
export function pickReleases(list) {
  const published = (Array.isArray(list) ? list : []).filter((r) => r && !r.draft);
  const newest = (pattern, prerelease, key) =>
    published
      .filter((r) => r.prerelease === prerelease && pattern.test(r.tag_name))
      .sort((a, b) => key(b) - key(a))
      .map(toRelease)
      .find(Boolean) ?? null;
  return {
    stable: newest(/^v\d+\.\d+\.\d+$/, false, (r) => Date.parse(r.published_at)),
    test: newest(/^test-\d+$/, true, (r) => Number(r.tag_name.slice(5))),
  };
}

export async function fetchReleases({ cacheDir }) {
  return pickReleases(await githubJson('https://api.github.com/repos/OmniaBus/omniabus/releases?per_page=50', { cacheDir }));
}
