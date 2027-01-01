# OmniaBus website

Source of https://omniabus.org (Cloudflare Pages). Code GPL-3.0-or-later, content CC BY-SA 4.0
unless noted (see [Licence](#licence)).

German is the default language (`/`), English lives under `/en/`. No cookies, no tracking. The
only third-party requests from the browser are the OpenStreetMap base-map images on `/map/`.

## Stack: Astro (static output)

[Astro](https://astro.build/) 7, output `static`, no client-side framework. Why Astro over Hugo:

- The build-time data layer (GitHub API, mod index, CDN manifests, docs from another repo)
  is plain JavaScript with tests (`node --test`), and Astro pages consume it directly as typed
  data — no template-language workarounds for fetching, fallbacks or error handling.
- Ships zero JavaScript by default; besides the 1 KB colour-scheme toggle only the Mods and Map
  pages load a script (see below).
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
| Downloads | newest Stabil and Test release of `OmniaBus/omniabus` via the GitHub REST API (ADR 0021) | `/download/` |
| Docs | sparse shallow clone of `docs/` from `OmniaBus/omniabus`, rendered with `marked`; raw HTML escaped, links rewritten to site pages or GitHub | `/docs/` |
| Screenshots | `public/screenshots/` (+ `captions.json`) | home |

Environment overrides: `OMNIA_OFFLINE=1` (or `--offline`), `GITHUB_TOKEN`.

## Runtime data (`src/scripts/`)

The Mods and Map pages fetch their data **in the browser on every visit**, so new mods, tiles and
lines show up without a rebuild:

| Data | Source | Page |
|------|--------|------|
| Mod list | `https://cdn-mods.omniabus.org/v0/index.json` (ADR 0015, `index_version` 0.x) | `/mods/` |
| Tile status | `https://cdn.omniabus.org/latest/index-1.json` → `index/1/<sha>.tiles.json.zst` (ADR 0019) | `/map/` |
| Line search | catalogue index + `catalogue/0/<sha>.<CC>.json.zst`, loaded on first use of the search (~1.5 MB for AT) | `/map/` |
| Base map | `https://tile.openstreetmap.org` via Leaflet ([tile usage policy](https://operations.osmfoundation.org/policies/tiles/)) | `/map/` |

`cdn.js` is pure parsing (tested with `node --test`, fixtures cut from the live CDN in
`scripts/test/fixtures/`), `cdn-fetch.js` downloads with timeout and size cap, checks size and
sha256 of every content-addressed object and decompresses zstd with
[fzstd](https://github.com/101arrowz/fzstd) (MIT). When the CDN cannot be reached the pages show
a message with a retry button; the rest of the page keeps working.

**CORS:** browsers only allow these requests when the CDN answers with
`Access-Control-Allow-Origin`. Both R2 buckets need a CORS policy (GET/HEAD, origin `*` — the data
is public and has no credentials):

```json
[{ "AllowedOrigins": ["*"], "AllowedMethods": ["GET", "HEAD"], "MaxAgeSeconds": 86400 }]
```

The Content-Security-Policy in `public/_headers` allows exactly these hosts (`connect-src` for the
two CDN hosts, `img-src` for the OSM tiles).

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
`.github/workflows/scheduled-rebuild.yml` (for the changelog and docs) through the deploy hook in the secret
`CF_PAGES_DEPLOY_HOOK` (skipped when unset).

**Needed before the first release of the game:** `/download/` shows the releases that existed when the site was built, so
without the hook new versions never appear and links to deleted Test builds (the newest 7 are kept) break. After a Stabil
release run *Actions → Scheduled rebuild → Run workflow* so that it shows at once instead of the next morning.

## CI

`.github/workflows/ci.yml` on every PR and push to `main`: unit tests, full build, internal link
and anchor check (blocking), external link check (informational) and a second build without
network to prove the fallbacks.

## Licence

- Code (scripts, components, layouts, styles, configuration): **GPL-3.0-or-later**, see
  [LICENSE](LICENSE).
- Site content (texts, images in `public/`): **CC BY-SA 4.0** unless noted otherwise.
- Third-party parts keep their own licences: Overpass / Overpass Mono fonts (SIL OFL 1.1),
  documentation pulled from `OmniaBus/omniabus` at build time (licensed there), Leaflet
  (BSD-2-Clause) and fzstd (MIT). Their licence texts are in `public/licenses/third-party.txt`;
  `npm test` checks it against `node_modules`, so regenerate it after a version bump.
