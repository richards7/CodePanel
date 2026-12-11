import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import {
  AggregatedFinding,
  AggregatorResponseSchema,
  AgentId,
  AgentMetric,
  Finding,
  FixerResponseSchema,
  FixerResult,
  JudgeResponseSchema,
  OrchestratorPlan,
  OrchestratorPlanSchema,
  ProjectFile,
  RawSpecialistResponseSchema,
  RejectedFinding,
  ReviewInput,
  ReviewPipelineState,
  ReviewStreamEvent,
  Severity,
  SpecialistDomain,
  StateTransition,
} from '../src/types/review';

const FAST_MODEL = 'gemini-3.5-flash-lite';
const PER_CALL_TIMEOUT_MS = 18000;

const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets in AI Studio.'
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function formatNumberedCode(code: string): string {
  const lines = code.split('\n');
  const pad = String(lines.length).length;
  return lines
    .map((line, index) => `${String(index + 1).padStart(pad, ' ')} | ${line}`)
    .join('\n');
}

function formatProjectFilesForReview(files: ProjectFile[]): string {
  return files
    .map((file) => {
      const lines = file.content.split('\n');
      const pad = String(lines.length).length;
      const body = lines
        .map((line, idx) => `${String(idx + 1).padStart(pad, ' ')} | ${line}`)
        .join('\n');
      return `=== FILE: ${file.path} ===\n${body}`;
    })
    .join('\n\n');
}

function clampLine(line: number, totalLines: number): number {
  if (!Number.isFinite(line) || line < 1) return 1;
  if (line > totalLines) return Math.max(1, totalLines);
  return Math.floor(line);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface StructuredCallResult<T> {
  data: T;
  durationMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

async function callStructuredAgent<T>(params: {
  agentLabel: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  zodSchema: { parse: (val: unknown) => T };
}): Promise<StructuredCallResult<T>> {
  const ai = getGeminiClient();
  const startedAt = performance.now();

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: FAST_MODEL,
          contents: params.prompt,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.MINIMAL,
            },
          },
        }),
        PER_CALL_TIMEOUT_MS,
        params.agentLabel
      );

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error(`${params.agentLabel} returned an empty JSON response.`);
      }

      const parsedJson = JSON.parse(rawText);
      const validated = params.zodSchema.parse(parsedJson);

      const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
      const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
      const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
      const totalTokens =
        response.usageMetadata?.totalTokenCount ?? promptTokens + outputTokens;

      return {
        data: validated,
        durationMs,
        promptTokens,
        outputTokens,
        totalTokens,
      };
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : String(err);
      const isRetryable =
        message.includes('429') ||
        message.includes('503') ||
        message.includes('UNAVAILABLE') ||
        message.includes('high demand') ||
        err instanceof SyntaxError;

      if (!isRetryable || attempt === 2) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * Math.pow(2, attempt)));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`${params.agentLabel} failed.`);
}

// -----------------------------------------------------------------------------
// Universal All-Language Deterministic Orchestrator (< 5ms)
// -----------------------------------------------------------------------------

