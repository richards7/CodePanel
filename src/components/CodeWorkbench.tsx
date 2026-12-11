import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { CODE_SAMPLES, SAMPLE_PROJECT_FILES } from '../data/samples';
import {
  AggregatedFinding,
  FixerResult,
  GitHubPrPayload,
  ProjectFile,
  Severity,
} from '../types/review';
import { computeLineDiff } from '../utils/diff';
import {
  ConditionHighlight,
  renderHighlightedCodeLine,
} from '../utils/syntaxHighlight';

interface CodeWorkbenchProps {
  code: string;
  filename: string;
  inputType: 'source' | 'diff' | 'project';
  projectFiles: ProjectFile[];
  activeProjectFile: string;
  enableJudge: boolean;
  confidenceThreshold: number;
  findings: AggregatedFinding[];
  selectedFindingId: string | null;
  fixerResult: FixerResult | null;
  isReviewing: boolean;
  prMeta: GitHubPrPayload | null;
  onChangeCode: (val: string) => void;
  onChangeFilename: (val: string) => void;
  onChangeInputType: (val: 'source' | 'diff' | 'project') => void;
  onUpdateProjectFiles: (files: ProjectFile[], activePath?: string) => void;
  onSelectProjectFile: (path: string) => void;
  onEditProjectFileContent: (path: string, content: string) => void;
  onToggleJudge: (val: boolean) => void;
  onChangeConfidenceThreshold: (val: number) => void;
  onSelectSample: (sampleId: string) => void;
  onLoadGitHubPr: (url: string) => Promise<void>;
  onSelectFinding: (findingId: string) => void;
}

const SEVERITY_PRIORITY: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const DARK_LINE_SEVERITY_STYLES: Record<
  Severity,
  { rowBg: string; gutterText: string; tagText: string; tagLabel: string }
> = {
  critical: {
    rowBg: 'bg-[#F43F5E]/14 hover:bg-[#F43F5E]/22',
    gutterText: 'text-[#FDA4AF] font-semibold',
    tagText: 'text-[#FDA4AF]',
    tagLabel: 'CRIT',
  },
  high: {
    rowBg: 'bg-[#F59E0B]/13 hover:bg-[#F59E0B]/20',
    gutterText: 'text-[#FCD34D] font-semibold',
    tagText: 'text-[#FCD34D]',
    tagLabel: 'HIGH',
  },
  medium: {
    rowBg: 'bg-[#38BDF8]/12 hover:bg-[#38BDF8]/18',
    gutterText: 'text-[#7DD3FC] font-semibold',
    tagText: 'text-[#7DD3FC]',
    tagLabel: 'MED',
  },
  low: {
    rowBg: 'bg-[#818CF8]/10 hover:bg-[#818CF8]/18',
    gutterText: 'text-[#A5B4FC] font-medium',
    tagText: 'text-[#A5B4FC]',
    tagLabel: 'LOW',
  },
};

const IGNORED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '.next/',
  '__pycache__/',
  '.venv/',
  'venv/',
  'target/',
  'vendor/',
];

const SUPPORTED_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'kt',
  'go',
  'rs',
  'cs',
  'cpp',
  'cc',
  'c',
  'h',
  'hpp',
  'php',
  'rb',
  'swift',
  'sql',
  'graphql',
  'gql',
  'sh',
  'bash',
  'yaml',
  'yml',
  'json',
  'tf',
  'html',
  'css',
  'vue',
  'svelte',
  'dockerfile',
]);

