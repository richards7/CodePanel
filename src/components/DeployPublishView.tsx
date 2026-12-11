import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Container,
  Copy,
  ExternalLink,
  GitBranch,
  HardDrive,
  Loader2,
  LogOut,
  Network,
  Plus,
  RefreshCw,
  UploadCloud,
} from 'lucide-react';
import type { ProjectFile, ReviewPipelineState } from '../types/review';

interface GitHubProfile {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
  scopes: string[];
  source: 'session' | 'env';
}

interface GitHubRepo {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
}

interface DockerHubProfile {
  username: string;
  source: 'session' | 'env';
}

interface DockerHubRepo {
  namespace: string;
  name: string;
  fullName: string;
  isPrivate: boolean;
  pullCount: number;
  lastUpdated: string | null;
  hubUrl: string;
}

interface VolumeStorageStats {
  dataDir: string;
  historyDir: string;
  reportsDir: string;
  savedRuns: number;
  savedReports: number;
  recentRuns: Array<{
    runId: string;
    filename: string;
    language: string;
    findingsCount: number;
    savedAt: string;
  }>;
}

interface DeployPublishViewProps {
  sessionToken: string | null;
  onUpdateSessionToken: (token: string) => void;
  pipelineState: ReviewPipelineState | null;
  code: string;
  filename: string;
  inputType: 'source' | 'diff' | 'project';
  projectFiles: ProjectFile[];
}

