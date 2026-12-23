import fs from 'node:fs/promises';
import path from 'node:path';

const STATS_URL =
  process.env.GITHUB_STATUS_URL ||
  'https://raw.githubusercontent.com/tbdavid2019/github-status/main/generated/stats.json';
const OWNER = process.env.TARGET_LOGIN || 'tbdavid2019';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

function formatInt(value) {
  return new Intl.NumberFormat('en-US').format(Number(value) || 0);
}

function replaceMarker(markdown, key, nextValue) {
  const pattern = new RegExp(`(<!--\\s*STAT:${key}\\s*-->)[\\s\\S]*?(<!--\\s*/STAT:${key}\\s*-->)`, 'g');
  return markdown.replace(pattern, `$1${nextValue}$2`);
}

async function fetchJson(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'tbdavid2019-readme-sync',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function loadStats() {
  const args = process.argv.slice(2);
  const fileFlagIdx = args.indexOf('--stats-file');
  if (fileFlagIdx !== -1 && args[fileFlagIdx + 1]) {
    const raw = await fs.readFile(args[fileFlagIdx + 1], 'utf8');
    return JSON.parse(raw);
  }
  return await fetchJson(STATS_URL);
}

async function resolveRepoStars(repoName, knownStars) {
  const key = repoName.toLowerCase();
  if (knownStars.has(key)) {
    return knownStars.get(key);
  }
  try {
    const headers = GITHUB_TOKEN ? { Authorization: `Bearer ${GITHUB_TOKEN}` } : {};
    const repo = await fetchJson(`https://api.github.com/repos/${OWNER}/${repoName}`, headers);
    if (typeof repo?.stargazers_count === 'number') {
      knownStars.set(key, repo.stargazers_count);
      return repo.stargazers_count;
    }
  } catch (error) {
    console.warn(`Could not fetch stars for ${repoName}: ${error?.message || error}`);
  }
  return null;
}

async function main() {
  const readmePath = path.resolve(process.cwd(), 'README.md');
  const original = await fs.readFile(readmePath, 'utf8');
  const stats = await loadStats();

  let updated = original;

  if (typeof stats?.owner?.publicRepos === 'number') {
    updated = replaceMarker(updated, 'PUBLIC_REPOS', String(stats.owner.publicRepos));
  }
  if (typeof stats?.totals?.stars === 'number') {
    updated = replaceMarker(updated, 'TOTAL_STARS', formatInt(stats.totals.stars));
  }
  if (stats?.contributions?.year) {
    updated = replaceMarker(updated, 'CONTRIB_YEAR', String(stats.contributions.year));
  }
  if (typeof stats?.contributions?.totalContributions === 'number') {
    updated = replaceMarker(updated, 'TOTAL_CONTRIB', formatInt(stats.contributions.totalContributions));
  }

  const knownStars = new Map();
  if (Array.isArray(stats?.topRepos)) {
    for (const repo of stats.topRepos) {
      if (repo?.name && typeof repo?.stars === 'number') {
        knownStars.set(String(repo.name).toLowerCase(), repo.stars);
      }
    }
  }

  const starMarkers = Array.from(updated.matchAll(/<!--\s*STAT:STAR:([A-Za-z0-9._-]+)\s*-->/g));
  const uniqueRepos = Array.from(new Set(starMarkers.map((m) => m[1])));
  for (const repoName of uniqueRepos) {
    const stars = await resolveRepoStars(repoName, knownStars);
    if (typeof stars === 'number') {
      updated = replaceMarker(updated, `STAR:${repoName}`, String(stars));
    }
  }

  if (updated === original) {
    console.log('README.md stats are already up to date.');
    return;
  }

  await fs.writeFile(readmePath, updated, 'utf8');
  console.log('Updated README.md with latest github-status metrics.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