function detectLanguageForFile(filename: string, code: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.tsx')) return 'TypeScript (React)';
  if (lower.endsWith('.ts')) return 'TypeScript';
  if (lower.endsWith('.jsx')) return 'JavaScript (React)';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'JavaScript';
  if (lower.endsWith('.py')) return 'Python';
  if (lower.endsWith('.java')) return 'Java';
  if (lower.endsWith('.kt') || lower.endsWith('.kts')) return 'Kotlin';
  if (lower.endsWith('.go')) return 'Go';
  if (lower.endsWith('.rs')) return 'Rust';
  if (lower.endsWith('.cs')) return 'C#';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.hpp')) return 'C++';
  if (lower.endsWith('.c') || lower.endsWith('.h')) return 'C';
  if (lower.endsWith('.php')) return 'PHP';
  if (lower.endsWith('.rb')) return 'Ruby';
  if (lower.endsWith('.swift')) return 'Swift';
  if (lower.endsWith('.sql')) return 'SQL';
  if (lower.endsWith('.graphql') || lower.endsWith('.gql')) return 'GraphQL';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'Shell';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'YAML / Config';
  if (lower.endsWith('.tf')) return 'Terraform';
  if (lower.includes('dockerfile')) return 'Dockerfile';

  // Fallback heuristics from code syntax
  if (/\bdef\s+\w+\s*\(|from\s+\w+\s+import\b/.test(code)) return 'Python';
  if (/\bpublic\s+class\s+\w+|\bSystem\.out\.println\b/.test(code)) return 'Java';
  if (/\bpackage\s+\w+\b[\s\S]*\bfunc\s+/.test(code)) return 'Go';
  if (/\bfn\s+\w+\s*\(|let\s+mut\s+/.test(code)) return 'Rust';
  if (/\bnamespace\s+\w+|\busing\s+System\b/.test(code)) return 'C#';
  if (/<\?php\b|\$\w+\s*=/.test(code)) return 'PHP';
  if (/\bSELECT\b[\s\S]*\bFROM\b/i.test(code) && !/\bconst\b|\bdef\b/.test(code)) return 'SQL';
  if (/\binterface\s+\w+|:\s*(string|number|boolean|any)\b/.test(code)) return 'TypeScript';
  if (/\bfunction\s+\w+|\bconst\s+\w+\s*=/.test(code)) return 'JavaScript';
  return 'Multi-Language Code';
}

function runDeterministicOrchestrator(input: ReviewInput): OrchestratorPlan {
  const isProject = input.inputType === 'project' && Array.isArray(input.files) && input.files.length > 0;
  const isDiff =
    !isProject &&
    (input.inputType === 'diff' ||
      /^diff --git /m.test(input.code) ||
      /^@@ -\d+,\d+ \+\d+,\d+ @@/m.test(input.code));

  const files = new Set<string>();
  const detectedLangs = new Set<string>();
  let combinedText = input.code;
  let totalLines = input.code.split('\n').length;

  if (isProject && input.files) {
    combinedText = input.files.map((f) => f.content).join('\n');
    totalLines = input.files.reduce((sum, f) => sum + f.content.split('\n').length, 0);
    for (const f of input.files) {
      files.add(f.path);
      detectedLangs.add(detectLanguageForFile(f.path, f.content));
    }
  } else {
    const diffMatches = input.code.matchAll(/^\+\+\+\s+(?:b\/)?(.+)$/gm);
    for (const m of diffMatches) {
      if (m[1] && m[1] !== '/dev/null') {
        files.add(m[1].trim());
      }
    }
    if (files.size === 0) {
      files.add(input.filename || 'snippet.txt');
    }
    for (const path of files) {
      detectedLangs.add(detectLanguageForFile(path, input.code));
    }
  }

  const fileList = Array.from(files);
  const langLabel = Array.from(detectedLangs).slice(0, 3).join(' + ') || 'Multi-Language';

  const securityFocus: string[] = [];
  const performanceFocus: string[] = [];
  const readabilityFocus: string[] = [];

  if (/SELECT\s+|INSERT\s+|UPDATE\s+|DELETE\s+|\.query\(|Statement|executeQuery|cursor\.execute/i.test(combinedText)) {
    securityFocus.push('Inspect SQL/DB queries for injection or unsafe string concatenation');
    performanceFocus.push('Check database queries inside loops (N+1 patterns) and missing indexes/limits');
  }
  if (/secret|password|passwd|token|jwt|api_?key|md5|sha1|hmac|bearer/i.test(combinedText)) {
    securityFocus.push('Audit hardcoded secrets, weak hashes, auth checks, and timing attacks');
  }
  if (/dangerouslySetInnerHTML|innerHTML|eval\(|exec\(|system\(|subprocess|requests\.|fetch\(|http\.Get|RestTemplate/i.test(combinedText)) {
    securityFocus.push('Audit XSS sinks, command/code execution, and unvalidated outbound API/SSRF calls');
  }
  if (/for\s*\(|for\s+\w+\s+in\b|\.filter\(|\.find\(|setInterval|readFileSync|Thread\.sleep|while\s*\(/i.test(combinedText)) {
    performanceFocus.push('Check O(n^2) nested loops, blocking I/O, unclosed resources, and unbounded memory caches');
  }
  if (/catch\s*\(|except\s*:|any\b|TODO|==|!=/i.test(combinedText)) {
    readabilityFocus.push('Check swallowed exceptions, magic numbers, loose typing, and function/API clarity');
  }

  if (securityFocus.length === 0) {
    securityFocus.push('Audit input validation, auth/access control, injection, secrets, and unsafe APIs');
  }
  if (performanceFocus.length === 0) {
    performanceFocus.push('Audit algorithmic complexity, I/O batching, concurrency, and memory management');
  }
  if (readabilityFocus.length === 0) {
    readabilityFocus.push('Audit modularity, error handling, naming, typing, and API maintainability');
  }

  return OrchestratorPlanSchema.parse({
    detected_language: langLabel,
    input_format: isProject ? 'project' : isDiff ? 'diff' : 'source',
    files: fileList,
    summary: `Pre-routed ${totalLines} lines of ${langLabel} across ${fileList.length} file(s) for parallel Security, Performance, and Readability analysis.`,
    focus_areas: {
      security: securityFocus,
      performance: performanceFocus,
      readability: readabilityFocus,
    },
  });
}

// -----------------------------------------------------------------------------
// JSON Schemas for Gemini Structured Output
// -----------------------------------------------------------------------------

const SPECIALIST_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    findings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          file: { type: Type.STRING, description: 'Exact filename/path where the issue occurs.' },
          line_number: {
            type: Type.INTEGER,
            description: 'Exact 1-indexed line number within that file.',
          },
          end_line_number: {
            type: Type.INTEGER,
            description: 'Optional ending 1-indexed line number if multi-line.',
          },
          severity: {
            type: Type.STRING,
            enum: ['critical', 'high', 'medium', 'low'],
          },
          title: {
            type: Type.STRING,
            description: 'Concise 4-7 word title describing the defect.',
          },
          target_code: {
            type: Type.STRING,
            description:
              'Exact short condition, statement, or expression copied verbatim from line_number that needs to be changed.',
          },
          issue: {
            type: Type.STRING,
            description: 'Concise 1-2 sentence technical explanation of the defect.',
          },
          suggested_fix: {
            type: Type.STRING,
            description: 'Concrete corrected code snippet or concise fix.',
          },
          benefit_tip: {
            type: Type.STRING,
            description:
              'Short practical tip (1 sentence) describing the concrete benefit of making this change.',
          },
          confidence: {
            type: Type.INTEGER,
            description: 'Confidence score 0-100 based on direct evidence in the code.',
          },
        },
        required: [
          'file',
          'line_number',
          'severity',
          'title',
          'target_code',
          'issue',
          'suggested_fix',
          'benefit_tip',
          'confidence',
        ],
      },
    },
    agent_summary: {
      type: Type.STRING,
      description: 'Brief 1-sentence summary of findings.',
    },
  },
  required: ['findings', 'agent_summary'],
};

const JUDGE_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    verdicts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          finding_id: { type: Type.STRING },
          accepted: { type: Type.BOOLEAN },
          adjusted_confidence: { type: Type.INTEGER },
          reason: { type: Type.STRING },
        },
        required: ['finding_id', 'accepted', 'adjusted_confidence', 'reason'],
      },
    },
    summary: { type: Type.STRING },
  },
  required: ['verdicts', 'summary'],
};

const AGGREGATOR_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    groups: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          primary_id: { type: Type.STRING, description: 'ID of the primary finding to keep.' },
          merged_ids: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'IDs of duplicate findings merged into primary_id (empty if unique).',
          },
          final_severity: {
            type: Type.STRING,
            enum: ['critical', 'high', 'medium', 'low'],
          },
          merged_title: {
            type: Type.STRING,
            description: 'Optional combined title only if multiple findings were merged.',
          },
          merged_issue: {
            type: Type.STRING,
            description: 'Optional combined explanation only if multiple findings were merged.',
          },
        },
        required: ['primary_id', 'merged_ids', 'final_severity'],
      },
    },
    duplicates_removed: { type: Type.INTEGER },
    executive_summary: { type: Type.STRING },
  },
  required: ['groups', 'duplicates_removed', 'executive_summary'],
};

