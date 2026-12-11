import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import PptxGenJSModule from 'pptxgenjs';
import type {
  AggregatedFinding,
  AgentMetric,
  ExportFormat,
  ExportLayoutOptions,
  FixerResult,
  ReviewPipelineState,
  Severity,
  SpecialistDomain,
} from '../src/types/review';

const PptxGenJS =
  (PptxGenJSModule as unknown as { default?: typeof PptxGenJSModule }).default ??
  PptxGenJSModule;

export interface ExportOutput {
  buffer: Buffer;
  filename: string;
  contentType: string;
}

interface ReportSummaryData {
  titleTarget: string;
  language: string;
  runId: string;
  generatedAt: string;
  executiveSummary: string;
  findings: AggregatedFinding[];
  metrics: AgentMetric[];
  counts: Record<Severity, number>;
  domainCounts: Record<SpecialistDomain, number>;
  totalTokens: number;
  totalPromptTokens: number;
  totalOutputTokens: number;
  wallDurationMs: number;
  sumDurationMs: number;
  parallelSavedMs: number;
  duplicatesRemoved: number;
  judgeRejectedCount: number;
  fixerResult: FixerResult | null;
}

const SEVERITY_COLORS: Record<
  Severity,
  { hex: string; bgHex: string; borderHex: string; label: string }
> = {
  critical: { hex: 'DC2626', bgHex: 'FEF2F2', borderHex: 'FCA5A5', label: 'CRITICAL' },
  high: { hex: 'C2410C', bgHex: 'FFF7ED', borderHex: 'FDBA74', label: 'HIGH' },
  medium: { hex: 'B45309', bgHex: 'FFFBEB', borderHex: 'FCD34D', label: 'MEDIUM' },
  low: { hex: '0369A1', bgHex: 'F0F9FF', borderHex: '7DD3FC', label: 'LOW' },
};

const DOMAIN_COLORS: Record<
  SpecialistDomain,
  { hex: string; bgHex: string; borderHex: string; label: string }
> = {
  security: { hex: 'BE123C', bgHex: 'FFF1F2', borderHex: 'FDA4AF', label: 'Security' },
  performance: { hex: 'B45309', bgHex: 'FFFBEB', borderHex: 'FCD34D', label: 'Performance' },
  readability: { hex: '0369A1', bgHex: 'F0F9FF', borderHex: '7DD3FC', label: 'Readability' },
};

function sanitizeSlug(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 42) || 'review';
}

function formatMs(ms: number): string {
  if (ms <= 0) return '0 ms';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function sanitizePdfText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u00B7/g, '|')
    .replace(/\u2022/g, '*')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, ' ');
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

function detectCodeFenceLang(language: string, file?: string): string {
  const lowerFile = (file ?? '').toLowerCase();
  if (lowerFile.endsWith('.ts') || lowerFile.endsWith('.tsx')) return 'ts';
  if (lowerFile.endsWith('.js') || lowerFile.endsWith('.jsx')) return 'js';
  if (lowerFile.endsWith('.py')) return 'python';
  if (lowerFile.endsWith('.java')) return 'java';
  if (lowerFile.endsWith('.go')) return 'go';
  if (lowerFile.endsWith('.rs')) return 'rust';
  if (lowerFile.endsWith('.cs')) return 'csharp';
  if (lowerFile.endsWith('.sql')) return 'sql';
  if (lowerFile.endsWith('.yaml') || lowerFile.endsWith('.yml')) return 'yaml';
  if (lowerFile.endsWith('.json')) return 'json';

  const lowerLang = language.toLowerCase();
  if (lowerLang.includes('typescript')) return 'ts';
  if (lowerLang.includes('python')) return 'python';
  if (lowerLang.includes('java')) return 'java';
  if (lowerLang.includes('go')) return 'go';
  if (lowerLang.includes('rust')) return 'rust';
  if (lowerLang.includes('javascript')) return 'js';
  return '';
}

function extractReportData(
  state: ReviewPipelineState,
  fixerResult: FixerResult | null
): ReportSummaryData {
  const findings = state.aggregatedResult?.findings ?? [];
  const baseMetrics = state.metrics ?? [];
  const metrics =
    fixerResult && !baseMetrics.some((m) => m.agent === 'fixer')
      ? [...baseMetrics, fixerResult.metric]
      : baseMetrics;

  const counts: Record<Severity, number> = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    high: findings.filter((f) => f.severity === 'high').length,
    medium: findings.filter((f) => f.severity === 'medium').length,
    low: findings.filter((f) => f.severity === 'low').length,
  };

  const domainCounts: Record<SpecialistDomain, number> = {
    security: 0,
    performance: 0,
    readability: 0,
  };
  for (const f of findings) {
    const domains = f.merged_from.length > 0 ? f.merged_from : [f.agent];
    for (const d of domains) {
      domainCounts[d]++;
    }
  }

  const totalTokens = metrics.reduce((sum, m) => sum + m.totalTokens, 0);
  const totalPromptTokens = metrics.reduce((sum, m) => sum + m.promptTokens, 0);
  const totalOutputTokens = metrics.reduce((sum, m) => sum + m.outputTokens, 0);
  const sumDurationMs = metrics.reduce((sum, m) => sum + m.durationMs, 0);
  const wallDurationMs = state.totalDurationMs ?? sumDurationMs;

  const parallelAgents = metrics.filter((m) => m.stage === 'parallel_specialist');
  const parallelSum = parallelAgents.reduce((sum, m) => sum + m.durationMs, 0);
  const parallelMax = parallelAgents.reduce((max, m) => Math.max(max, m.durationMs), 0);
  const parallelSavedMs = Math.max(0, parallelSum - parallelMax);

  const titleTarget =
    state.input.inputType === 'project'
      ? `Project Review (${state.input.files?.length ?? 1} files)`
      : state.input.filename;

  const ts = state.completedAt ?? state.startedAt ?? new Date().toISOString();
  const parsedDate = new Date(ts);
  const generatedAt = Number.isNaN(parsedDate.getTime())
    ? new Date().toISOString()
    : parsedDate.toLocaleString('en-US', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });

  return {
    titleTarget,
    language: state.orchestratorPlan?.detected_language ?? 'Multi-Language',
    runId: state.runId || 'run',
    generatedAt,
    executiveSummary:
      state.aggregatedResult?.executiveSummary ||
      'Multi-agent code review completed across Security, Performance, and Readability specialists.',
    findings,
    metrics,
    counts,
    domainCounts,
    totalTokens,
    totalPromptTokens,
    totalOutputTokens,
    wallDurationMs,
    sumDurationMs,
    parallelSavedMs,
    duplicatesRemoved: state.aggregatedResult?.duplicatesRemoved ?? 0,
    judgeRejectedCount: state.judgeResult?.rejected.length ?? 0,
    fixerResult,
  };
}

