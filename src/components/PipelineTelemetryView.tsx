import { Lightbulb, Zap } from 'lucide-react';
import {
  AgentMetric,
  Finding,
  FixerResult,
  ReviewPipelineState,
  SpecialistDomain,
} from '../types/review';
import { CONDITION_HIGHLIGHT_CLASSES } from '../utils/syntaxHighlight';
import { ExportReportControls } from './ExportReportControls';
import { ReviewCharts } from './ReviewCharts';

interface PipelineTelemetryViewProps {
  pipelineState: ReviewPipelineState | null;
  liveMetrics: AgentMetric[];
  fixerResult: FixerResult | null;
  onBackToWorkbench: () => void;
}

const STAGE_LABELS: Record<AgentMetric['stage'], string> = {
  orchestration: 'Orchestration',
  parallel_specialist: 'Parallel Specialist',
  verification: 'Judge Verification',
  aggregation: 'Aggregation',
  remediation: 'Auto-Remediation',
};

function formatMs(ms: number): string {
  if (ms <= 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function PipelineTelemetryView({
  pipelineState,
  liveMetrics,
  fixerResult,
  onBackToWorkbench,
}: PipelineTelemetryViewProps) {
  const baseMetrics = pipelineState ? pipelineState.metrics : liveMetrics;
  const metrics =
    fixerResult && !baseMetrics.some((m) => m.agent === 'fixer')
      ? [...baseMetrics, fixerResult.metric]
      : baseMetrics;

  const aggregatedFindings = pipelineState?.aggregatedResult?.findings ?? [];

  if (metrics.length === 0) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-12 text-center">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          No Review Charts or Metrics Yet
        </h2>
        <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-md mx-auto">
          Run a multi-agent review on any source file, git diff, GitHub PR, or uploaded
          project folder to view interactive pie/bar charts, per-agent dashboards, latency
          reductions, and downloadable reports.
        </p>
        <button
          type="button"
          onClick={onBackToWorkbench}
          className="mt-5 px-4 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 transition-opacity"
        >
          Return to Workbench
        </button>
      </div>
    );
  }

  const totalPrompt = metrics.reduce((sum, m) => sum + m.promptTokens, 0);
  const totalOutput = metrics.reduce((sum, m) => sum + m.outputTokens, 0);
  const totalTokens = metrics.reduce((sum, m) => sum + m.totalTokens, 0);
  const sumDurationMs = metrics.reduce((sum, m) => sum + m.durationMs, 0);

  const parallelAgents = metrics.filter((m) => m.stage === 'parallel_specialist');
  const parallelSequentialSum = parallelAgents.reduce((sum, m) => sum + m.durationMs, 0);
  const parallelWallMax = parallelAgents.reduce((max, m) => Math.max(max, m.durationMs), 0);
  const savedMs = Math.max(0, parallelSequentialSum - parallelWallMax);
  const parallelReductionPct =
    parallelSequentialSum > 0
      ? Math.round((savedMs / parallelSequentialSum) * 100)
      : 0;

  const maxAgentDuration = Math.max(1, ...metrics.map((m) => m.durationMs));

  const specialistDashboards: Array<{
    domain: SpecialistDomain;
    metric: AgentMetric | undefined;
    findings: Finding[];
  }> = (['security', 'performance', 'readability'] as const).map((domain) => ({
    domain,
    metric: metrics.find((m) => m.agent === domain),
    findings: pipelineState?.specialistFindings[domain] ?? [],
  }));

  return (
    <div className="space-y-6 pb-8">
      {/* Report Export Header Bar (PDF, DOCX, PPTX, Markdown + Alignment Options) */}
      {pipelineState && (
        <ExportReportControls
          pipelineState={pipelineState}
          fixerResult={fixerResult}
          variant="full"
        />
      )}

      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
          <div className="text-xs text-[var(--text-muted)]">End-to-End Wall Time</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)]">
            {formatMs(pipelineState?.totalDurationMs ?? sumDurationMs)}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
            Total sequential agent work: {formatMs(sumDurationMs)}
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
          <div className="text-xs text-[var(--text-muted)]">Parallel Fan-Out Savings</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400">
            {formatMs(savedMs)} ({parallelReductionPct}%)
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
            {formatMs(parallelWallMax)} parallel vs {formatMs(parallelSequentialSum)} serial
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
          <div className="text-xs text-[var(--text-muted)]">Total Token Usage</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)]">
            {totalTokens.toLocaleString('en-US')}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
            {totalPrompt.toLocaleString('en-US')} in · {totalOutput.toLocaleString('en-US')} out
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
          <div className="text-xs text-[var(--text-muted)]">Validated JSON Schemas</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)]">
            {metrics.filter((m) => m.schemaValidated).length} / {metrics.length}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)]">
            Zod strict runtime validation
          </div>
        </div>
      </div>

      {/* Interactive Pie & Bar Charts */}
      <ReviewCharts findings={aggregatedFindings} metrics={metrics} />

      {/* How Latency & Processing Time Was Reduced */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            How Pipeline Latency &amp; Processing Time Is Reduced
          </h2>
        </div>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
          <div>
            <div className="font-semibold text-[var(--text-primary)]">
              01. Dual Parallel Stages
            </div>
            <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">
              Security, Performance, and Readability run simultaneously via{' '}
              <code className="font-mono">Promise.all</code> (cutting specialist wait from{' '}
              <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]">
                {formatMs(parallelSequentialSum)}
              </span>{' '}
              to{' '}
              <span className="font-mono tabular-nums font-medium text-[#16A34A] dark:text-emerald-400">
                {formatMs(parallelWallMax)}
              </span>
              ), and Judge + Aggregator also execute concurrently.
            </p>
          </div>
          <div>
            <div className="font-semibold text-[var(--text-primary)]">
              02. Zero-Wait Polyglot Orchestrator
            </div>
            <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">
              Multi-language detection, project file routing, and static risk scanning run
              locally in{' '}
              <span className="font-mono tabular-nums font-medium text-[#16A34A] dark:text-emerald-400">
                {formatMs(metrics.find((m) => m.agent === 'orchestrator')?.durationMs ?? 1)}
              </span>{' '}
              — eliminating an entire serial LLM round-trip before fan-out.
            </p>
          </div>
          <div>
            <div className="font-semibold text-[var(--text-primary)]">
              03. Compact Schemas &amp; Keep-Alive Client
            </div>
            <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">
              Uses <code className="font-mono">gemini-3.5-flash-lite</code> with minimal
              thinking, compact ID-based Judge/Aggregator schemas (~70% fewer output tokens),
              and a shared keep-alive client.
            </p>
          </div>
        </div>
      </div>

      {/* Per-Agent Dashboards with Benefit Tips & Latency Optimization */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {specialistDashboards.map(({ domain, metric, findings }) => {
          const style = CONDITION_HIGHLIGHT_CLASSES[domain];
          return (
            <section
              key={domain}
              aria-label={`${style.label} Agent Dashboard`}
              className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden flex flex-col"
            >
              <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    {style.label} Agent Dashboard
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                    {metric ? formatMs(metric.durationMs) : '—'}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
                  <span>{metric?.totalTokens.toLocaleString('en-US') ?? 0} total tok</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {findings.length} raw finding{findings.length === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#16A34A] dark:text-emerald-400 font-sans font-medium">
                    {metric?.status === 'completed' ? 'Validated' : metric?.status ?? 'Idle'}
                  </span>
                </div>
                {metric?.latencyOptimization && (
                  <p className="mt-2 text-xs text-[var(--text-secondary)] leading-relaxed">
                    <span className="font-medium text-[var(--text-primary)]">Speedup: </span>
                    {metric.latencyOptimization}
                  </p>
                )}
              </div>

              <div className="p-5 flex-1 space-y-3">
                <div className="text-xs font-medium text-[var(--text-muted)]">
                  Code-Change Benefit Tips ({findings.length})
                </div>
                {findings.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No defects flagged by the {style.label} agent on this input.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {findings.map((f) => (
                      <li
                        key={f.id}
                        className="pb-3 border-b border-[var(--border-subtle)]/70 last:border-b-0 last:pb-0 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-[var(--text-muted)] font-mono tabular-nums">
                          <span className="font-sans font-semibold text-[var(--text-primary)] truncate">
                            {f.title}
                          </span>
                          <span className="shrink-0">
                            {f.file.split('/').pop()}:L{f.line_number}
                          </span>
                        </div>
                        <code
                          className={`mt-1 inline-block px-1.5 py-0.5 rounded font-mono text-[11px] max-w-full truncate ${style.chip}`}
                        >
                          {f.target_code}
                        </code>
                        <div className="mt-1.5 flex items-start gap-1.5 text-[var(--text-secondary)] leading-relaxed">
                          <Lightbulb
                            className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{f.benefit_tip}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* High-Density Full Agent Telemetry Table */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Complete Per-Agent Execution Time &amp; Token Breakdown
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Measured directly from server wall-clock execution and Gemini API usage metadata.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs font-medium text-[var(--text-muted)]">
                <th className="py-3 px-5">Agent</th>
                <th className="py-3 px-4">Pipeline Stage</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Latency</th>
                <th className="py-3 px-4 w-36">Relative Time</th>
                <th className="py-3 px-4 text-right">Prompt Tok</th>
                <th className="py-3 px-4 text-right">Output Tok</th>
                <th className="py-3 px-4 text-right">Total Tok</th>
                <th className="py-3 px-5">Latency Optimization</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
              {metrics.map((m) => {
                const widthPct =
                  m.durationMs > 0
                    ? Math.max(4, Math.round((m.durationMs / maxAgentDuration) * 100))
                    : 0;
                const statusColor =
                  m.status === 'completed'
                    ? 'text-[#16A34A] dark:text-emerald-400'
                    : m.status === 'error'
                    ? 'text-[#DC2626] dark:text-rose-400'
                    : 'text-[var(--text-muted)]';

                return (
                  <tr key={m.agent} className="hover:bg-[var(--bg-subtle)]/60 transition-colors">
                    <td className="py-3 px-5 font-medium text-[var(--text-primary)] whitespace-nowrap">
                      {m.label}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)] whitespace-nowrap">
                      {STAGE_LABELS[m.stage]}
                    </td>
                    <td className={`py-3 px-4 font-medium whitespace-nowrap ${statusColor}`}>
                      {m.status.charAt(0).toUpperCase() + m.status.slice(1)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                      {formatMs(m.durationMs)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="h-2 w-full bg-[var(--bg-subtle)] rounded-sm overflow-hidden">
                        <div
                          className={`h-full rounded-sm ${
                            m.stage === 'parallel_specialist'
                              ? 'bg-sky-500'
                              : 'bg-slate-400 dark:bg-slate-500'
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                      {m.promptTokens.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                      {m.outputTokens.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-[var(--text-primary)]">
                      {m.totalTokens.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 px-5 text-[var(--text-secondary)] max-w-xs">
                      {m.latencyOptimization || m.summary || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] font-semibold text-xs text-[var(--text-primary)]">
                <td className="py-3 px-5" colSpan={3}>
                  Pipeline Total ({metrics.length} agents)
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">
                  {formatMs(sumDurationMs)}
                </td>
                <td className="py-3 px-4 text-[11px] font-normal text-[var(--text-muted)]">
                  Wall: {formatMs(pipelineState?.totalDurationMs ?? sumDurationMs)}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">
                  {totalPrompt.toLocaleString('en-US')}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">
                  {totalOutput.toLocaleString('en-US')}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">
                  {totalTokens.toLocaleString('en-US')}
                </td>
                <td className="py-3 px-5 text-[var(--text-secondary)] font-normal">
                  Saved {formatMs(savedMs)} via parallel fan-out
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