const FIXER_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    fixed_code: {
      type: Type.STRING,
      description: 'Complete corrected source code applying all fixes without markdown fences.',
    },
    changes_summary: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Concise bullet list of fixes applied.',
    },
    applied_finding_ids: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Finding IDs resolved.',
    },
  },
  required: ['fixed_code', 'changes_summary', 'applied_finding_ids'],
};

const SPECIALIST_CONFIG: Record<
  SpecialistDomain,
  { label: string; systemInstruction: string }
> = {
  security: {
    label: 'Security Agent',
    systemInstruction: `You are a polyglot Application Security Code Reviewer supporting all programming languages, frameworks, and APIs (REST, GraphQL, gRPC, SQL, Cloud, Web, Mobile).
Find concrete security vulnerabilities only: injection (SQL/NoSQL/command/code/template), hardcoded secrets/credentials, weak crypto/timing attacks, broken auth/access control, XSS, SSRF, path traversal, unsafe deserialization.
Rules:
- Cite the exact file path (matching === FILE: path === when reviewing multi-file projects) and exact 1-indexed line_number within that file.
- Copy the exact offending condition/expression verbatim into target_code.
- Include a concise 1-sentence benefit_tip explaining the concrete security improvement.
- Return up to 6 high-signal findings as valid JSON.`,
  },
  performance: {
    label: 'Performance Agent',
    systemInstruction: `You are a polyglot Systems & Performance Code Reviewer supporting all programming languages, databases, and APIs.
Find concrete performance & scalability defects only: N+1 queries, O(n^2) nested loops/scans, blocking synchronous I/O, unclosed connections/streams, memory leaks/unbounded caches, missing pagination/timeouts, redundant re-renders.
Rules:
- Cite the exact file path (matching === FILE: path === when reviewing multi-file projects) and exact 1-indexed line_number within that file.
- Copy the exact offending condition/expression verbatim into target_code.
- Include a concise 1-sentence benefit_tip explaining the latency, throughput, or memory improvement.
- Return up to 6 high-signal findings as valid JSON.`,
  },
  readability: {
    label: 'Readability Agent',
    systemInstruction: `You are a polyglot Software Architecture & Maintainability Code Reviewer supporting all programming languages and APIs.
Find concrete maintainability defects only: swallowed exceptions, magic numbers, confusing names, weak/missing typing, duplicated logic, brittle API contracts, overly complex conditionals.
Rules:
- Cite the exact file path (matching === FILE: path === when reviewing multi-file projects) and exact 1-indexed line_number within that file.
- Copy the exact offending condition/expression verbatim into target_code.
- Include a concise 1-sentence benefit_tip explaining how the fix improves reliability, debugging, or team velocity.
- Return up to 6 high-signal findings as valid JSON.`,
  },
};

