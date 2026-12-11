import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { runFixerAgent, runMultiAgentReviewPipeline } from './server/agents';
import { generateFormattedReport } from './server/exportReport';
import { fetchPublicGitHubPr } from './server/github';
import {
  buildAndPushDockerImageLocally,
  checkDockerDaemonAvailability,
  createDockerHubRepo,
  createGitHubRepo,
  extractBearerToken,
  getOrCreateSession,
  getSession,
  listDockerHubRepos,
  listGitHubRepos,
  pushFilesToGitHub,
  resolveDockerHubAuth,
  resolveGitHubAuth,
  verifyDockerHubLogin,
  verifyGitHubPat,
} from './server/integrations';
import {
  getVolumeStorageStats,
  saveReportToVolume,
  saveReviewToVolume,
} from './server/storage';
import {
  AggregatedFindingOutputSchema,
  DEFAULT_EXPORT_LAYOUT,
  ExportFormatSchema,
  ExportLayoutOptionsSchema,
  ProjectFileSchema,
  ReviewPipelineState,
  ReviewStreamEvent,
  FixerResult,
} from './src/types/review';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ReviewRequestSchema = z
  .object({
    code: z.string().max(60000).default(''),
    filename: z.string().min(1).max(180).default('snippet.ts'),
    inputType: z.enum(['source', 'diff', 'project']).default('source'),
    files: z.array(ProjectFileSchema).max(20).optional(),
    sourceUrl: z.string().max(400).optional(),
    enableJudge: z.boolean().default(true),
    confidenceThreshold: z.number().int().min(30).max(95).default(70),
  })
  .refine(
    (data) =>
      (data.inputType === 'project' && Array.isArray(data.files) && data.files.length > 0) ||
      data.code.trim().length >= 5,
    { message: 'Paste at least a few lines of code or upload a project folder.' }
  );

const FixRequestSchema = z.object({
  code: z.string().min(5).max(60000),
  filename: z.string().min(1).max(180).default('snippet.ts'),
  inputType: z.enum(['source', 'diff', 'project']).default('source'),
  findings: z
    .array(
      AggregatedFindingOutputSchema.extend({
        rank: z.number().int().min(1),
      })
    )
    .min(1),
});

const GitHubPrRequestSchema = z.object({
  url: z.string().min(10).max(400),
});

const ExportMetricSchema = z.object({
  agent: z.enum([
    'orchestrator',
    'security',
    'performance',
    'readability',
    'judge',
    'aggregator',
    'fixer',
  ]),
  label: z.string().max(120),
  stage: z.enum([
    'orchestration',
    'parallel_specialist',
    'verification',
    'aggregation',
    'remediation',
  ]),
  status: z.enum(['queued', 'running', 'completed', 'skipped', 'error']),
  model: z.string().max(120).default(''),
  durationMs: z.number().min(0).default(0),
  promptTokens: z.number().min(0).default(0),
  outputTokens: z.number().min(0).default(0),
  totalTokens: z.number().min(0).default(0),
  findingsCount: z.number().min(0).default(0),
  schemaValidated: z.boolean().default(true),
  summary: z.string().max(500).optional(),
  latencyOptimization: z.string().max(500).optional(),
});

const ExportReportRequestSchema = z.object({
  format: ExportFormatSchema,
  layout: ExportLayoutOptionsSchema.optional().default(DEFAULT_EXPORT_LAYOUT),
  state: z.object({
    runId: z.string().min(1).max(80),
    startedAt: z.string().max(80),
    completedAt: z.string().max(80).optional(),
    totalDurationMs: z.number().min(0).optional(),
    input: z.object({
      filename: z.string().min(1).max(200),
      inputType: z.enum(['source', 'diff', 'project']),
      files: z
        .array(z.object({ path: z.string().max(260) }))
        .max(50)
        .optional(),
    }),
    orchestratorPlan: z
      .object({
        detected_language: z.string().max(120),
        summary: z.string().max(1000).optional(),
      })
      .nullable()
      .optional(),
    judgeResult: z
      .object({
        rejected: z.array(z.unknown()).max(100).default([]),
        threshold: z.number().optional(),
      })
      .nullable()
      .optional(),
    aggregatedResult: z
      .object({
        findings: z
          .array(
            AggregatedFindingOutputSchema.extend({
              rank: z.number().int().min(1),
            })
          )
          .max(120),
        duplicatesRemoved: z.number().int().min(0).default(0),
        executiveSummary: z.string().max(4000).default(''),
      })
      .nullable()
      .optional(),
    metrics: z.array(ExportMetricSchema).max(20).default([]),
  }),
  fixerResult: z
    .object({
      fixedCode: z.string().max(120000),
      changesSummary: z.array(z.string().max(500)).max(50),
      appliedFindingIds: z.array(z.string().max(80)).max(120),
      metric: ExportMetricSchema,
    })
    .nullable()
    .optional(),
});

