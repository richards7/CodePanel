import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const GITHUB_API = 'https://api.github.com';
const DOCKERHUB_API = 'https://hub.docker.com';

export interface GitHubProfile {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
  scopes: string[];
  source: 'session' | 'env';
}

export interface GitHubRepoSummary {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
}

export interface DockerHubProfile {
  username: string;
  source: 'session' | 'env';
}

export interface DockerHubRepoSummary {
  namespace: string;
  name: string;
  fullName: string;
  isPrivate: boolean;
  pullCount: number;
  lastUpdated: string | null;
  hubUrl: string;
}

interface IntegrationSession {
  createdAt: number;
  github?: {
    token: string;
    profile: GitHubProfile;
  };
  dockerhub?: {
    username: string;
    secret: string;
    jwt: string;
    profile: DockerHubProfile;
  };
}

const sessions = new Map<string, IntegrationSession>();

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

export function getOrCreateSession(bearerToken?: string): {
  sessionId: string;
  session: IntegrationSession;
} {
  pruneExpiredSessions();
  if (bearerToken && sessions.has(bearerToken)) {
    return { sessionId: bearerToken, session: sessions.get(bearerToken)! };
  }
  const sessionId = crypto.randomBytes(32).toString('hex');
  const session: IntegrationSession = { createdAt: Date.now() };
  sessions.set(sessionId, session);
  return { sessionId, session };
}

export function getSession(bearerToken?: string): IntegrationSession | null {
  pruneExpiredSessions();
  if (!bearerToken) return null;
  return sessions.get(bearerToken) ?? null;
}

export function extractBearerToken(authHeader?: string): string | undefined {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  const token = authHeader.slice(7).trim();
  return token.length >= 32 && token.length <= 128 ? token : undefined;
}

// ============================================================================
// GITHUB PAT AUTHENTICATION & GIT DATA API PUSH
// ============================================================================
async function githubFetch(
  apiPath: string,
  token: string,
  init: RequestInit = {}
): Promise<Response> {
  if (!apiPath.startsWith('/')) {
    throw new Error('Invalid GitHub API path.');
  }
  const url = `${GITHUB_API}${apiPath}`;
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'CodePanel-App',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers ?? {}),
    },
  });
}

export async function verifyGitHubPat(
  token: string,
  source: 'session' | 'env' = 'session'
): Promise<GitHubProfile> {
  const res = await githubFetch('/user', token);
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Invalid or expired GitHub Personal Access Token.');
    }
    throw new Error(`GitHub authentication failed (${res.status}).`);
  }
  const data = (await res.json()) as {
    login?: string;
    name?: string | null;
    avatar_url?: string;
    html_url?: string;
  };
  if (!data.login) {
    throw new Error('Could not read GitHub user profile for this token.');
  }
  const rawScopes = res.headers.get('x-oauth-scopes') || '';
  const scopes = rawScopes
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    login: data.login,
    name: data.name || data.login,
    avatarUrl: data.avatar_url || '',
    htmlUrl: data.html_url || `https://github.com/${data.login}`,
    scopes,
    source,
  };
}

export async function resolveGitHubAuth(
  session: IntegrationSession | null
): Promise<{ token: string; profile: GitHubProfile } | null> {
  if (session?.github) {
    return session.github;
  }
  const envToken = process.env.GITHUB_TOKEN?.trim();
  if (envToken) {
    try {
      const profile = await verifyGitHubPat(envToken, 'env');
      return { token: envToken, profile };
    } catch {
      return null;
    }
  }
  return null;
}

