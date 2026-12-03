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

/**
 * @param previous entries of the last good changelog; a repo that fails this time keeps its
 *   previous entries instead of vanishing from the list.
 */
export async function fetchChangelog({ cacheDir, log, previous = [] }) {
  const lists = [];
  const errors = [];
  const failed = [];
  for (const repo of CHANGELOG_REPOS) {
    try {
      const repoLists = [];
      for (let page = 1; page <= PAGES; page++) {
        const url = `https://api.github.com/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`;
        const pulls = await githubJson(url, { cacheDir });
        repoLists.push(toChangelogEntries(repo, pulls));
        if (!Array.isArray(pulls) || pulls.length < 100) break;
      }
      lists.push(...repoLists);
      log(`changelog: ${repo} ok`);
    } catch (err) {
      // One unreachable repo must not blank the other one's entries.
      log(`changelog: ${repo} failed (${err.message})`);
      errors.push(err);
      failed.push(repo);
    }
  }
  if (errors.length === CHANGELOG_REPOS.length) throw errors[0];
  for (const repo of failed) {
    const kept = (Array.isArray(previous) ? previous : []).filter((e) => e?.repo === repo);
    if (kept.length) log(`changelog: ${repo} keeps ${kept.length} cached entries`);
    lists.push(kept);
  }
  return mergeChangelog(lists);
}
