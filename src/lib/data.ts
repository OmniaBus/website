// Reads what scripts/fetch-data.mjs wrote to .cache/data/. A missing file (fetch step not
// run) is treated like an unavailable source, so `astro build` alone still works.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export type SourceStatus = 'ok' | 'stale' | 'unavailable';
export interface Source<T> {
  status: SourceStatus;
  /** Why an unavailable source is empty. */
  reason?: 'not-published' | 'offline' | 'error';
  fetchedAt: string | null;
  data: T | null;
}

export interface ChangelogEntry {
  repo: string;
  number: number;
  title: string;
  url: string;
  mergedAt: string;
  author: string | null;
}

export interface Doc {
  slug: string;
  section: 'decisions' | 'formats' | 'general';
  title: string;
  titleId: string | null;
  status: string | null;
  date: string | null;
  html: string;
  source: string;
}

export interface ReleaseFile {
  name: string;
  url: string;
  size: number;
  sha256: string | null;
}

export interface Release {
  version: string;
  publishedAt: string;
  page: string;
  /** windows-x86_64, linux-x86_64, macos-universal, source */
  files: Record<string, ReleaseFile>;
}

const cache = new Map<string, Source<unknown>>();

export function load<T>(name: string): Source<T> {
  if (!cache.has(name)) {
    let value: Source<unknown>;
    try {
      value = JSON.parse(readFileSync(path.join(process.cwd(), '.cache', 'data', `${name}.json`), 'utf8'));
    } catch {
      value = { status: 'unavailable', fetchedAt: null, data: null };
    }
    cache.set(name, value);
  }
  return cache.get(name) as Source<T>;
}

export const changelog = () => load<ChangelogEntry[]>('changelog');
export const releases = () => load<{ stable: Release | null; test: Release | null }>('releases');
export const docs = () => load<{ commit: string; docs: Doc[] }>('docs');
export const screenshots = () => load<{ file: string; caption: { de: string; en: string } }[]>('screenshots');
export const build = () => load<{ builtAt: string }>('build');