function formatUpstreamError(err: unknown): string {
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
    return 'Gemini API key error. Please check your key in Settings > Secrets.';
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    return 'Gemini API quota temporarily reached. Please wait a moment and retry.';
  }
  if (message.includes('503') || message.includes('UNAVAILABLE') || message.includes('high demand')) {
    return 'The AI service is experiencing a brief traffic spike. Please click Run Review to retry.';
  }
  return message;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Container healthcheck & persistent volume status
  app.get('/api/health', async (_req, res) => {
    const storage = await getVolumeStorageStats();
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      volume: {
        dataDir: storage.dataDir,
        savedRuns: storage.savedRuns,
        savedReports: storage.savedReports,
      },
    });
  });

  app.get('/api/storage/status', async (_req, res) => {
    const storage = await getVolumeStorageStats();
    res.json(storage);
  });

  // Streaming SSE endpoint for live multi-agent pipeline execution
  app.post('/api/review', async (req, res) => {
    const parsed = ReviewRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid review request payload.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.write(': stream-open\n\n');

    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    const emit = (event: ReviewStreamEvent) => {
      if (clientDisconnected || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      const finalState = await runMultiAgentReviewPipeline(parsed.data, emit);
      await saveReviewToVolume(finalState);
    } catch (err) {
      emit({ type: 'error', message: formatUpstreamError(err) });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // On-demand Fixer Agent endpoint
  app.post('/api/fix', async (req, res) => {
    const parsed = FixRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid fixer request payload.',
      });
      return;
    }

    try {
      const result = await runFixerAgent(parsed.data);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: formatUpstreamError(err) });
    }
  });

  // Public GitHub PR diff loader endpoint
  app.post('/api/github-pr', async (req, res) => {
    const parsed = GitHubPrRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid GitHub PR URL.' });
      return;
    }

    try {
      const payload = await fetchPublicGitHubPr(parsed.data.url);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load GitHub pull request.';
      res.status(400).json({ error: msg });
    }
  });

  // Backend formatted report export (PDF, DOCX, Markdown, PPTX)
  app.post('/api/export', async (req, res) => {
    const parsed = ExportReportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid report export payload.',
      });
      return;
    }

    try {
      const { format, layout, state, fixerResult } = parsed.data;
      const result = await generateFormattedReport(
        format,
        state as unknown as ReviewPipelineState,
        (fixerResult ?? null) as unknown as FixerResult | null,
        layout
      );

      // Persist generated report into mounted volume directory
      await saveReportToVolume(result.filename, result.buffer);

      // Strictly safe filename in Content-Disposition header
      const safeHeaderName = result.filename.replace(/[^A-Za-z0-9._-]+/g, '-');
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(result.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate report document.';
      res.status(500).json({ error: msg });
    }
  });

  // --- GitHub PAT Authentication & Repository Push ---
  const GitHubLoginSchema = z.object({
    token: z.string().min(10).max(300),
  });
  const GitHubCreateRepoSchema = z.object({
    name: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9._-]+$/, 'Repository name may only contain letters, numbers, ., _, and -.'),
    isPrivate: z.boolean().default(true),
    description: z.string().max(300).default('CodePanel Multi-Agent Code Reviewer'),
  });
  const GitHubPushSchema = z.object({
    owner: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9-]+$/),
    repo: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9._-]+$/),
    branch: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9._/-]+$/)
      .default('main'),
    commitMessage: z.string().min(1).max(300).default('Push CodePanel app & Docker setup'),
    mode: z.enum(['full_app', 'review_bundle']).default('full_app'),
    extraFiles: z
      .array(
        z.object({
          path: z.string().min(1).max(260),
          content: z.string().max(150000),
        })
      )
      .max(25)
      .optional(),
  });

  app.get('/api/integrations/github/status', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveGitHubAuth(session);
    res.json({
      authenticated: Boolean(auth),
      profile: auth?.profile ?? null,
    });
  });

  app.post('/api/integrations/github/login', async (req, res) => {
    const parsed = GitHubLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid GitHub Personal Access Token.' });
      return;
    }
    try {
      const profile = await verifyGitHubPat(parsed.data.token.trim(), 'session');
      const { sessionId, session } = getOrCreateSession(
        extractBearerToken(req.headers.authorization)
      );
      session.github = { token: parsed.data.token.trim(), profile };
      res.json({ sessionToken: sessionId, profile });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'GitHub login failed.',
      });
    }
  });

  app.post('/api/integrations/github/logout', (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    if (session) delete session.github;
    res.json({ ok: true });
  });

  app.get('/api/integrations/github/repos', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveGitHubAuth(session);
    if (!auth) {
      res.status(401).json({ error: 'Sign in with a GitHub PAT first.' });
      return;
    }
    try {
      const repos = await listGitHubRepos(auth.token);
      res.json({ repos });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list GitHub repositories.',
      });
    }
  });

  app.post('/api/integrations/github/repos', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveGitHubAuth(session);
    if (!auth) {
      res.status(401).json({ error: 'Sign in with a GitHub PAT first.' });
      return;
    }
    const parsed = GitHubCreateRepoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid repository name.',
      });
      return;
    }
    try {
      const repo = await createGitHubRepo(
        auth.token,
        parsed.data.name,
        parsed.data.isPrivate,
        parsed.data.description
      );
      res.json({ repo });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create repository.',
      });
    }
  });

  app.post('/api/integrations/github/push', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveGitHubAuth(session);
    if (!auth) {
      res.status(401).json({ error: 'Sign in with a GitHub PAT first.' });
      return;
    }
    const parsed = GitHubPushSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid push parameters.',
      });
      return;
    }
    try {
      const allowWorkflows =
        auth.profile.scopes.length === 0 || auth.profile.scopes.includes('workflow');
      const result = await pushFilesToGitHub(auth.token, {
        ...parsed.data,
        allowWorkflows,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'GitHub push failed.',
      });
    }
  });

  // --- Docker Hub Authentication, Repo Setup & Local Daemon Build/Push ---
  const DockerHubLoginSchema = z.object({
    username: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9_-]+$/i, 'Invalid Docker Hub username.'),
    token: z.string().min(6).max(300),
  });
  const DockerHubCreateRepoSchema = z.object({
    name: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9._-]+$/, 'Docker repository name must be lowercase letters, numbers, ., _, or -.'),
    isPrivate: z.boolean().default(false),
  });
  const DockerBuildPushSchema = z.object({
    repoName: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9._-]+$/),
    tag: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[A-Za-z0-9._-]+$/)
      .default('latest'),
  });

  app.get('/api/integrations/dockerhub/status', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const [auth, daemon, storage] = await Promise.all([
      resolveDockerHubAuth(session),
      checkDockerDaemonAvailability(),
      getVolumeStorageStats(),
    ]);
    res.json({
      authenticated: Boolean(auth),
      profile: auth?.profile ?? null,
      daemon,
      storage,
    });
  });

  app.post('/api/integrations/dockerhub/login', async (req, res) => {
    const parsed = DockerHubLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Enter your Docker Hub username and token.',
      });
      return;
    }
    try {
      const verified = await verifyDockerHubLogin(
        parsed.data.username,
        parsed.data.token,
        'session'
      );
      const { sessionId, session } = getOrCreateSession(
        extractBearerToken(req.headers.authorization)
      );
      session.dockerhub = {
        username: verified.profile.username,
        secret: parsed.data.token,
        jwt: verified.jwt,
        profile: verified.profile,
      };
      res.json({ sessionToken: sessionId, profile: verified.profile });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Docker Hub authentication failed.',
      });
    }
  });

  app.post('/api/integrations/dockerhub/logout', (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    if (session) delete session.dockerhub;
    res.json({ ok: true });
  });

  app.get('/api/integrations/dockerhub/repos', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveDockerHubAuth(session);
    if (!auth) {
      res.status(401).json({ error: 'Sign in with your Docker Hub credentials first.' });
      return;
    }
    try {
      const repos = await listDockerHubRepos(auth.username, auth.jwt);
      res.json({ repos });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list Docker Hub repositories.',
      });
    }
  });

  app.post('/api/integrations/dockerhub/repos', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveDockerHubAuth(session);
    if (!auth) {
      res.status(401).json({ error: 'Sign in with your Docker Hub credentials first.' });
      return;
    }
    const parsed = DockerHubCreateRepoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid Docker repository name.',
      });
      return;
    }
    try {
      const repo = await createDockerHubRepo(
        auth.username,
        auth.jwt,
        parsed.data.name,
        parsed.data.isPrivate
      );
      res.json({ repo });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create Docker Hub repository.',
      });
    }
  });

  app.post('/api/integrations/dockerhub/build-push', async (req, res) => {
    const session = getSession(extractBearerToken(req.headers.authorization));
    const auth = await resolveDockerHubAuth(session);
    if (!auth) {
      res.status(401).json({ error: 'Sign in with your Docker Hub credentials first.' });
      return;
    }
    const parsed = DockerBuildPushSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Docker image name or tag.' });
      return;
    }
    try {
      const result = await buildAndPushDockerImageLocally({
        username: auth.username,
        secret: auth.secret,
        repoName: parsed.data.repoName,
        tag: parsed.data.tag,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Docker build/push failed.',
      });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CodePanel server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