export async function listGitHubRepos(token: string): Promise<GitHubRepoSummary[]> {
  const res = await githubFetch(
    '/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator',
    token
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch repositories (${res.status}).`);
  }
  const raw = (await res.json()) as Array<{
    full_name: string;
    owner?: { login?: string };
    name: string;
    default_branch?: string;
    private?: boolean;
    html_url: string;
  }>;
  return raw.map((r) => ({
    fullName: r.full_name,
    owner: r.owner?.login || r.full_name.split('/')[0] || '',
    name: r.name,
    defaultBranch: r.default_branch || 'main',
    isPrivate: Boolean(r.private),
    htmlUrl: r.html_url,
  }));
}

export async function createGitHubRepo(
  token: string,
  name: string,
  isPrivate: boolean,
  description: string
): Promise<GitHubRepoSummary> {
  const res = await githubFetch('/user/repos', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      private: isPrivate,
      description: description || 'CodePanel Multi-Agent Code Reviewer',
      auto_init: true,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      message?: string;
      errors?: Array<{ message?: string }>;
    };
    const detail = errBody.errors?.[0]?.message || errBody.message || `HTTP ${res.status}`;
    throw new Error(`Could not create GitHub repository: ${detail}`);
  }
  const r = (await res.json()) as {
    full_name: string;
    owner?: { login?: string };
    name: string;
    default_branch?: string;
    private?: boolean;
    html_url: string;
  };
  return {
    fullName: r.full_name,
    owner: r.owner?.login || r.full_name.split('/')[0] || '',
    name: r.name,
    defaultBranch: r.default_branch || 'main',
    isPrivate: Boolean(r.private),
    htmlUrl: r.html_url,
  };
}

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'data',
  '.aistudio',
  '.next',
  'coverage',
]);

const EXCLUDED_PATHS = new Set(['public/assets/aistudio']);

async function collectWorkspaceFiles(
  rootDir: string,
  currentDir = rootDir,
  acc: Array<{ path: string; content: string }> = []
): Promise<Array<{ path: string; content: string }>> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name) || EXCLUDED_PATHS.has(relPath)) continue;
      await collectWorkspaceFiles(rootDir, absPath, acc);
      continue;
    }

    // Never push real .env files or large binary artifacts
    if (
      (entry.name === '.env' || entry.name.startsWith('.env.')) &&
      entry.name !== '.env.example'
    ) {
      continue;
    }
    if (entry.name.endsWith('.log') || entry.name === '.DS_Store') continue;

    const st = await fs.stat(absPath);
    if (st.size > 250 * 1024) continue;

    const raw = await fs.readFile(absPath);
    // Skip binary files containing null bytes
    if (raw.includes(0)) continue;

    acc.push({ path: relPath, content: raw.toString('utf-8') });
    if (acc.length >= 120) break;
  }
  return acc;
}

export async function pushFilesToGitHub(
  token: string,
  params: {
    owner: string;
    repo: string;
    branch: string;
    commitMessage: string;
    mode: 'full_app' | 'review_bundle';
    extraFiles?: Array<{ path: string; content: string }>;
    allowWorkflows?: boolean;
  }
): Promise<{
  commitSha: string;
  commitUrl: string;
  repoUrl: string;
  branch: string;
  filesPushed: number;
  skippedWorkflows?: boolean;
}> {
  const owner = encodeURIComponent(params.owner);
  const repo = encodeURIComponent(params.repo);
  const branch = params.branch.trim();

  let skippedWorkflows = false;
  let filesToPush: Array<{ path: string; content: string }> =
    params.mode === 'full_app'
      ? await collectWorkspaceFiles(process.cwd())
      : (params.extraFiles ?? []).map((f) => ({
          path: f.path.replace(/^\/+/, '').replace(/\.\.+/g, ''),
          content: f.content,
        }));

  if (params.allowWorkflows === false) {
    const before = filesToPush.length;
    filesToPush = filesToPush.filter((f) => !f.path.startsWith('.github/workflows/'));
    skippedWorkflows = filesToPush.length < before;
  }

  if (params.mode === 'full_app' && params.extraFiles && params.extraFiles.length > 0) {
    for (const extra of params.extraFiles) {
      const cleanPath = extra.path.replace(/^\/+/, '').replace(/\.\.+/g, '');
      if (!filesToPush.some((f) => f.path === cleanPath)) {
        filesToPush.push({ path: cleanPath, content: extra.content });
      }
    }
  }

  if (filesToPush.length === 0) {
    throw new Error('No files available to push.');
  }

  // 1. Check current branch ref (if repo is empty, initialize via Contents API first)
  let refRes = await githubFetch(
    `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
    token
  );

  if (refRes.status === 409 || refRes.status === 404) {
    // Check if the repo has a default branch we can branch from, or if it's completely empty
    const repoRes = await githubFetch(`/repos/${owner}/${repo}`, token);
    if (!repoRes.ok) {
      throw new Error(`Repository ${params.owner}/${params.repo} not found or token lacks repo access.`);
    }
    const repoData = (await repoRes.json()) as { default_branch?: string };
    const defaultBranch = repoData.default_branch || 'main';

    const defRefRes = await githubFetch(
      `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
      token
    );

    if (defRefRes.ok) {
      const defRef = (await defRefRes.json()) as { object: { sha: string } };
      if (defaultBranch !== branch) {
        const createRef = await githubFetch(`/repos/${owner}/${repo}/git/refs`, token, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: defRef.object.sha }),
        });
        if (!createRef.ok) {
          throw new Error(`Failed to create branch "${branch}" (${createRef.status}).`);
        }
      }
      refRes = await githubFetch(
        `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
        token
      );
    } else {
      // Completely empty repository: bootstrap initial commit with README via Contents API
      const initRes = await githubFetch(
        `/repos/${owner}/${repo}/contents/README.md`,
        token,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'Initial commit',
            content: Buffer.from('# CodePanel Repository\n', 'utf-8').toString('base64'),
            branch,
          }),
        }
      );
      if (!initRes.ok) {
        throw new Error(`Could not initialize empty repository (${initRes.status}).`);
      }
      refRes = await githubFetch(
        `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
        token
      );
    }
  }

  if (!refRes.ok) {
    throw new Error(`Could not resolve branch "${branch}" (${refRes.status}).`);
  }

  const refData = (await refRes.json()) as { object: { sha: string } };
  const parentCommitSha = refData.object.sha;

  // 2. Get parent commit's base tree SHA
  const parentCommitRes = await githubFetch(
    `/repos/${owner}/${repo}/git/commits/${parentCommitSha}`,
    token
  );
  if (!parentCommitRes.ok) {
    throw new Error(`Failed to read parent commit (${parentCommitRes.status}).`);
  }
  const parentCommit = (await parentCommitRes.json()) as { tree: { sha: string } };

  // 3. Create blobs in bounded parallel batches of 6
  const treeEntries: Array<{
    path: string;
    mode: '100644' | '100755';
    type: 'blob';
    sha: string;
  }> = [];

  const batchSize = 6;
  for (let i = 0; i < filesToPush.length; i += batchSize) {
    const batch = filesToPush.slice(i, i + batchSize);
    const created = await Promise.all(
      batch.map(async (file) => {
        const blobRes = await githubFetch(`/repos/${owner}/${repo}/git/blobs`, token, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: Buffer.from(file.content, 'utf-8').toString('base64'),
            encoding: 'base64',
          }),
        });
        if (!blobRes.ok) {
          throw new Error(`Failed to upload "${file.path}" (${blobRes.status}).`);
        }
        const blobData = (await blobRes.json()) as { sha: string };
        return {
          path: file.path,
          mode: (file.path.endsWith('.sh') ? '100755' : '100644') as '100644' | '100755',
          type: 'blob' as const,
          sha: blobData.sha,
        };
      })
    );
    treeEntries.push(...created);
  }

  // 4. Create new Git tree
  const treeRes = await githubFetch(`/repos/${owner}/${repo}/git/trees`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      base_tree: parentCommit.tree.sha,
      tree: treeEntries,
    }),
  });
  if (!treeRes.ok) {
    throw new Error(`Failed to create Git tree (${treeRes.status}).`);
  }
  const treeData = (await treeRes.json()) as { sha: string };

  // 5. Create commit
  const commitRes = await githubFetch(`/repos/${owner}/${repo}/git/commits`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.commitMessage,
      tree: treeData.sha,
      parents: [parentCommitSha],
    }),
  });
  if (!commitRes.ok) {
    throw new Error(`Failed to create commit (${commitRes.status}).`);
  }
  const commitData = (await commitRes.json()) as { sha: string };

  // 6. Fast-forward branch ref
  const updateRefRes = await githubFetch(
    `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
    token,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha: commitData.sha, force: false }),
    }
  );
  if (!updateRefRes.ok) {
    throw new Error(`Failed to update branch "${branch}" (${updateRefRes.status}).`);
  }

  return {
    commitSha: commitData.sha,
    commitUrl: `https://github.com/${params.owner}/${params.repo}/commit/${commitData.sha}`,
    repoUrl: `https://github.com/${params.owner}/${params.repo}`,
    branch,
    filesPushed: treeEntries.length,
    skippedWorkflows,
  };
}

