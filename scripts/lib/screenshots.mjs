// Screenshot drop folder public/screenshots/ (images via Git LFS).
// Cloudflare Pages may check out LFS files as pointer files; those are resolved here from
// GitHub's LFS media endpoint and verified against the pointer's sha256 and size.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchBytes, sha256Hex } from './http.mjs';

export const SCREENSHOT_EXT = /\.(png|jpe?g|webp|avif)$/i;
// The commit being built (Cloudflare Pages / GitHub Actions), so previews get their own images.
const REF = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || 'main';
const MEDIA_BASE = `https://media.githubusercontent.com/media/OmniaBus/website/${REF}/public/screenshots`;

export function parseLfsPointer(buf) {
  if (buf.length > 1024) return null;
  const text = buf.toString('utf8');
  if (!text.startsWith('version https://git-lfs.github.com/spec/v1')) return null;
  const oid = /^oid sha256:([0-9a-f]{64})$/m.exec(text)?.[1];
  const size = Number(/^size (\d+)$/m.exec(text)?.[1]);
  return oid && Number.isFinite(size) ? { oid, size } : null;
}

/** Caption from a file name like "03-harbach-evening.webp" -> "harbach evening". */
export function captionFromFile(file) {
  return path
    .basename(file, path.extname(file))
    .replace(/^\d+[-_ ]*/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
}

/** Optional captions.json next to the images: {"01-x.webp": {"de": "…", "en": "…"}}. */
async function readCaptions(dir, log) {
  try {
    const parsed = JSON.parse(await readFile(path.join(dir, 'captions.json'), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    if (err.code !== 'ENOENT') log(`screenshots: captions.json ignored (${err.message})`);
    return {};
  }
}

export async function collectScreenshots(dir, { offline = false, log = console.log } = {}) {
  let names;
  try {
    names = (await readdir(dir)).filter((n) => SCREENSHOT_EXT.test(n)).sort();
  } catch {
    return [];
  }
  const captions = await readCaptions(dir, log);
  // Up to 4 downloads at a time; the order of the result follows the file names.
  const results = [];
  for (let i = 0; i < names.length; i += 4) {
    results.push(...(await Promise.all(names.slice(i, i + 4).map((name) => resolveOne(dir, name, { offline, log, captions })))));
  }
  return results.filter(Boolean);
}

/** One screenshot entry, or null when an LFS pointer cannot be resolved. */
async function resolveOne(dir, name, { offline, log, captions }) {
  const file = path.join(dir, name);
  const pointer = parseLfsPointer(await readFile(file));
  if (pointer) {
    if (offline) {
      log(`screenshots: ${name} is an LFS pointer (offline, skipped)`);
      return null;
    }
    try {
      const { body } = await fetchBytes(`${MEDIA_BASE}/${encodeURIComponent(name)}`, {
        timeoutMs: 30000,
        maxBytes: pointer.size + 1,
      });
      if (body.length !== pointer.size || sha256Hex(body) !== pointer.oid) throw new Error('LFS object does not match pointer');
      await writeFile(file, body);
      log(`screenshots: ${name} resolved from LFS`);
    } catch (err) {
      log(`screenshots: ${name} skipped (${err.message})`);
      return null;
    }
  }
  const fallback = captionFromFile(name);
  const c = captions[name] ?? {};
  const text = (v) => (typeof v === 'string' && v.trim() ? v.slice(0, 200) : fallback);
  return { file: name, caption: { de: text(c.de), en: text(c.en) } };
}
