// Docs section: Markdown from docs/ of the omniabus repo, rendered to HTML at build time.
import { spawnSync } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { Marked } from 'marked';

export const DOCS_REPO = 'OmniaBus/omniabus';
export const DOCS_BRANCH = 'main';
const REPO_URL = `https://github.com/${DOCS_REPO}`;

/** Sparse, shallow clone of docs/ only. Throws on failure (caller falls back). */
export async function cloneDocs(targetDir, { timeoutMs = 120000 } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
  const run = (args, cwd) => {
    const r = spawnSync('git', args, { cwd, env, timeout: timeoutMs, encoding: 'utf8' });
    if (r.error) throw new Error(`git ${args[0]}: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || '').trim()}`);
    return r.stdout;
  };
  await rm(targetDir, { recursive: true, force: true });
  run(['clone', '--depth', '1', '--filter=blob:none', '--sparse', '--branch', DOCS_BRANCH, `${REPO_URL}.git`, targetDir]);
  run(['sparse-checkout', 'set', 'docs'], targetDir);
  return run(['rev-parse', 'HEAD'], targetDir).trim();
}

async function listMarkdown(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listMarkdown(full, base)));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** docs-relative path ("decisions/0001-x.md", "decisions/README.md") -> page slug ("decisions/0001-x", "decisions"). */
export function slugFor(relPath) {
  const noExt = relPath.replace(/\.md$/i, '');
  if (/(^|\/)README$/i.test(noExt)) return noExt.replace(/\/?README$/i, '') || 'overview';
  return noExt;
}

export function headingId(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/**
 * Rewrite a link found in docs/<fromRel> so it works on the website:
 * - links to other rendered docs become relative page URLs (work under / and /en/),
 * - other repo-relative links point to GitHub,
 * - absolute URLs, anchors and mailto stay; anything else (javascript:, data:) is dropped.
 */
export function rewriteHref(href, fromRel, docSlugs, { image = false } = {}) {
  if (!href) return '';
  if (href.startsWith('#')) return href;
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return '';
  const [rawPath, ...rest] = href.split('#');
  const anchor = rest.length ? `#${rest.join('#')}` : '';
  const fromDir = path.posix.dirname(`docs/${fromRel}`);
  const target = rawPath.startsWith('/') ? rawPath.slice(1) : path.posix.normalize(path.posix.join(fromDir, rawPath));
  if (target.startsWith('..')) return '';
  if (image) return `${REPO_URL}/blob/${DOCS_BRANCH}/${encodeURI(target)}`;
  if (target.startsWith('docs/') && /\.md$/i.test(target)) {
    const targetSlug = slugFor(target.slice('docs/'.length));
    if (docSlugs.has(targetSlug)) {
      const fromPage = `/${slugFor(fromRel)}`;
      const rel = path.posix.relative(fromPage, `/${targetSlug}`);
      return `${rel === '' ? '.' : rel}/${anchor}`;
    }
  }
  const kind = target.endsWith('/') || !path.posix.extname(target) ? 'tree' : 'blob';
  return `${REPO_URL}/${kind}/${DOCS_BRANCH}/${encodeURI(target.replace(/\/$/, ''))}${anchor}`;
}

/** Render one Markdown document. Raw HTML in the source is escaped, never passed through. */
export function renderDoc(markdown, relPath, docSlugs) {
  const usedIds = new Map();
  let title = null;
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        if (depth === 1 && title === null) {
          title = text.replace(/[*_`]/g, '');
          return '';
        }
        let id = headingId(text) || 'section';
        const n = usedIds.get(id) ?? 0;
        usedIds.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      link({ href, title: linkTitle, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const url = rewriteHref(href, relPath, docSlugs);
        if (!url) return inner;
        const t = linkTitle ? ` title="${escapeHtml(linkTitle)}"` : '';
        const ext = /^https?:/i.test(url) ? ' rel="noopener"' : '';
        return `<a href="${escapeHtml(url)}"${t}${ext}>${inner}</a>`;
      },
      // Images are linked, not embedded: the site loads nothing from third-party hosts.
      image({ href, text }) {
        const url = rewriteHref(href, relPath, docSlugs, { image: true });
        const label = escapeHtml(text || href);
        return url ? `<a href="${escapeHtml(url)}" rel="noopener">${label}</a>` : label;
      },
    },
  });
  const html = marked.parse(markdown);
  const status = /^\s*[-*]\s*\*\*Status:\*\*\s*(.+)$/im.exec(markdown)?.[1]?.trim() ?? null;
  const date = /^\s*[-*]\s*\*\*Date:\*\*\s*(.+)$/im.exec(markdown)?.[1]?.trim() ?? null;
  return { title: title ?? slugFor(relPath), status, date, html };
}

function sectionOf(slug) {
  if (slug === 'decisions' || slug.startsWith('decisions/')) return 'decisions';
  if (slug.startsWith('formats/') || slug === 'formats') return 'formats';
  return 'general';
}

function sortKey(doc) {
  const order = { decisions: 0, formats: 1, general: 2 };
  // section index pages (README) first within their section
  const isIndex = doc.slug === doc.section ? 0 : 1;
  return `${order[doc.section]}-${isIndex}-${doc.slug}`;
}

export async function renderDocsDir(docsDir, { commit } = {}) {
  const files = (await listMarkdown(docsDir)).sort();
  const slugs = new Set(files.map(slugFor));
  const docs = [];
  for (const rel of files) {
    const md = await readFile(path.join(docsDir, rel), 'utf8');
    const slug = slugFor(rel);
    docs.push({
      slug,
      section: sectionOf(slug),
      source: `${REPO_URL}/blob/${commit ?? DOCS_BRANCH}/docs/${rel}`,
      ...renderDoc(md, rel, slugs),
    });
  }
  return docs.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
}
