import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Presentation,
  SlidersHorizontal,
} from 'lucide-react';
import {
  DEFAULT_EXPORT_LAYOUT,
  type ExportFormat,
  type ExportLayoutOptions,
  type FixerResult,
  type ReviewPipelineState,
} from '../types/review';
import { EXPORT_FORMAT_META, exportReviewReport } from '../utils/reportExport';

interface ExportReportControlsProps {
  pipelineState: ReviewPipelineState;
  fixerResult: FixerResult | null;
  variant: 'compact' | 'full';
}

const FORMAT_LIST: Array<{
  id: ExportFormat;
  icon: typeof FileText;
  accent: string;
}> = [
  { id: 'pdf', icon: FileText, accent: 'text-rose-600 dark:text-rose-400' },
  { id: 'docx', icon: FileSpreadsheet, accent: 'text-sky-600 dark:text-sky-400' },
  { id: 'pptx', icon: Presentation, accent: 'text-amber-600 dark:text-amber-400' },
  { id: 'md', icon: FileCode2, accent: 'text-emerald-600 dark:text-emerald-400' },
];

export function ExportReportControls({
  pipelineState,
  fixerResult,
  variant,
}: ExportReportControlsProps) {
  const [layout, setLayout] = useState<ExportLayoutOptions>(DEFAULT_EXPORT_LAYOUT);
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showLayoutPanel, setShowLayoutPanel] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const handleExport = async (format: ExportFormat) => {
    setExportError(null);
    setExportingFormat(format);
    try {
      await exportReviewReport(format, pipelineState, fixerResult, layout);
      setMenuOpen(false);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportingFormat(null);
    }
  };

  if (variant === 'compact') {
    return (
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          disabled={exportingFormat !== null}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap shrink-0"
          title="Export review report in PDF, DOCX, PPTX, or Markdown"
        >
          {exportingFormat ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{exportingFormat ? exportingFormat.toUpperCase() : 'Export'}</span>
          <ChevronDown className="w-3 h-3 opacity-70" aria-hidden="true" />
        </button>

        {menuOpen && (
          <div className="absolute right-0 mt-1.5 w-72 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg shadow-lg z-40 overflow-hidden">
            <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Export Aligned Report
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Format-specific backend pagination &amp; layout
              </div>
            </div>

            <div className="p-1.5 space-y-0.5">
              {FORMAT_LIST.map(({ id, icon: Icon, accent }) => {
                const meta = EXPORT_FORMAT_META[id];
                const isLoading = exportingFormat === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleExport(id)}
                    disabled={exportingFormat !== null}
                    className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left rounded-md hover:bg-[var(--bg-subtle)] disabled:opacity-50 transition-colors"
                  >
                    {isLoading ? (
                      <Loader2 className="w-4 h-4 mt-0.5 shrink-0 animate-spin text-[var(--text-primary)]" />
                    ) : (
                      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${accent}`} aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {meta.label}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                        {meta.alignmentSummary}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Page Orientation</span>
                <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                  {(['portrait', 'landscape'] as const).map((o) => (
                    <button
                      key={o}
                      type="button"
                      onClick={() => setLayout((prev) => ({ ...prev, orientation: o }))}
                      className={`px-2 py-0.5 font-medium capitalize ${
                        layout.orientation === o
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {o}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Text Align</span>
                <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                  {(['left', 'justify'] as const).map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setLayout((prev) => ({ ...prev, textAlign: a }))}
                      className={`px-2 py-0.5 font-medium capitalize ${
                        layout.textAlign === a
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">PPTX Density</span>
                <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                  {([1, 2] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setLayout((prev) => ({ ...prev, findingsPerSlide: n }))}
                      className={`px-2 py-0.5 font-medium ${
                        layout.findingsPerSlide === n
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {n}/slide
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {exportError && (
              <div className="px-3 py-2 text-[11px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border-t border-rose-200 dark:border-rose-800">
                {exportError}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-base font-semibold text-[var(--text-primary)]">
            Review Analytics, Charts &amp; Multi-Format Report Export
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {pipelineState.input.inputType === 'project'
              ? `Project Folder (${pipelineState.input.files?.length ?? 1} files)`
              : pipelineState.input.filename}{' '}
            · {pipelineState.orchestratorPlan?.detected_language ?? 'Multi-Language'} · Run{' '}
            <span className="font-mono">{pipelineState.runId}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLayoutPanel((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showLayoutPanel
                ? 'bg-[var(--accent-bg)] text-[var(--accent-text)] border-transparent'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:opacity-90'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            Alignment Options
          </button>

          {FORMAT_LIST.map(({ id, icon: Icon, accent }) => {
            const meta = EXPORT_FORMAT_META[id];
            const isLoading = exportingFormat === id;
            const isPrimary = id === 'pdf';
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleExport(id)}
                disabled={exportingFormat !== null}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-opacity disabled:opacity-50 whitespace-nowrap shrink-0 ${
                  isPrimary
                    ? 'text-[var(--accent-text)] bg-[var(--accent-bg)] hover:opacity-90'
                    : 'text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] hover:opacity-90'
                }`}
                title={meta.alignmentSummary}
              >
                {isLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Icon
                    className={`w-3.5 h-3.5 ${isPrimary ? '' : accent}`}
                    aria-hidden="true"
                  />
                )}
                <span>{isLoading ? `Generating ${meta.shortLabel}...` : meta.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {showLayoutPanel && (
        <div className="px-5 py-4 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
          {/* PDF & Word Alignment */}
          <div className="space-y-2.5">
            <div className="font-semibold text-[var(--text-primary)]">
              PDF &amp; Word (.docx) Page Alignment
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Page Size</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {(['A4', 'LETTER'] as const).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, pageSize: size }))}
                    className={`px-2.5 py-1 text-[11px] font-medium ${
                      layout.pageSize === size
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Orientation</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {(['portrait', 'landscape'] as const).map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, orientation: o }))}
                    className={`px-2.5 py-1 text-[11px] font-medium capitalize ${
                      layout.orientation === o
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {o}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Paragraph Alignment</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {(['left', 'justify'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, textAlign: a }))}
                    className={`px-2.5 py-1 text-[11px] font-medium capitalize ${
                      layout.textAlign === a
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Spacing Density</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {(['comfortable', 'compact'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, density: d }))}
                    className={`px-2.5 py-1 text-[11px] font-medium capitalize ${
                      layout.density === d
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* PowerPoint Alignment */}
          <div className="space-y-2.5">
            <div className="font-semibold text-[var(--text-primary)]">
              PowerPoint (.pptx) Slide Layout
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Slide Aspect Ratio</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {(['16:9', '4:3'] as const).map((aspect) => (
                  <button
                    key={aspect}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, slideAspect: aspect }))}
                    className={`px-2.5 py-1 text-[11px] font-medium ${
                      layout.slideAspect === aspect
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {aspect}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Findings per Slide</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {([1, 2] as const).map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, findingsPerSlide: count }))}
                    className={`px-2.5 py-1 text-[11px] font-medium ${
                      layout.findingsPerSlide === count
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {count === 1 ? '1 Detailed' : '2 Compact'}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Includes cover slide, executive KPI grid, native editable Donut &amp; Bar charts,
              and bounded 2-column code comparison slides.
            </p>
          </div>

          {/* Markdown & Content Options */}
          <div className="space-y-2.5">
            <div className="font-semibold text-[var(--text-primary)]">
              Markdown (.md) &amp; Sections
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Table Alignment</span>
              <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden">
                {(['padded', 'compact'] as const).map((style) => (
                  <button
                    key={style}
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, markdownTableStyle: style }))}
                    className={`px-2.5 py-1 text-[11px] font-medium capitalize ${
                      layout.markdownTableStyle === style
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {style}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Table of Contents</span>
              <button
                type="button"
                onClick={() => setLayout((prev) => ({ ...prev, includeToc: !prev.includeToc }))}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--border-subtle)] ${
                  layout.includeToc
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {layout.includeToc ? 'Included' : 'Hidden'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Include Fixer Output</span>
              <button
                type="button"
                onClick={() =>
                  setLayout((prev) => ({ ...prev, includeFixerCode: !prev.includeFixerCode }))
                }
                className={`px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--border-subtle)] ${
                  layout.includeFixerCode
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {layout.includeFixerCode ? 'Included' : 'Omitted'}
              </button>
            </div>
          </div>
        </div>
      )}

      {exportError && (
        <div
          role="alert"
          className="px-5 py-2.5 border-t border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300"
        >
          {exportError}
        </div>
      )}
    </div>
  );
}
