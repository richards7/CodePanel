import type { GitHubPrPayload } from '../src/types/review';

const GITHUB_PR_PATH_REGEX =
  /^\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/pull\/(\d{1,8})(?:\/(?:files|commits)?)?\/?$/;

const MAX_DIFF_CHARS = 36000;

export function parsePublicGitHubPrUrl(rawUrl: string): {
  owner: string;
  repo: string;
  pullNumber: number;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Enter a valid URL such as https://github.com/owner/repo/pull/123');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS GitHub pull request URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw new Error('URL must point to github.com (e.g., https://github.com/owner/repo/pull/123).');
  }

  const match = GITHUB_PR_PATH_REGEX.exec(parsed.pathname);
  if (!match) {
    throw new Error(
      'Invalid GitHub pull request path. Expected format: https://github.com/owner/repo/pull/123'
    );
  }

  const owner = match[1];
  const repo = match[2];
  const pullNumber = Number.parseInt(match[3], 10);

  if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0) {
    throw new Error('Pull request number must be a positive integer.');
  }

  return { owner, repo, pullNumber };
}

export async function fetchPublicGitHubPr(rawUrl: string): Promise<GitHubPrPayload> {
  const { owner, repo, pullNumber } = parsePublicGitHubPrUrl(rawUrl);

  // Construct strictly allowlisted GitHub REST API endpoint from validated path segments
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${pullNumber}`;

  const commonHeaders: Record<string, string> = {
    'User-Agent': 'CodePanel-MultiAgent-Reviewer/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  if (process.env.GITHUB_TOKEN) {
    commonHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const [metaResponse, diffResponse] = await Promise.all([
    fetch(apiUrl, {
      headers: { ...commonHeaders, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(12000),
    }),
    fetch(apiUrl, {
      headers: { ...commonHeaders, Accept: 'application/vnd.github.v3.diff' },
      signal: AbortSignal.timeout(12000),
    }),
  ]);

  if (metaResponse.status === 404 || diffResponse.status === 404) {
    throw new Error(
      `Pull request ${owner}/${repo}#${pullNumber} was not found or belongs to a private repository.`
    );
  }

  if (metaResponse.status === 403 || diffResponse.status === 403) {
    throw new Error(
      'GitHub API rate limit reached for unauthenticated requests. Try again shortly or paste the diff directly.'
    );
  }

  if (!metaResponse.ok || !diffResponse.ok) {
    throw new Error(
      `GitHub returned HTTP ${metaResponse.status} while loading ${owner}/${repo}#${pullNumber}.`
    );
  }

  const meta = (await metaResponse.json()) as {
    title?: string;
    state?: string;
    html_url?: string;
    changed_files?: number;
    additions?: number;
    deletions?: number;
    user?: { login?: string };
  };

  const fullDiff = await diffResponse.text();
  if (!fullDiff.trim()) {
    throw new Error('This pull request has an empty diff.');
  }

  const truncated = fullDiff.length > MAX_DIFF_CHARS;
  const diff = truncated
    ? `${fullDiff.slice(0, MAX_DIFF_CHARS)}\n\n... [Diff truncated at ${MAX_DIFF_CHARS} characters for review focus]`
    : fullDiff;

  return {
    owner,
    repo,
    pullNumber,
    title: meta.title || `Pull Request #${pullNumber}`,
    author: meta.user?.login || 'unknown',
    state: meta.state || 'open',
    htmlUrl: `https://github.com/${owner}/${repo}/pull/${pullNumber}`,
    changedFiles: meta.changed_files ?? 0,
    additions: meta.additions ?? 0,
    deletions: meta.deletions ?? 0,
    diff,
    truncated,
  };
}
