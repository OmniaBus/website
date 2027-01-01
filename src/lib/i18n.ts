export type Lang = 'de' | 'en';
export const LANGS: Lang[] = ['de', 'en'];

/** URL of a page in a language: German is the default and has no prefix. */
export function localePath(lang: Lang, path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return lang === 'de' ? clean : `/en${clean === '/' ? '/' : clean}`;
}

/** Strip the language prefix from a pathname: "/en/mods/" -> "/mods/". */
export function stripLang(pathname: string): string {
  return pathname.replace(/^\/en(?=\/|$)/, '') || '/';
}

export const ui = {
  de: {
    siteDescription:
      'OmniaBus – ein moderner Open-Source-Bussimulator mit einer einzigen Weltkarte aus offenen Daten.',
    skip: 'Zum Inhalt springen',
    nav: { home: 'Start', download: 'Download', roadmap: 'Roadmap', changelog: 'Änderungen', docs: 'Doku', mods: 'Mods', map: 'Karte', licenses: 'Lizenzen' },
    navLabel: 'Hauptnavigation',
    switchLang: 'English',
    switchLangLabel: 'Switch to English',
    theme: 'Farbschema wechseln',
    footerLicense: 'Code GPL-3.0-or-later, Inhalte CC BY-SA 4.0, sofern nicht anders angegeben.',
    footerNoTracking: 'Keine Cookies, kein Tracking.',
    builtAt: 'Stand der Seite',
    sourceOnGitHub: 'Quelltext auf GitHub',
    unavailable: 'Daten derzeit nicht verfügbar.',
    stale: 'Hinweis: zwischengespeicherte Daten vom',
  },
  en: {
    siteDescription: 'OmniaBus – a modern open-source bus simulator with one single world map built from open data.',
    skip: 'Skip to content',
    nav: { home: 'Home', download: 'Download', roadmap: 'Roadmap', changelog: 'Changelog', docs: 'Docs', mods: 'Mods', map: 'Map', licenses: 'Licences' },
    navLabel: 'Main navigation',
    switchLang: 'Deutsch',
    switchLangLabel: 'Auf Deutsch wechseln',
    theme: 'Toggle colour scheme',
    footerLicense: 'Code GPL-3.0-or-later, content CC BY-SA 4.0 unless noted otherwise.',
    footerNoTracking: 'No cookies, no tracking.',
    builtAt: 'Page built',
    sourceOnGitHub: 'Source on GitHub',
    unavailable: 'Data currently unavailable.',
    stale: 'Note: cached data from',
  },
} as const;

export function formatDate(iso: string | null | undefined, lang: Lang, withTime = false): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString(lang === 'de' ? 'de-AT' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } : {}),
    timeZone: 'Europe/Vienna',
  });
}

export function formatBytes(n: number | null | undefined, lang: Lang): string {
  if (n == null) return '–';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString(lang === 'de' ? 'de-AT' : 'en-GB', { maximumFractionDigits: 1 })} ${units[i]}`;
}
