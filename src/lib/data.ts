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

export interface ModPackage {
  id: string;
  name: string;
  version: string;
  type: string | null;
  kind: string | null;
  license: string | null;
  authors: string[];
  description: string | null;
  homepage: string | null;
  gameVersion: string | null;
  versions: number;
}

export interface Region {
  key: string;
  z: number;
  x: number;
  y: number;
  size: number | null;
  bounds: { west: number; east: number; north: number; south: number };
}

export interface WorldChannel {
  major: string;
  release: number | null;
  generated: string | null;
  releaseIndexSha256: string;
  mirrors: number;
  regions: Region[];
  packs: number;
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
export const docs = () => load<{ commit: string; docs: Doc[] }>('docs');
export const mods = () =>
  load<{ url: string; indexVersion: string; release: number | null; generated: string | null; packages: ModPackage[] }>('mods');
export const world = () => load<{ base: string; channels: WorldChannel[] }>('world');
export const screenshots = () => load<{ file: string; caption: string }[]>('screenshots');
export const build = () => load<{ builtAt: string }>('build');