function createInitialMetrics(enableJudge: boolean): AgentMetric[] {
  return [
    {
      agent: 'orchestrator',
      label: 'Orchestrator',
      stage: 'orchestration',
      status: 'queued',
      model: 'deterministic-router',
      durationMs: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      findingsCount: 0,
      schemaValidated: false,
      latencyOptimization: 'Deterministic polyglot pre-router saves ~1.2s serial LLM wait',
    },
    {
      agent: 'security',
      label: 'Security Agent',
      stage: 'parallel_specialist',
      status: 'queued',
      model: FAST_MODEL,
      durationMs: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      findingsCount: 0,
      schemaValidated: false,
      latencyOptimization: 'Concurrent Promise.all fan-out + minimal thinking + keep-alive client',
    },
    {
      agent: 'performance',
      label: 'Performance Agent',
      stage: 'parallel_specialist',
      status: 'queued',
      model: FAST_MODEL,
      durationMs: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      findingsCount: 0,
      schemaValidated: false,
      latencyOptimization: 'Concurrent Promise.all fan-out + minimal thinking + keep-alive client',
    },
    {
      agent: 'readability',
      label: 'Readability Agent',
      stage: 'parallel_specialist',
      status: 'queued',
      model: FAST_MODEL,
      durationMs: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      findingsCount: 0,
      schemaValidated: false,
      latencyOptimization: 'Concurrent Promise.all fan-out + minimal thinking + keep-alive client',
    },
    {
      agent: 'judge',
      label: 'Judge Agent',
      stage: 'verification',
      status: enableJudge ? 'queued' : 'skipped',
      model: FAST_MODEL,
      durationMs: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      findingsCount: 0,
      schemaValidated: false,
      summary: enableJudge ? undefined : 'Bypassed by user configuration',
      latencyOptimization: 'Runs concurrently with Aggregator via Promise.all + compact verdicts',
    },
    {
      agent: 'aggregator',
      label: 'Aggregator Agent',
      stage: 'aggregation',
      status: 'queued',
      model: FAST_MODEL,
      durationMs: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      findingsCount: 0,
      schemaValidated: false,
      latencyOptimization: 'Compact ID-only merge plan + concurrent execution with Judge',
    },
  ];
}

function updateMetric(
  state: ReviewPipelineState,
  agent: AgentId,
  patch: Partial<AgentMetric>,
  emit: (event: ReviewStreamEvent) => void
): AgentMetric {
  const idx = state.metrics.findIndex((m) => m.agent === agent);
  if (idx === -1) {
    throw new Error(`Unknown agent metric: ${agent}`);
  }
  const updated: AgentMetric = { ...state.metrics[idx], ...patch };
  state.metrics[idx] = updated;
  emit({ type: 'agent_status', metric: updated });
  return updated;
}

function recordTransition(
  state: ReviewPipelineState,
  stage: string,
  summary: string,
  snapshot: Record<string, unknown>,
  emit: (event: ReviewStreamEvent) => void
) {
  const transition: StateTransition = {
    step: state.stateTransitions.length + 1,
    stage,
    timestamp: new Date().toISOString(),
    summary,
    snapshot,
  };
  state.stateTransitions.push(transition);
  emit({ type: 'state_transition', transition });
}

