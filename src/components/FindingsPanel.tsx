import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Lightbulb,
  Loader2,
  Wand2,
} from 'lucide-react';
import {
  AggregatedFinding,
  AgentMetric,
  FixerResult,
  RejectedFinding,
  ReviewPipelineState,
  Severity,
} from '../types/review';
import {
  CONDITION_HIGHLIGHT_CLASSES,
  renderHighlightedCodeLine,
} from '../utils/syntaxHighlight';
import { ExportReportControls } from './ExportReportControls';

interface FindingsPanelProps {
  pipelineState: ReviewPipelineState | null;
  liveMetrics: AgentMetric[];
  isReviewing: boolean;
  isFixing: boolean;
  error: string | null;
  selectedFindingId: string | null;
  fixerResult: FixerResult | null;
  onSelectFinding: (findingId: string) => void;
  onRunFixer: () => Promise<void>;
  onOpenMetricsTab: () => void;
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];

const SEVERITY_META: Record<
  Severity,
  { label: string; textColor: string; subtleBg: string }
> = {
  critical: {
    label: 'Critical',
    textColor: 'text-[#DC2626] dark:text-rose-400',
    subtleBg: 'bg-[#FEF2F2] dark:bg-rose-950/35',
  },
  high: {
    label: 'High',
    textColor: 'text-[#C2410C] dark:text-orange-400',
    subtleBg: 'bg-[#FFF7ED] dark:bg-orange-950/35',
  },
  medium: {
    label: 'Medium',
    textColor: 'text-[#B45309] dark:text-amber-400',
    subtleBg: 'bg-[#FFFBEB] dark:bg-amber-950/35',
  },
  low: {
    label: 'Low',
    textColor: 'text-[#0369A1] dark:text-sky-400',
    subtleBg: 'bg-[#F0F9FF] dark:bg-sky-950/35',
  },
};