export function DeployPublishView({
  sessionToken,
  onUpdateSessionToken,
  pipelineState,
  code,
  filename,
  inputType,
  projectFiles,
}: DeployPublishViewProps) {
  // GitHub state
  const [ghProfile, setGhProfile] = useState<GitHubProfile | null>(null);
  const [ghPatInput, setGhPatInput] = useState('');
  const [ghLoading, setGhLoading] = useState(false);
  const [ghError, setGhError] = useState<string | null>(null);
  const [ghRepos, setGhRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoFull, setSelectedRepoFull] = useState('');
  const [pushBranch, setPushBranch] = useState('main');
  const [commitMessage, setCommitMessage] = useState(
    'Add CodePanel multi-agent reviewer, Dockerfile, and Compose setup'
  );
  const [pushMode, setPushMode] = useState<'full_app' | 'review_bundle'>('full_app');
  const [pushing, setPushing] = useState(false);
  const [pushResult, setPushResult] = useState<{
    commitSha: string;
    commitUrl: string;
    repoUrl: string;
    branch: string;
    filesPushed: number;
  } | null>(null);

  // New GitHub repo inline form
  const [showNewGhRepo, setShowNewGhRepo] = useState(false);
  const [newGhRepoName, setNewGhRepoName] = useState('codepanel-reviewer');
  const [newGhRepoPrivate, setNewGhRepoPrivate] = useState(false);
  const [creatingGhRepo, setCreatingGhRepo] = useState(false);

  // Docker Hub state
  const [dhProfile, setDhProfile] = useState<DockerHubProfile | null>(null);
  const [dhUserInput, setDhUserInput] = useState('');
  const [dhTokenInput, setDhTokenInput] = useState('');
  const [dhLoading, setDhLoading] = useState(false);
  const [dhError, setDhError] = useState<string | null>(null);
  const [dhRepos, setDhRepos] = useState<DockerHubRepo[]>([]);
  const [dhRepoName, setDhRepoName] = useState('codepanel');
  const [dhImageTag, setDhImageTag] = useState('latest');
  const [dhNewPrivate, setDhNewPrivate] = useState(false);
  const [creatingDhRepo, setCreatingDhRepo] = useState(false);
  const [buildingDocker, setBuildingDocker] = useState(false);
  const [dockerBuildResult, setDockerBuildResult] = useState<{
    imageRef: string;
    hubUrl: string;
  } | null>(null);
  const [daemonInfo, setDaemonInfo] = useState<{
    available: boolean;
    version: string | null;
    reason: string;
  }>({ available: false, version: null, reason: 'Checking host Docker runtime...' });
  const [storageStats, setStorageStats] = useState<VolumeStorageStats | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const authHeaders = useCallback(
    (tokenOverride?: string | null): Record<string, string> => {
      const tok = tokenOverride ?? sessionToken;
      return tok ? { Authorization: `Bearer ${tok}` } : {};
    },
    [sessionToken]
  );

  const loadGitHubRepos = useCallback(
    async (tokOverride?: string | null) => {
      const res = await fetch('/api/integrations/github/repos', {
        headers: authHeaders(tokOverride),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { repos: GitHubRepo[] };
      setGhRepos(data.repos);
      if (data.repos.length > 0 && !selectedRepoFull) {
        setSelectedRepoFull(data.repos[0].fullName);
        setPushBranch(data.repos[0].defaultBranch || 'main');
      }
    },
    [authHeaders, selectedRepoFull]
  );

  const loadDockerHubRepos = useCallback(
    async (tokOverride?: string | null) => {
      const res = await fetch('/api/integrations/dockerhub/repos', {
        headers: authHeaders(tokOverride),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { repos: DockerHubRepo[] };
      setDhRepos(data.repos);
    },
    [authHeaders]
  );

  const refreshStatus = useCallback(async () => {
    const [ghRes, dhRes] = await Promise.all([
      fetch('/api/integrations/github/status', { headers: authHeaders() }),
      fetch('/api/integrations/dockerhub/status', { headers: authHeaders() }),
    ]);

    if (ghRes.ok) {
      const ghData = (await ghRes.json()) as {
        authenticated: boolean;
        profile: GitHubProfile | null;
      };
      setGhProfile(ghData.profile);
      if (ghData.authenticated) {
        await loadGitHubRepos();
      }
    }

    if (dhRes.ok) {
      const dhData = (await dhRes.json()) as {
        authenticated: boolean;
        profile: DockerHubProfile | null;
        daemon: { available: boolean; version: string | null; reason: string };
        storage: VolumeStorageStats;
      };
      setDhProfile(dhData.profile);
      setDaemonInfo(dhData.daemon);
      setStorageStats(dhData.storage);
      if (dhData.authenticated) {
        await loadDockerHubRepos();
      }
    }
  }, [authHeaders, loadDockerHubRepos, loadGitHubRepos]);

  useEffect(() => {
    refreshStatus().catch(() => {
      // handled in UI state
    });
  }, [refreshStatus]);

  const handleGitHubLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghPatInput.trim()) return;
    setGhLoading(true);
    setGhError(null);
    try {
      const res = await fetch('/api/integrations/github/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ token: ghPatInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'GitHub login failed.');
      onUpdateSessionToken(data.sessionToken);
      setGhProfile(data.profile);
      setGhPatInput('');
      await loadGitHubRepos(data.sessionToken);
    } catch (err) {
      setGhError(err instanceof Error ? err.message : 'GitHub login failed.');
    } finally {
      setGhLoading(false);
    }
  };

  const handleGitHubLogout = async () => {
    await fetch('/api/integrations/github/logout', {
      method: 'POST',
      headers: authHeaders(),
    });
    setGhProfile(null);
    setGhRepos([]);
    setSelectedRepoFull('');
    setPushResult(null);
  };

  const handleCreateGitHubRepo = async () => {
    if (!newGhRepoName.trim()) return;
    setCreatingGhRepo(true);
    setGhError(null);
    try {
      const res = await fetch('/api/integrations/github/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          name: newGhRepoName.trim(),
          isPrivate: newGhRepoPrivate,
          description: 'CodePanel Multi-Agent Code Reviewer with Docker & CI',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create repository.');
      const created = data.repo as GitHubRepo;
      setGhRepos((prev) => [created, ...prev]);
      setSelectedRepoFull(created.fullName);
      setPushBranch(created.defaultBranch || 'main');
      setShowNewGhRepo(false);
    } catch (err) {
      setGhError(err instanceof Error ? err.message : 'Could not create repository.');
    } finally {
      setCreatingGhRepo(false);
    }
  };

  const handlePushToGitHub = async () => {
    if (!selectedRepoFull) {
      setGhError('Select or create a destination repository first.');
      return;
    }
    const [owner, repo] = selectedRepoFull.split('/');
    setPushing(true);
    setGhError(null);
    setPushResult(null);

    try {
      const extraFiles: Array<{ path: string; content: string }> = [];
      if (pushMode === 'review_bundle') {
        if (inputType === 'project') {
          for (const pf of projectFiles) {
            extraFiles.push({ path: `reviewed/${pf.path}`, content: pf.content });
          }
        } else {
          extraFiles.push({
            path: `reviewed/${filename.replace(/^\/+/, '') || 'snippet.ts'}`,
            content: code,
          });
        }
        if (pipelineState?.aggregatedResult) {
          const mdLines = [
            `# CodePanel Review Report (${pipelineState.runId})`,
            '',
            pipelineState.aggregatedResult.executiveSummary,
            '',
            ...pipelineState.aggregatedResult.findings.map(
              (f) =>
                `## #${f.rank} [${f.severity.toUpperCase()}] ${f.title}\n- File: \`${f.file}:L${f.line_number}\`\n- Issue: ${f.issue}\n- Benefit Tip: ${f.benefit_tip}\n`
            ),
          ];
          extraFiles.push({
            path: `reports/codepanel-report-${pipelineState.runId}.md`,
            content: mdLines.join('\n'),
          });
        }
      }

      const res = await fetch('/api/integrations/github/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          owner,
          repo,
          branch: pushBranch.trim() || 'main',
          commitMessage: commitMessage.trim() || 'Push from CodePanel',
          mode: pushMode,
          extraFiles: extraFiles.length > 0 ? extraFiles : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to push to GitHub.');
      setPushResult(data);
    } catch (err) {
      setGhError(err instanceof Error ? err.message : 'GitHub push failed.');
    } finally {
      setPushing(false);
    }
  };

  const handleDockerHubLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dhUserInput.trim() || !dhTokenInput.trim()) return;
    setDhLoading(true);
    setDhError(null);
    try {
      const res = await fetch('/api/integrations/dockerhub/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          username: dhUserInput.trim(),
          token: dhTokenInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Docker Hub login failed.');
      onUpdateSessionToken(data.sessionToken);
      setDhProfile(data.profile);
      setDhTokenInput('');
      await loadDockerHubRepos(data.sessionToken);
    } catch (err) {
      setDhError(err instanceof Error ? err.message : 'Docker Hub login failed.');
    } finally {
      setDhLoading(false);
    }
  };

  const handleDockerHubLogout = async () => {
    await fetch('/api/integrations/dockerhub/logout', {
      method: 'POST',
      headers: authHeaders(),
    });
    setDhProfile(null);
    setDhRepos([]);
    setDockerBuildResult(null);
  };

  const handleCreateDockerHubRepo = async () => {
    if (!dhRepoName.trim()) return;
    setCreatingDhRepo(true);
    setDhError(null);
    try {
      const res = await fetch('/api/integrations/dockerhub/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          name: dhRepoName.trim().toLowerCase(),
          isPrivate: dhNewPrivate,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create Docker Hub repo.');
      setDhRepos((prev) => [data.repo as DockerHubRepo, ...prev]);
    } catch (err) {
      setDhError(err instanceof Error ? err.message : 'Could not create Docker Hub repo.');
    } finally {
      setCreatingDhRepo(false);
    }
  };

  const handleLocalDockerBuildPush = async () => {
    setBuildingDocker(true);
    setDhError(null);
    setDockerBuildResult(null);
    try {
      const res = await fetch('/api/integrations/dockerhub/build-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          repoName: dhRepoName.trim().toLowerCase() || 'codepanel',
          tag: dhImageTag.trim() || 'latest',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Docker build & push failed.');
      setDockerBuildResult({ imageRef: data.imageRef, hubUrl: data.hubUrl });
      await loadDockerHubRepos();
    } catch (err) {
      setDhError(err instanceof Error ? err.message : 'Docker build & push failed.');
    } finally {
      setBuildingDocker(false);
    }
  };

  const copyCommand = async (key: string, cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    setCopiedCmd(key);
    setTimeout(() => setCopiedCmd(null), 1600);
  };

  const dockerNamespace = dhProfile?.username || 'YOUR_DOCKERHUB_USER';
  const targetImageRef = `${dockerNamespace}/${dhRepoName || 'codepanel'}:${dhImageTag || 'latest'}`;

  const dockerCliCommand = [
    `# 1. Authenticate & push image to Docker Hub`,
    `DOCKERHUB_USERNAME=${dockerNamespace} IMAGE_NAME=${dhRepoName || 'codepanel'} ./scripts/docker-build-push.sh ${dhImageTag || 'latest'}`,
    ``,
    `# 2. Run container with bridge network + persistent volumes`,
    `DOCKERHUB_USERNAME=${dockerNamespace} IMAGE_TAG=${dhImageTag || 'latest'} docker compose up -d`,
  ].join('\n');

  return (
    <div className="space-y-6 pb-8">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ================= LEFT: GITHUB PAT AUTH & REPO PUSH ================= */}
        <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-[var(--text-primary)]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  GitHub Authentication &amp; Repository Push
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Session-only PAT stored in server memory (never written to browser storage)
                </p>
              </div>
            </div>
            {ghProfile && (
              <button
                type="button"
                onClick={handleGitHubLogout}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] rounded-md"
              >
                <LogOut className="w-3 h-3" aria-hidden="true" />
                Sign Out
              </button>
            )}
          </div>

          <div className="p-5 space-y-4 flex-1">
            {!ghProfile ? (
              <form onSubmit={handleGitHubLogin} className="space-y-3">
                <div>
                  <label
                    htmlFor="github-pat-input"
                    className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                  >
                    GitHub Personal Access Token (PAT)
                  </label>
                  <input
                    id="github-pat-input"
                    type="password"
                    autoComplete="off"
                    value={ghPatInput}
                    onChange={(e) => setGhPatInput(e.target.value)}
                    placeholder="ghp_... or github_pat_..."
                    className="w-full px-3 py-2 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                  />
                  <p className="mt-1.5 text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Requires <code className="font-mono">repo</code> scope (and{' '}
                    <code className="font-mono">workflow</code> to push{' '}
                    <code className="font-mono">.github/workflows/docker-publish.yml</code>).
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={ghLoading || !ghPatInput.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50"
                >
                  {ghLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Verify &amp; Sign in to GitHub
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                {/* Verified profile strip */}
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2
                      className="w-4 h-4 text-[#16A34A] dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate">
                        Signed in as @{ghProfile.login}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {ghProfile.scopes.length > 0
                          ? `Scopes: ${ghProfile.scopes.join(', ')}`
                          : 'Fine-grained PAT authenticated'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadGitHubRepos()}
                    className="p-1.5 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    title="Refresh repositories"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* Repo selector + Create New Repo */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="gh-repo-select"
                      className="text-xs font-medium text-[var(--text-primary)]"
                    >
                      Destination Repository
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowNewGhRepo((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      {showNewGhRepo ? 'Cancel' : 'New Repository'}
                    </button>
                  </div>

                  {showNewGhRepo ? (
                    <div className="p-3 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newGhRepoName}
                          onChange={(e) => setNewGhRepoName(e.target.value)}
                          placeholder="codepanel-reviewer"
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded text-[var(--text-primary)]"
                        />
                        <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={newGhRepoPrivate}
                            onChange={(e) => setNewGhRepoPrivate(e.target.checked)}
                          />
                          Private
                        </label>
                      </div>
                      <button
                        type="button"
                        onClick={handleCreateGitHubRepo}
                        disabled={creatingGhRepo || !newGhRepoName.trim()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded hover:opacity-90 disabled:opacity-50"
                      >
                        {creatingGhRepo && <Loader2 className="w-3 h-3 animate-spin" />}
                        Create Repo on GitHub
                      </button>
                    </div>
                  ) : (
                    <select
                      id="gh-repo-select"
                      value={selectedRepoFull}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedRepoFull(val);
                        const match = ghRepos.find((r) => r.fullName === val);
                        if (match) setPushBranch(match.defaultBranch || 'main');
                      }}
                      className="w-full px-3 py-2 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                    >
                      <option value="">Select a repository...</option>
                      {ghRepos.map((r) => (
                        <option key={r.fullName} value={r.fullName}>
                          {r.fullName} ({r.isPrivate ? 'private' : 'public'})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Branch + Push Scope */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="gh-branch-input"
                      className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                    >
                      Target Branch
                    </label>
                    <input
                      id="gh-branch-input"
                      type="text"
                      value={pushBranch}
                      onChange={(e) => setPushBranch(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <span className="block text-xs font-medium text-[var(--text-primary)] mb-1">
                      What to Push
                    </span>
                    <div className="inline-flex w-full rounded-md border border-[var(--border-subtle)] overflow-hidden">
                      {(
                        [
                          { id: 'full_app', label: 'Full App + Docker' },
                          { id: 'review_bundle', label: 'Reviewed Files' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPushMode(opt.id)}
                          className={`flex-1 py-1.5 text-[11px] font-medium transition-colors ${
                            pushMode === opt.id
                              ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="gh-commit-msg"
                    className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                  >
                    Commit Message
                  </label>
                  <input
                    id="gh-commit-msg"
                    type="text"
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                  />
                </div>

                <button
                  type="button"
                  onClick={handlePushToGitHub}
                  disabled={pushing || !selectedRepoFull}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50"
                >
                  {pushing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Pushing atomic commit via GitHub API...
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-4 h-4" aria-hidden="true" />
                      Push to {selectedRepoFull || 'GitHub Repository'}
                    </>
                  )}
                </button>

                {pushResult && (
                  <div className="p-3.5 rounded-md bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1.5">
                    <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                      Pushed {pushResult.filesPushed} files to branch {pushResult.branch}
                    </div>
                    <div className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300">
                      Commit {pushResult.commitSha.slice(0, 10)}
                    </div>
                    <a
                      href={pushResult.commitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400 hover:underline"
                    >
                      Open commit on GitHub
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>
            )}

            {ghError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {ghError}
              </div>
            )}
          </div>
        </section>

        {/* ================= RIGHT: DOCKER HUB AUTH & IMAGE PUBLISH ================= */}
        <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Container className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Docker Hub Authentication &amp; Image Publishing
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Verify Docker Hub account, create image repo &amp; publish container
                </p>
              </div>
            </div>
            {dhProfile && (
              <button
                type="button"
                onClick={handleDockerHubLogout}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] rounded-md"
              >
                <LogOut className="w-3 h-3" aria-hidden="true" />
                Sign Out
              </button>
            )}
          </div>

          <div className="p-5 space-y-4 flex-1">
            {!dhProfile ? (
              <form onSubmit={handleDockerHubLogin} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="dh-user-input"
                      className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                    >
                      Docker Hub Username
                    </label>
                    <input
                      id="dh-user-input"
                      type="text"
                      value={dhUserInput}
                      onChange={(e) => setDhUserInput(e.target.value)}
                      placeholder="yourdockerid"
                      className="w-full px-3 py-2 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="dh-token-input"
                      className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                    >
                      Docker Hub PAT / Password
                    </label>
                    <input
                      id="dh-token-input"
                      type="password"
                      autoComplete="off"
                      value={dhTokenInput}
                      onChange={(e) => setDhTokenInput(e.target.value)}
                      placeholder="dckr_pat_..."
                      className="w-full px-3 py-2 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={dhLoading || !dhUserInput.trim() || !dhTokenInput.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50"
                >
                  {dhLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Container className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Verify &amp; Sign in to Docker Hub
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-xs">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2
                      className="w-4 h-4 text-[#16A34A] dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        Docker Hub: {dhProfile.username}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {dhRepos.length} repositories in namespace
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadDockerHubRepos()}
                    className="p-1.5 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    title="Refresh Docker Hub repositories"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* Image repo + tag configuration */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="dh-repo-name"
                      className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                    >
                      Image Repository Name
                    </label>
                    <input
                      id="dh-repo-name"
                      type="text"
                      value={dhRepoName}
                      onChange={(e) => setDhRepoName(e.target.value)}
                      placeholder="codepanel"
                      className="w-full px-3 py-1.5 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="dh-tag"
                      className="block text-xs font-medium text-[var(--text-primary)] mb-1"
                    >
                      Tag
                    </label>
                    <input
                      id="dh-tag"
                      type="text"
                      value={dhImageTag}
                      onChange={(e) => setDhImageTag(e.target.value)}
                      placeholder="latest"
                      className="w-full px-3 py-1.5 text-xs font-mono bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={dhNewPrivate}
                      onChange={(e) => setDhNewPrivate(e.target.checked)}
                    />
                    Private Docker Hub repo
                  </label>
                  <button
                    type="button"
                    onClick={handleCreateDockerHubRepo}
                    disabled={creatingDhRepo || !dhRepoName.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md hover:opacity-90 disabled:opacity-50"
                  >
                    {creatingDhRepo ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Plus className="w-3 h-3" />
                    )}
                    Create Repo on Docker Hub
                  </button>
                </div>

                {daemonInfo.available ? (
                  <button
                    type="button"
                    onClick={handleLocalDockerBuildPush}
                    disabled={buildingDocker}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50"
                  >
                    {buildingDocker ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Building &amp; pushing {targetImageRef}...
                      </>
                    ) : (
                      <>
                        <UploadCloud className="w-4 h-4" />
                        Build &amp; Push {targetImageRef}
                      </>
                    )}
                  </button>
                ) : (
                  <div className="p-3 rounded-md bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                    <div className="font-semibold">Cloud Preview Sandbox Note</div>
                    <p className="mt-1">
                      Docker Engine is not running inside this hosted preview container. Push this
                      repo to GitHub on the left and add{' '}
                      <code className="font-mono">DOCKERHUB_USERNAME</code> +{' '}
                      <code className="font-mono">DOCKERHUB_TOKEN</code> in GitHub Repo Secrets to
                      auto-publish <code className="font-mono">{targetImageRef}</code> via{' '}
                      <code className="font-mono">.github/workflows/docker-publish.yml</code>, or
                      run the command below locally.
                    </p>
                  </div>
                )}

                {dockerBuildResult && (
                  <div className="p-3 rounded-md bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 text-xs">
                    Pushed <code className="font-mono">{dockerBuildResult.imageRef}</code> —{' '}
                    <a
                      href={dockerBuildResult.hubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-medium"
                    >
                      Open on Docker Hub
                    </a>
                  </div>
                )}
              </div>
            )}

            {dhError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {dhError}
              </div>
            )}

            {/* Ready-to-run Docker Build, Push & Compose Command Box */}
            <div className="border border-[var(--border-subtle)] rounded-md overflow-hidden bg-[#0D1117]">
              <div className="px-3 py-1.5 border-b border-[#30363D] flex items-center justify-between text-[11px] text-slate-300">
                <span className="font-mono">Local Docker Build, Push &amp; Compose</span>
                <button
                  type="button"
                  onClick={() => copyCommand('docker-cli', dockerCliCommand)}
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  {copiedCmd === 'docker-cli' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3 text-[11px] font-mono text-slate-200 overflow-x-auto leading-relaxed">
                {dockerCliCommand}
              </pre>
            </div>
          </div>
        </section>
      </div>

      {/* ================= BOTTOM: DOCKER NETWORK & VOLUME PERSISTENCE ================= */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Container Architecture — Custom Bridge Network &amp; Persistent Volumes
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Configured in <code className="font-mono">Dockerfile</code> and{' '}
              <code className="font-mono">docker-compose.yml</code> to preserve review runs and
              generated reports across restarts.
            </p>
          </div>
          <span className="text-xs font-mono text-[var(--text-secondary)]">
            Target Image: {targetImageRef}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <Network className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              Bridge Network
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[var(--text-primary)]">
              codepanel-network (bridge)
            </p>
            <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">
              Isolates container traffic on a dedicated user-defined Docker bridge network with
              port <code className="font-mono">3000:3000</code> and healthcheck on{' '}
              <code className="font-mono">/api/health</code>.
            </p>
          </div>

          <div className="p-4 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <HardDrive className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Review History Volume
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[var(--text-primary)]">
              codepanel_history → /app/data/history
            </p>
            <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">
              Preserves completed multi-agent pipeline runs across container rebuilds. Currently
              stored:{' '}
              <strong className="font-mono text-[var(--text-primary)]">
                {storageStats?.savedRuns ?? 0}
              </strong>{' '}
              review run(s).
            </p>
          </div>

          <div className="p-4 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <HardDrive className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              Exported Reports Volume
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[var(--text-primary)]">
              codepanel_reports → /app/data/reports
            </p>
            <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">
              Archives generated PDF, DOCX, PPTX, and Markdown documents on disk. Currently
              stored:{' '}
              <strong className="font-mono text-[var(--text-primary)]">
                {storageStats?.savedReports ?? 0}
              </strong>{' '}
              report file(s).
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
