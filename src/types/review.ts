import { z } from 'zod';

export type ThemeMode = 'light' | 'dark' | 'night';

export const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low']);
export type Severity = z.infer<typeof SeveritySchema>;

export const SpecialistDomainSchema = z.enum(['security', 'performance', 'readability']);
export type SpecialistDomain = z.infer<typeof SpecialistDomainSchema>;

export type AgentId =
  | 'orchestrator'
  | 'security'
  | 'performance'
  | 'readability'
  | 'judge'
  | 'aggregator'
  | 'fixer';

export const ProjectFileSchema = z.object({
  path: z.string().min(1).max(260),
  content: z.string().max(40000),
});
export type ProjectFile = z.infer<typeof ProjectFileSchema>;

export const RawSpecialistFindingSchema = z.object({
  file: z.string().min(1),
  line_number: z.number().int().min(1),
  end_line_number: z.number().int().min(1).optional(),
  severity: SeveritySchema,
  title: z.string().min(3),
  target_code: z.string().min(1),
  issue: z.string().min(5),
  suggested_fix: z.string().min(3),
  benefit_tip: z.string().min(5),
  confidence: z.number().min(0).max(100),
});

export const RawSpecialistResponseSchema = z.object({
  findings: z.array(RawSpecialistFindingSchema),
  agent_summary: z.string(),
});

export interface Finding {
  id: string;
  agent: SpecialistDomain;
  file: string;
  line_number: number;
  end_line_number?: number;
  severity: Severity;
  title: string;
  target_code: string;
  issue: string;
  suggested_fix: string;
  benefit_tip: string;
  confidence: number;
}

export interface RejectedFinding extends Finding {
  rejection_reason: string;
  judge_confidence: number;
}

export interface AggregatedFinding extends Finding {
  rank: number;
  merged_from: SpecialistDomain[];
}

export const OrchestratorPlanSchema = z.object({
  detected_language: z.string().min(1),
  input_format: z.enum(['source', 'diff', 'project']),
  files: z.array(z.string().min(1)).min(1),
  summary: z.string().min(5),
  focus_areas: z.object({
    security: z.array(z.string()),
    performance: z.array(z.string()),
    readability: z.array(z.string()),
  }),
});
export type OrchestratorPlan = z.infer<typeof OrchestratorPlanSchema>;

export const JudgeVerdictItemSchema = z.object({
  finding_id: z.string().min(1),
  accepted: z.boolean(),
  adjusted_confidence: z.number().min(0).max(100),
  reason: z.string().min(3),
});

export const JudgeResponseSchema = z.object({
  verdicts: z.array(JudgeVerdictItemSchema),
  summary: z.string(),
});

export const AggregatedFindingOutputSchema = z.object({
  id: z.string().min(1),
  agent: SpecialistDomainSchema,
  merged_from: z.array(SpecialistDomainSchema).default([]),
  file: z.string().min(1),
  line_number: z.number().int().min(1),
  end_line_number: z.number().int().min(1).optional(),
  severity: SeveritySchema,
  title: z.string().min(3),
  target_code: z.string().default(''),
  issue: z.string().min(5),
  suggested_fix: z.string().min(3),
  benefit_tip: z.string().default(''),
  confidence: z.number().min(0).max(100),
});

export const AggregatorMergeGroupSchema = z.object({
  primary_id: z.string().min(1),
  merged_ids: z.array(z.string().min(1)).default([]),
  final_severity: SeveritySchema,
  merged_title: z.string().optional(),
  merged_issue: z.string().optional(),
});

export const AggregatorResponseSchema = z.object({
  groups: z.array(AggregatorMergeGroupSchema),
  duplicates_removed: z.number().int().min(0),
  executive_summary: z.string(),
});

export const FixerResponseSchema = z.object({
  fixed_code: z.string().min(1),
  changes_summary: z.array(z.string()),
  applied_finding_ids: z.array(z.string()),
});

export interface AgentMetric {
  agent: AgentId;
  label: string;
  stage: 'orchestration' | 'parallel_specialist' | 'verification' | 'aggregation' | 'remediation';
  status: 'queued' | 'running' | 'completed' | 'skipped' | 'error';
  model: string;
  durationMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  findingsCount: number;
  schemaValidated: boolean;
  summary?: string;
  latencyOptimization?: string;
}

export interface StateTransition {
  step: number;
  stage: string;
  timestamp: string;
  summary: string;
  snapshot: Record<string, unknown>;
}

export interface ReviewInput {
  code: string;
  filename: string;
  inputType: 'source' | 'diff' | 'project';
  files?: ProjectFile[];
  sourceUrl?: string;
  enableJudge: boolean;
  confidenceThreshold: number;
}

export interface FixerResult {
  fixedCode: string;
  changesSummary: string[];
  appliedFindingIds: string[];
  metric: AgentMetric;
}

export interface ReviewPipelineState {
  runId: string;
  startedAt: string;
  completedAt?: string;
  totalDurationMs?: number;
  input: ReviewInput;
  orchestratorPlan: OrchestratorPlan | null;
  specialistFindings: {
    security: Finding[];
    performance: Finding[];
    readability: Finding[];
  };
  judgeResult: {
    accepted: Finding[];
    rejected: RejectedFinding[];
    threshold: number;
    summary: string;
  } | null;
  aggregatedResult: {
    findings: AggregatedFinding[];
    duplicatesRemoved: number;
    executiveSummary: string;
  } | null;
  fixerResult: FixerResult | null;
  metrics: AgentMetric[];
  stateTransitions: StateTransition[];
}

export interface GitHubPrPayload {
  owner: string;
  repo: string;
  pullNumber: number;
  title: string;
  author: string;
  state: string;
  htmlUrl: string;
  changedFiles: number;
  additions: number;
  deletions: number;
  diff: string;
  truncated: boolean;
}

export type ReviewStreamEvent =
  | { type: 'agent_status'; metric: AgentMetric }
  | { type: 'state_transition'; transition: StateTransition }
  | { type: 'complete'; state: ReviewPipelineState }
  | { type: 'error'; message: string };

export const ExportFormatSchema = z.enum(['pdf', 'docx', 'md', 'pptx']);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;

export const ExportLayoutOptionsSchema = z.object({
  pageSize: z.enum(['A4', 'LETTER']).default('A4'),
  orientation: z.enum(['portrait', 'landscape']).default('portrait'),
  textAlign: z.enum(['left', 'justify']).default('left'),
  density: z.enum(['comfortable', 'compact']).default('comfortable'),
  slideAspect: z.enum(['16:9', '4:3']).default('16:9'),
  findingsPerSlide: z.union([z.literal(1), z.literal(2)]).default(1),
  markdownTableStyle: z.enum(['padded', 'compact']).default('padded'),
  includeToc: z.boolean().default(true),
  includeFixerCode: z.boolean().default(true),
});
export type ExportLayoutOptions = z.infer<typeof ExportLayoutOptionsSchema>;

export const DEFAULT_EXPORT_LAYOUT: ExportLayoutOptions = {
  pageSize: 'A4',
  orientation: 'portrait',
  textAlign: 'left',
  density: 'comfortable',
  slideAspect: '16:9',
  findingsPerSlide: 1,
  markdownTableStyle: 'padded',
  includeToc: true,
  includeFixerCode: true,
};

