// Changelog = merged pull requests of the public OmniaBus repositories.
import { githubJson } from './http.mjs';

export const CHANGELOG_REPOS = ['OmniaBus/omniabus', 'OmniaBus/importer'];
const PAGES = 3; // 3 x 100 most recently updated closed PRs per repo

/** Reduce GitHub's pull-request objects to merged, human-authored changelog entries. */
export function toChangelogEntries(repo, pulls) {
  if (!Array.isArray(pulls)) return [];
  return pulls
    .filter((pr) => pr && pr.merged_at && pr.user?.type !== 'Bot')
    .map((pr) => ({
      repo,
      number: pr.number,
      title: String(pr.title ?? ''),
      url: pr.html_url,
      mergedAt: pr.merged_at,
      author: pr.user?.login ?? null,
    }));
}

/** Merge entries from several repos, newest first, without duplicates. */
export function mergeChangelog(lists) {
  const seen = new Set();
  const all = [];
  for (const entry of lists.flat()) {
    const key = `${entry.repo}#${entry.number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    all.push(entry);
  }
  return all.sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : 0));
}

export async function fetchChangelog({ cacheDir, log }) {
  const lists = [];
  for (const repo of CHANGELOG_REPOS) {
    for (let page = 1; page <= PAGES; page++) {
      const url = `https://api.github.com/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`;
      const pulls = await githubJson(url, { cacheDir });
      lists.push(toChangelogEntries(repo, pulls));
      if (!Array.isArray(pulls) || pulls.length < 100) break;
    }
    log(`changelog: ${repo} ok`);
  }
  return mergeChangelog(lists);
}
