import { useState } from 'react';
import type { AggregatedFinding, AgentMetric, Severity, SpecialistDomain } from '../types/review';

interface ReviewChartsProps {
  findings: AggregatedFinding[];
  metrics: AgentMetric[];
}

interface SliceItem {
  key: string;
  label: string;
  value: number;
  color: string;
}

const SEVERITY_COLORS: Record<Severity, string> = {
  critical: '#DC2626',
  high: '#EA580C',
  medium: '#D97706',
  low: '#0284C7',
};

const AGENT_COLORS: Record<SpecialistDomain, string> = {
  security: '#E11D48',
  performance: '#D97706',
  readability: '#0284C7',
};

function DonutChart({
  title,
  subtitle,
  slices,
}: {
  title: string;
  subtitle: string;
  slices: SliceItem[];
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const radius = 56;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>
      </div>

      {total === 0 ? (
        <div className="h-44 flex items-center justify-center text-xs text-[var(--text-muted)]">
          No findings recorded for this chart.
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <div className="relative w-40 h-40 shrink-0">
            <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90" role="img" aria-label={title}>
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke="var(--border-subtle)"
                strokeWidth={strokeWidth}
              />
              {slices
                .filter((s) => s.value > 0)
                .map((s) => {
                  const pct = s.value / total;
                  const dashLength = pct * circumference;
                  const dashOffset = -cumulative * circumference;
                  cumulative += pct;
                  const isHovered = hoveredKey === s.key;
                  return (
                    <circle
                      key={s.key}
                      cx="80"
                      cy="80"
                      r={radius}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
                      strokeDasharray={`${dashLength} ${circumference}`}
                      strokeDashoffset={dashOffset}
                      className="transition-all duration-150 cursor-pointer"
                      onMouseEnter={() => setHoveredKey(s.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                    />
                  );
                })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {hoveredKey
                  ? slices.find((s) => s.key === hoveredKey)?.value ?? total
                  : total}
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                {hoveredKey
                  ? slices.find((s) => s.key === hoveredKey)?.label
                  : 'Total'}
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-2.5 text-xs">
            {slices.map((s) => {
              const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
              return (
                <div
                  key={s.key}
                  onMouseEnter={() => setHoveredKey(s.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  className="flex items-center justify-between gap-2 py-1 border-b border-[var(--border-subtle)]/60 last:border-b-0 cursor-default"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: s.color }}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-[var(--text-primary)]">{s.label}</span>
                  </div>
                  <div className="font-mono tabular-nums text-[var(--text-secondary)]">
                    {s.value} <span className="text-[var(--text-muted)]">({pct}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function BarComparisonChart({
  title,
  subtitle,
  items,
  unit,
}: {
  title: string;
  subtitle: string;
  items: Array<{ key: string; label: string; value: number; color: string; secondary?: string }>;
  unit: string;
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.value));

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>
      </div>

      <div className="space-y-3">
        {items.map((item) => {
          const pct = item.value > 0 ? Math.max(3, Math.round((item.value / maxVal) * 100)) : 0;
          return (
            <div key={item.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--text-primary)] truncate">
                  {item.label}
                </span>
                <span className="font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                  {item.value.toLocaleString('en-US')} {unit}
                  {item.secondary ? ` · ${item.secondary}` : ''}
                </span>
              </div>
              <div className="h-3 w-full bg-[var(--bg-subtle)] rounded-sm overflow-hidden">
                <div
                  className="h-full rounded-sm transition-all duration-300"
                  style={{ width: `${pct}%`, backgroundColor: item.color }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ReviewCharts({ findings, metrics }: ReviewChartsProps) {
  const [chartView, setChartView] = useState<'both' | 'pie' | 'bar'>('both');

  const severitySlices: SliceItem[] = (['critical', 'high', 'medium', 'low'] as const).map(
    (sev) => ({
      key: sev,
      label: sev.charAt(0).toUpperCase() + sev.slice(1),
      value: findings.filter((f) => f.severity === sev).length,
      color: SEVERITY_COLORS[sev],
    })
  );

  const agentSlices: SliceItem[] = (['security', 'performance', 'readability'] as const).map(
    (domain) => ({
      key: domain,
      label: domain.charAt(0).toUpperCase() + domain.slice(1),
      value: findings.filter(
        (f) => f.agent === domain || f.merged_from.includes(domain)
      ).length,
      color: AGENT_COLORS[domain],
    })
  );

  const latencyBars = metrics.map((m) => ({
    key: m.agent,
    label: m.label,
    value: m.durationMs,
    color:
      m.agent === 'security'
        ? '#E11D48'
        : m.agent === 'performance'
        ? '#D97706'
        : m.agent === 'readability'
        ? '#0284C7'
        : '#64748B',
    secondary: `${m.totalTokens.toLocaleString('en-US')} tok`,
  }));

  const severityBars = severitySlices.map((s) => ({
    key: s.key,
    label: `${s.label} Severity`,
    value: s.value,
    color: s.color,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Visual Review Analytics (Pie &amp; Bar Charts)
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Interactive severity distribution, specialist coverage, and per-agent latency comparison.
          </p>
        </div>

        <div
          role="group"
          aria-label="Chart visualization style"
          className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md"
        >
          {(
            [
              { id: 'both', label: 'All Charts' },
              { id: 'pie', label: 'Pie Charts' },
              { id: 'bar', label: 'Bar Charts' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setChartView(opt.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                chartView === opt.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {(chartView === 'both' || chartView === 'pie') && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <DonutChart
            title="Findings by Severity (Pie Chart)"
            subtitle="Proportion of Critical, High, Medium, and Low issues"
            slices={severitySlices}
          />
          <DonutChart
            title="Findings by Specialist Agent (Pie Chart)"
            subtitle="Breakdown across Security, Performance, and Readability"
            slices={agentSlices}
          />
        </div>
      )}

      {(chartView === 'both' || chartView === 'bar') && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <BarComparisonChart
            title="Findings Count by Severity (Bar Chart)"
            subtitle="Volume of verified findings per severity tier"
            items={severityBars}
            unit="issues"
          />
          <BarComparisonChart
            title="Agent Execution Latency & Tokens (Bar Chart)"
            subtitle="Wall-clock milliseconds spent per agent in this run"
            items={latencyBars}
            unit="ms"
          />
        </div>
      )}
    </div>
  );
}
