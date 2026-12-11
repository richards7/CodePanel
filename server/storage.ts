import fs from 'node:fs/promises';
import path from 'node:path';
import type { ReviewPipelineState } from '../src/types/review';

const DATA_ROOT = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const HISTORY_DIR = path.join(DATA_ROOT, 'history');
const REPORTS_DIR = path.join(DATA_ROOT, 'reports');

function sanitizeFileSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^\.+/, '').slice(0, 120) || 'item';
}

function resolveContained(baseDir: string, filename: string): string {
  const safeName = sanitizeFileSegment(filename);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

async function ensureDirs(): Promise<void> {
  await fs.mkdir(HISTORY_DIR, { recursive: true });
  await fs.mkdir(REPORTS_DIR, { recursive: true });
}

export interface StoredReviewRecord {
  runId: string;
  filename: string;
  inputType: 'source' | 'diff' | 'project';
  language: string;
  findingsCount: number;
  wallDurationMs: number;
  savedAt: string;
}

export async function saveReviewToVolume(state: ReviewPipelineState): Promise<void> {
  try {
    await ensureDirs();
    const record: StoredReviewRecord = {
      runId: state.runId,
      filename:
        state.input.inputType === 'project'
          ? `Project (${state.input.files?.length ?? 1} files)`
          : state.input.filename,
      inputType: state.input.inputType,
      language: state.orchestratorPlan?.detected_language ?? 'Multi-Language',
      findingsCount: state.aggregatedResult?.findings.length ?? 0,
      wallDurationMs: state.totalDurationMs ?? 0,
      savedAt: state.completedAt ?? new Date().toISOString(),
    };
    const filePath = resolveContained(HISTORY_DIR, `${state.runId}.json`);
    await fs.writeFile(filePath, JSON.stringify({ meta: record, state }, null, 2), 'utf-8');
  } catch {
    // Non-fatal if container filesystem is read-only in ephemeral previews
  }
}

export async function saveReportToVolume(filename: string, buffer: Buffer): Promise<void> {
  try {
    await ensureDirs();
    const filePath = resolveContained(REPORTS_DIR, filename);
    await fs.writeFile(filePath, buffer);
  } catch {
    // Non-fatal in ephemeral preview environments
  }
}

export async function getVolumeStorageStats(): Promise<{
  dataDir: string;
  historyDir: string;
  reportsDir: string;
  savedRuns: number;
  savedReports: number;
  recentRuns: StoredReviewRecord[];
}> {
  try {
    await ensureDirs();
    const [histFiles, reportFiles] = await Promise.all([
      fs.readdir(HISTORY_DIR),
      fs.readdir(REPORTS_DIR),
    ]);

    const jsonFiles = histFiles.filter((f) => f.endsWith('.json'));
    const statsWithTime = await Promise.all(
      jsonFiles.map(async (f) => {
        const full = resolveContained(HISTORY_DIR, f);
        const st = await fs.stat(full);
        return { f, mtimeMs: st.mtimeMs };
      })
    );
    statsWithTime.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const recentRuns: StoredReviewRecord[] = [];
    for (const item of statsWithTime.slice(0, 8)) {
      try {
        const raw = await fs.readFile(resolveContained(HISTORY_DIR, item.f), 'utf-8');
        const parsed = JSON.parse(raw) as { meta?: StoredReviewRecord };
        if (parsed.meta) recentRuns.push(parsed.meta);
      } catch {
        // skip unreadable entry
      }
    }

    return {
      dataDir: DATA_ROOT,
      historyDir: HISTORY_DIR,
      reportsDir: REPORTS_DIR,
      savedRuns: jsonFiles.length,
      savedReports: reportFiles.length,
      recentRuns,
    };
  } catch {
    return {
      dataDir: DATA_ROOT,
      historyDir: HISTORY_DIR,
      reportsDir: REPORTS_DIR,
      savedRuns: 0,
      savedReports: 0,
      recentRuns: [],
    };
  }
}