function formatMs(ms: number): string {
  if (ms <= 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

export function FindingsPanel({
  pipelineState,
  liveMetrics,
  isReviewing,
  isFixing,
  error,
  selectedFindingId,
  fixerResult,
  onSelectFinding,
  onRunFixer,
  onOpenMetricsTab,
}: FindingsPanelProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | Severity>('all');
  const [showRejected, setShowRejected] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const findings: AggregatedFinding[] = pipelineState?.aggregatedResult?.findings ?? [];
  const rejectedFindings: RejectedFinding[] = pipelineState?.judgeResult?.rejected ?? [];

  const countsBySeverity = useMemo(() => {
    const counts: Record<Severity, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
    };
    for (const f of findings) {
      counts[f.severity]++;
    }
    return counts;
  }, [findings]);

  const groupedFindings = useMemo(() => {
    const filtered =
      severityFilter === 'all'
        ? findings
        : findings.filter((f) => f.severity === severityFilter);

    return SEVERITY_ORDER.map((sev) => ({
      severity: sev,
      items: filtered.filter((f) => f.severity === sev),
    })).filter((group) => group.items.length > 0);
  }, [findings, severityFilter]);

  const allMetrics = useMemo(() => {
    const base = pipelineState ? pipelineState.metrics : liveMetrics;
    if (fixerResult && !base.some((m) => m.agent === 'fixer')) {
      return [...base, fixerResult.metric];
    }
    return base;
  }, [pipelineState, liveMetrics, fixerResult]);

  const totalTokens = useMemo(
    () => allMetrics.reduce((acc, m) => acc + m.totalTokens, 0),
    [allMetrics]
  );

  const parallelSavedMs = useMemo(() => {
    const parallel = allMetrics.filter((m) => m.stage === 'parallel_specialist');
    const sum = parallel.reduce((acc, m) => acc + m.durationMs, 0);
    const max = parallel.reduce((acc, m) => Math.max(acc, m.durationMs), 0);
    return Math.max(0, sum - max);
  }, [allMetrics]);

  const handleCopyFix = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <section
      aria-label="Multi-Agent Findings and Telemetry"
      className="flex flex-col bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden min-h-[620px] lg:h-[calc(100vh-132px)]"
    >
      {/* Live Agent Execution Strip */}
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Agent Pipeline Execution
          </h2>
          {allMetrics.length > 0 && (
            <button
              type="button"
              onClick={onOpenMetricsTab}
              className="text-xs font-mono tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline-offset-4 hover:underline whitespace-nowrap shrink-0"
            >
              {pipelineState?.totalDurationMs
                ? `${formatMs(pipelineState.totalDurationMs)} wall · `
                : ''}
              {parallelSavedMs > 0 ? `Saved ${formatMs(parallelSavedMs)} · ` : ''}
              {formatNumber(totalTokens)} tok
            </button>
          )}
        </div>

        {allMetrics.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            Orchestrator (&lt;5ms) → Security, Performance &amp; Readability (parallel) → Judge + Aggregator (parallel)
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
            {allMetrics.map((m) => {
              const statusText =
                m.status === 'completed'
                  ? 'Done'
                  : m.status === 'running'
                  ? 'Running'
                  : m.status === 'skipped'
                  ? 'Skipped'
                  : m.status === 'error'
                  ? 'Error'
                  : 'Queued';

              const statusColor =
                m.status === 'completed'
                  ? 'text-[#16A34A] dark:text-emerald-400'
                  : m.status === 'running'
                  ? 'text-[var(--text-primary)]'
                  : m.status === 'error'
                  ? 'text-[#DC2626] dark:text-rose-400'
                  : 'text-[var(--text-muted)]';

              return (
                <div
                  key={m.agent}
                  className="flex items-center justify-between gap-2 py-1 border-b border-[var(--border-subtle)]/70 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)] truncate">
                      {m.label}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                      {m.durationMs > 0 ? formatMs(m.durationMs) : '—'}
                      {' · '}
                      {m.totalTokens > 0 ? `${formatNumber(m.totalTokens)} tok` : '0 tok'}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${statusColor}`}
                  >
                    {m.status === 'running' && (
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                    )}
                    {statusText}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Filter & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div
          role="group"
          aria-label="Filter findings by severity"
          className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-subtle)] rounded-md overflow-x-auto"
        >
          <button
            type="button"
            onClick={() => setSeverityFilter('all')}
            className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              severityFilter === 'all'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            All ({findings.length})
          </button>
          {SEVERITY_ORDER.map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                severityFilter === sev
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {SEVERITY_META[sev].label} ({countsBySeverity[sev]})
            </button>
          ))}
        </div>

        {pipelineState && findings.length > 0 && (
          <div className="flex items-center gap-1.5">
            <ExportReportControls
              pipelineState={pipelineState}
              fixerResult={fixerResult}
              variant="compact"
            />
            <button
              type="button"
              onClick={onRunFixer}
              disabled={isFixing || isReviewing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
            >
              {isFixing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Fixing
                </>
              ) : (
                <>
                  <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {fixerResult ? 'Re-fix' : 'Generate Fix'}
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Main Findings Scroll Area */}
      <div className="flex-1 overflow-y-auto">
        {error && (
          <div
            role="alert"
            className="m-4 p-4 border border-rose-300 dark:border-rose-800 bg-[#FEF2F2] dark:bg-rose-950/50 rounded-md flex items-start gap-3 text-xs text-[#991B1B] dark:text-rose-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626] dark:text-rose-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">Review pipeline error</p>
              <p className="mt-1 leading-relaxed">{error}</p>
            </div>
          </div>
        )}

        {isReviewing && !pipelineState && (
          <div className="p-5 space-y-5">
            <div className="space-y-2">
              <div className="h-4 w-44 bg-[var(--bg-subtle)] rounded animate-pulse" />
              <div className="h-3 w-full bg-[var(--bg-subtle)] rounded animate-pulse" />
              <div className="h-3 w-5/6 bg-[var(--bg-subtle)] rounded animate-pulse" />
            </div>
            {[1, 2, 3].map((row) => (
              <div key={row} className="pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
                <div className="h-3 w-52 bg-[var(--bg-subtle)] rounded animate-pulse" />
                <div className="h-4 w-72 bg-[var(--bg-subtle)] rounded animate-pulse" />
                <div className="h-14 w-full bg-[var(--bg-subtle)] rounded animate-pulse" />
              </div>
            ))}
          </div>
        )}

        {!isReviewing && !pipelineState && !error && (
          <div className="h-full flex flex-col items-center justify-center text-center px-8 py-16">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              All-in-One Multi-Agent Code &amp; API Analyzer
            </h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-md leading-relaxed">
              Paste any language or API, a unified git diff, a public GitHub PR URL, or
              upload an entire project folder, then click{' '}
              <span className="font-medium text-[var(--text-primary)]">Run Review</span>.
            </p>
            <div className="mt-6 grid grid-cols-3 gap-5 text-left max-w-md w-full pt-6 border-t border-[var(--border-subtle)]">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  01. Polyglot
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Works across TS, Python, Java, Go, Rust, SQL, REST &amp; more.
                </p>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  02. Multi-Format Reports
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Pie &amp; bar charts plus aligned PDF, DOCX, PPTX &amp; Markdown exports.
                </p>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  03. Whole Projects
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Upload a folder, edit files in-place, and audit across files.
                </p>
              </div>
            </div>
          </div>
        )}

        {pipelineState?.aggregatedResult && (
          <div>
            {/* Executive Summary */}
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-[var(--text-primary)]">
                    {pipelineState.orchestratorPlan?.detected_language ?? 'Code'} Review
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {findings.length} ranked issue{findings.length === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {pipelineState.aggregatedResult.duplicatesRemoved} merged
                  </span>
                  {rejectedFindings.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {rejectedFindings.length} filtered by Judge
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onOpenMetricsTab}
                  className="text-xs font-medium text-[var(--text-primary)] underline underline-offset-4 whitespace-nowrap"
                >
                  View Charts &amp; Dashboards
                </button>
              </div>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                {pipelineState.aggregatedResult.executiveSummary}
              </p>
            </div>

            {groupedFindings.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-[var(--text-muted)]">
                No findings match the selected severity filter.
              </div>
            ) : (
              groupedFindings.map((group) => {
                const meta = SEVERITY_META[group.severity];
                return (
                  <div
                    key={group.severity}
                    className="border-b border-[var(--border-subtle)] last:border-b-0"
                  >
                    <div
                      className={`px-5 py-2 flex items-center justify-between border-b border-[var(--border-subtle)]/70 ${meta.subtleBg}`}
                    >
                      <span className={`text-xs font-semibold ${meta.textColor}`}>
                        {meta.label} Severity
                      </span>
                      <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                        {group.items.length} finding{group.items.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="divide-y divide-[var(--border-subtle)]">
                      {group.items.map((finding) => {
                        const isSelected = selectedFindingId === finding.id;
                        const mergedLabel =
                          finding.merged_from.length > 1
                            ? finding.merged_from
                                .map((d) => d.charAt(0).toUpperCase() + d.slice(1))
                                .join(' + ')
                            : finding.agent.charAt(0).toUpperCase() + finding.agent.slice(1);

                        const lineSpan =
                          finding.end_line_number && finding.end_line_number > finding.line_number
                            ? `L${finding.line_number}–${finding.end_line_number}`
                            : `L${finding.line_number}`;

                        const conditionStyle = CONDITION_HIGHLIGHT_CLASSES[finding.agent];

                        return (
                          <article
                            key={finding.id}
                            onClick={() => onSelectFinding(finding.id)}
                            className={`px-5 py-4 cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[var(--bg-subtle)]'
                                : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]/60'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className={`font-semibold ${meta.textColor}`}>
                                  #{finding.rank} {meta.label}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-[var(--text-secondary)]">
                                  {mergedLabel}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                                  {finding.file}:{lineSpan}
                                </span>
                              </div>
                              <span className="font-mono tabular-nums text-[11px]">
                                {finding.confidence}% confidence
                              </span>
                            </div>

                            <h3 className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                              {finding.title}
                            </h3>

                            {finding.target_code && (
                              <div className="mt-2 flex items-baseline gap-2 text-xs">
                                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                                  Condition to change:
                                </span>
                                <code
                                  className={`px-1.5 py-0.5 rounded font-mono text-[11px] break-all ${conditionStyle.chip}`}
                                >
                                  {finding.target_code}
                                </code>
                              </div>
                            )}

                            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                              {finding.issue}
                            </p>

                            <div className="mt-3 border border-[var(--border-subtle)] rounded-md overflow-hidden bg-[#161B22]">
                              <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#30363D] bg-[#0D1117]">
                                <span className="text-[11px] font-medium text-slate-300">
                                  Suggested fix
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopyFix(finding.id, finding.suggested_fix);
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white transition-colors"
                                >
                                  {copiedId === finding.id ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" aria-hidden="true" />
                                      Copy
                                    </>
                                  )}
                                </button>
                              </div>
                              <pre className="p-3 text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap break-words">
                                {finding.suggested_fix.split('\n').map((fixLine, i) => (
                                  <div key={i}>{renderHighlightedCodeLine(fixLine)}</div>
                                ))}
                              </pre>
                            </div>

                            {finding.benefit_tip && (
                              <div className="mt-2.5 flex items-start gap-2 px-3 py-2 rounded-md bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/70 text-xs text-emerald-950 dark:text-emerald-200">
                                <Lightbulb
                                  className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400 shrink-0 mt-0.5"
                                  aria-hidden="true"
                                />
                                <p className="leading-relaxed">
                                  <span className="font-semibold">Benefit tip: </span>
                                  {finding.benefit_tip}
                                </p>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}

            {rejectedFindings.length > 0 && (
              <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
                <button
                  type="button"
                  onClick={() => setShowRejected((prev) => !prev)}
                  className="w-full px-5 py-3 flex items-center justify-between text-left text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {showRejected ? (
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Rejected by Judge Agent ({rejectedFindings.length})
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-[var(--text-muted)]">
                    Threshold {pipelineState.judgeResult?.threshold}%
                  </span>
                </button>

                {showRejected && (
                  <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    {rejectedFindings.map((rej) => (
                      <div key={rej.id} className="px-5 py-3 text-xs">
                        <div className="flex items-center justify-between gap-2 text-[var(--text-muted)]">
                          <span>
                            {rej.agent.charAt(0).toUpperCase() + rej.agent.slice(1)} ·{' '}
                            <span className="font-mono tabular-nums">
                              {rej.file}:L{rej.line_number}
                            </span>
                          </span>
                          <span className="font-mono tabular-nums text-rose-600 dark:text-rose-400">
                            Adjusted {rej.judge_confidence}%
                          </span>
                        </div>
                        <p className="mt-1 font-medium text-[var(--text-primary)] line-through decoration-slate-400">
                          {rej.title}
                        </p>
                        <p className="mt-1 text-[var(--text-secondary)]">
                          Judge rationale: {rej.rejection_reason}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
