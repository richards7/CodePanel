import { useCallback, useEffect, useState } from 'react';
import { Loader2, Moon, Play, Sparkles, Sun } from 'lucide-react';
import { ArchitectureGuideView } from './components/ArchitectureGuideView';
import { CodeWorkbench } from './components/CodeWorkbench';
import { DeployPublishView } from './components/DeployPublishView';
import { FindingsPanel } from './components/FindingsPanel';
import { PipelineTelemetryView } from './components/PipelineTelemetryView';
import { StateInspectorView } from './components/StateInspectorView';
import { CODE_SAMPLES, SAMPLE_PROJECT_FILES } from './data/samples';
import {
  AgentMetric,
  FixerResult,
  GitHubPrPayload,
  ProjectFile,
  ReviewPipelineState,
  ReviewStreamEvent,
  StateTransition,
  ThemeMode,
} from './types/review';

type NavView = 'workbench' | 'metrics' | 'state' | 'deploy' | 'guide';

function loadSavedTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('codepanel-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'night') {
      return saved;
    }
  } catch {
    // ignore storage failures
  }
  return 'light';
}

export default function App() {
  const [activeView, setActiveView] = useState<NavView>('workbench');
  const [theme, setTheme] = useState<ThemeMode>(loadSavedTheme);

  // Sync Tailwind v4 .dark and .night classes on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'night');
    if (theme === 'dark') {
      root.classList.add('dark');
    } else if (theme === 'night') {
      root.classList.add('dark', 'night');
    }
    try {
      localStorage.setItem('codepanel-theme', theme);
    } catch {
      // ignore storage failures
    }
  }, [theme]);

  // Review Input State
  const [code, setCode] = useState<string>(CODE_SAMPLES[0].code);
  const [filename, setFilename] = useState<string>(CODE_SAMPLES[0].filename);
  const [inputType, setInputType] = useState<'source' | 'diff' | 'project'>(
    CODE_SAMPLES[0].inputType
  );
  const [projectFiles, setProjectFiles] = useState<ProjectFile[]>(SAMPLE_PROJECT_FILES);
  const [activeProjectFile, setActiveProjectFile] = useState<string>(
    SAMPLE_PROJECT_FILES[0].path
  );
  const [sourceUrl, setSourceUrl] = useState<string | undefined>(undefined);
  const [prMeta, setPrMeta] = useState<GitHubPrPayload | null>(null);
  const [enableJudge, setEnableJudge] = useState<boolean>(true);
  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(70);

  // Explicit Pipeline Execution State
  const [isReviewing, setIsReviewing] = useState<boolean>(false);
  const [isFixing, setIsFixing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<AgentMetric[]>([]);
  const [liveTransitions, setLiveTransitions] = useState<StateTransition[]>([]);
  const [pipelineState, setPipelineState] = useState<ReviewPipelineState | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [fixerResult, setFixerResult] = useState<FixerResult | null>(null);
  // In-memory opaque Bearer session token for GitHub PAT / Docker Hub integrations (never persisted in localStorage)
  const [integrationSessionToken, setIntegrationSessionToken] = useState<string | null>(null);

  const resetReviewOutput = useCallback(() => {
    setPipelineState(null);
    setLiveMetrics([]);
    setLiveTransitions([]);
    setSelectedFindingId(null);
    setFixerResult(null);
    setError(null);
  }, []);

  const handleSelectSample = useCallback(
    (sampleId: string) => {
      const sample = CODE_SAMPLES.find((s) => s.id === sampleId);
      if (!sample) return;
      setCode(sample.code);
      setFilename(sample.filename);
      setInputType(sample.inputType);
      setSourceUrl(undefined);
      setPrMeta(null);
      resetReviewOutput();
    },
    [resetReviewOutput]
  );

  const handleUpdateProjectFiles = useCallback(
    (files: ProjectFile[], nextActive?: string) => {
      setProjectFiles(files);
      if (nextActive !== undefined) {
        setActiveProjectFile(nextActive);
      } else if (files.length > 0 && !files.some((f) => f.path === activeProjectFile)) {
        setActiveProjectFile(files[0].path);
      }
      resetReviewOutput();
    },
    [activeProjectFile, resetReviewOutput]
  );

  const handleEditProjectFileContent = useCallback((path: string, content: string) => {
    setProjectFiles((prev) =>
      prev.map((f) => (f.path === path ? { ...f, content } : f))
    );
  }, []);

  const handleLoadGitHubPr = useCallback(
    async (url: string) => {
      const res = await fetch('/api/github-pr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load GitHub pull request.');
      }
      const payload = data as GitHubPrPayload;
      setPrMeta(payload);
      setCode(payload.diff);
      setFilename(`${payload.owner}/${payload.repo}#${payload.pullNumber}.diff`);
      setInputType('diff');
      setSourceUrl(payload.htmlUrl);
      resetReviewOutput();
    },
    [resetReviewOutput]
  );

  const canRunReview =
    !isReviewing &&
    (inputType === 'project' ? projectFiles.length > 0 : code.trim().length > 0);

  const handleRunReview = useCallback(async () => {
    if (!canRunReview) return;

    setActiveView('workbench');
    setIsReviewing(true);
    resetReviewOutput();

    try {
      const bodyPayload =
        inputType === 'project'
          ? {
              code: projectFiles.map((f) => `// ${f.path}\n${f.content}`).join('\n\n').slice(0, 58000),
              filename: `project (${projectFiles.length} files)`,
              inputType: 'project' as const,
              files: projectFiles,
              enableJudge,
              confidenceThreshold,
            }
          : {
              code,
              filename: filename.trim() || 'snippet.ts',
              inputType,
              sourceUrl,
              enableJudge,
              confidenceThreshold,
            };

      const response = await fetch('/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(errBody.error || `Review failed with HTTP ${response.status}.`);
      }

      if (!response.body) {
        throw new Error('Server did not return a readable event stream.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const line = frame.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;

          const event = JSON.parse(line.slice(6)) as ReviewStreamEvent;

          if (event.type === 'agent_status') {
            setLiveMetrics((prev) => {
              const idx = prev.findIndex((m) => m.agent === event.metric.agent);
              if (idx === -1) return [...prev, event.metric];
              const next = [...prev];
              next[idx] = event.metric;
              return next;
            });
          } else if (event.type === 'state_transition') {
            setLiveTransitions((prev) => [...prev, event.transition]);
          } else if (event.type === 'complete') {
            setPipelineState(event.state);
            setLiveMetrics(event.state.metrics);
            setLiveTransitions(event.state.stateTransitions);
            const firstFinding = event.state.aggregatedResult?.findings[0];
            if (firstFinding) {
              setSelectedFindingId(firstFinding.id);
            }
          } else if (event.type === 'error') {
            setError(event.message);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete code review.');
    } finally {
      setIsReviewing(false);
    }
  }, [
    canRunReview,
    inputType,
    projectFiles,
    code,
    filename,
    sourceUrl,
    enableJudge,
    confidenceThreshold,
    resetReviewOutput,
  ]);

  const handleRunFixer = useCallback(async () => {
    const allFindings = pipelineState?.aggregatedResult?.findings;
    if (!allFindings || allFindings.length === 0 || isFixing) return;

    const targetFile = inputType === 'project' ? activeProjectFile : filename.trim() || 'snippet.ts';
    const targetCode =
      inputType === 'project'
        ? projectFiles.find((f) => f.path === activeProjectFile)?.content ?? ''
        : code;

    const scopedFindings =
      inputType === 'project'
        ? allFindings.filter(
            (f) => f.file === activeProjectFile || activeProjectFile.endsWith(`/${f.file}`)
          )
        : allFindings;

    const findingsToFix = scopedFindings.length > 0 ? scopedFindings : allFindings;
    if (!targetCode.trim()) return;

    setIsFixing(true);
    setError(null);
    try {
      const response = await fetch('/api/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: targetCode,
          filename: targetFile,
          inputType,
          findings: findingsToFix,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Fixer agent failed to generate corrected code.');
      }

      setFixerResult(data as FixerResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate automated fix.');
    } finally {
      setIsFixing(false);
    }
  }, [pipelineState, code, filename, inputType, activeProjectFile, projectFiles, isFixing]);

  const findings = pipelineState?.aggregatedResult?.findings ?? [];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-20 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-6 h-14 flex items-center justify-between gap-8">
        {/* Zone 1: Single text wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('workbench')}
          className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
        >
          CodePanel
        </button>

        {/* Zone 2: 4 concise single-line text nav links */}
        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-6 text-sm font-medium overflow-x-auto"
        >
          {(
            [
              { id: 'workbench', label: 'Workbench' },
              { id: 'metrics', label: 'Charts & Metrics' },
              { id: 'state', label: 'State Inspector' },
              { id: 'deploy', label: 'GitHub & Docker' },
              { id: 'guide', label: 'Guide' },
            ] as const
          ).map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary CTA action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleRunReview}
            disabled={!canRunReview}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
          >
            {isReviewing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Reviewing
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Run Review
              </>
            )}
          </button>
        </div>
      </header>

      {/* Workspace Utility Strip: Polyglot Context + Light / Dark / Night Theme Switcher */}
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 pt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[var(--text-muted)]">
          All-in-One Polyglot Code, Diff, PR &amp; Project Analyzer · Security · Performance · Readability
        </p>

        <div
          role="group"
          aria-label="Color theme mode"
          className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md"
        >
          {(
            [
              { id: 'light', label: 'Light', Icon: Sun },
              { id: 'dark', label: 'Dark', Icon: Moon },
              { id: 'night', label: 'Night', Icon: Sparkles },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTheme(id)}
              aria-pressed={theme === id}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                theme === id
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3 h-3" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content Canvas */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-3">
        {activeView === 'workbench' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-6 xl:col-span-7 min-w-0">
              <CodeWorkbench
                code={code}
                filename={filename}
                inputType={inputType}
                projectFiles={projectFiles}
                activeProjectFile={activeProjectFile}
                enableJudge={enableJudge}
                confidenceThreshold={confidenceThreshold}
                findings={findings}
                selectedFindingId={selectedFindingId}
                fixerResult={fixerResult}
                isReviewing={isReviewing}
                prMeta={prMeta}
                onChangeCode={setCode}
                onChangeFilename={setFilename}
                onChangeInputType={setInputType}
                onUpdateProjectFiles={handleUpdateProjectFiles}
                onSelectProjectFile={setActiveProjectFile}
                onEditProjectFileContent={handleEditProjectFileContent}
                onToggleJudge={setEnableJudge}
                onChangeConfidenceThreshold={setConfidenceThreshold}
                onSelectSample={handleSelectSample}
                onLoadGitHubPr={handleLoadGitHubPr}
                onSelectFinding={setSelectedFindingId}
              />
            </div>
            <div className="lg:col-span-6 xl:col-span-5 min-w-0">
              <FindingsPanel
                pipelineState={pipelineState}
                liveMetrics={liveMetrics}
                isReviewing={isReviewing}
                isFixing={isFixing}
                error={error}
                selectedFindingId={selectedFindingId}
                fixerResult={fixerResult}
                onSelectFinding={setSelectedFindingId}
                onRunFixer={handleRunFixer}
                onOpenMetricsTab={() => setActiveView('metrics')}
              />
            </div>
          </div>
        )}

        {activeView === 'metrics' && (
          <PipelineTelemetryView
            pipelineState={pipelineState}
            liveMetrics={liveMetrics}
            fixerResult={fixerResult}
            onBackToWorkbench={() => setActiveView('workbench')}
          />
        )}

        {activeView === 'state' && (
          <StateInspectorView
            pipelineState={pipelineState}
            liveTransitions={liveTransitions}
            onBackToWorkbench={() => setActiveView('workbench')}
          />
        )}

        {activeView === 'deploy' && (
          <DeployPublishView
            sessionToken={integrationSessionToken}
            onUpdateSessionToken={setIntegrationSessionToken}
            pipelineState={pipelineState}
            code={code}
            filename={filename}
            inputType={inputType}
            projectFiles={projectFiles}
          />
        )}

        {activeView === 'guide' && (
          <ArchitectureGuideView
            onTryExample={() => {
              setActiveView('workbench');
            }}
          />
        )}
      </main>
    </div>
  );
}