function resolveFileLines(
  filePath: string,
  input: ReviewInput,
  fallbackLines: string[]
): string[] {
  if (input.inputType === 'project' && input.files && input.files.length > 0) {
    const exact = input.files.find((f) => f.path === filePath);
    if (exact) return exact.content.split('\n');
    const suffix = input.files.find(
      (f) => f.path.endsWith(`/${filePath}`) || filePath.endsWith(`/${f.path}`)
    );
    if (suffix) return suffix.content.split('\n');
    return input.files[0].content.split('\n');
  }
  return fallbackLines;
}

export async function runMultiAgentReviewPipeline(
  input: ReviewInput,
  emit: (event: ReviewStreamEvent) => void
): Promise<ReviewPipelineState> {
  const pipelineStart = performance.now();
  const isProject = input.inputType === 'project' && Array.isArray(input.files) && input.files.length > 0;

  const fallbackLines = input.code.split('\n');
  const totalLinesSummary = isProject && input.files
    ? input.files.reduce((sum, f) => sum + f.content.split('\n').length, 0)
    : fallbackLines.length;

  const formattedInput =
    isProject && input.files
      ? formatProjectFilesForReview(input.files)
      : formatNumberedCode(input.code);

  const state: ReviewPipelineState = {
    runId: crypto.randomUUID().slice(0, 8),
    startedAt: new Date().toISOString(),
    input,
    orchestratorPlan: null,
    specialistFindings: {
      security: [],
      performance: [],
      readability: [],
    },
    judgeResult: null,
    aggregatedResult: null,
    fixerResult: null,
    metrics: createInitialMetrics(input.enableJudge),
    stateTransitions: [],
  };

  for (const metric of state.metrics) {
    emit({ type: 'agent_status', metric });
  }

  recordTransition(
    state,
    'InitialState',
    `Initialized explicit state for ${isProject ? `${input.files?.length} project files` : input.filename} (${totalLinesSummary} lines, ${input.inputType})`,
    {
      runId: state.runId,
      filename: input.filename,
      inputType: input.inputType,
      fileCount: isProject ? input.files?.length : 1,
      lineCount: totalLinesSummary,
      enableJudge: input.enableJudge,
      confidenceThreshold: input.confidenceThreshold,
    },
    emit
  );

  // =========================================================================
  // STAGE 1: FAST POLYGLOT ORCHESTRATOR (< 5ms)
  // =========================================================================
  updateMetric(state, 'orchestrator', { status: 'running' }, emit);
  const orchStart = performance.now();
  state.orchestratorPlan = runDeterministicOrchestrator(input);
  const orchDuration = Math.max(1, Math.round(performance.now() - orchStart));

  updateMetric(
    state,
    'orchestrator',
    {
      status: 'completed',
      durationMs: orchDuration,
      findingsCount: state.orchestratorPlan.files.length,
      schemaValidated: true,
      summary: `${state.orchestratorPlan.detected_language} · ${state.orchestratorPlan.files.length} file(s)`,
    },
    emit
  );

  recordTransition(
    state,
    'OrchestratorPlanState',
    `Dispatched parallel briefs in ${orchDuration}ms for ${state.orchestratorPlan.detected_language}`,
    { orchestratorPlan: state.orchestratorPlan },
    emit
  );

  // =========================================================================
  // STAGE 2: PARALLEL SPECIALIST FAN-OUT (Promise.all)
  // =========================================================================
  const specialistDomains: SpecialistDomain[] = ['security', 'performance', 'readability'];

  const specialistResults = await Promise.all(
    specialistDomains.map(async (domain) => {
      updateMetric(state, domain, { status: 'running' }, emit);

      const focusList = state.orchestratorPlan?.focus_areas[domain] ?? [];
      const cfg = SPECIALIST_CONFIG[domain];

      const result = await callStructuredAgent({
        agentLabel: cfg.label,
        systemInstruction: cfg.systemInstruction,
        prompt: `Detected Language(s): ${state.orchestratorPlan?.detected_language ?? 'Unknown'}
Mode: ${state.orchestratorPlan?.input_format ?? input.inputType}
File(s): ${(state.orchestratorPlan?.files ?? [input.filename]).join(', ')}
Focus: ${focusList.join('; ')}

Numbered Code:
${formattedInput}`,
        responseSchema: SPECIALIST_RESPONSE_SCHEMA,
        zodSchema: RawSpecialistResponseSchema,
      });

      const findings: Finding[] = result.data.findings.map((f, idx) => {
        const resolvedFile =
          isProject && input.files
            ? input.files.find(
                (pf) => pf.path === f.file || pf.path.endsWith(`/${f.file}`)
              )?.path ?? input.files[0].path
            : f.file || input.filename;

        const fileLines = resolveFileLines(resolvedFile, input, fallbackLines);
        const ln = clampLine(f.line_number, fileLines.length);
        const fallbackSnippet = (fileLines[ln - 1] ?? '').trim().slice(0, 60) || f.title;

        return {
          id: `${domain.slice(0, 3)}-${idx + 1}`,
          agent: domain,
          file: resolvedFile,
          line_number: ln,
          end_line_number: f.end_line_number
            ? clampLine(f.end_line_number, fileLines.length)
            : undefined,
          severity: f.severity,
          title: f.title,
          target_code: f.target_code.trim() || fallbackSnippet,
          issue: f.issue,
          suggested_fix: f.suggested_fix,
          benefit_tip: f.benefit_tip,
          confidence: Math.max(0, Math.min(100, Math.round(f.confidence))),
        };
      });

      updateMetric(
        state,
        domain,
        {
          status: 'completed',
          durationMs: result.durationMs,
          promptTokens: result.promptTokens,
          outputTokens: result.outputTokens,
          totalTokens: result.totalTokens,
          findingsCount: findings.length,
          schemaValidated: true,
          summary: result.data.agent_summary,
        },
        emit
      );

      return { domain, findings };
    })
  );

  for (const { domain, findings } of specialistResults) {
    state.specialistFindings[domain] = findings;
  }

  const allRawFindings: Finding[] = [
    ...state.specialistFindings.security,
    ...state.specialistFindings.performance,
    ...state.specialistFindings.readability,
  ];

  recordTransition(
    state,
    'ParallelSpecialistsState',
    `Completed 3 parallel agents: Security (${state.specialistFindings.security.length}), Performance (${state.specialistFindings.performance.length}), Readability (${state.specialistFindings.readability.length})`,
    {
      counts: {
        security: state.specialistFindings.security.length,
        performance: state.specialistFindings.performance.length,
        readability: state.specialistFindings.readability.length,
        totalRaw: allRawFindings.length,
      },
      findings: allRawFindings,
    },
    emit
  );

  // =========================================================================
  // STAGE 3 & 4: PARALLEL JUDGE + AGGREGATOR
  // =========================================================================
  if (allRawFindings.length === 0) {
    state.judgeResult = {
      accepted: [],
      rejected: [],
      threshold: input.confidenceThreshold,
      summary: 'No specialist findings to evaluate.',
    };
    state.aggregatedResult = {
      findings: [],
      duplicatesRemoved: 0,
      executiveSummary: 'No defects were detected by the specialist agents.',
    };
    updateMetric(
      state,
      'judge',
      { status: 'skipped', schemaValidated: true, summary: state.judgeResult.summary },
      emit
    );
    updateMetric(
      state,
      'aggregator',
      {
        status: 'completed',
        durationMs: 1,
        findingsCount: 0,
        schemaValidated: true,
        summary: 'No issues to aggregate',
      },
      emit
    );
  } else {
    const compactCandidates = allRawFindings.map((f) => ({
      id: f.id,
      agent: f.agent,
      file: f.file,
      line: f.line_number,
      severity: f.severity,
      title: f.title,
      target_code: f.target_code,
      confidence: f.confidence,
    }));

    const judgePromise = input.enableJudge
      ? (async () => {
          updateMetric(state, 'judge', { status: 'running' }, emit);
          return callStructuredAgent({
            agentLabel: 'Judge Agent',
            systemInstruction: `You are a fast Code Review Judge Agent. Verify each candidate finding against the numbered code.
Set accepted=false if it is a false positive, misreads the code, or adjusted_confidence < ${input.confidenceThreshold}.
Return one verdict per finding_id.`,
            prompt: `Threshold: ${input.confidenceThreshold}/100

Numbered Code:
${formattedInput}

Candidates:
${JSON.stringify(compactCandidates)}`,
            responseSchema: JUDGE_RESPONSE_SCHEMA,
            zodSchema: JudgeResponseSchema,
          });
        })()
      : Promise.resolve(null);

    const aggregatorPromise = (async () => {
      updateMetric(state, 'aggregator', { status: 'running' }, emit);
      return callStructuredAgent({
        agentLabel: 'Aggregator Agent',
        systemInstruction: `You are the Aggregator Agent. Deduplicate overlapping findings targeting the same root cause on the same file and adjacent lines, and return compact merge groups referencing finding IDs.
Rules:
- Every input finding ID must appear as a primary_id or inside merged_ids.
- If a finding has no duplicates, set merged_ids to [].
- Keep the highest severity in final_severity and return a crisp 1-2 sentence executive_summary.`,
        prompt: `Candidate findings (${compactCandidates.length}):
${JSON.stringify(compactCandidates)}`,
        responseSchema: AGGREGATOR_RESPONSE_SCHEMA,
        zodSchema: AggregatorResponseSchema,
      });
    })();

    const [judgeCall, aggregatorCall] = await Promise.all([judgePromise, aggregatorPromise]);

    const acceptedById = new Map<string, Finding>();
    const rejected: RejectedFinding[] = [];

    if (judgeCall) {
      const verdictMap = new Map(judgeCall.data.verdicts.map((v) => [v.finding_id, v]));
      for (const finding of allRawFindings) {
        const verdict = verdictMap.get(finding.id);
        if (!verdict) {
          if (finding.confidence >= input.confidenceThreshold) {
            acceptedById.set(finding.id, finding);
          } else {
            rejected.push({
              ...finding,
              judge_confidence: finding.confidence,
              rejection_reason: `Below confidence threshold (${input.confidenceThreshold}%).`,
            });
          }
          continue;
        }

        const adjusted = Math.max(0, Math.min(100, Math.round(verdict.adjusted_confidence)));
        if (verdict.accepted && adjusted >= input.confidenceThreshold) {
          acceptedById.set(finding.id, { ...finding, confidence: adjusted });
        } else {
          rejected.push({
            ...finding,
            judge_confidence: adjusted,
            rejection_reason: verdict.reason,
          });
        }
      }

      const acceptedList = Array.from(acceptedById.values());
      state.judgeResult = {
        accepted: acceptedList,
        rejected,
        threshold: input.confidenceThreshold,
        summary: judgeCall.data.summary,
      };

      updateMetric(
        state,
        'judge',
        {
          status: 'completed',
          durationMs: judgeCall.durationMs,
          promptTokens: judgeCall.promptTokens,
          outputTokens: judgeCall.outputTokens,
          totalTokens: judgeCall.totalTokens,
          findingsCount: rejected.length,
          schemaValidated: true,
          summary: `Accepted ${acceptedList.length}, rejected ${rejected.length}`,
          latencyOptimization: 'Ran concurrently with Aggregator via Promise.all + compact verdict schema',
        },
        emit
      );

      recordTransition(
        state,
        'JudgeVerificationState',
        `Judge verified ${allRawFindings.length} findings: ${acceptedList.length} accepted, ${rejected.length} rejected`,
        {
          threshold: input.confidenceThreshold,
          acceptedCount: acceptedList.length,
          rejectedCount: rejected.length,
          rejected: rejected.map((r) => ({
            id: r.id,
            title: r.title,
            judge_confidence: r.judge_confidence,
            rejection_reason: r.rejection_reason,
          })),
        },
        emit
      );
    } else {
      for (const finding of allRawFindings) {
        acceptedById.set(finding.id, finding);
      }
      state.judgeResult = {
        accepted: allRawFindings,
        rejected: [],
        threshold: input.confidenceThreshold,
        summary: 'Judge agent disabled for this run.',
      };
      updateMetric(
        state,
        'judge',
        {
          status: 'skipped',
          schemaValidated: true,
          summary: state.judgeResult.summary,
        },
        emit
      );
    }

    const seenIds = new Set<string>();
    const mergedResults: Omit<AggregatedFinding, 'rank'>[] = [];

    for (const group of aggregatorCall.data.groups) {
      const candidateIds = [group.primary_id, ...group.merged_ids];
      const acceptedMembers = candidateIds
        .map((id) => acceptedById.get(id))
        .filter((item): item is Finding => Boolean(item) && !seenIds.has(item!.id));

      if (acceptedMembers.length === 0) continue;

      const primary = acceptedMembers[0];
      const domains = new Set<SpecialistDomain>();
      let bestConfidence = primary.confidence;

      for (const member of acceptedMembers) {
        seenIds.add(member.id);
        domains.add(member.agent);
        bestConfidence = Math.max(bestConfidence, member.confidence);
      }

      const fileLines = resolveFileLines(primary.file, input, fallbackLines);
      const ln = clampLine(primary.line_number, fileLines.length);

      mergedResults.push({
        ...primary,
        line_number: ln,
        severity: group.final_severity,
        title:
          acceptedMembers.length > 1 && group.merged_title?.trim()
            ? group.merged_title.trim()
            : primary.title,
        issue:
          acceptedMembers.length > 1 && group.merged_issue?.trim()
            ? group.merged_issue.trim()
            : primary.issue,
        confidence: bestConfidence,
        merged_from: Array.from(domains),
      });
    }

    for (const finding of acceptedById.values()) {
      if (!seenIds.has(finding.id)) {
        mergedResults.push({
          ...finding,
          merged_from: [finding.agent],
        });
      }
    }

    const sortedUnique = mergedResults.sort((a, b) => {
      const sevDiff = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
      if (sevDiff !== 0) return sevDiff;
      const confDiff = b.confidence - a.confidence;
      if (confDiff !== 0) return confDiff;
      return a.line_number - b.line_number;
    });

    const rankedFindings: AggregatedFinding[] = sortedUnique.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    const duplicatesRemoved = Math.max(0, acceptedById.size - rankedFindings.length);

    state.aggregatedResult = {
      findings: rankedFindings,
      duplicatesRemoved,
      executiveSummary: aggregatorCall.data.executive_summary,
    };

    updateMetric(
      state,
      'aggregator',
      {
        status: 'completed',
        durationMs: aggregatorCall.durationMs,
        promptTokens: aggregatorCall.promptTokens,
        outputTokens: aggregatorCall.outputTokens,
        totalTokens: aggregatorCall.totalTokens,
        findingsCount: rankedFindings.length,
        schemaValidated: true,
        summary: `${rankedFindings.length} ranked · ${duplicatesRemoved} duplicate(s) merged`,
        latencyOptimization: 'Compact ID-only merge plan + concurrent execution with Judge',
      },
      emit
    );

    recordTransition(
      state,
      'AggregatedFinalState',
      `Ranked ${rankedFindings.length} unique findings (merged ${duplicatesRemoved} duplicates)`,
      {
        duplicatesRemoved,
        severityBreakdown: {
          critical: rankedFindings.filter((f) => f.severity === 'critical').length,
          high: rankedFindings.filter((f) => f.severity === 'high').length,
          medium: rankedFindings.filter((f) => f.severity === 'medium').length,
          low: rankedFindings.filter((f) => f.severity === 'low').length,
        },
        executiveSummary: aggregatorCall.data.executive_summary,
      },
      emit
    );
  }

  state.completedAt = new Date().toISOString();
  state.totalDurationMs = Math.max(1, Math.round(performance.now() - pipelineStart));

  emit({ type: 'complete', state });
  return state;
}

