// Mods page: the mod index from cdn-mods.omniabus.org, loaded in the browser on every visit.
import { loadMods } from './cdn-fetch.js';
import { el, formatBytes, formatDate, lang, showLoadError } from './ui.js';

const T = {
  de: {
    loading: 'Mod-Liste wird geladen …',
    errorTitle: 'Die Mod-Liste konnte gerade nicht geladen werden',
    errorText:
      'Der Mod-Index auf cdn-mods.omniabus.org ist im Moment nicht erreichbar. Bitte später noch einmal versuchen – im Spiel zeigt der Mod-Browser die Liste ebenfalls.',
    retry: 'Erneut versuchen',
    emptyTitle: 'Noch keine Mods veröffentlicht',
    emptyText: 'Der Mod-Index ist in Betrieb, enthält aber noch keine Pakete.',
    generated: 'Stand des Index',
    packages: (n) => `${n} ${n === 1 ? 'Paket' : 'Pakete'}`,
    by: 'von',
    gameVersion: 'Spielversion',
    olderVersions: (n) => `${n} ${n === 1 ? 'weitere Version' : 'weitere Versionen'}`,
    homepage: 'Projektseite',
    archive: 'Paket (.zip)',
    types: { bus: 'Bus', vehicle: 'Fahrzeug', 'asset-pack': 'Asset-Paket' },
  },
  en: {
    loading: 'Loading the mod list …',
    errorTitle: 'The mod list could not be loaded right now',
    errorText:
      'The mod index on cdn-mods.omniabus.org cannot be reached at the moment. Please try again later – the in-game mod browser shows the list as well.',
    retry: 'Try again',
    emptyTitle: 'No mods published yet',
    emptyText: 'The mod index is live but does not list any packages yet.',
    generated: 'Index generated',
    packages: (n) => `${n} ${n === 1 ? 'package' : 'packages'}`,
    by: 'by',
    gameVersion: 'Game version',
    olderVersions: (n) => `${n} more ${n === 1 ? 'version' : 'versions'}`,
    homepage: 'Project page',
    archive: 'Package (.zip)',
    types: { bus: 'Bus', vehicle: 'Vehicle', 'asset-pack': 'Asset pack' },
  },
};

function typeLabel(t, p) {
  if (p.type === 'vehicle' && p.kind === 'bus') return t.types.bus;
  return t.types[p.type] ?? p.type ?? '–';
}

function renderPackage(t, p) {
  const title = p.homepage ? el('a', { href: p.homepage, rel: 'noopener nofollow ugc' }, p.name) : el('span', {}, p.name);
  return el(
    'li',
    {},
    el('h2', {}, title, el('span', { class: 'ver' }, p.version)),
    el(
      'ul',
      { class: 'tags' },
      el('li', {}, typeLabel(t, p)),
      p.license ? el('li', {}, p.license) : null,
      p.gameVersion ? el('li', {}, `${t.gameVersion} ${p.gameVersion}`) : null,
      p.size !== null ? el('li', {}, formatBytes(p.size)) : null,
    ),
    p.description ? el('p', { class: 'desc' }, p.description) : null,
    el(
      'p',
      { class: 'by' },
      `${t.by} ${p.authors.join(', ') || '–'} · `,
      el('code', {}, p.id),
      p.versions > 1 ? ` · ${t.olderVersions(p.versions - 1)}` : null,
    ),
    el(
      'p',
      { class: 'links' },
      p.homepage ? el('a', { href: p.homepage, rel: 'noopener nofollow ugc' }, t.homepage) : null,
      p.archive ? el('a', { href: p.archive, download: true }, t.archive) : null,
    ),
  );
}

export async function initModsPage() {
  const box = document.getElementById('mods');
  if (!box) return;
  const t = T[lang()];
  const url = box.dataset.indexUrl;
  box.replaceChildren(el('p', { class: 'status' }, t.loading));
  let index;
  try {
    index = await loadMods({ url });
  } catch (err) {
    showLoadError(box, {
      title: t.errorTitle,
      text: t.errorText,
      detail: String(err.message ?? err),
      retryLabel: t.retry,
      onRetry: () => initModsPage(),
    });
    return;
  }
  if (!index.packages.length) {
    box.replaceChildren(el('div', { class: 'load-error' }, el('h2', {}, t.emptyTitle), el('p', {}, t.emptyText)));
    return;
  }
  box.replaceChildren(
    el(
      'p',
      { class: 'meta' },
      el('span', {}, `${t.generated}: ${formatDate(index.generated)}`),
      el('span', {}, t.packages(index.packages.length)),
    ),
    el('ul', { class: 'mods' }, index.packages.map((p) => renderPackage(t, p))),
  );
}