// ============================================================================
// DOCKER HUB AUTHENTICATION, REPO MANAGEMENT & DAEMON CHECK
// ============================================================================
export async function verifyDockerHubLogin(
  username: string,
  secret: string,
  source: 'session' | 'env' = 'session'
): Promise<{ jwt: string; profile: DockerHubProfile }> {
  const res = await fetch(`${DOCKERHUB_API}/v2/users/login`, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: username.trim(), password: secret }),
  });

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Invalid Docker Hub username or Personal Access Token.');
    }
    throw new Error(`Docker Hub login failed (${res.status}).`);
  }

  const data = (await res.json()) as { token?: string };
  if (!data.token) {
    throw new Error('Docker Hub did not return an authentication token.');
  }

  return {
    jwt: data.token,
    profile: {
      username: username.trim(),
      source,
    },
  };
}

export async function resolveDockerHubAuth(
  session: IntegrationSession | null
): Promise<{ username: string; secret: string; jwt: string; profile: DockerHubProfile } | null> {
  if (session?.dockerhub) {
    return session.dockerhub;
  }
  const envUser = process.env.DOCKERHUB_USERNAME?.trim();
  const envTok = process.env.DOCKERHUB_TOKEN?.trim();
  if (envUser && envTok) {
    try {
      const verified = await verifyDockerHubLogin(envUser, envTok, 'env');
      return {
        username: verified.profile.username,
        secret: envTok,
        jwt: verified.jwt,
        profile: verified.profile,
      };
    } catch {
      return null;
    }
  }
  return null;
}