// -----------------------------------------------------------------------------
// STAGE 5 (OPTIONAL EXTENSION): FIXER AGENT
// -----------------------------------------------------------------------------

export async function runFixerAgent(params: {
  code: string;
  filename: string;
  inputType: 'source' | 'diff' | 'project';
  findings: AggregatedFinding[];
}): Promise<FixerResult> {
  const numberedCode = formatNumberedCode(params.code);

  const fixerCall = await callStructuredAgent({
    agentLabel: 'Fixer Agent',
    systemInstruction: `You are a polyglot Fixer Agent supporting any programming language or API. Apply every verified review finding for the provided file to produce clean, complete corrected code without markdown fences. List each fix in changes_summary and include resolved IDs in applied_finding_ids.`,
    prompt: `Filename: ${params.filename} (${params.inputType})

Original numbered code:
${numberedCode}

Findings to Fix:
${JSON.stringify(params.findings)}`,
    responseSchema: FIXER_RESPONSE_SCHEMA,
    zodSchema: FixerResponseSchema,
  });

  const metric: AgentMetric = {
    agent: 'fixer',
    label: 'Fixer Agent',
    stage: 'remediation',
    status: 'completed',
    model: FAST_MODEL,
    durationMs: fixerCall.durationMs,
    promptTokens: fixerCall.promptTokens,
    outputTokens: fixerCall.outputTokens,
    totalTokens: fixerCall.totalTokens,
    findingsCount: fixerCall.data.applied_finding_ids.length,
    schemaValidated: true,
    summary: `Resolved ${fixerCall.data.applied_finding_ids.length} finding(s)`,
    latencyOptimization: 'Low-latency single-pass remediation using compact finding payloads',
  };

  return {
    fixedCode: fixerCall.data.fixed_code,
    changesSummary: fixerCall.data.changes_summary,
    appliedFindingIds: fixerCall.data.applied_finding_ids,
    metric,
  };
}
