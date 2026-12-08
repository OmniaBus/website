// Map page: OpenStreetMap base map (Leaflet) with the tile status and the line catalogue of
// cdn.omniabus.org (ADR 0019), all loaded in the browser on every visit.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { buildDate, lineCoverage, searchCountries, searchLines, tileBounds } from './cdn.js';
import { loadCatalogueCountry, loadCatalogueIndex, loadWorld } from './cdn-fetch.js';
import { el, formatBytes, formatDate, formatNumber, lang, showLoadError } from './ui.js';

const T = {
  de: {
    loading: 'Kartenstand wird vom CDN geladen …',
    errorTitle: 'Der Kartenstand konnte gerade nicht geladen werden',
    errorText:
      'cdn.omniabus.org ist im Moment nicht erreichbar. Die Hintergrundkarte funktioniert trotzdem; die gebauten Kacheln und Linien fehlen, bis der Abruf klappt.',
    retry: 'Erneut versuchen',
    generation: 'Generation',
    generated: 'Stand',
    tiles: 'Kacheln gebaut',
    size: 'Download gesamt',
    minGame: 'Ab Spielversion',
    retired: 'Stillgelegt',
    lines: 'Linien im Katalog',
    colourBy: 'Kacheln färben nach',
    modes: { v: 'Kachelversion', build: 'Build-Datum', fmt: 'Kachelformat' },
    showRetired: 'stillgelegte Kacheln zeigen',
    tile: 'Kachel',
    version: 'Version',
    format: 'Format',
    build: 'Build',
    osm: 'OSM-Stand',
    parts: 'Teile',
    countries: 'Länder',
    retiredTile: 'Stillgelegt (letzte Version {v})',
    searchLabel: 'Linie suchen',
    searchPlaceholder: 'Nummer, Name, Haltestelle, Ort …',
    onlyDrivable: 'nur fahrbare Linien',
    catalogueLoading: 'Linienkatalog wird geladen …',
    catalogueError: 'Der Linienkatalog konnte nicht geladen werden.',
    noCatalogue: 'Der Linienkatalog ist noch nicht veröffentlicht.',
    noResults: 'Keine passende Linie.',
    results: (n, max) => (n >= max ? `die ersten ${max} Treffer` : `${n} ${n === 1 ? 'Treffer' : 'Treffer'}`),
    drivable: 'fahrbar',
    notBuilt: 'noch nicht gebaut',
    partial: (b, t) => `${b} von ${t} Kacheln gebaut`,
    allBuilt: (t) => `alle ${t} Kacheln gebaut – im Spiel fahrbar`,
    length: 'Länge',
    stops: 'Haltestellen',
    climb: 'Steigung',
    incomplete: 'in OSM unvollständig',
    osmRelation: 'Relation auf OpenStreetMap',
    stopOrderNote: 'Die Linie ist als Folge der Haltestellen gezeichnet, nicht als genauer Straßenverlauf.',
    legendBuilt: 'gebaut',
    legendMissing: 'Kachel der Linie, nicht gebaut',
    close: 'Schließen',
  },
  en: {
    loading: 'Loading the map status from the CDN …',
    errorTitle: 'The map status could not be loaded right now',
    errorText:
      'cdn.omniabus.org cannot be reached at the moment. The base map still works; built tiles and lines are missing until the download succeeds.',
    retry: 'Try again',
    generation: 'Generation',
    generated: 'Updated',
    tiles: 'Tiles built',
    size: 'Total download',
    minGame: 'Needs game',
    retired: 'Retired',
    lines: 'Lines in the catalogue',
    colourBy: 'Colour tiles by',
    modes: { v: 'tile version', build: 'build date', fmt: 'tile format' },
    showRetired: 'show retired tiles',
    tile: 'Tile',
    version: 'Version',
    format: 'Format',
    build: 'Build',
    osm: 'OSM data of',
    parts: 'Parts',
    countries: 'Countries',
    retiredTile: 'Retired (last version {v})',
    searchLabel: 'Find a line',
    searchPlaceholder: 'Number, name, stop, place …',
    onlyDrivable: 'drivable lines only',
    catalogueLoading: 'Loading the line catalogue …',
    catalogueError: 'The line catalogue could not be loaded.',
    noCatalogue: 'The line catalogue is not published yet.',
    noResults: 'No matching line.',
    results: (n, max) => (n >= max ? `first ${max} matches` : `${n} ${n === 1 ? 'match' : 'matches'}`),
    drivable: 'drivable',
    notBuilt: 'not built yet',
    partial: (b, t) => `${b} of ${t} tiles built`,
    allBuilt: (t) => `all ${t} tiles built – drivable in the game`,
    length: 'Length',
    stops: 'Stops',
    climb: 'Climb',
    incomplete: 'incomplete in OSM',
    osmRelation: 'Relation on OpenStreetMap',
    stopOrderNote: 'The line is drawn through its stops, not along the exact streets.',
    legendBuilt: 'built',
    legendMissing: 'tile of the line, not built',
    close: 'Close',
  },
};