export async function listDockerHubRepos(
  username: string,
  jwt: string
): Promise<DockerHubRepoSummary[]> {
  const safeUser = encodeURIComponent(username);
  const res = await fetch(
    `${DOCKERHUB_API}/v2/namespaces/${safeUser}/repositories?page_size=25`,
    {
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `JWT ${jwt}`,
        Accept: 'application/json',
      },
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to load Docker Hub repositories (${res.status}).`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      namespace: string;
      name: string;
      is_private: boolean;
      pull_count?: number;
      last_updated?: string | null;
    }>;
  };
  return (data.results ?? []).map((r) => ({
    namespace: r.namespace,
    name: r.name,
    fullName: `${r.namespace}/${r.name}`,
    isPrivate: Boolean(r.is_private),
    pullCount: r.pull_count ?? 0,
    lastUpdated: r.last_updated ?? null,
    hubUrl: `https://hub.docker.com/r/${r.namespace}/${r.name}`,
  }));
}

export async function createDockerHubRepo(
  username: string,
  jwt: string,
  repoName: string,
  isPrivate: boolean
): Promise<DockerHubRepoSummary> {
  const res = await fetch(`${DOCKERHUB_API}/v2/repositories/`, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `JWT ${jwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      namespace: username,
      name: repoName,
      is_private: isPrivate,
      description: 'CodePanel Multi-Agent Code Reviewer container image',
    }),
  });
  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { message?: string; detail?: string };
    throw new Error(
      `Could not create Docker Hub repository: ${errData.message || errData.detail || res.status}`
    );
  }
  const r = (await res.json()) as {
    namespace: string;
    name: string;
    is_private: boolean;
    pull_count?: number;
    last_updated?: string | null;
  };
  return {
    namespace: r.namespace || username,
    name: r.name || repoName,
    fullName: `${r.namespace || username}/${r.name || repoName}`,
    isPrivate: Boolean(r.is_private),
    pullCount: r.pull_count ?? 0,
    lastUpdated: r.last_updated ?? null,
    hubUrl: `https://hub.docker.com/r/${r.namespace || username}/${r.name || repoName}`,
  };
}

export async function checkDockerDaemonAvailability(): Promise<{
  available: boolean;
  version: string | null;
  reason: string;
}> {
  try {
    const { stdout } = await execFileAsync('docker', ['version', '--format', '{{.Server.Version}}'], {
      timeout: 4000,
    });
    const ver = stdout.trim();
    if (ver) {
      return {
        available: true,
        version: ver,
        reason: `Docker daemon ${ver} is running on this host.`,
      };
    }
    return {
      available: false,
      version: null,
      reason: 'Docker CLI found, but Docker daemon is not running.',
    };
  } catch {
    return {
      available: false,
      version: null,
      reason:
        'Docker daemon is not available inside this cloud preview sandbox. Use the included GitHub Actions workflow (.github/workflows/docker-publish.yml) or run ./scripts/docker-build-push.sh locally.',
    };
  }
}

export async function buildAndPushDockerImageLocally(params: {
  username: string;
  secret: string;
  repoName: string;
  tag: string;
}): Promise<{ imageRef: string; hubUrl: string; output: string }> {
  const daemon = await checkDockerDaemonAvailability();
  if (!daemon.available) {
    throw new Error(daemon.reason);
  }
  const imageRef = `${params.username}/${params.repoName}:${params.tag}`;

  // Login securely via stdin (never pass password in argv)
  await new Promise<void>((resolve, reject) => {
    const child = execFile(
      'docker',
      ['login', '-u', params.username, '--password-stdin'],
      { timeout: 30000 },
      (err) => (err ? reject(err) : resolve())
    );
    child.stdin?.end(params.secret);
  });

  const buildOut = await execFileAsync('docker', ['build', '-t', imageRef, '.'], {
    cwd: process.cwd(),
    timeout: 300000,
    maxBuffer: 4 * 1024 * 1024,
  });

  const pushOut = await execFileAsync('docker', ['push', imageRef], {
    cwd: process.cwd(),
    timeout: 300000,
    maxBuffer: 4 * 1024 * 1024,
  });

  return {
    imageRef,
    hubUrl: `https://hub.docker.com/r/${params.username}/${params.repoName}`,
    output: `${buildOut.stdout}\n${pushOut.stdout}`.slice(-2000),
  };
}
