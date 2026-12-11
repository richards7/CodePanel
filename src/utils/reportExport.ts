import {
  DEFAULT_EXPORT_LAYOUT,
  type ExportFormat,
  type ExportLayoutOptions,
  type FixerResult,
  type ReviewPipelineState,
} from '../types/review';

export const EXPORT_FORMAT_META: Record<
  ExportFormat,
  {
    label: string;
    shortLabel: string;
    extension: string;
    alignmentSummary: string;
  }
> = {
  pdf: {
    label: 'PDF Document (.pdf)',
    shortLabel: 'PDF',
    extension: '.pdf',
    alignmentSummary: 'Vector pages with zero-split finding cards, charts & page numbers',
  },
  docx: {
    label: 'Word Document (.docx)',
    shortLabel: 'DOCX',
    extension: '.docx',
    alignmentSummary: 'Native Word tables with keep-together pagination & code callouts',
  },
  pptx: {
    label: 'PowerPoint Deck (.pptx)',
    shortLabel: 'PPTX',
    extension: '.pptx',
    alignmentSummary: 'Widescreen slides with native editable charts & 2-column code cards',
  },
  md: {
    label: 'Markdown (.md)',
    shortLabel: 'Markdown',
    extension: '.md',
    alignmentSummary: 'Aligned GFM tables, clickable TOC & language-tagged code blocks',
  },
};

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="([^"]+)"/i);
  return match?.[1] ? match[1] : fallback;
}

export async function exportReviewReport(
  format: ExportFormat,
  state: ReviewPipelineState,
  fixerResult: FixerResult | null,
  layoutOverrides?: Partial<ExportLayoutOptions>
): Promise<void> {
  const layout: ExportLayoutOptions = {
    ...DEFAULT_EXPORT_LAYOUT,
    ...layoutOverrides,
  };

  // Send only the lean structured fields required by the backend formatter
  const payload = {
    format,
    layout,
    state: {
      runId: state.runId,
      startedAt: state.startedAt,
      completedAt: state.completedAt,
      totalDurationMs: state.totalDurationMs,
      input: {
        filename: state.input.filename,
        inputType: state.input.inputType,
        files: state.input.files?.map((f) => ({ path: f.path })),
      },
      orchestratorPlan: state.orchestratorPlan
        ? {
            detected_language: state.orchestratorPlan.detected_language,
            summary: state.orchestratorPlan.summary,
          }
        : null,
      judgeResult: state.judgeResult
        ? {
            rejected: state.judgeResult.rejected,
            threshold: state.judgeResult.threshold,
          }
        : null,
      aggregatedResult: state.aggregatedResult,
      metrics: state.metrics,
    },
    fixerResult,
  };

  const response = await fetch('/api/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    let message = `Failed to export ${format.toUpperCase()} report.`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson.error) message = errJson.error;
    } catch {
      // keep default error message
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const fallbackName = `CodePanel-Report-${state.runId}${EXPORT_FORMAT_META[format].extension}`;
  const filename = parseFilenameFromDisposition(
    response.headers.get('Content-Disposition'),
    fallbackName
  );
  triggerBlobDownload(blob, filename);
}