export function CodeWorkbench({
  code,
  filename,
  inputType,
  projectFiles,
  activeProjectFile,
  enableJudge,
  confidenceThreshold,
  findings,
  selectedFindingId,
  fixerResult,
  isReviewing,
  prMeta,
  onChangeCode,
  onChangeFilename,
  onChangeInputType,
  onUpdateProjectFiles,
  onSelectProjectFile,
  onEditProjectFileContent,
  onToggleJudge,
  onChangeConfidenceThreshold,
  onSelectSample,
  onLoadGitHubPr,
  onSelectFinding,
}: CodeWorkbenchProps) {
  const [sourceTab, setSourceTab] = useState<'paste' | 'diff' | 'github' | 'folder'>(
    inputType === 'project' ? 'folder' : inputType === 'diff' ? 'diff' : 'paste'
  );
  const [viewMode, setViewMode] = useState<'edit' | 'annotated' | 'fixed' | 'fix-diff'>('edit');
  const [prUrl, setPrUrl] = useState('');
  const [prLoading, setPrLoading] = useState(false);
  const [prError, setPrError] = useState<string | null>(null);
  const [folderNote, setFolderNote] = useState<string | null>(null);
  const [copiedFixed, setCopiedFixed] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [addingFile, setAddingFile] = useState(false);

  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // Keep sourceTab synced when inputType changes externally
  useEffect(() => {
    if (inputType === 'project') setSourceTab('folder');
  }, [inputType]);

  // Switch automatically into annotated viewer once findings arrive
  useEffect(() => {
    if (findings.length > 0 && viewMode === 'edit') {
      setViewMode('annotated');
    }
  }, [findings.length]);

  useEffect(() => {
    if (fixerResult) {
      setViewMode('fix-diff');
    }
  }, [fixerResult]);

  // Active text displayed in editor / annotated viewer
  const activeCode = useMemo(() => {
    if (inputType === 'project') {
      return projectFiles.find((f) => f.path === activeProjectFile)?.content ?? '';
    }
    return code;
  }, [inputType, projectFiles, activeProjectFile, code]);

  const activeFileName = inputType === 'project' ? activeProjectFile : filename;

  // Scroll smoothly to selected finding's line (and switch file if in project mode)
  useEffect(() => {
    if (!selectedFindingId) return;
    const found = findings.find((f) => f.id === selectedFindingId);
    if (!found) return;

    if (inputType === 'project' && found.file !== activeProjectFile) {
      const match = projectFiles.find(
        (pf) => pf.path === found.file || pf.path.endsWith(`/${found.file}`)
      );
      if (match) {
        onSelectProjectFile(match.path);
      }
    }

    if (viewMode === 'annotated') {
      setTimeout(() => {
        const el = lineRefs.current[found.line_number];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 40);
    }
  }, [selectedFindingId, findings, viewMode, inputType, activeProjectFile, projectFiles, onSelectProjectFile]);

  const lines = useMemo(() => activeCode.split('\n'), [activeCode]);

  const activeFileFindings = useMemo(() => {
    if (inputType !== 'project') return findings;
    return findings.filter(
      (f) => f.file === activeProjectFile || activeProjectFile.endsWith(`/${f.file}`)
    );
  }, [findings, inputType, activeProjectFile]);

  const findingsByLine = useMemo(() => {
    const map = new Map<number, AggregatedFinding[]>();
    for (const f of activeFileFindings) {
      const start = Math.max(1, f.line_number);
      const end =
        f.end_line_number && f.end_line_number >= start
          ? Math.min(lines.length, f.end_line_number)
          : start;
      for (let ln = start; ln <= end; ln++) {
        const list = map.get(ln) ?? [];
        list.push(f);
        map.set(ln, list);
      }
    }
    return map;
  }, [activeFileFindings, lines.length]);

  const selectedFinding = useMemo(
    () => activeFileFindings.find((f) => f.id === selectedFindingId) ?? null,
    [activeFileFindings, selectedFindingId]
  );

  const fixDiffLines = useMemo(() => {
    if (!fixerResult) return [];
    return computeLineDiff(activeCode, fixerResult.fixedCode);
  }, [activeCode, fixerResult]);

  const handleTabClick = (tab: 'paste' | 'diff' | 'github' | 'folder') => {
    setSourceTab(tab);
    setPrError(null);
    if (tab === 'paste') {
      onChangeInputType('source');
    } else if (tab === 'folder') {
      onChangeInputType('project');
      if (projectFiles.length === 0) {
        onUpdateProjectFiles(SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_FILES[0].path);
        setFolderNote('Loaded built-in 3-file polyglot project — edit any file or upload your own folder.');
      }
    } else {
      onChangeInputType('diff');
    }
  };

  const handleFolderUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const loaded: ProjectFile[] = [];
    let skippedCount = 0;
    let totalChars = 0;
    const MAX_FILES = 18;
    const MAX_TOTAL_CHARS = 50000;

    const sorted = Array.from(fileList).sort((a, b) =>
      (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name)
    );

    for (const file of sorted) {
      const relPath = (file.webkitRelativePath || file.name).replace(/^\/+/, '');
      if (IGNORED_PATH_SEGMENTS.some((seg) => relPath.includes(seg))) {
        skippedCount++;
        continue;
      }

      const ext = relPath.split('.').pop()?.toLowerCase() ?? '';
      const base = relPath.split('/').pop()?.toLowerCase() ?? '';
      if (!SUPPORTED_EXTENSIONS.has(ext) && base !== 'dockerfile') {
        skippedCount++;
        continue;
      }

      if (file.size > 30000 || loaded.length >= MAX_FILES) {
        skippedCount++;
        continue;
      }

      const text = await file.text();
      if (text.includes('\u0000')) {
        skippedCount++;
        continue;
      }

      if (totalChars + text.length > MAX_TOTAL_CHARS) {
        skippedCount++;
        continue;
      }

      totalChars += text.length;
      loaded.push({ path: relPath, content: text });
    }

    if (loaded.length === 0) {
      setFolderNote('No readable source code files found in that folder.');
      return;
    }

    onUpdateProjectFiles(loaded, loaded[0].path);
    setViewMode('edit');
    setFolderNote(
      `Loaded ${loaded.length} source file${loaded.length === 1 ? '' : 's'}${
        skippedCount > 0 ? ` (${skippedCount} binary/ignored files skipped)` : ''
      }. Click any file below to edit before reviewing.`
    );
    e.target.value = '';
  };

  const handleAddNewProjectFile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim().replace(/^\/+/, '');
    if (!trimmed) return;
    if (projectFiles.some((f) => f.path === trimmed)) {
      onSelectProjectFile(trimmed);
      setAddingFile(false);
      setNewFileName('');
      return;
    }
    const next = [...projectFiles, { path: trimmed, content: '// Paste or edit code here\n' }];
    onUpdateProjectFiles(next, trimmed);
    setViewMode('edit');
    setAddingFile(false);
    setNewFileName('');
  };

  const handleRemoveProjectFile = (pathToRemove: string) => {
    const next = projectFiles.filter((f) => f.path !== pathToRemove);
    onUpdateProjectFiles(next, next[0]?.path ?? '');
  };

  const handleFetchPr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prUrl.trim()) return;
    setPrLoading(true);
    setPrError(null);
    try {
      await onLoadGitHubPr(prUrl.trim());
      setViewMode('edit');
    } catch (err) {
      setPrError(err instanceof Error ? err.message : 'Unable to load pull request.');
    } finally {
      setPrLoading(false);
    }
  };

  const handleCopyFixed = async () => {
    if (!fixerResult) return;
    await navigator.clipboard.writeText(fixerResult.fixedCode);
    setCopiedFixed(true);
    setTimeout(() => setCopiedFixed(false), 1800);
  };

  const editorHeightPx = Math.max(460, lines.length * 24 + 48);

  return (
    <section
      aria-label="Code Input and Review Viewer"
      className="flex flex-col bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden min-h-[620px] lg:h-[calc(100vh-132px)]"
    >
      {/* Top Toolbar: 4 Input Modes + Universal Multi-Language Sample Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
        <div
          role="tablist"
          aria-label="Input source mode"
          className="inline-flex items-center p-0.5 bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded-md overflow-x-auto"
        >
          {(
            [
              { id: 'paste', label: 'Source Code', Icon: Code2 },
              { id: 'diff', label: 'Git Diff', Icon: GitBranch },
              { id: 'github', label: 'GitHub PR', Icon: GitPullRequest },
              { id: 'folder', label: 'Project Folder', Icon: FolderOpen },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={sourceTab === id}
              onClick={() => handleTabClick(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                sourceTab === id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="sample-picker" className="text-xs text-[var(--text-muted)] whitespace-nowrap">
            Try language
          </label>
          <select
            id="sample-picker"
            onChange={(e) => {
              if (!e.target.value) return;
              const sample = CODE_SAMPLES.find((s) => s.id === e.target.value);
              if (sample) {
                setSourceTab(sample.inputType === 'diff' ? 'diff' : 'paste');
                setViewMode('edit');
                onSelectSample(sample.id);
              }
            }}
            defaultValue={CODE_SAMPLES[0].id}
            className="text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
          >
            {CODE_SAMPLES.map((sample) => (
              <option key={sample.id} value={sample.id}>
                {sample.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* GitHub Public PR Loader Bar */}
      {sourceTab === 'github' && (
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60">
          <form onSubmit={handleFetchPr} className="flex items-center gap-2">
            <input
              type="url"
              value={prUrl}
              onChange={(e) => setPrUrl(e.target.value)}
              placeholder="https://github.com/owner/repo/pull/123"
              aria-label="Public GitHub Pull Request URL"
              className="flex-1 text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md px-3 py-2 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={prLoading || !prUrl.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
            >
              {prLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Fetching
                </>
              ) : (
                'Load PR Diff'
              )}
            </button>
          </form>
          {prError && (
            <p className="mt-2 text-xs text-rose-600 dark:text-rose-400" role="alert">
              {prError}
            </p>
          )}
          {prMeta && !prError && (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)] truncate max-w-[320px]">
                {prMeta.title}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {prMeta.owner}/{prMeta.repo}#{prMeta.pullNumber}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {prMeta.changedFiles} files (+{prMeta.additions} / -{prMeta.deletions})
              </span>
            </div>
          )}
        </div>
      )}

      {/* Project Folder Uploader & Multi-File Switcher */}
      {sourceTab === 'folder' && (
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={handleFolderUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Upload Project Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateProjectFiles(SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_FILES[0].path);
                  setViewMode('edit');
                  setFolderNote('Loaded 3-file polyglot sample project (TypeScript + Python).');
                }}
                className="px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md hover:bg-[var(--bg-canvas)] transition-colors whitespace-nowrap shrink-0"
              >
                Load Sample Project
              </button>
              <button
                type="button"
                onClick={() => setAddingFile((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add File
              </button>
            </div>
            <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
              {projectFiles.length} file{projectFiles.length === 1 ? '' : 's'} in scope
            </span>
          </div>

          {addingFile && (
            <form onSubmit={handleAddNewProjectFile} className="flex items-center gap-2">
              <input
                type="text"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder="src/utils/helper.py"
                className="flex-1 text-xs font-mono bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded hover:opacity-90"
              >
                Create
              </button>
            </form>
          )}

          {folderNote && <p className="text-xs text-[var(--text-muted)]">{folderNote}</p>}

          {/* Interactive File Tabs for Editing Any File in the Project */}
          {projectFiles.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {projectFiles.map((pf) => {
                const isActive = pf.path === activeProjectFile;
                const fileIssueCount = findings.filter(
                  (f) => f.file === pf.path || pf.path.endsWith(`/${f.file}`)
                ).length;

                return (
                  <div
                    key={pf.path}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono rounded border transition-colors shrink-0 ${
                      isActive
                        ? 'bg-[var(--bg-surface)] border-sky-500/70 text-[var(--text-primary)] font-medium'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectProjectFile(pf.path)}
                      className="truncate max-w-[180px] text-left"
                      title={pf.path}
                    >
                      {pf.path}
                    </button>
                    {fileIssueCount > 0 && (
                      <span className="text-[10px] font-semibold text-rose-500 tabular-nums">
                        ({fileIssueCount})
                      </span>
                    )}
                    {projectFiles.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove ${pf.path}`}
                        onClick={() => handleRemoveProjectFile(pf.path)}
                        className="text-[var(--text-muted)] hover:text-rose-500"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Secondary File & View Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <FileCode2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
          {inputType === 'project' ? (
            <span className="text-xs font-mono text-[var(--text-primary)] truncate">
              {activeFileName || 'No file selected'}
            </span>
          ) : (
            <input
              type="text"
              value={filename}
              onChange={(e) => onChangeFilename(e.target.value)}
              aria-label="Filename"
              className="text-xs font-mono text-[var(--text-primary)] bg-transparent border-b border-transparent hover:border-[var(--border-subtle)] focus:border-sky-500 focus:outline-none py-0.5 min-w-[160px] max-w-[260px] truncate"
            />
          )}
          <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums whitespace-nowrap">
            {lines.length} lines
          </span>
        </div>

        <div className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-subtle)] rounded-md">
          <button
            type="button"
            onClick={() => setViewMode('edit')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'edit'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Pencil className="w-3 h-3" aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => setViewMode('annotated')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              viewMode === 'annotated'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Annotated {activeFileFindings.length > 0 ? `(${activeFileFindings.length})` : ''}
          </button>
          {fixerResult && (
            <>
              <button
                type="button"
                onClick={() => setViewMode('fix-diff')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'fix-diff'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Fix Diff
              </button>
              <button
                type="button"
                onClick={() => setViewMode('fixed')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'fixed'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Fixed Code
              </button>
            </>
          )}
        </div>
      </div>

      {/* Condition Highlight Legend */}
      {viewMode === 'annotated' && activeFileFindings.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[#0D1117] border-b border-slate-800 text-[11px] text-slate-300">
          <span className="text-slate-400">Condition highlights:</span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="px-1.5 py-0.5 rounded-[3px] bg-[#F43F5E]/30 text-[#FFE4E6] ring-1 ring-[#FB7185]/70 font-mono">
              Security
            </span>
            <span className="px-1.5 py-0.5 rounded-[3px] bg-[#F59E0B]/30 text-[#FEF3C7] ring-1 ring-[#FBBF24]/70 font-mono">
              Performance
            </span>
            <span className="px-1.5 py-0.5 rounded-[3px] bg-[#38BDF8]/28 text-[#E0F2FE] ring-1 ring-[#38BDF8]/70 font-mono">
              Readability
            </span>
          </div>
        </div>
      )}

      {/* Main VS Code–Styled Code Surface */}
      <div className="flex-1 overflow-auto bg-[#161B22] text-[#D4D4D4] relative">
        {viewMode === 'edit' && (
          <div className="flex min-h-full min-w-max">
            <div
              aria-hidden="true"
              className="select-none py-4 px-3 text-right font-mono text-xs leading-6 text-[#6E7681] bg-[#0D1117] border-r border-[#30363D] tabular-nums shrink-0"
            >
              {lines.map((_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
            <div
              className="relative flex-1 min-w-[540px]"
              style={{ minHeight: `${editorHeightPx}px` }}
            >
              <pre
                aria-hidden="true"
                className="pointer-events-none m-0 p-4 font-mono text-xs leading-6 whitespace-pre"
              >
                {lines.map((lineText, idx) => (
                  <div key={idx}>{renderHighlightedCodeLine(lineText)}</div>
                ))}
              </pre>
              <textarea
                value={activeCode}
                onChange={(e) => {
                  if (inputType === 'project') {
                    onEditProjectFileContent(activeProjectFile, e.target.value);
                  } else {
                    onChangeCode(e.target.value);
                  }
                }}
                spellCheck={false}
                wrap="off"
                aria-label="Source code or git diff input"
                placeholder="Paste code in any programming language or unified git diff here..."
                style={{ minHeight: `${editorHeightPx}px` }}
                className="absolute inset-0 w-full h-full p-4 font-mono text-xs leading-6 text-transparent caret-white bg-transparent resize-none focus:outline-none whitespace-pre overflow-hidden selection:bg-[#264F78]/70"
              />
            </div>
          </div>
        )}

        {viewMode === 'annotated' && (
          <div className="py-3 font-mono text-xs leading-6 min-w-max">
            {lines.map((lineText, idx) => {
              const lineNumber = idx + 1;
              const lineFindings = findingsByLine.get(lineNumber) ?? [];
              const topFinding =
                lineFindings.length > 0
                  ? [...lineFindings].sort(
                      (a, b) => SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity]
                    )[0]
                  : null;

              const isFocused =
                selectedFinding !== null &&
                lineNumber >= selectedFinding.line_number &&
                lineNumber <= (selectedFinding.end_line_number ?? selectedFinding.line_number);

              const isDiffAdd =
                inputType === 'diff' && lineText.startsWith('+') && !lineText.startsWith('+++');
              const isDiffDel =
                inputType === 'diff' && lineText.startsWith('-') && !lineText.startsWith('---');
              const isDiffHunk = inputType === 'diff' && lineText.startsWith('@@');

              const sevStyle = topFinding ? DARK_LINE_SEVERITY_STYLES[topFinding.severity] : null;

              let rowClass = 'hover:bg-white/[0.03]';
              if (sevStyle) {
                rowClass = sevStyle.rowBg;
              } else if (isDiffAdd) {
                rowClass = 'bg-emerald-500/10';
              } else if (isDiffDel) {
                rowClass = 'bg-rose-500/10';
              } else if (isDiffHunk) {
                rowClass = 'bg-slate-800/70 text-slate-400';
              }

              if (isFocused) {
                rowClass += ' ring-1 ring-inset ring-white/50';
              }

              const conditionHighlights: ConditionHighlight[] = lineFindings.map((f) => ({
                targetCode: f.target_code,
                domain: f.agent,
              }));

              return (
                <div
                  key={lineNumber}
                  ref={(el) => {
                    lineRefs.current[lineNumber] = el;
                  }}
                  onClick={() => {
                    if (topFinding) {
                      onSelectFinding(topFinding.id);
                    }
                  }}
                  className={`flex items-start px-3 transition-colors ${rowClass} ${
                    topFinding ? 'cursor-pointer' : ''
                  }`}
                >
                  <span
                    className={`w-10 pr-3 text-right select-none tabular-nums shrink-0 ${
                      sevStyle ? sevStyle.gutterText : 'text-[#6E7681]'
                    }`}
                  >
                    {lineNumber}
                  </span>
                  <span className="w-12 pr-2 select-none shrink-0 text-[10px] tracking-tight tabular-nums">
                    {sevStyle ? (
                      <span className={`font-semibold ${sevStyle.tagText}`}>
                        {sevStyle.tagLabel}
                        {lineFindings.length > 1 ? `×${lineFindings.length}` : ''}
                      </span>
                    ) : null}
                  </span>
                  <span className="whitespace-pre pr-6">
                    {renderHighlightedCodeLine(lineText, conditionHighlights)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {viewMode === 'fixed' && fixerResult && (
          <div className="flex flex-col min-h-full">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#30363D] bg-[#0D1117]">
              <span className="text-xs text-emerald-300 font-medium">
                Fixer Agent resolved {fixerResult.appliedFindingIds.length} finding(s) in {activeFileName}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (inputType === 'project') {
                      onEditProjectFileContent(activeProjectFile, fixerResult.fixedCode);
                    } else {
                      onChangeCode(fixerResult.fixedCode);
                      onChangeInputType('source');
                    }
                    setViewMode('edit');
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-slate-200 bg-[#21262D] border border-[#30363D] rounded hover:bg-[#30363D] transition-colors whitespace-nowrap"
                >
                  Apply to Editor
                </button>
                <button
                  type="button"
                  onClick={handleCopyFixed}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-900 bg-white rounded hover:bg-slate-200 transition-colors whitespace-nowrap"
                >
                  {copiedFixed ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Fixed Code
                    </>
                  )}
                </button>
              </div>
            </div>
            <div className="py-3 font-mono text-xs leading-6 min-w-max">
              {fixerResult.fixedCode.split('\n').map((line, idx) => (
                <div key={idx} className="flex px-3 hover:bg-white/[0.03]">
                  <span className="w-10 pr-3 text-right select-none text-[#6E7681] tabular-nums shrink-0">
                    {idx + 1}
                  </span>
                  <span className="whitespace-pre pr-6">
                    {renderHighlightedCodeLine(line)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {viewMode === 'fix-diff' && fixerResult && (
          <div className="flex flex-col min-h-full">
            <div className="px-4 py-3 border-b border-[#30363D] bg-[#0D1117]">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-100">
                  Fixer Agent Summary ({fixerResult.changesSummary.length} changes)
                </p>
                <button
                  type="button"
                  onClick={handleCopyFixed}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-900 bg-white rounded hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedFixed ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Fixed
                    </>
                  )}
                </button>
              </div>
              <ul className="mt-2 space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fixerResult.changesSummary.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="py-2 font-mono text-xs leading-6 min-w-max">
              {fixDiffLines.map((row, idx) => {
                const bg =
                  row.type === 'added'
                    ? 'bg-emerald-500/14'
                    : row.type === 'removed'
                    ? 'bg-rose-500/14'
                    : '';
                const markerColor =
                  row.type === 'added'
                    ? 'text-emerald-400'
                    : row.type === 'removed'
                    ? 'text-rose-400'
                    : 'text-[#6E7681]';
                const marker = row.type === 'added' ? '+' : row.type === 'removed' ? '-' : ' ';
                return (
                  <div key={idx} className={`flex px-3 ${bg}`}>
                    <span className="w-8 pr-2 text-right select-none text-[#6E7681] tabular-nums shrink-0">
                      {row.oldLineNumber ?? ''}
                    </span>
                    <span className="w-8 pr-2 text-right select-none text-[#6E7681] tabular-nums shrink-0">
                      {row.newLineNumber ?? ''}
                    </span>
                    <span className={`w-4 select-none font-semibold shrink-0 ${markerColor}`}>
                      {marker}
                    </span>
                    <span className="whitespace-pre pr-6">
                      {renderHighlightedCodeLine(row.text)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Pipeline Options Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs">
        <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={enableJudge}
            disabled={isReviewing}
            onChange={(e) => onToggleJudge(e.target.checked)}
            className="rounded border-slate-400 accent-sky-500"
          />
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
          <span className="font-medium text-[var(--text-primary)]">Judge Agent verification</span>
        </label>

        {enableJudge && (
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <label htmlFor="confidence-threshold" className="whitespace-nowrap">
              Min confidence
            </label>
            <input
              id="confidence-threshold"
              type="range"
              min={50}
              max={90}
              step={5}
              value={confidenceThreshold}
              disabled={isReviewing}
              onChange={(e) => onChangeConfidenceThreshold(Number(e.target.value))}
              className="w-24 accent-sky-500"
            />
            <span className="font-mono tabular-nums font-medium text-[var(--text-primary)] w-8 text-right">
              {confidenceThreshold}%
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