// Categorical tile colours, readable on the OSM base map in both colour schemes.
const PALETTE = ['#00704a', '#1a5fd0', '#c2410c', '#7c3aed', '#be185d', '#0e7490', '#a16207', '#4d7c0f'];
const MAX_RESULTS = 50;
const LINZ = [48.305, 14.29];

const rect = (b) => [
  [b.south, b.west],
  [b.north, b.east],
];

function dl(pairs) {
  return el(
    'dl',
    { class: 'facts' },
    pairs.filter(Boolean).map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))),
  );
}

export function initMapPage() {
  const mapBox = document.getElementById('world-map');
  if (!mapBox) return;
  const t = T[lang()];
  const statsBox = document.getElementById('world-stats');
  const toolsBox = document.getElementById('map-tools');
  const linesBox = document.getElementById('line-panel');
  const attributionBox = document.getElementById('world-attribution');

  // Canvas instead of one SVG element per tile: the index will grow to tens of thousands of tiles.
  const map = L.map(mapBox, { zoomControl: true, worldCopyJump: true, preferCanvas: true }).setView(LINZ, 12);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
  // OSM tile usage policy: attribution, no bulk or offline use, browser cache honoured.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      lang() === 'de'
        ? '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap-Mitwirkende</a>'
        : '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);

  const tileLayer = L.layerGroup().addTo(map);
  const retiredLayer = L.layerGroup();
  const lineLayer = L.layerGroup().addTo(map);
  const state = { world: null, builtIds: new Set(), mode: 'v', catalogue: null, cataloguePromise: null };

  // --- tile status -------------------------------------------------------------------------
  const valueOf = {
    v: (tile) => (tile.v === null ? '–' : `v${tile.v}`),
    build: (tile) => buildDate(tile.build) ?? tile.build ?? '–',
    fmt: (tile) => tile.fmt ?? '–',
  };

  function tilePopup(tile) {
    const b = state.world.index.builds[tile.build];
    return dl([
      [t.tile, tile.id],
      [t.version, tile.v === null ? '–' : String(tile.v)],
      [t.format, tile.fmt ?? '–'],
      [t.minGame, tile.minGame ?? '–'],
      [t.size, formatBytes(tile.size)],
      [t.parts, String(tile.parts.length)],
      [t.countries, tile.cc.join(', ') || '–'],
      [t.build, tile.build ?? '–'],
      b?.osmSnapshots.length ? [t.osm, b.osmSnapshots.join(', ')] : null,
    ]);
  }

  function drawTiles() {
    tileLayer.clearLayers();
    retiredLayer.clearLayers();
    if (!state.world) return;
    const { tiles, retired } = state.world.index;
    const values = [...new Set(tiles.map(valueOf[state.mode]))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const colour = new Map(values.map((v, i) => [v, PALETTE[i % PALETTE.length]]));
    for (const tile of tiles) {
      const c = colour.get(valueOf[state.mode](tile));
      L.rectangle(rect(tile.bounds), { color: c, weight: 1, fillColor: c, fillOpacity: 0.28 })
        .bindPopup(() => tilePopup(tile))
        .addTo(tileLayer);
    }
    for (const r of retired) {
      L.rectangle(rect(r.bounds), { color: '#55636c', weight: 1.5, dashArray: '4 4', fillOpacity: 0.08 })
        .bindPopup(() => dl([[t.tile, r.id], [t.retired, t.retiredTile.replace('{v}', r.lastV ?? '–')]]))
        .addTo(retiredLayer);
    }
    const legend = document.getElementById('map-legend');
    legend.replaceChildren(
      ...values.map((v) => el('li', {}, el('span', { class: 'swatch', 'data-colour': colour.get(v) }), v)),
      el('li', {}, el('span', { class: 'swatch built-line' }), t.legendBuilt),
      el('li', {}, el('span', { class: 'swatch missing' }), t.legendMissing),
    );
    // Colours come from the fixed palette; set them through the CSSOM (the CSP forbids inline style attributes).
    for (const s of legend.querySelectorAll('[data-colour]')) s.style.background = s.dataset.colour;
  }

  function renderTools() {
    const select = el(
      'select',
      { id: 'colour-mode' },
      Object.entries(t.modes).map(([k, label]) => el('option', { value: k, selected: k === state.mode }, label)),
    );
    select.addEventListener('change', () => {
      state.mode = select.value;
      drawTiles();
    });
    const retiredBox = el('input', { type: 'checkbox', id: 'show-retired' });
    retiredBox.addEventListener('change', () => (retiredBox.checked ? retiredLayer.addTo(map) : retiredLayer.remove()));
    toolsBox.replaceChildren(
      el('label', { for: 'colour-mode' }, `${t.colourBy} `),
      select,
      ...(state.world.index.retired.length ? [el('label', {}, retiredBox, ` ${t.showRetired}`)] : []),
    );
  }

  function renderStats() {
    const { head, index, catalogue } = state.world;
    const total = index.tiles.reduce((s, x) => s + x.size, 0);
    statsBox.replaceChildren(
      dl([
        [t.generation, String(head.generation ?? '–')],
        [t.generated, formatDate(head.generated)],
        [t.tiles, formatNumber(index.tiles.length)],
        [t.size, formatBytes(total)],
        index.retired.length ? [t.retired, formatNumber(index.retired.length)] : null,
        [t.minGame, head.minGame ?? '–'],
        catalogue ? [t.lines, formatNumber(catalogue.countries.reduce((s, c) => s + (c.lines ?? 0), 0))] : null,
      ]),
    );
    // Keeps the static OSM line when the CDN names no sources.
    if (state.world.attribution.length) attributionBox.replaceChildren(...state.world.attribution.map((a) => el('li', {}, a)));
  }

  async function load() {
    statsBox.replaceChildren(el('p', { class: 'status' }, t.loading));
    try {
      state.world = await loadWorld();
    } catch (err) {
      showLoadError(statsBox, {
        title: t.errorTitle,
        text: t.errorText,
        detail: String(err.message ?? err),
        retryLabel: t.retry,
        onRetry: load,
      });
      return;
    }
    state.builtIds = new Set(state.world.index.tiles.map((x) => x.id));
    renderStats();
    renderTools();
    drawTiles();
    if (state.world.index.tiles.length) {
      const all = L.latLngBounds([]);
      for (const x of state.world.index.tiles) all.extend(rect(x.bounds));
      map.fitBounds(all, { padding: [20, 20] });
    }
    renderLineSearch();
  }

  // --- line catalogue ----------------------------------------------------------------------
  function catalogue() {
    if (!state.cataloguePromise) {
      const countries = searchCountries(state.world.catalogue?.countries ?? [], state.world.index.tiles);
      // One failed country does not disable the search; it fails only when nothing loaded.
      state.cataloguePromise = Promise.allSettled(countries.map((c) => loadCatalogueCountry(c))).then((results) => {
        const files = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
        if (!files.length && results.length) throw results[0].reason;
        const byId = new Map();
        for (const f of files) for (const l of f.lines) if (!byId.has(l.id)) byId.set(l.id, l);
        state.catalogue = [...byId.values()];
        return state.catalogue;
      });
      // A failed download may be retried with the next keystroke.
      state.cataloguePromise.catch(() => (state.cataloguePromise = null));
    }
    return state.cataloguePromise;
  }

  function renderLineSearch() {
    if (state.world.catalogueFailed) {
      showLoadError(linesBox, {
        title: t.catalogueError,
        text: '',
        retryLabel: t.retry,
        onRetry: async () => {
          linesBox.replaceChildren(el('p', { class: 'status' }, t.catalogueLoading));
          try {
            state.world.catalogue = await loadCatalogueIndex(state.world.head);
            state.world.catalogueFailed = false;
          } catch {
            // stays failed; the panel shows the error again
          }
          renderStats();
          renderLineSearch();
        },
      });
      return;
    }
    if (!state.world.catalogue?.countries.length) {
      linesBox.replaceChildren(el('p', { class: 'status' }, t.noCatalogue));
      return;
    }
    const input = el('input', { type: 'search', id: 'line-search', placeholder: t.searchPlaceholder, autocomplete: 'off' });
    const drivable = el('input', { type: 'checkbox', id: 'only-drivable' });
    const status = el('p', { class: 'status', 'aria-live': 'polite' });
    const results = el('ul', { class: 'line-results' });
    const details = el('div', { class: 'line-details' });
    linesBox.replaceChildren(
      el('label', { for: 'line-search', class: 'search-label' }, t.searchLabel),
      input,
      el('label', { class: 'check' }, drivable, ` ${t.onlyDrivable}`),
      status,
      results,
      details,
    );
    let seq = 0;
    const update = async () => {
      const mine = ++seq;
      const q = input.value;
      if (!q.trim() && !drivable.checked) {
        status.textContent = '';
        results.replaceChildren();
        return;
      }
      if (!state.catalogue) status.textContent = t.catalogueLoading;
      let lines;
      try {
        lines = await catalogue();
      } catch {
        if (mine === seq) status.textContent = t.catalogueError;
        return;
      }
      if (mine !== seq) return;
      // Drivable lines first (sort is stable, so the search ranking stays within each group).
      const isDrivable = (l) => lineCoverage(l, state.builtIds).drivable > 0;
      let found = q.trim() ? searchLines(lines, q, lines.length) : lines;
      found = drivable.checked ? found.filter(isDrivable) : found.map((l) => [isDrivable(l), l]).sort(([a], [b]) => b - a).map(([, l]) => l);
      found = found.slice(0, MAX_RESULTS);
      status.textContent = found.length ? t.results(found.length, MAX_RESULTS) : t.noResults;
      results.replaceChildren(...found.map((l) => resultItem(l, details)));
    };
    input.addEventListener('input', update);
    drivable.addEventListener('change', update);
    // Start the 1.5 MB download as soon as the visitor shows interest.
    input.addEventListener('focus', () => catalogue().catch(() => {}), { once: true });
  }

  function badge(line) {
    const b = el('span', { class: 'line-badge' }, line.ref || '?');
    if (line.colour) {
      b.style.background = line.colour;
      // Light line colours (white, yellow) get dark text and an outline.
      const [r, g, bl] = [1, 3, 5].map((i) => Number.parseInt(line.colour.slice(i, i + 2), 16));
      if (0.299 * r + 0.587 * g + 0.114 * bl > 160) b.classList.add('light');
    }
    return b;
  }

  function resultItem(line, details) {
    const cov = lineCoverage(line, state.builtIds);
    const button = el(
      'button',
      { type: 'button' },
      badge(line),
      el('span', { class: 'name' }, line.name || line.ref),
      el('span', { class: 'where' }, [line.region, line.operator].filter(Boolean).join(' · ')),
      cov.drivable ? el('span', { class: 'chip ok' }, t.drivable) : null,
    );
    button.addEventListener('click', () => showLine(line, details));
    return el('li', {}, button);
  }

  function showLine(line, details) {
    lineLayer.clearLayers();
    const colour = line.colour ?? '#00704a';
    const cov = lineCoverage(line, state.builtIds);
    for (const id of new Set(line.variants.flatMap((v) => v.tiles))) {
      const [z, x, y] = id.split('/').map(Number);
      L.rectangle(
        rect(tileBounds(z, x, y)),
        state.builtIds.has(id)
          ? { color: '#00704a', weight: 2, fill: false, interactive: false }
          : { color: '#c2410c', weight: 2, dashArray: '5 5', fill: false, interactive: false },
      ).addTo(lineLayer);
    }
    line.variants.forEach((v, i) => {
      const pts = v.stops.map((s) => [s.lat, s.lon]);
      if (pts.length > 1) {
        L.polyline(pts, { color: colour, weight: 5, opacity: 0.85, dashArray: i % 2 ? '10 8' : null, interactive: false }).addTo(lineLayer);
      }
    });
    const seen = new Set();
    for (const v of line.variants) {
      for (const s of v.stops) {
        const key = `${s.lat},${s.lon}`;
        if (seen.has(key)) continue;
        seen.add(key);
        L.circleMarker([s.lat, s.lon], { radius: 5, color: '#17232b', weight: 2, fillColor: '#ffffff', fillOpacity: 1 })
          .bindTooltip(el('span', {}, s.name || '–'))
          .addTo(lineLayer);
      }
    }
    if (line.bbox) map.fitBounds(rect(line.bbox), { padding: [30, 30], maxZoom: 16 });

    const close = el('button', { type: 'button', class: 'close', 'aria-label': t.close }, '×');
    close.addEventListener('click', () => {
      lineLayer.clearLayers();
      details.replaceChildren();
    });
    details.replaceChildren(
      el('div', { class: 'head' }, badge(line), el('h3', {}, line.name || line.ref), close),
      el('p', { class: 'where' }, [line.operator, line.network, line.region].filter(Boolean).join(' · ')),
      el(
        'p',
        { class: cov.drivable ? 'coverage ok' : 'coverage' },
        cov.built === cov.total && cov.total ? t.allBuilt(cov.total) : cov.built ? t.partial(cov.built, cov.total) : t.notBuilt,
      ),
      el(
        'ul',
        { class: 'variants' },
        line.variants.map((v) =>
          el(
            'li',
            {},
            el('strong', {}, `${v.from || '?'} → ${v.to || '?'}`),
            el(
              'span',
              {},
              [
                v.lengthM !== null ? `${t.length} ${formatNumber(v.lengthM / 1000, 1)} km` : null,
                `${t.stops} ${v.stops.length}`,
                v.climbM !== null ? `${t.climb} ${v.climbM} m` : null,
                v.issues.includes('gap') ? t.incomplete : null,
              ]
                .filter(Boolean)
                .join(' · '),
            ),
            v.relation ? el('a', { href: `https://www.openstreetmap.org/relation/${v.relation}`, rel: 'noopener' }, t.osmRelation) : null,
          ),
        ),
      ),
      el('p', { class: 'note' }, t.stopOrderNote),
    );
  }

  load();
}