// ============================================================================
// 1. NATIVE PDF GENERATOR (pdfkit) — Exact height pre-measurement, zero split cards
// ============================================================================
async function generatePdfReport(
  data: ReportSummaryData,
  layout: ExportLayoutOptions
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const isCompact = layout.density === 'compact';
    const margin = isCompact ? 38 : 48;
    const doc = new PDFDocument({
      size: layout.pageSize,
      layout: layout.orientation,
      // Zero vertical margins so PDFKit never spawns silent blank pages when
      // stamping headers/footers or bounded cards; pagination is strictly controlled
      // by ensureSpace() against [topStartY, maxY].
      margins: { top: 0, bottom: 0, left: margin, right: margin },
      bufferPages: true,
      info: {
        Title: `CodePanel Review Report - ${data.titleTarget}`,
        Author: 'CodePanel Multi-Agent Code Reviewer',
        Subject: `Multi-Agent Code Analysis (${data.language})`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const contentWidth = pageWidth - margin * 2;
    const topStartY = margin + 16;
    const maxY = pageHeight - margin - 22;
    doc.y = topStartY;
    const bodyAlign: 'left' | 'justify' = layout.textAlign;
    const baseFont = isCompact ? 8.5 : 9.5;
    const codeFont = isCompact ? 7.5 : 8.2;

    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > maxY && doc.y > topStartY + 12) {
        doc.addPage();
        doc.y = topStartY;
      }
    };

    const drawSectionHeader = (title: string, subtitle?: string) => {
      ensureSpace(subtitle ? 44 : 30);
      const y = doc.y;
      doc
        .font('Helvetica-Bold')
        .fontSize(isCompact ? 12 : 13)
        .fillColor('#0F172A')
        .text(sanitizePdfText(title), margin, y, { width: contentWidth });
      if (subtitle) {
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#64748B')
          .text(sanitizePdfText(subtitle), margin, doc.y + 1, { width: contentWidth });
      }
      const lineY = doc.y + 4;
      doc
        .strokeColor('#CBD5E1')
        .lineWidth(0.75)
        .moveTo(margin, lineY)
        .lineTo(margin + contentWidth, lineY)
        .stroke();
      doc.y = lineY + (isCompact ? 8 : 11);
    };

    // --- Hero Banner ---
    const heroHeight = isCompact ? 74 : 84;
    doc
      .save()
      .roundedRect(margin, topStartY, contentWidth, heroHeight, 6)
      .fill('#0F172A')
      .restore();

    doc
      .font('Helvetica-Bold')
      .fontSize(isCompact ? 15 : 17)
      .fillColor('#FFFFFF')
      .text('CodePanel Multi-Agent Code Review Report', margin + 16, topStartY + 14, {
        width: contentWidth - 32,
      });

    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#CBD5E1')
      .text(
        sanitizePdfText(
          `Target: ${data.titleTarget}   |   Language: ${data.language}   |   Run ID: ${data.runId}`
        ),
        margin + 16,
        topStartY + (isCompact ? 37 : 41),
        { width: contentWidth - 32 }
      );

    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#94A3B8')
      .text(
        sanitizePdfText(
          `Generated: ${data.generatedAt}   |   Layout: ${layout.pageSize} ${layout.orientation} (${layout.density}, ${layout.textAlign}-aligned)`
        ),
        margin + 16,
        topStartY + (isCompact ? 52 : 58),
        { width: contentWidth - 32 }
      );

    doc.y = topStartY + heroHeight + (isCompact ? 14 : 18);

    // --- Executive Summary ---
    drawSectionHeader('Executive Summary');
    doc
      .font('Helvetica')
      .fontSize(baseFont)
      .fillColor('#1E293B')
      .text(sanitizePdfText(data.executiveSummary), margin, doc.y, {
        width: contentWidth,
        align: bodyAlign,
        lineGap: 2.5,
      });
    doc.y += isCompact ? 10 : 14;

    // --- KPI Cards Row (6 boxes aligned evenly) ---
    ensureSpace(58);
    const kpis = [
      { label: 'CRITICAL', value: String(data.counts.critical), color: '#DC2626', bg: '#FEF2F2' },
      { label: 'HIGH', value: String(data.counts.high), color: '#C2410C', bg: '#FFF7ED' },
      { label: 'MEDIUM', value: String(data.counts.medium), color: '#B45309', bg: '#FFFBEB' },
      { label: 'LOW', value: String(data.counts.low), color: '#0369A1', bg: '#F0F9FF' },
      { label: 'WALL TIME', value: formatMs(data.wallDurationMs), color: '#0F172A', bg: '#F8FAFC' },
      { label: 'TOKENS', value: data.totalTokens.toLocaleString('en-US'), color: '#0F172A', bg: '#F8FAFC' },
    ];
    const gap = 8;
    const cardW = (contentWidth - gap * (kpis.length - 1)) / kpis.length;
    const cardH = 44;
    const kpiY = doc.y;

    kpis.forEach((kpi, idx) => {
      const x = margin + idx * (cardW + gap);
      doc
        .save()
        .roundedRect(x, kpiY, cardW, cardH, 4)
        .fillAndStroke(kpi.bg, '#E2E8F0')
        .restore();
      doc
        .font('Helvetica-Bold')
        .fontSize(6.8)
        .fillColor('#64748B')
        .text(kpi.label, x + 6, kpiY + 7, { width: cardW - 12, align: 'center' });
      doc
        .font('Helvetica-Bold')
        .fontSize(12.5)
        .fillColor(kpi.color)
        .text(sanitizePdfText(kpi.value), x + 6, kpiY + 20, {
          width: cardW - 12,
          align: 'center',
        });
    });
    doc.y = kpiY + cardH + (isCompact ? 14 : 18);

    // --- Visual Distribution Charts (Two Side-by-Side Vector Bar Charts) ---
    const chartBoxH = 116;
    ensureSpace(chartBoxH + 30);
    drawSectionHeader('Visual Breakdown', 'Findings by severity and specialist agent coverage');
    const chartY = doc.y;
    const halfW = (contentWidth - 14) / 2;

    // Left Chart Box: Findings by Severity
    doc
      .save()
      .roundedRect(margin, chartY, halfW, chartBoxH, 4)
      .fillAndStroke('#FFFFFF', '#E2E8F0')
      .restore();
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#0F172A')
      .text('Findings by Severity', margin + 10, chartY + 9, { width: halfW - 20 });

    const sevRows: Array<{ label: string; count: number; color: string }> = [
      { label: 'Critical', count: data.counts.critical, color: '#DC2626' },
      { label: 'High', count: data.counts.high, color: '#EA580C' },
      { label: 'Medium', count: data.counts.medium, color: '#D97706' },
      { label: 'Low', count: data.counts.low, color: '#0284C7' },
    ];
    const maxSev = Math.max(1, ...sevRows.map((r) => r.count));
    sevRows.forEach((row, i) => {
      const ry = chartY + 28 + i * 20;
      const barMaxW = halfW - 96;
      const barW = row.count > 0 ? Math.max(6, (row.count / maxSev) * barMaxW) : 2;
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#334155')
        .text(row.label, margin + 10, ry + 1, { width: 48 });
      doc.save().roundedRect(margin + 60, ry + 2, barMaxW, 9, 2).fill('#F1F5F9').restore();
      if (row.count > 0) {
        doc.save().roundedRect(margin + 60, ry + 2, barW, 9, 2).fill(row.color).restore();
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#0F172A')
        .text(String(row.count), margin + 64 + barMaxW, ry + 1, { width: 22, align: 'right' });
    });

    // Right Chart Box: Findings by Specialist Agent
    const rightX = margin + halfW + 14;
    doc
      .save()
      .roundedRect(rightX, chartY, halfW, chartBoxH, 4)
      .fillAndStroke('#FFFFFF', '#E2E8F0')
      .restore();
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#0F172A')
      .text('Findings by Specialist Agent', rightX + 10, chartY + 9, { width: halfW - 20 });

    const domRows: Array<{ label: string; count: number; color: string }> = [
      { label: 'Security', count: data.domainCounts.security, color: '#E11D48' },
      { label: 'Performance', count: data.domainCounts.performance, color: '#D97706' },
      { label: 'Readability', count: data.domainCounts.readability, color: '#0284C7' },
    ];
    const maxDom = Math.max(1, ...domRows.map((r) => r.count));
    domRows.forEach((row, i) => {
      const ry = chartY + 32 + i * 24;
      const barMaxW = halfW - 110;
      const barW = row.count > 0 ? Math.max(6, (row.count / maxDom) * barMaxW) : 2;
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#334155')
        .text(row.label, rightX + 10, ry + 1, { width: 62 });
      doc.save().roundedRect(rightX + 74, ry + 2, barMaxW, 10, 2).fill('#F1F5F9').restore();
      if (row.count > 0) {
        doc.save().roundedRect(rightX + 74, ry + 2, barW, 10, 2).fill(row.color).restore();
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#0F172A')
        .text(String(row.count), rightX + 78 + barMaxW, ry + 1, { width: 22, align: 'right' });
    });

    doc.y = chartY + chartBoxH + (isCompact ? 14 : 18);

    // --- Ranked Findings Section (Each finding pre-measured so it NEVER splits mid-card!) ---
    drawSectionHeader(
      `Ranked Findings (${data.findings.length})`,
      `${data.duplicatesRemoved} merged by Aggregator  |  ${data.judgeRejectedCount} filtered by Judge`
    );

    if (data.findings.length === 0) {
      doc
        .font('Helvetica')
        .fontSize(baseFont)
        .fillColor('#475569')
        .text('No verified defects were reported for this input.', margin, doc.y);
      doc.y += 18;
    } else {
      const innerPad = isCompact ? 10 : 12;
      const innerW = contentWidth - innerPad * 2 - 4; // extra 4pt for left accent stripe

      for (const f of data.findings) {
        const sev = SEVERITY_COLORS[f.severity];
        const dom = DOMAIN_COLORS[f.agent];
        const domainsLabel =
          f.merged_from.length > 0
            ? f.merged_from.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(' + ')
            : dom.label;
        const lineSpan =
          f.end_line_number && f.end_line_number > f.line_number
            ? `L${f.line_number}-${f.end_line_number}`
            : `L${f.line_number}`;

        const metaText = sanitizePdfText(
          `#${f.rank} ${sev.label}   |   ${domainsLabel}   |   ${f.file}:${lineSpan}   |   ${f.confidence}% confidence`
        );
        const titleText = sanitizePdfText(f.title);
        const targetText = sanitizePdfText(f.target_code || '');
        const issueText = sanitizePdfText(f.issue);
        const fixText = sanitizePdfText(f.suggested_fix);
        const tipText = sanitizePdfText(f.benefit_tip || '');

        // Pre-measure every block with exact font metrics
        const headerBandH = 20;

        doc.font('Helvetica-Bold').fontSize(isCompact ? 10 : 11);
        const titleH = doc.heightOfString(titleText, { width: innerW, lineGap: 1.5 });

        let targetBoxH = 0;
        if (targetText) {
          doc.font('Courier').fontSize(codeFont);
          const tH = doc.heightOfString(targetText, { width: innerW - 14, lineGap: 1.5 });
          targetBoxH = 12 + tH + 10;
        }

        doc.font('Helvetica').fontSize(baseFont);
        const issueH = doc.heightOfString(issueText, {
          width: innerW,
          align: bodyAlign,
          lineGap: 2,
        });

        doc.font('Courier').fontSize(codeFont);
        const fixContentH = doc.heightOfString(fixText, { width: innerW - 16, lineGap: 1.5 });
        const fixBoxH = 14 + fixContentH + 10;

        let tipBoxH = 0;
        if (tipText) {
          doc.font('Helvetica').fontSize(baseFont - 0.5);
          const tipH = doc.heightOfString(`Benefit Tip: ${tipText}`, {
            width: innerW - 16,
            align: bodyAlign,
            lineGap: 1.5,
          });
          tipBoxH = tipH + 12;
        }

        const totalCardH =
          headerBandH +
          innerPad +
          titleH +
          (targetBoxH > 0 ? 7 + targetBoxH : 0) +
          7 +
          issueH +
          8 +
          fixBoxH +
          (tipBoxH > 0 ? 7 + tipBoxH : 0) +
          innerPad;

        // If card fits on a single page, keep it 100% intact on one page
        const maxSinglePageH = maxY - topStartY;
        if (totalCardH <= maxSinglePageH) {
          ensureSpace(totalCardH + 8);
        } else {
          // Very large card: start cleanly at top of a page if below top third
          if (doc.y > topStartY + 140) {
            doc.addPage();
            doc.y = topStartY;
          }
        }

        const cardTop = doc.y;
        const cardX = margin;
        const textX = margin + 4 + innerPad;

        // Draw outer card container if it fits cleanly on this page
        if (cardTop + totalCardH <= maxY + 4) {
          doc
            .save()
            .roundedRect(cardX, cardTop, contentWidth, totalCardH, 4)
            .fillAndStroke('#FFFFFF', '#CBD5E1')
            .restore();

          // Header strip
          doc
            .save()
            .rect(cardX + 0.5, cardTop + 0.5, contentWidth - 1, headerBandH)
            .fill(`#${sev.bgHex}`)
            .restore();

          // Left accent stripe
          doc
            .save()
            .rect(cardX, cardTop, 4, totalCardH)
            .fill(`#${sev.hex}`)
            .restore();
        } else {
          doc
            .save()
            .rect(cardX, cardTop, contentWidth, headerBandH)
            .fillAndStroke(`#${sev.bgHex}`, '#CBD5E1')
            .restore();
          doc.save().rect(cardX, cardTop, 4, headerBandH).fill(`#${sev.hex}`).restore();
        }

        // Meta header line
        doc
          .font('Helvetica-Bold')
          .fontSize(7.8)
          .fillColor(`#${sev.hex}`)
          .text(metaText, textX, cardTop + 6, { width: innerW, lineBreak: false });

        let cursorY = cardTop + headerBandH + innerPad;

        // Title
        doc
          .font('Helvetica-Bold')
          .fontSize(isCompact ? 10 : 11)
          .fillColor('#0F172A')
          .text(titleText, textX, cursorY, { width: innerW, lineGap: 1.5 });
        cursorY += titleH;

        // Condition to change box
        if (targetText) {
          cursorY += 7;
          if (cursorY + targetBoxH > maxY) {
            doc.addPage();
            cursorY = topStartY;
          }
          doc
            .save()
            .roundedRect(textX, cursorY, innerW, targetBoxH, 3)
            .fillAndStroke(`#${dom.bgHex}`, `#${dom.borderHex}`)
            .restore();
          doc
            .font('Helvetica-Bold')
            .fontSize(7)
            .fillColor(`#${dom.hex}`)
            .text('CONDITION TO CHANGE', textX + 7, cursorY + 5, { width: innerW - 14 });
          doc
            .font('Courier')
            .fontSize(codeFont)
            .fillColor('#1E293B')
            .text(targetText, textX + 7, cursorY + 15, { width: innerW - 14, lineGap: 1.5 });
          cursorY += targetBoxH;
        }

        // Issue description
        cursorY += 7;
        if (cursorY + issueH > maxY) {
          doc.addPage();
          cursorY = topStartY;
        }
        doc
          .font('Helvetica')
          .fontSize(baseFont)
          .fillColor('#334155')
          .text(issueText, textX, cursorY, { width: innerW, align: bodyAlign, lineGap: 2 });
        cursorY += issueH;

        // Suggested fix box
        cursorY += 8;
        if (cursorY + fixBoxH > maxY) {
          doc.addPage();
          cursorY = topStartY;
        }
        doc
          .save()
          .roundedRect(textX, cursorY, innerW, fixBoxH, 3)
          .fillAndStroke('#F8FAFC', '#CBD5E1')
          .restore();
        doc
          .font('Helvetica-Bold')
          .fontSize(7)
          .fillColor('#475569')
          .text('SUGGESTED FIX', textX + 8, cursorY + 5, { width: innerW - 16 });
        doc
          .font('Courier')
          .fontSize(codeFont)
          .fillColor('#0F172A')
          .text(fixText, textX + 8, cursorY + 16, { width: innerW - 16, lineGap: 1.5 });
        cursorY += fixBoxH;

        // Benefit tip box
        if (tipText) {
          cursorY += 7;
          if (cursorY + tipBoxH > maxY) {
            doc.addPage();
            cursorY = topStartY;
          }
          doc
            .save()
            .roundedRect(textX, cursorY, innerW, tipBoxH, 3)
            .fillAndStroke('#F0FDF4', '#BBF7D0')
            .restore();
          doc
            .font('Helvetica-Bold')
            .fontSize(baseFont - 0.5)
            .fillColor('#166534')
            .text('Benefit Tip: ', textX + 8, cursorY + 6, {
              width: innerW - 16,
              continued: true,
              align: bodyAlign,
              lineGap: 1.5,
            })
            .font('Helvetica')
            .text(tipText);
          cursorY += tipBoxH;
        }

        doc.y = cursorY + innerPad + (isCompact ? 8 : 11);
      }
    }

    // --- Agent Execution Latency & Token Table ---
    const tableRowH = 20;
    const neededTableH = 38 + (data.metrics.length + 2) * tableRowH;
    ensureSpace(Math.min(neededTableH, 200));
    drawSectionHeader(
      'Agent Execution Latency & Token Usage',
      `Wall-clock: ${formatMs(data.wallDurationMs)}   |   Parallel savings: ${formatMs(data.parallelSavedMs)}   |   Total tokens: ${data.totalTokens.toLocaleString('en-US')}`
    );

    const colWidths = [
      contentWidth * 0.28,
      contentWidth * 0.14,
      contentWidth * 0.14,
      contentWidth * 0.14,
      contentWidth * 0.14,
      contentWidth * 0.16,
    ];
    const headers = ['Agent', 'Status', 'Latency', 'Prompt Tok', 'Output Tok', 'Total Tok'];
    const colAligns: Array<'left' | 'right'> = ['left', 'left', 'right', 'right', 'right', 'right'];

    const drawTableRow = (
      cells: string[],
      y: number,
      opts: { header?: boolean; bold?: boolean; zebra?: boolean } = {}
    ) => {
      const bg = opts.header ? '#0F172A' : opts.bold ? '#F1F5F9' : opts.zebra ? '#F8FAFC' : '#FFFFFF';
      doc
        .save()
        .rect(margin, y, contentWidth, tableRowH)
        .fillAndStroke(bg, '#CBD5E1')
        .restore();
      let x = margin;
      cells.forEach((cell, i) => {
        doc
          .font(opts.header || opts.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(8)
          .fillColor(opts.header ? '#FFFFFF' : '#0F172A')
          .text(sanitizePdfText(cell), x + 6, y + 6, {
            width: colWidths[i] - 12,
            align: colAligns[i],
            lineBreak: false,
          });
        x += colWidths[i];
      });
    };

    ensureSpace(tableRowH * 2);
    drawTableRow(headers, doc.y, { header: true });
    doc.y += tableRowH;

    data.metrics.forEach((m, idx) => {
      if (doc.y + tableRowH > maxY) {
        doc.addPage();
        doc.y = topStartY;
        drawTableRow(headers, doc.y, { header: true });
        doc.y += tableRowH;
      }
      drawTableRow(
        [
          m.label,
          m.status.charAt(0).toUpperCase() + m.status.slice(1),
          formatMs(m.durationMs),
          m.promptTokens.toLocaleString('en-US'),
          m.outputTokens.toLocaleString('en-US'),
          m.totalTokens.toLocaleString('en-US'),
        ],
        doc.y,
        { zebra: idx % 2 === 1 }
      );
      doc.y += tableRowH;
    });

    if (doc.y + tableRowH > maxY) {
      doc.addPage();
      doc.y = topStartY;
    }
    drawTableRow(
      [
        `Total (${data.metrics.length} agents)`,
        `Wall ${formatMs(data.wallDurationMs)}`,
        formatMs(data.sumDurationMs),
        data.totalPromptTokens.toLocaleString('en-US'),
        data.totalOutputTokens.toLocaleString('en-US'),
        data.totalTokens.toLocaleString('en-US'),
      ],
      doc.y,
      { bold: true }
    );
    doc.y += tableRowH + 14;

    // --- Automated Fixer Section (Optional) ---
    if (layout.includeFixerCode && data.fixerResult) {
      drawSectionHeader('Automated Fixer Agent Output', 'Summary of applied code fixes');
      for (const item of data.fixerResult.changesSummary) {
        ensureSpace(16);
        doc
          .font('Helvetica')
          .fontSize(baseFont)
          .fillColor('#1E293B')
          .text(sanitizePdfText(`* ${item}`), margin + 6, doc.y, {
            width: contentWidth - 12,
            align: bodyAlign,
            lineGap: 1.5,
          });
        doc.y += 3;
      }
      doc.y += 6;
      const fixLines = sanitizePdfText(data.fixerResult.fixedCode).split('\n');
      doc.font('Courier').fontSize(codeFont - 0.3).fillColor('#0F172A');
      for (const line of fixLines) {
        const lineH = doc.heightOfString(line || ' ', { width: contentWidth - 16 }) + 1.5;
        if (doc.y + lineH > maxY) {
          doc.addPage();
          doc.y = topStartY;
          doc.font('Courier').fontSize(codeFont - 0.3).fillColor('#0F172A');
        }
        doc
          .save()
          .rect(margin, doc.y - 1, contentWidth, lineH + 1)
          .fill('#F8FAFC')
          .restore();
        doc.text(line || ' ', margin + 8, doc.y, { width: contentWidth - 16 });
      }
    }

    // --- Running Header & Page Number Footer on Every Buffered Page ---
    const pageRange = doc.bufferedPageRange();
    const totalPages = pageRange.count;
    for (let i = 0; i < totalPages; i++) {
      doc.switchToPage(pageRange.start + i);
      const pW = doc.page.width;
      const pH = doc.page.height;
      // Ensure margins remain 0 while stamping chrome so PDFKit never adds pages
      doc.page.margins.top = 0;
      doc.page.margins.bottom = 0;

      // Subtle running header on pages 2+
      if (i > 0) {
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor('#64748B')
          .text(
            sanitizePdfText(`CodePanel Code Review Report  |  ${data.titleTarget}`),
            margin,
            margin - 6,
            { width: pW - margin * 2, height: 12, ellipsis: true, lineBreak: false }
          );
        doc
          .strokeColor('#E2E8F0')
          .lineWidth(0.5)
          .moveTo(margin, margin + 7)
          .lineTo(pW - margin, margin + 7)
          .stroke();
      }

      // Running footer on all pages
      const footerLineY = pH - margin - 8;
      doc
        .strokeColor('#E2E8F0')
        .lineWidth(0.5)
        .moveTo(margin, footerLineY)
        .lineTo(pW - margin, footerLineY)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#64748B')
        .text(
          sanitizePdfText(`Run ID: ${data.runId}  |  ${data.language}`),
          margin,
          footerLineY + 5,
          { width: (pW - margin * 2) * 0.65, height: 12, ellipsis: true, lineBreak: false }
        );
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#475569')
        .text(`Page ${i + 1} of ${totalPages}`, margin, footerLineY + 5, {
          width: pW - margin * 2,
          height: 12,
          align: 'right',
          lineBreak: false,
        });
    }

    doc.end();
  });
}

// ============================================================================
// 2. NATIVE WORD DOCUMENT GENERATOR (.docx via docx) — Strict cantSplit & keepNext
// ============================================================================
function buildCodeParagraphs(code: string, fontSizeHalfPt: number, color = '0F172A'): Paragraph[] {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  return [
    new Paragraph({
      spacing: { before: 40, after: 40, line: 260 },
      children: lines.map(
        (line, idx) =>
          new TextRun({
            text: line === '' ? ' ' : line,
            font: 'Consolas',
            size: fontSizeHalfPt,
            color,
            break: idx > 0 ? 1 : 0,
          })
      ),
    }),
  ];
}

async function generateDocxReport(
  data: ReportSummaryData,
  layout: ExportLayoutOptions
): Promise<Buffer> {
  const isCompact = layout.density === 'compact';
  const isLandscape = layout.orientation === 'landscape';
  const isLetter = layout.pageSize === 'LETTER';

  // Page dimensions in DXA (1 inch = 1440 DXA)
  const rawW = isLetter ? 12240 : 11906;
  const rawH = isLetter ? 15840 : 16838;
  const pageW = isLandscape ? rawH : rawW;
  const pageH = isLandscape ? rawW : rawH;
  const pageMargin = isCompact ? 864 : 1080; // 0.6in or 0.75in
  const printableW = pageW - pageMargin * 2;

  const textAlignment =
    layout.textAlign === 'justify' ? AlignmentType.JUSTIFIED : AlignmentType.LEFT;
  const bodySize = isCompact ? 18 : 20; // half-points (9pt / 10pt)
  const codeSize = isCompact ? 16 : 17; // 8pt / 8.5pt

  const children: Array<Paragraph | Table> = [];

  // --- Title Banner Table ---
  children.push(
    new Table({
      width: { size: printableW, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: printableW, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: '0F172A', color: 'auto' },
              margins: { top: 200, bottom: 200, left: 240, right: 240 },
              borders: {
                top: { style: BorderStyle.NONE, size: 0, color: '0F172A' },
                bottom: { style: BorderStyle.NONE, size: 0, color: '0F172A' },
                left: { style: BorderStyle.NONE, size: 0, color: '0F172A' },
                right: { style: BorderStyle.NONE, size: 0, color: '0F172A' },
              },
              children: [
                new Paragraph({
                  spacing: { after: 80 },
                  children: [
                    new TextRun({
                      text: 'CodePanel Multi-Agent Code Review Report',
                      bold: true,
                      font: 'Calibri',
                      size: 32,
                      color: 'FFFFFF',
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { after: 40 },
                  children: [
                    new TextRun({
                      text: `Target: ${data.titleTarget}   |   Language: ${data.language}   |   Run ID: ${data.runId}`,
                      font: 'Calibri',
                      size: 18,
                      color: 'CBD5E1',
                    }),
                  ],
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: `Generated: ${data.generatedAt}   |   Layout: ${layout.pageSize} ${layout.orientation} (${layout.density})`,
                      font: 'Calibri',
                      size: 16,
                      color: '94A3B8',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // --- Executive Summary ---
  children.push(
    new Paragraph({
      spacing: { before: 240, after: 80 },
      keepNext: true,
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 } },
      children: [
        new TextRun({
          text: 'Executive Summary',
          bold: true,
          font: 'Calibri',
          size: 26,
          color: '0F172A',
        }),
      ],
    }),
    new Paragraph({
      alignment: textAlignment,
      spacing: { before: 60, after: 180, line: 276 },
      children: [
        new TextRun({
          text: data.executiveSummary,
          font: 'Calibri',
          size: bodySize,
          color: '1E293B',
        }),
      ],
    })
  );

  // --- KPI Summary Table (6 equal columns) ---
  const kpiColW = Math.floor(printableW / 6);
  const kpiItems = [
    { label: 'CRITICAL', val: String(data.counts.critical), color: 'DC2626', bg: 'FEF2F2' },
    { label: 'HIGH', val: String(data.counts.high), color: 'C2410C', bg: 'FFF7ED' },
    { label: 'MEDIUM', val: String(data.counts.medium), color: 'B45309', bg: 'FFFBEB' },
    { label: 'LOW', val: String(data.counts.low), color: '0369A1', bg: 'F0F9FF' },
    { label: 'WALL TIME', val: formatMs(data.wallDurationMs), color: '0F172A', bg: 'F8FAFC' },
    { label: 'TOTAL TOKENS', val: data.totalTokens.toLocaleString('en-US'), color: '0F172A', bg: 'F8FAFC' },
  ];

  children.push(
    new Table({
      width: { size: printableW, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          cantSplit: true,
          children: kpiItems.map(
            (kpi) =>
              new TableCell({
                width: { size: kpiColW, type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: kpi.bg, color: 'auto' },
                margins: { top: 100, bottom: 100, left: 80, right: 80 },
                verticalAlign: VerticalAlign.CENTER,
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { after: 30 },
                    children: [
                      new TextRun({
                        text: kpi.label,
                        bold: true,
                        font: 'Calibri',
                        size: 14,
                        color: '64748B',
                      }),
                    ],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        text: kpi.val,
                        bold: true,
                        font: 'Calibri',
                        size: 24,
                        color: kpi.color,
                      }),
                    ],
                  }),
                ],
              })
          ),
        }),
      ],
    })
  );

  // --- Ranked Findings Section ---
  children.push(
    new Paragraph({
      spacing: { before: 280, after: 120 },
      keepNext: true,
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 } },
      children: [
        new TextRun({
          text: `Ranked Findings (${data.findings.length})`,
          bold: true,
          font: 'Calibri',
          size: 26,
          color: '0F172A',
        }),
        new TextRun({
          text: `   —   ${data.duplicatesRemoved} merged, ${data.judgeRejectedCount} filtered by Judge`,
          font: 'Calibri',
          size: 18,
          color: '64748B',
        }),
      ],
    })
  );

  if (data.findings.length === 0) {
    children.push(
      new Paragraph({
        spacing: { after: 140 },
        children: [
          new TextRun({
            text: 'No verified defects were reported for this input.',
            font: 'Calibri',
            size: bodySize,
            color: '475569',
          }),
        ],
      })
    );
  } else {
    for (const f of data.findings) {
      const sev = SEVERITY_COLORS[f.severity];
      const dom = DOMAIN_COLORS[f.agent];
      const domainsLabel =
        f.merged_from.length > 0
          ? f.merged_from.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(' + ')
          : dom.label;
      const lineSpan =
        f.end_line_number && f.end_line_number > f.line_number
          ? `L${f.line_number}-${f.end_line_number}`
          : `L${f.line_number}`;

      // Every finding sits inside ONE self-contained cantSplit row so Word/LibreOffice
      // NEVER tears a finding title away from its Condition/Issue/Fix across a page break!
      const cardParagraphs: Array<Paragraph | Table> = [
        // Metadata + Title
        new Paragraph({
          spacing: { after: 50 },
          keepNext: true,
          keepLines: true,
          children: [
            new TextRun({
              text: `#${f.rank} ${sev.label}`,
              bold: true,
              font: 'Calibri',
              size: 18,
              color: sev.hex,
            }),
            new TextRun({
              text: `   |   ${domainsLabel}   |   `,
              font: 'Calibri',
              size: 17,
              color: '475569',
            }),
            new TextRun({
              text: `${f.file}:${lineSpan}`,
              bold: true,
              font: 'Consolas',
              size: 17,
              color: '0F172A',
            }),
            new TextRun({
              text: `   |   ${f.confidence}% confidence`,
              font: 'Calibri',
              size: 16,
              color: '64748B',
            }),
          ],
        }),
        new Paragraph({
          spacing: { after: 100 },
          keepNext: true,
          keepLines: true,
          children: [
            new TextRun({
              text: f.title,
              bold: true,
              font: 'Calibri',
              size: isCompact ? 22 : 24,
              color: '0F172A',
            }),
          ],
        }),
      ];

      // Condition to Change block (bounded full-width shaded box, never ragged inline spans)
      if (f.target_code) {
        cardParagraphs.push(
          new Paragraph({
            spacing: { before: 40, after: 20 },
            keepNext: true,
            children: [
              new TextRun({
                text: 'CONDITION TO CHANGE',
                bold: true,
                font: 'Calibri',
                size: 15,
                color: dom.hex,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 100, line: 260 },
            keepLines: true,
            shading: { type: ShadingType.CLEAR, fill: dom.bgHex, color: 'auto' },
            indent: { left: 100, right: 100 },
            border: {
              left: { style: BorderStyle.SINGLE, size: 12, color: dom.hex, space: 6 },
              top: { style: BorderStyle.SINGLE, size: 2, color: dom.borderHex, space: 4 },
              bottom: { style: BorderStyle.SINGLE, size: 2, color: dom.borderHex, space: 4 },
              right: { style: BorderStyle.SINGLE, size: 2, color: dom.borderHex, space: 6 },
            },
            children: [
              new TextRun({
                text: f.target_code,
                font: 'Consolas',
                size: codeSize,
                color: '0F172A',
              }),
            ],
          })
        );
      }

      // Issue explanation
      cardParagraphs.push(
        new Paragraph({
          alignment: textAlignment,
          spacing: { before: 40, after: 100, line: 270 },
          children: [
            new TextRun({
              text: f.issue,
              font: 'Calibri',
              size: bodySize,
              color: '334155',
            }),
          ],
        })
      );

      // Suggested Fix code block
      cardParagraphs.push(
        new Paragraph({
          spacing: { before: 20, after: 30 },
          keepNext: true,
          children: [
            new TextRun({
              text: 'SUGGESTED FIX',
              bold: true,
              font: 'Calibri',
              size: 15,
              color: '334155',
            }),
          ],
        }),
        new Paragraph({
          spacing: { before: 30, after: 100, line: 250 },
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
          indent: { left: 100, right: 100 },
          border: {
            left: { style: BorderStyle.SINGLE, size: 12, color: '334155', space: 6 },
            top: { style: BorderStyle.SINGLE, size: 2, color: 'CBD5E1', space: 4 },
            bottom: { style: BorderStyle.SINGLE, size: 2, color: 'CBD5E1', space: 4 },
            right: { style: BorderStyle.SINGLE, size: 2, color: 'CBD5E1', space: 6 },
          },
          children: f.suggested_fix
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map(
              (line, i) =>
                new TextRun({
                  text: line === '' ? ' ' : line,
                  font: 'Consolas',
                  size: codeSize,
                  color: '0F172A',
                  break: i > 0 ? 1 : 0,
                })
            ),
        })
      );

      // Benefit tip callout
      if (f.benefit_tip) {
        cardParagraphs.push(
          new Paragraph({
            alignment: textAlignment,
            spacing: { before: 20, after: 20, line: 260 },
            shading: { type: ShadingType.CLEAR, fill: 'F0FDF4', color: 'auto' },
            indent: { left: 100, right: 100 },
            border: {
              left: { style: BorderStyle.SINGLE, size: 12, color: '16A34A', space: 6 },
              top: { style: BorderStyle.SINGLE, size: 2, color: 'BBF7D0', space: 4 },
              bottom: { style: BorderStyle.SINGLE, size: 2, color: 'BBF7D0', space: 4 },
              right: { style: BorderStyle.SINGLE, size: 2, color: 'BBF7D0', space: 6 },
            },
            children: [
              new TextRun({
                text: 'Benefit Tip: ',
                bold: true,
                font: 'Calibri',
                size: bodySize - 1,
                color: '166534',
              }),
              new TextRun({
                text: f.benefit_tip,
                font: 'Calibri',
                size: bodySize - 1,
                color: '14532D',
              }),
            ],
          })
        );
      }

      // Guard against oversized single-row cantSplit leaving a blank page before a huge code snippet
      const estimatedLines =
        f.suggested_fix.split('\n').length +
        Math.ceil((f.issue.length + (f.target_code?.length ?? 0) + (f.benefit_tip?.length ?? 0)) / 90);
      const keepWholeRowIntact = estimatedLines <= 28;

      children.push(
        new Table({
          width: { size: printableW, type: WidthType.DXA },
          layout: TableLayoutType.FIXED,
          rows: [
            new TableRow({
              cantSplit: keepWholeRowIntact,
              children: [
                new TableCell({
                  width: { size: printableW, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, fill: 'FFFFFF', color: 'auto' },
                  margins: {
                    top: isCompact ? 110 : 140,
                    bottom: isCompact ? 110 : 140,
                    left: 170,
                    right: 170,
                  },
                  borders: {
                    top: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
                    bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
                    right: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
                    left: { style: BorderStyle.SINGLE, size: 24, color: sev.hex },
                  },
                  children: cardParagraphs,
                }),
              ],
            }),
          ],
        }),
        // Ultra-compact spacer so it never pushes onto a blank page on its own
        new Paragraph({
          spacing: { before: 0, after: isCompact ? 60 : 90, line: 80 },
          children: [new TextRun({ text: '', size: 4 })],
        })
      );
    }
  }

  // --- Agent Execution Latency & Token Table ---
  children.push(
    new Paragraph({
      spacing: { before: 160, after: 100 },
      keepNext: true,
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 } },
      children: [
        new TextRun({
          text: 'Agent Execution Latency & Token Usage',
          bold: true,
          font: 'Calibri',
          size: 26,
          color: '0F172A',
        }),
      ],
    })
  );

  const tCols = [
    Math.round(printableW * 0.28),
    Math.round(printableW * 0.14),
    Math.round(printableW * 0.14),
    Math.round(printableW * 0.14),
    Math.round(printableW * 0.14),
    printableW -
      (Math.round(printableW * 0.28) +
        Math.round(printableW * 0.14) * 4),
  ];

  const makeCell = (
    text: string,
    width: number,
    opts: { align?: (typeof AlignmentType)[keyof typeof AlignmentType]; bold?: boolean; fill?: string; color?: string } = {}
  ) =>
    new TableCell({
      width: { size: width, type: WidthType.DXA },
      shading: { type: ShadingType.CLEAR, fill: opts.fill ?? 'FFFFFF', color: 'auto' },
      margins: { top: 80, bottom: 80, left: 100, right: 100 },
      verticalAlign: VerticalAlign.CENTER,
      borders: {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      },
      children: [
        new Paragraph({
          alignment: opts.align ?? AlignmentType.LEFT,
          children: [
            new TextRun({
              text,
              bold: opts.bold,
              font: 'Calibri',
              size: 18,
              color: opts.color ?? '0F172A',
            }),
          ],
        }),
      ],
    });

  const metricRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: [
        makeCell('Agent', tCols[0], { bold: true, fill: '0F172A', color: 'FFFFFF' }),
        makeCell('Status', tCols[1], { bold: true, fill: '0F172A', color: 'FFFFFF' }),
        makeCell('Latency', tCols[2], { align: AlignmentType.RIGHT, bold: true, fill: '0F172A', color: 'FFFFFF' }),
        makeCell('Prompt Tok', tCols[3], { align: AlignmentType.RIGHT, bold: true, fill: '0F172A', color: 'FFFFFF' }),
        makeCell('Output Tok', tCols[4], { align: AlignmentType.RIGHT, bold: true, fill: '0F172A', color: 'FFFFFF' }),
        makeCell('Total Tok', tCols[5], { align: AlignmentType.RIGHT, bold: true, fill: '0F172A', color: 'FFFFFF' }),
      ],
    }),
    ...data.metrics.map(
      (m, idx) =>
        new TableRow({
          cantSplit: true,
          children: [
            makeCell(m.label, tCols[0], { fill: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' }),
            makeCell(m.status.charAt(0).toUpperCase() + m.status.slice(1), tCols[1], {
              fill: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
            }),
            makeCell(formatMs(m.durationMs), tCols[2], {
              align: AlignmentType.RIGHT,
              fill: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
            }),
            makeCell(m.promptTokens.toLocaleString('en-US'), tCols[3], {
              align: AlignmentType.RIGHT,
              fill: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
            }),
            makeCell(m.outputTokens.toLocaleString('en-US'), tCols[4], {
              align: AlignmentType.RIGHT,
              fill: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
            }),
            makeCell(m.totalTokens.toLocaleString('en-US'), tCols[5], {
              align: AlignmentType.RIGHT,
              bold: true,
              fill: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
            }),
          ],
        })
    ),
    new TableRow({
      cantSplit: true,
      children: [
        makeCell(`Total (${data.metrics.length} agents)`, tCols[0], { bold: true, fill: 'F1F5F9' }),
        makeCell(`Wall ${formatMs(data.wallDurationMs)}`, tCols[1], { bold: true, fill: 'F1F5F9' }),
        makeCell(formatMs(data.sumDurationMs), tCols[2], {
          align: AlignmentType.RIGHT,
          bold: true,
          fill: 'F1F5F9',
        }),
        makeCell(data.totalPromptTokens.toLocaleString('en-US'), tCols[3], {
          align: AlignmentType.RIGHT,
          bold: true,
          fill: 'F1F5F9',
        }),
        makeCell(data.totalOutputTokens.toLocaleString('en-US'), tCols[4], {
          align: AlignmentType.RIGHT,
          bold: true,
          fill: 'F1F5F9',
        }),
        makeCell(data.totalTokens.toLocaleString('en-US'), tCols[5], {
          align: AlignmentType.RIGHT,
          bold: true,
          fill: 'F1F5F9',
        }),
      ],
    }),
  ];

  children.push(
    new Table({
      width: { size: printableW, type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      rows: metricRows,
    })
  );

  // --- Optional Automated Fixer Output ---
  if (layout.includeFixerCode && data.fixerResult) {
    children.push(
      new Paragraph({
        spacing: { before: 280, after: 100 },
        keepNext: true,
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 } },
        children: [
          new TextRun({
            text: 'Automated Fixer Output',
            bold: true,
            font: 'Calibri',
            size: 26,
            color: '0F172A',
          }),
        ],
      }),
      ...data.fixerResult.changesSummary.map(
        (change) =>
          new Paragraph({
            alignment: textAlignment,
            spacing: { after: 60 },
            indent: { left: 240 },
            children: [
              new TextRun({ text: '• ', bold: true, font: 'Calibri', size: bodySize, color: '16A34A' }),
              new TextRun({ text: change, font: 'Calibri', size: bodySize, color: '1E293B' }),
            ],
          })
      ),
      new Table({
        width: { size: printableW, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        rows: [
          new TableRow({
            children: [
              new TableCell({
                width: { size: printableW, type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
                margins: { top: 120, bottom: 120, left: 160, right: 160 },
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  left: { style: BorderStyle.SINGLE, size: 12, color: '0F172A' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                },
                children: buildCodeParagraphs(data.fixerResult.fixedCode, codeSize - 1, '0F172A'),
              }),
            ],
          }),
        ],
      })
    );
  }

  const doc = new Document({
    creator: 'CodePanel Multi-Agent Code Reviewer',
    title: `CodePanel Review Report — ${data.titleTarget}`,
    description: 'Formatted multi-agent code review report with zero-split finding cards.',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: rawW,
              height: rawH,
              orientation: isLandscape
                ? PageOrientation.LANDSCAPE
                : PageOrientation.PORTRAIT,
            },
            margin: {
              top: pageMargin,
              bottom: pageMargin,
              left: pageMargin,
              right: pageMargin,
              header: 450,
              footer: 450,
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `CodePanel Review Report  |  ${data.titleTarget}`,
                    font: 'Calibri',
                    size: 16,
                    color: '64748B',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `Run ${data.runId}   |   Page `,
                    font: 'Calibri',
                    size: 16,
                    color: '64748B',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    font: 'Calibri',
                    size: 16,
                    color: '475569',
                  }),
                  new TextRun({
                    text: ' of ',
                    font: 'Calibri',
                    size: 16,
                    color: '64748B',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    font: 'Calibri',
                    size: 16,
                    color: '475569',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

// ============================================================================
// 3. NATIVE POWERPOINT DECK GENERATOR (.pptx via pptxgenjs) — Slide-aligned
// ============================================================================
async function generatePptxReport(
  data: ReportSummaryData,
  layout: ExportLayoutOptions
): Promise<Buffer> {
  const pres = new PptxGenJS();
  const isWide = layout.slideAspect === '16:9';
  pres.layout = isWide ? 'LAYOUT_16x9' : 'LAYOUT_4x3';
  pres.author = 'CodePanel Multi-Agent Code Reviewer';
  pres.title = `CodePanel Code Review — ${data.titleTarget}`;
  pres.subject = `Multi-Agent Code Analysis (${data.language})`;

  const W = isWide ? 13.333 : 10.0;
  const H = 7.5;
  const M = 0.55;
  const CW = W - M * 2;
  const perSlide = layout.findingsPerSlide;
  const findingSlidesCount = Math.max(1, Math.ceil(data.findings.length / perSlide));
  const hasFixerSlide = Boolean(layout.includeFixerCode && data.fixerResult);
  const totalSlides = 4 + findingSlidesCount + (hasFixerSlide ? 1 : 0);
  let slideIdx = 0;

  const stampChrome = (
    slide: ReturnType<typeof pres.addSlide>,
    title: string,
    subtitle: string
  ) => {
    slideIdx++;
    slide.background = { color: 'F8FAFC' };
    // Top subtle header bar
    slide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: 0.92,
      fill: { color: 'FFFFFF' },
      line: { color: 'E2E8F0', width: 0.75 },
    });
    slide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.1,
      h: 0.92,
      fill: { color: '0F172A' },
    });
    slide.addText(title, {
      x: M,
      y: 0.14,
      w: CW * 0.75,
      h: 0.36,
      fontFace: 'Calibri',
      fontSize: 20,
      bold: true,
      color: '0F172A',
      margin: 0,
    });
    slide.addText(subtitle, {
      x: M,
      y: 0.52,
      w: CW * 0.85,
      h: 0.26,
      fontFace: 'Calibri',
      fontSize: 10.5,
      color: '64748B',
      margin: 0,
    });
    // Footer bar
    slide.addShape(pres.ShapeType.line, {
      x: M,
      y: H - 0.44,
      w: CW,
      h: 0,
      line: { color: 'CBD5E1', width: 0.5 },
    });
    slide.addText(`CodePanel Multi-Agent Review  |  ${data.titleTarget}  |  ${data.language}`, {
      x: M,
      y: H - 0.38,
      w: CW * 0.75,
      h: 0.24,
      fontFace: 'Calibri',
      fontSize: 8.5,
      color: '64748B',
      margin: 0,
    });
    slide.addText(`Slide ${slideIdx} / ${totalSlides}`, {
      x: W - M - 1.4,
      y: H - 0.38,
      w: 1.4,
      h: 0.24,
      fontFace: 'Calibri',
      fontSize: 8.5,
      bold: true,
      color: '475569',
      align: 'right',
      margin: 0,
    });
  };

  // --- SLIDE 1: Executive Cover Slide ---
  slideIdx++;
  const cover = pres.addSlide();
  cover.background = { color: '0F172A' };
  cover.addShape(pres.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 0.22,
    h: H,
    fill: { color: '38BDF8' },
  });
  cover.addText('CODEPANEL  |  MULTI-AGENT CODE REVIEW', {
    x: 0.85,
    y: 1.25,
    w: CW - 0.5,
    h: 0.35,
    fontFace: 'Calibri',
    fontSize: 12,
    bold: true,
    color: '38BDF8',
    charSpacing: 2,
  });
  cover.addText(truncateText(data.titleTarget, 70), {
    x: 0.85,
    y: 1.75,
    w: CW - 0.6,
    h: 1.2,
    fontFace: 'Calibri',
    fontSize: 34,
    bold: true,
    color: 'FFFFFF',
    valign: 'top',
  });
  cover.addText(
    `Language: ${data.language}   |   Run ID: ${data.runId}   |   Generated: ${data.generatedAt}`,
    {
      x: 0.85,
      y: 3.1,
      w: CW - 0.6,
      h: 0.4,
      fontFace: 'Calibri',
      fontSize: 13,
      color: 'CBD5E1',
    }
  );

  // Severity KPI strip on cover
  const coverKpis = [
    { label: 'CRITICAL', val: String(data.counts.critical), color: 'F87171' },
    { label: 'HIGH', val: String(data.counts.high), color: 'FB923C' },
    { label: 'MEDIUM', val: String(data.counts.medium), color: 'FBBF24' },
    { label: 'LOW', val: String(data.counts.low), color: '38BDF8' },
    { label: 'WALL TIME', val: formatMs(data.wallDurationMs), color: '34D399' },
  ];
  const ckGap = 0.22;
  const ckW = (CW - 0.6 - ckGap * (coverKpis.length - 1)) / coverKpis.length;
  coverKpis.forEach((k, idx) => {
    const kx = 0.85 + idx * (ckW + ckGap);
    cover.addShape(pres.ShapeType.roundRect, {
      x: kx,
      y: 4.35,
      w: ckW,
      h: 1.35,
      rectRadius: 0.08,
      fill: { color: '1E293B' },
      line: { color: '334155', width: 1 },
    });
    cover.addText(k.label, {
      x: kx + 0.12,
      y: 4.52,
      w: ckW - 0.24,
      h: 0.28,
      fontFace: 'Calibri',
      fontSize: 10,
      bold: true,
      color: '94A3B8',
      align: 'center',
    });
    cover.addText(k.val, {
      x: kx + 0.12,
      y: 4.88,
      w: ckW - 0.24,
      h: 0.6,
      fontFace: 'Calibri',
      fontSize: 26,
      bold: true,
      color: k.color,
      align: 'center',
    });
  });

  // --- SLIDE 2: Executive Summary & KPI Overview ---
  const summarySlide = pres.addSlide();
  stampChrome(
    summarySlide,
    'Executive Summary & Pipeline KPIs',
    `${data.findings.length} ranked issues  |  ${data.duplicatesRemoved} merged  |  ${data.judgeRejectedCount} filtered by Judge`
  );

  summarySlide.addShape(pres.ShapeType.roundRect, {
    x: M,
    y: 1.18,
    w: CW,
    h: 2.15,
    rectRadius: 0.08,
    fill: { color: 'FFFFFF' },
    line: { color: 'CBD5E1', width: 1 },
  });
  summarySlide.addText('SUMMARY OVERVIEW', {
    x: M + 0.25,
    y: 1.34,
    w: CW - 0.5,
    h: 0.26,
    fontFace: 'Calibri',
    fontSize: 10,
    bold: true,
    color: '475569',
  });
  summarySlide.addText(truncateText(data.executiveSummary, 520), {
    x: M + 0.25,
    y: 1.66,
    w: CW - 0.5,
    h: 1.52,
    fontFace: 'Calibri',
    fontSize: 13.5,
    color: '0F172A',
    valign: 'top',
    align: layout.textAlign === 'justify' ? 'justify' : 'left',
  });

  const statTiles = [
    {
      title: 'End-to-End Wall Time',
      value: formatMs(data.wallDurationMs),
      sub: `Sequential agent work: ${formatMs(data.sumDurationMs)}`,
      accent: '0F172A',
    },
    {
      title: 'Parallel Fan-Out Saved',
      value: formatMs(data.parallelSavedMs),
      sub: 'Security + Performance + Readability ran concurrently',
      accent: '16A34A',
    },
    {
      title: 'Total Token Usage',
      value: data.totalTokens.toLocaleString('en-US'),
      sub: `${data.totalPromptTokens.toLocaleString('en-US')} in  |  ${data.totalOutputTokens.toLocaleString('en-US')} out`,
      accent: '0369A1',
    },
    {
      title: 'Specialist Coverage',
      value: `${data.domainCounts.security}S · ${data.domainCounts.performance}P · ${data.domainCounts.readability}R`,
      sub: 'Security · Performance · Readability',
      accent: 'B45309',
    },
  ];
  const tileGap = 0.25;
  const tileW = (CW - tileGap * 3) / 4;
  statTiles.forEach((tile, idx) => {
    const tx = M + idx * (tileW + tileGap);
    summarySlide.addShape(pres.ShapeType.roundRect, {
      x: tx,
      y: 3.65,
      w: tileW,
      h: 2.85,
      rectRadius: 0.08,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', width: 1 },
    });
    summarySlide.addShape(pres.ShapeType.rect, {
      x: tx,
      y: 3.65,
      w: tileW,
      h: 0.08,
      fill: { color: tile.accent },
    });
    summarySlide.addText(tile.title, {
      x: tx + 0.18,
      y: 3.92,
      w: tileW - 0.36,
      h: 0.36,
      fontFace: 'Calibri',
      fontSize: 11,
      bold: true,
      color: '475569',
    });
    summarySlide.addText(tile.value, {
      x: tx + 0.18,
      y: 4.45,
      w: tileW - 0.36,
      h: 0.72,
      fontFace: 'Calibri',
      fontSize: 22,
      bold: true,
      color: tile.accent,
    });
    summarySlide.addText(tile.sub, {
      x: tx + 0.18,
      y: 5.38,
      w: tileW - 0.36,
      h: 0.85,
      fontFace: 'Calibri',
      fontSize: 10,
      color: '64748B',
      valign: 'top',
    });
  });

  // --- SLIDE 3: Native Editable PowerPoint Charts (Pie/Donut + Bar) ---
  const chartSlide = pres.addSlide();
  stampChrome(
    chartSlide,
    'Visual Analytics — Severity & Agent Breakdown',
    'Native editable PowerPoint charts generated from validated multi-agent review state'
  );

  const chartGap = 0.35;
  const halfCW = (CW - chartGap) / 2;

  // Left card: Findings by Severity Donut Chart
  chartSlide.addShape(pres.ShapeType.roundRect, {
    x: M,
    y: 1.15,
    w: halfCW,
    h: 5.65,
    rectRadius: 0.08,
    fill: { color: 'FFFFFF' },
    line: { color: 'CBD5E1', width: 1 },
  });
  chartSlide.addText('Findings by Severity (Donut)', {
    x: M + 0.22,
    y: 1.3,
    w: halfCW - 0.44,
    h: 0.34,
    fontFace: 'Calibri',
    fontSize: 13.5,
    bold: true,
    color: '0F172A',
  });

  const hasAnyFindings = data.findings.length > 0;
  chartSlide.addChart(
    pres.ChartType.doughnut,
    [
      {
        name: 'Findings',
        labels: ['Critical', 'High', 'Medium', 'Low'],
        values: hasAnyFindings
          ? [data.counts.critical, data.counts.high, data.counts.medium, data.counts.low]
          : [0, 0, 0, 1],
      },
    ],
    {
      x: M + 0.25,
      y: 1.72,
      w: halfCW - 0.5,
      h: 4.85,
      chartColors: ['DC2626', 'EA580C', 'D97706', '0284C7'],
      showLegend: true,
      legendPos: 'b',
      showValue: true,
      showPercent: true,
      holeSize: 52,
      dataLabelColor: 'FFFFFF',
      dataLabelFontSize: 10,
    }
  );

  // Right card: Specialist Agent Findings Bar Chart
  const rightChartX = M + halfCW + chartGap;
  chartSlide.addShape(pres.ShapeType.roundRect, {
    x: rightChartX,
    y: 1.15,
    w: halfCW,
    h: 5.65,
    rectRadius: 0.08,
    fill: { color: 'FFFFFF' },
    line: { color: 'CBD5E1', width: 1 },
  });
  chartSlide.addText('Findings by Specialist Agent (Bar)', {
    x: rightChartX + 0.22,
    y: 1.3,
    w: halfCW - 0.44,
    h: 0.34,
    fontFace: 'Calibri',
    fontSize: 13.5,
    bold: true,
    color: '0F172A',
  });
  chartSlide.addChart(
    pres.ChartType.bar,
    [
      {
        name: 'Issues Flagged',
        labels: ['Security', 'Performance', 'Readability'],
        values: [
          data.domainCounts.security,
          data.domainCounts.performance,
          data.domainCounts.readability,
        ],
      },
    ],
    {
      x: rightChartX + 0.25,
      y: 1.75,
      w: halfCW - 0.5,
      h: 4.8,
      barDir: 'col',
      chartColors: ['0F172A'],
      showLegend: false,
      showValue: true,
      valAxisMinVal: 0,
      catAxisLabelColor: '334155',
      valAxisLabelColor: '64748B',
      dataLabelColor: '0F172A',
      dataLabelFontSize: 11,
    }
  );

  // --- SLIDE 4: Agent Pipeline Latency & Token Table ---
  const telSlide = pres.addSlide();
  stampChrome(
    telSlide,
    'Agent Execution Latency & Token Breakdown',
    `Wall time: ${formatMs(data.wallDurationMs)}  |  Saved ${formatMs(data.parallelSavedMs)} via parallel execution`
  );

  const pptTableRows: Array<Array<{ text: string; options?: Record<string, unknown> }>> = [
    [
      { text: 'Agent', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      { text: 'Status', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
      { text: 'Latency', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF', align: 'right' } },
      { text: 'Prompt Tok', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF', align: 'right' } },
      { text: 'Output Tok', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF', align: 'right' } },
      { text: 'Total Tok', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF', align: 'right' } },
      { text: 'Optimization Note', options: { bold: true, fill: { color: '0F172A' }, color: 'FFFFFF' } },
    ],
    ...data.metrics.map((m, idx) => {
      const bg = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
      return [
        { text: m.label, options: { fill: { color: bg }, bold: true, color: '0F172A' } },
        { text: m.status.charAt(0).toUpperCase() + m.status.slice(1), options: { fill: { color: bg }, color: '16A34A' } },
        { text: formatMs(m.durationMs), options: { fill: { color: bg }, align: 'right', color: '0F172A' } },
        { text: m.promptTokens.toLocaleString('en-US'), options: { fill: { color: bg }, align: 'right', color: '334155' } },
        { text: m.outputTokens.toLocaleString('en-US'), options: { fill: { color: bg }, align: 'right', color: '334155' } },
        { text: m.totalTokens.toLocaleString('en-US'), options: { fill: { color: bg }, align: 'right', bold: true, color: '0F172A' } },
        { text: truncateText(m.latencyOptimization || m.summary || 'Validated JSON output', 68), options: { fill: { color: bg }, color: '475569' } },
      ];
    }),
    [
      { text: `Total (${data.metrics.length} agents)`, options: { bold: true, fill: { color: 'E2E8F0' }, color: '0F172A' } },
      { text: `Wall ${formatMs(data.wallDurationMs)}`, options: { bold: true, fill: { color: 'E2E8F0' }, color: '0F172A' } },
      { text: formatMs(data.sumDurationMs), options: { bold: true, fill: { color: 'E2E8F0' }, align: 'right', color: '0F172A' } },
      { text: data.totalPromptTokens.toLocaleString('en-US'), options: { bold: true, fill: { color: 'E2E8F0' }, align: 'right', color: '0F172A' } },
      { text: data.totalOutputTokens.toLocaleString('en-US'), options: { bold: true, fill: { color: 'E2E8F0' }, align: 'right', color: '0F172A' } },
      { text: data.totalTokens.toLocaleString('en-US'), options: { bold: true, fill: { color: 'E2E8F0' }, align: 'right', color: '0F172A' } },
      { text: `Saved ${formatMs(data.parallelSavedMs)} in parallel stage`, options: { bold: true, fill: { color: 'E2E8F0' }, color: '166534' } },
    ],
  ];

  const colW = isWide
    ? [2.1, 1.05, 1.15, 1.15, 1.15, 1.15, CW - 7.75]
    : [1.65, 0.9, 0.95, 0.95, 0.95, 0.95, CW - 6.35];

  telSlide.addTable(pptTableRows, {
    x: M,
    y: 1.2,
    w: CW,
    colW,
    fontFace: 'Calibri',
    fontSize: isWide ? 10 : 8.5,
    border: { type: 'solid', pt: 0.5, color: 'CBD5E1' },
    margin: [6, 8, 6, 8],
    valign: 'middle',
  });

  // --- SLIDE 5..N: Finding Slides (1 per slide two-column OR 2 compact cards per slide) ---
  if (data.findings.length === 0) {
    const emptySlide = pres.addSlide();
    stampChrome(emptySlide, 'Ranked Findings (0)', 'No defects reported');
    emptySlide.addText('All specialist agents passed with zero verified findings.', {
      x: M,
      y: 3.1,
      w: CW,
      h: 0.6,
      fontFace: 'Calibri',
      fontSize: 18,
      color: '475569',
      align: 'center',
    });
  } else {
    for (let i = 0; i < data.findings.length; i += perSlide) {
      const batch = data.findings.slice(i, i + perSlide);
      const slide = pres.addSlide();
      const first = batch[0];
      const slideTitle =
        batch.length === 1
          ? `Finding #${first.rank}: ${truncateText(first.title, 62)}`
          : `Findings #${batch[0].rank}–#${batch[batch.length - 1].rank} of ${data.findings.length}`;
      const slideSub =
        batch.length === 1
          ? `${first.severity.toUpperCase()}  |  ${first.merged_from.join(' + ') || first.agent}  |  ${first.file}:L${first.line_number}  |  ${first.confidence}% confidence`
          : `Prioritized defects ranked by severity and confidence`;
      stampChrome(slide, slideTitle, slideSub);

      if (perSlide === 1) {
        const f = batch[0];
        const sev = SEVERITY_COLORS[f.severity];
        const dom = DOMAIN_COLORS[f.agent];
        const colGap = 0.3;
        const leftW = CW * 0.5;
        const rightW = CW - leftW - colGap;
        const rightX = M + leftW + colGap;

        // Left Column: Condition + Issue + Benefit Tip
        slide.addShape(pres.ShapeType.roundRect, {
          x: M,
          y: 1.15,
          w: leftW,
          h: 1.25,
          rectRadius: 0.06,
          fill: { color: dom.bgHex },
          line: { color: dom.borderHex, width: 1 },
        });
        slide.addText(`CONDITION TO CHANGE  (${dom.label.toUpperCase()})`, {
          x: M + 0.16,
          y: 1.24,
          w: leftW - 0.32,
          h: 0.24,
          fontFace: 'Calibri',
          fontSize: 9.5,
          bold: true,
          color: dom.hex,
        });
        slide.addText(truncateText(f.target_code || `${f.file}:L${f.line_number}`, 190), {
          x: M + 0.16,
          y: 1.5,
          w: leftW - 0.32,
          h: 0.82,
          fontFace: 'Consolas',
          fontSize: 10,
          color: '0F172A',
          valign: 'top',
        });

        slide.addShape(pres.ShapeType.roundRect, {
          x: M,
          y: 2.58,
          w: leftW,
          h: 2.52,
          rectRadius: 0.06,
          fill: { color: 'FFFFFF' },
          line: { color: 'CBD5E1', width: 1 },
        });
        slide.addShape(pres.ShapeType.rect, {
          x: M,
          y: 2.58,
          w: 0.08,
          h: 2.52,
          fill: { color: sev.hex },
        });
        slide.addText('WHY THIS IS AN ISSUE', {
          x: M + 0.2,
          y: 2.7,
          w: leftW - 0.34,
          h: 0.24,
          fontFace: 'Calibri',
          fontSize: 9.5,
          bold: true,
          color: sev.hex,
        });
        slide.addText(truncateText(f.issue, 420), {
          x: M + 0.2,
          y: 3.0,
          w: leftW - 0.34,
          h: 1.98,
          fontFace: 'Calibri',
          fontSize: 12,
          color: '1E293B',
          valign: 'top',
          align: layout.textAlign === 'justify' ? 'justify' : 'left',
        });

        slide.addShape(pres.ShapeType.roundRect, {
          x: M,
          y: 5.28,
          w: leftW,
          h: 1.52,
          rectRadius: 0.06,
          fill: { color: 'F0FDF4' },
          line: { color: '86EFAC', width: 1 },
        });
        slide.addText('BENEFIT TIP', {
          x: M + 0.16,
          y: 5.38,
          w: leftW - 0.32,
          h: 0.24,
          fontFace: 'Calibri',
          fontSize: 9.5,
          bold: true,
          color: '166534',
        });
        slide.addText(truncateText(f.benefit_tip || 'Improves reliability and maintainability.', 220), {
          x: M + 0.16,
          y: 5.66,
          w: leftW - 0.32,
          h: 1.04,
          fontFace: 'Calibri',
          fontSize: 11,
          color: '14532D',
          valign: 'top',
        });

        // Right Column: Dark VS Code-style Suggested Fix box
        slide.addShape(pres.ShapeType.roundRect, {
          x: rightX,
          y: 1.15,
          w: rightW,
          h: 5.65,
          rectRadius: 0.06,
          fill: { color: '0F172A' },
          line: { color: '334155', width: 1 },
        });
        slide.addText(`SUGGESTED FIX  —  ${f.file}:L${f.line_number}`, {
          x: rightX + 0.2,
          y: 1.28,
          w: rightW - 0.4,
          h: 0.28,
          fontFace: 'Consolas',
          fontSize: 9.5,
          bold: true,
          color: '38BDF8',
        });
        slide.addText(truncateText(f.suggested_fix, 900), {
          x: rightX + 0.2,
          y: 1.66,
          w: rightW - 0.4,
          h: 4.98,
          fontFace: 'Consolas',
          fontSize: 10.5,
          color: 'E2E8F0',
          valign: 'top',
        });
      } else {
        // 2 Compact Findings stacked neatly on one slide
        batch.forEach((f, bIdx) => {
          const sev = SEVERITY_COLORS[f.severity];
          const cardY = 1.15 + bIdx * 2.9;
          const cardH = 2.72;
          const leftW = CW * 0.54;
          const rightW = CW - leftW - 0.22;

          slide.addShape(pres.ShapeType.roundRect, {
            x: M,
            y: cardY,
            w: CW,
            h: cardH,
            rectRadius: 0.06,
            fill: { color: 'FFFFFF' },
            line: { color: 'CBD5E1', width: 1 },
          });
          slide.addShape(pres.ShapeType.rect, {
            x: M,
            y: cardY,
            w: 0.09,
            h: cardH,
            fill: { color: sev.hex },
          });
          slide.addText(
            `#${f.rank} ${sev.label}  |  ${f.merged_from.join(' + ') || f.agent}  |  ${f.file}:L${f.line_number}  |  ${f.confidence}%`,
            {
              x: M + 0.2,
              y: cardY + 0.1,
              w: leftW - 0.24,
              h: 0.24,
              fontFace: 'Calibri',
              fontSize: 9,
              bold: true,
              color: sev.hex,
            }
          );
          slide.addText(truncateText(f.title, 78), {
            x: M + 0.2,
            y: cardY + 0.34,
            w: leftW - 0.24,
            h: 0.34,
            fontFace: 'Calibri',
            fontSize: 13,
            bold: true,
            color: '0F172A',
          });
          slide.addText(truncateText(f.issue, 210), {
            x: M + 0.2,
            y: cardY + 0.72,
            w: leftW - 0.24,
            h: 1.05,
            fontFace: 'Calibri',
            fontSize: 10,
            color: '334155',
            valign: 'top',
          });
          slide.addText(`Tip: ${truncateText(f.benefit_tip || '', 130)}`, {
            x: M + 0.2,
            y: cardY + 1.85,
            w: leftW - 0.24,
            h: 0.72,
            fontFace: 'Calibri',
            fontSize: 9.5,
            bold: true,
            color: '166534',
            valign: 'top',
          });

          // Right dark code panel inside card
          const rx = M + leftW + 0.1;
          slide.addShape(pres.ShapeType.roundRect, {
            x: rx,
            y: cardY + 0.14,
            w: rightW,
            h: cardH - 0.28,
            rectRadius: 0.05,
            fill: { color: '0F172A' },
          });
          slide.addText(truncateText(f.suggested_fix, 420), {
            x: rx + 0.14,
            y: cardY + 0.24,
            w: rightW - 0.28,
            h: cardH - 0.48,
            fontFace: 'Consolas',
            fontSize: 9,
            color: 'E2E8F0',
            valign: 'top',
          });
        });
      }
    }
  }

  // --- OPTIONAL FINAL SLIDE: Automated Fixer Summary ---
  if (hasFixerSlide && data.fixerResult) {
    const fixSlide = pres.addSlide();
    stampChrome(
      fixSlide,
      'Automated Fixer Agent Summary',
      `${data.fixerResult.appliedFindingIds.length} findings remediated automatically`
    );
    const colGap = 0.3;
    const leftW = CW * 0.42;
    const rightW = CW - leftW - colGap;

    fixSlide.addShape(pres.ShapeType.roundRect, {
      x: M,
      y: 1.15,
      w: leftW,
      h: 5.65,
      rectRadius: 0.06,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', width: 1 },
    });
    fixSlide.addText('CHANGES APPLIED', {
      x: M + 0.2,
      y: 1.3,
      w: leftW - 0.4,
      h: 0.28,
      fontFace: 'Calibri',
      fontSize: 10.5,
      bold: true,
      color: '166534',
    });
    fixSlide.addText(
      data.fixerResult.changesSummary.map((c) => `• ${c}`).join('\n\n'),
      {
        x: M + 0.2,
        y: 1.68,
        w: leftW - 0.4,
        h: 4.95,
        fontFace: 'Calibri',
        fontSize: 11,
        color: '1E293B',
        valign: 'top',
      }
    );

    const rx = M + leftW + colGap;
    fixSlide.addShape(pres.ShapeType.roundRect, {
      x: rx,
      y: 1.15,
      w: rightW,
      h: 5.65,
      rectRadius: 0.06,
      fill: { color: '0F172A' },
    });
    fixSlide.addText('FIXED CODE PREVIEW', {
      x: rx + 0.2,
      y: 1.28,
      w: rightW - 0.4,
      h: 0.28,
      fontFace: 'Consolas',
      fontSize: 9.5,
      bold: true,
      color: '38BDF8',
    });
    fixSlide.addText(truncateText(data.fixerResult.fixedCode, 1150), {
      x: rx + 0.2,
      y: 1.64,
      w: rightW - 0.4,
      h: 5.0,
      fontFace: 'Consolas',
      fontSize: 9,
      color: 'E2E8F0',
      valign: 'top',
    });
  }

  const output = await pres.write({ outputType: 'nodebuffer' });
  return Buffer.isBuffer(output) ? output : Buffer.from(output as Uint8Array);
}

// ============================================================================
// 4. ALIGNED MARKDOWN GENERATOR (.md) — Padded GFM tables, TOC, language fences
// ============================================================================
function formatMarkdownTable(
  headers: string[],
  rows: string[][],
  aligns: Array<'left' | 'right'>,
  padded: boolean
): string[] {
  const cleanCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  const safeHeaders = headers.map(cleanCell);
  const safeRows = rows.map((r) => r.map(cleanCell));

  if (!padded) {
    const sep = aligns.map((a) => (a === 'right' ? '---:' : ':---'));
    return [
      `| ${safeHeaders.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...safeRows.map((r) => `| ${r.join(' | ')} |`),
    ];
  }

  const widths = safeHeaders.map((h, i) =>
    Math.max(3, h.length, ...safeRows.map((r) => (r[i] ?? '').length))
  );

  const padCell = (val: string, width: number, align: 'left' | 'right') =>
    align === 'right' ? val.padStart(width, ' ') : val.padEnd(width, ' ');

  const headerLine = `| ${safeHeaders
    .map((h, i) => padCell(h, widths[i], aligns[i]))
    .join(' | ')} |`;
  const sepLine = `| ${widths
    .map((w, i) => (aligns[i] === 'right' ? `${'-'.repeat(Math.max(2, w - 1))}:` : `:${'-'.repeat(Math.max(2, w - 1))}`))
    .join(' | ')} |`;
  const bodyLines = safeRows.map(
    (r) => `| ${r.map((c, i) => padCell(c, widths[i], aligns[i])).join(' | ')} |`
  );

  return [headerLine, sepLine, ...bodyLines];
}

function generateMarkdownReport(
  data: ReportSummaryData,
  layout: ExportLayoutOptions
): Buffer {
  const padded = layout.markdownTableStyle === 'padded';
  const lines: string[] = [
    '# CodePanel Multi-Agent Code Review Report',
    '',
    ...formatMarkdownTable(
      ['Field', 'Value'],
      [
        ['Target', data.titleTarget],
        ['Language', data.language],
        ['Run ID', `\`${data.runId}\``],
        ['Generated', data.generatedAt],
        ['Wall-Clock Time', formatMs(data.wallDurationMs)],
        ['Total Tokens', data.totalTokens.toLocaleString('en-US')],
      ],
      ['left', 'left'],
      padded
    ),
    '',
  ];

  if (layout.includeToc) {
    lines.push(
      '## Table of Contents',
      '',
      '- [Executive Summary](#executive-summary)',
      '- [Severity & Specialist Summary](#severity--specialist-summary)',
      `- [Ranked Findings (${data.findings.length})](#ranked-findings)`,
      '- [Agent Execution Telemetry](#agent-execution-telemetry)',
      ...(layout.includeFixerCode && data.fixerResult
        ? ['- [Automated Fixer Output](#automated-fixer-output)']
        : []),
      ''
    );
  }

  lines.push(
    '## Executive Summary',
    '',
    data.executiveSummary,
    '',
    '## Severity & Specialist Summary',
    '',
    ...formatMarkdownTable(
      ['Critical', 'High', 'Medium', 'Low', 'Security', 'Performance', 'Readability'],
      [
        [
          String(data.counts.critical),
          String(data.counts.high),
          String(data.counts.medium),
          String(data.counts.low),
          String(data.domainCounts.security),
          String(data.domainCounts.performance),
          String(data.domainCounts.readability),
        ],
      ],
      ['right', 'right', 'right', 'right', 'right', 'right', 'right'],
      padded
    ),
    '',
    '## Ranked Findings',
    ''
  );

  if (data.findings.length === 0) {
    lines.push('_No verified defects were found for this input._', '');
  } else {
    for (const f of data.findings) {
      const fence = detectCodeFenceLang(data.language, f.file);
      const lineSpan =
        f.end_line_number && f.end_line_number > f.line_number
          ? `L${f.line_number}-L${f.end_line_number}`
          : `L${f.line_number}`;
      const agents =
        f.merged_from.length > 0
          ? f.merged_from.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(' + ')
          : f.agent;

      lines.push(
        `### #${f.rank} [${f.severity.toUpperCase()}] ${f.title}`,
        '',
        `- **Agent:** ${agents} | **Location:** \`${f.file}:${lineSpan}\` | **Confidence:** ${f.confidence}%`,
        ''
      );
      if (f.target_code) {
        lines.push(`> **Condition to change:** \`${f.target_code.replace(/`/g, "'")}\``, '');
      }
      lines.push(
        f.issue,
        '',
        '**Suggested Fix:**',
        '',
        `\`\`\`${fence}`,
        f.suggested_fix,
        '```',
        ''
      );
      if (f.benefit_tip) {
        lines.push(`> **Benefit Tip:** ${f.benefit_tip}`, '');
      }
      lines.push('---', '');
    }
  }

  lines.push(
    '## Agent Execution Telemetry',
    '',
    ...formatMarkdownTable(
      ['Agent', 'Status', 'Latency', 'Prompt Tok', 'Output Tok', 'Total Tok'],
      [
        ...data.metrics.map((m) => [
          m.label,
          m.status.charAt(0).toUpperCase() + m.status.slice(1),
          formatMs(m.durationMs),
          m.promptTokens.toLocaleString('en-US'),
          m.outputTokens.toLocaleString('en-US'),
          m.totalTokens.toLocaleString('en-US'),
        ]),
        [
          `**Total (${data.metrics.length})**`,
          `**Wall ${formatMs(data.wallDurationMs)}**`,
          `**${formatMs(data.sumDurationMs)}**`,
          `**${data.totalPromptTokens.toLocaleString('en-US')}**`,
          `**${data.totalOutputTokens.toLocaleString('en-US')}**`,
          `**${data.totalTokens.toLocaleString('en-US')}**`,
        ],
      ],
      ['left', 'left', 'right', 'right', 'right', 'right'],
      padded
    ),
    ''
  );

  if (layout.includeFixerCode && data.fixerResult) {
    const fence = detectCodeFenceLang(data.language, data.titleTarget);
    lines.push(
      '## Automated Fixer Output',
      '',
      ...data.fixerResult.changesSummary.map((c) => `- ${c}`),
      '',
      `\`\`\`${fence}`,
      data.fixerResult.fixedCode,
      '```',
      ''
    );
  }

  return Buffer.from(lines.join('\n'), 'utf-8');
}

// ============================================================================
// PUBLIC ENTRYPOINT
// ============================================================================
export async function generateFormattedReport(
  format: ExportFormat,
  state: ReviewPipelineState,
  fixerResult: FixerResult | null,
  layout: ExportLayoutOptions
): Promise<ExportOutput> {
  const data = extractReportData(state, fixerResult);
  const slug = sanitizeSlug(data.titleTarget);
  const safeRunId = sanitizeSlug(data.runId);
  const baseName = `CodePanel-Report-${slug}-${safeRunId}`;

  switch (format) {
    case 'pdf': {
      const buffer = await generatePdfReport(data, layout);
      return {
        buffer,
        filename: `${baseName}.pdf`,
        contentType: 'application/pdf',
      };
    }
    case 'docx': {
      const buffer = await generateDocxReport(data, layout);
      return {
        buffer,
        filename: `${baseName}.docx`,
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    }
    case 'pptx': {
      const buffer = await generatePptxReport(data, layout);
      return {
        buffer,
        filename: `${baseName}.pptx`,
        contentType:
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      };
    }
    case 'md': {
      const buffer = generateMarkdownReport(data, layout);
      return {
        buffer,
        filename: `${baseName}.md`,
        contentType: 'text/markdown; charset=utf-8',
      };
    }
  }
}
