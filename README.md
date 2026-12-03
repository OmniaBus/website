# OmniaBus website

Source of https://omniabus.org (Cloudflare Pages). Code GPL-3.0-or-later, content CC BY-SA 4.0
unless noted (see [Licence](#licence)).

German is the default language (`/`), English lives under `/en/`. No cookies, no tracking, no
third-party requests from the browser.

## Stack: Astro (static output)

[Astro](https://astro.build/) 7, output `static`, no client-side framework. Why Astro over Hugo:

- The build-time data layer (GitHub API, mod index, CDN manifests, docs from another repo)
  is plain JavaScript with tests (`node --test`), and Astro pages consume it directly as typed
  data — no template-language workarounds for fetching, fallbacks or error handling.
- Ships zero JavaScript by default; the only script is a 1 KB colour-scheme toggle.
- Cloudflare Pages has a first-class Astro preset; Node is already in its build image.

## Develop

Requires Node 22.23+ (`.node-version`).

```sh
npm ci
npm run build          # fetch data, then build into dist/
npm run build:offline  # no network: use cached data or fallbacks
npm run dev            # dev server (run `npm run fetch-data` once first)
npm test               # unit tests of the data layer
npm run check-links    # internal links + anchors in dist/ (CI blocks on this)
npm run check-links:external
```

## Build-time data (`scripts/fetch-data.mjs`)

Every source has a timeout and a size limit and **never fails the build**: on error it falls
back to the last good copy in `.cache/data/` (the page shows "cached data from …") or to an
empty state (the page shows a friendly fallback; "not published yet" for HTTP 404, "could not be
loaded" for other errors). The sources are fetched in parallel. `.cache/` survives between runs
in GitHub Actions (actions/cache) and locally, but **not** between Cloudflare Pages builds — set
`GITHUB_TOKEN` there as an encrypted environment variable (read-only access to public repos).

| Source | Where | Page |
|--------|-------|------|
| Changelog | merged PRs of `OmniaBus/omniabus` and `OmniaBus/importer` via the GitHub REST API (anonymous, or `GITHUB_TOKEN`; ETag cache in `.cache/http/` so repeated builds are free) | `/changelog/`, home |
| Docs | sparse shallow clone of `docs/` from `OmniaBus/omniabus`, rendered with `marked`; raw HTML escaped, links rewritten to site pages or GitHub | `/docs/` |
| Mods | `https://cdn-mods.omniabus.org/v0/index.json`, schema `index_version` 0.x from ADR 0015 (draft, omniabus PR #10) | `/mods/` |
| Map/CDN | `https://cdn.omniabus.org/latest/world-<major>.json` → release index (sha256-verified), ADR 0016/0012 (drafts, PRs #11/#8) | `/map/` |
| Screenshots | `public/screenshots/` | home |

Environment overrides: `OMNIA_OFFLINE=1` (or `--offline`), `GITHUB_TOKEN`, `OMNIA_MOD_INDEX_URL`,
`OMNIA_CDN_BASE`, `OMNIA_WORLD_MAJORS` (default `1`).

The roadmap is maintained by hand in `src/views/Roadmap.astro`.

## Screenshots drop folder

Put images into `public/screenshots/` (`.png`, `.jpg`, `.webp`, `.avif`; 16:9 looks best,
≤ 1920 px wide, ideally WebP). They are stored via **Git LFS** (`.gitattributes`). The file
name sets order and caption: `01-harbach-evening.webp` → "harbach evening". While the folder is
empty the home page shows marked placeholders. If a host checks out LFS pointers only, the build
downloads the real files from GitHub and verifies their sha256.

## Deployment

Cloudflare Pages builds `main` directly: build command `npm run build`, output directory `dist`,
`NODE_VERSION=22.23.5`. Security headers are in `public/_headers`. A daily rebuild is triggered by
`.github/workflows/scheduled-rebuild.yml` through the deploy hook in the secret
`CF_PAGES_DEPLOY_HOOK` (optional; skipped when unset).

## CI

`.github/workflows/ci.yml` on every PR and push to `main`: unit tests, full build, internal link
and anchor check (blocking), external link check (informational) and a second build without
network to prove the fallbacks.

## Licence

- Code (scripts, components, layouts, styles, configuration): **GPL-3.0-or-later**, see
  [LICENSE](LICENSE).
- Site content (texts, images in `public/`): **CC BY-SA 4.0** unless noted otherwise.
- Third-party parts keep their own licences: Overpass / Overpass Mono fonts (SIL OFL 1.1),
  documentation pulled from `OmniaBus/omniabus` at build time (licensed there).
