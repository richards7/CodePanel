# CodePanel — All-in-One Multi-Agent Code Reviewer

> **Docker Hub Image:** [`richards7/codepanel:latest`](https://hub.docker.com/r/richards7/codepanel) · **Quick Pull:** `docker pull richards7/codepanel:latest`

CodePanel is a full-stack, polyglot multi-agent code & API review platform powered by **React**, **Express**, **TypeScript**, and the **Gemini API**. Paste source code in any language, unified `git diff` patches, public GitHub Pull Request URLs, or upload an entire project folder to edit files in-place and run a live parallel review pipeline with visual analytics, multi-format aligned report exports, and one-click GitHub & Docker publishing.

---

## Architecture

CodePanel orchestrates a typed, deterministic state-machine pipeline (`ReviewPipelineState`) on the backend and streams real-time agent telemetry to the frontend over Server-Sent Events (SSE):

```text
User Input (Source Code / Git Diff / GitHub PR / Multi-File Project Folder)
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│ Stage 1: Polyglot Deterministic Orchestrator (~3 ms)        │
│ Detects languages, files, and static risk focus areas       │
└──────────────────────────────┬──────────────────────────────┘
                               │ Promise.all (Parallel Fan-Out)
          ┌────────────────────┼────────────────────┐
          ▼                    ▼                    ▼
┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│ Security Agent   │ │Performance Agent │ │Readability Agent │
│ Injection, Auth, │ │Complexity, N+1,  │ │Error handling,   │
│ Secrets, XSS     │ │Leaks, BlockingIO │ │Types, Clarity    │
└────────┬─────────┘ └────────┬─────────┘ └────────┬─────────┘
         └────────────────────┼────────────────────┘
                              │ Promise.all (Concurrent Verification & Merge)
                   ┌──────────┴──────────┐
                   ▼                     ▼
        ┌──────────────────┐  ┌─────────────────────┐
        │ Judge Agent      │  │ Aggregator Agent    │
        │ Confidence gate  │  │ Deduplicates &      │
        │ & false-positive │  │ ranks by severity   │
        │ filtering        │  │ (Critical → Low)    │
        └────────┬─────────┘  └──────────┬──────────┘
                 └───────────┬───────────┘
                             ▼
      ┌─────────────────────────────────────────────┐
      │ Interactive Workbench, Charts & Exports     │
      │ • VS Code syntax + domain inline highlights │
      │ • On-demand Fixer Agent (Diff & Fixed Code) │
      │ • Pie & Bar Charts + Per-Agent Dashboards   │
      │ • Aligned PDF, DOCX, PPTX & Markdown Export │
      │ • Persistent Volume Storage (/app/data)     │
      └─────────────────────────────────────────────┘
```

### Latency Optimizations
1. **Zero-Wait Polyglot Orchestrator:** Multi-language detection and static focus routing execute locally in ~3 ms, eliminating an entire serial LLM round-trip.
2. **Dual Parallel Stages:** All three specialist agents run concurrently via `Promise.all`, and the Judge + Aggregator agents also execute concurrently.
3. **Compact Validated Schemas:** Strict Zod runtime validation with ID-referenced Judge/Aggregator payloads minimizes output tokens and keeps full 6-agent runs around 3–5 seconds.

---

## Key Features

- **All-in-One Polyglot Input Modes:** Supports TypeScript, JavaScript, Python, Java, Go, Rust, C#, C++, PHP, Ruby, SQL, YAML, Dockerfiles, unified Git Diffs, public GitHub PR URLs, and full **Project Folder** uploads with in-place multi-file editing.
- **VS Code Syntax Highlighting & Domain Condition Callouts:** Color-coded code tokens plus distinct inline highlights for **Security** (rose), **Performance** (amber), and **Readability** (sky) findings, each paired with a concrete **Benefit Tip**.
- **Automated Fixer Agent:** On-demand remediation generating complete fixed code alongside a line-by-line visual diff.
- **Interactive Analytics & Multi-Format Export Engine:**
  - Interactive **Pie/Donut** and **Bar Charts** (severity distribution, specialist breakdown, latency & tokens).
  - Dedicated backend document formatters with format-specific alignment rules:
    - **PDF (`.pdf`)** — Vector layout with pre-measured finding cards (zero mid-card splits, zero blank pages), embedded vector charts, and running headers/footers.
    - **Word (`.docx`)** — Native OOXML tables with `cantSplit` / `keepNext` pagination protection and styled code callouts.
    - **PowerPoint (`.pptx`)** — 16:9 / 4:3 executive decks with native editable Donut & Bar charts and 2-column code comparison slides.
    - **Markdown (`.md`)** — Aligned GFM tables, optional Table of Contents, and language-tagged code blocks.
- **Light / Dark / Night Theme Modes:** Full CSS-variable theming across every workbench, chart, and inspector panel.
- **GitHub PAT & Docker Hub Publishing:** Built-in **GitHub & Docker** tab for session-scoped PAT login, repository creation, atomic multi-file GitHub commits, Docker Hub authentication, and volume storage monitoring.

---

## Project Structure

```text
Dockerfile                              Multi-stage Node 22 Alpine container (non-root, healthcheck)
docker-compose.yml                      Bridge network (codepanel-network) + named persistent volumes
scripts/docker-build-push.sh            Secure Docker Hub login (--password-stdin), build & push script
docs/docker-publish.workflow.yml        GitHub Actions CI template for automated Docker Hub publishing
server.ts                               Express API (/api/review SSE, /api/fix, /api/export, /api/integrations/*)
server/agents.ts                        Multi-agent pipeline & Gemini structured JSON execution
server/exportReport.ts                  Native PDF, DOCX, PPTX, and Markdown report layout engine
server/github.ts                        Allowlisted public GitHub PR metadata & diff loader
server/integrations.ts                  Server-side GitHub PAT push & Docker Hub registry authentication
server/storage.ts                       Path-confined persistent storage for review history & reports
src/
  App.tsx                               Main layout, theme switcher (Light/Dark/Night) & navigation
  types/review.ts                       Shared TypeScript interfaces & Zod schemas
  utils/
    syntaxHighlight.ts                  VS Code Dark+ tokenizer & domain-colored inline highlights
    reportExport.ts                     Client wrapper for /api/export multi-format downloads
    diff.ts                             Line-by-line LCS diff generator for Fixer output
  components/
    CodeWorkbench.tsx                   Source, Diff, GitHub PR & Project Folder editor/viewer
    FindingsPanel.tsx                   Live SSE progress strip, ranked findings & Judge drawer
    ReviewCharts.tsx                    Interactive SVG Pie/Donut & Bar charts
    PipelineTelemetryView.tsx           Per-agent dashboards, latency savings & export header
    ExportReportControls.tsx            PDF/DOCX/PPTX/MD exporter with alignment configuration
    DeployPublishView.tsx               GitHub PAT push & Docker Hub authentication dashboard
    StateInspectorView.tsx              Explicit inter-agent state JSON inspector
    ArchitectureGuideView.tsx           Interactive architecture guide
```

---

## Running Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables** (copy `.env.example` to `.env`):
   - `GEMINI_API_KEY` — Required for AI review agents.
   - `DATA_DIR` — Optional local folder for saved runs & reports (defaults to `./data`).
   - `GITHUB_TOKEN`, `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` — Optional; you can also sign in interactively from the **GitHub & Docker** tab.
3. **Start the full-stack server on port 3000:**
   ```bash
   npm run dev
   ```
4. **Build for production:**
   ```bash
   npm run build
   ```

---

## Docker Image (Published on Docker Hub)

The pre-built production container image is publicly available on Docker Hub:

- **Docker Hub:** https://hub.docker.com/r/richards7/codepanel
- **Image Tag:** `richards7/codepanel:latest`

CodePanel ships with a production multi-stage `Dockerfile` and `docker-compose.yml` configured with:
- **Custom Bridge Network:** `codepanel-network`
- **Named Persistent Volumes:**
  - `codepanel_history` → `/app/data/history` (preserves completed review runs)
  - `codepanel_reports` → `/app/data/reports` (preserves exported PDF/DOCX/PPTX/MD reports)

### Pull & Run Directly from Docker Hub
```bash
docker pull richards7/codepanel:latest
docker network create codepanel-network

docker run -d \
  --name codepanel-app \
  --network codepanel-network \
  -p 3000:3000 \
  -e GEMINI_API_KEY="YOUR_GEMINI_API_KEY" \
  -v codepanel_history:/app/data/history \
  -v codepanel_reports:/app/data/reports \
  richards7/codepanel:latest
```

### Run with Docker Compose (Recommended)
```bash
GEMINI_API_KEY="YOUR_GEMINI_API_KEY" DOCKERHUB_USERNAME=richards7 docker compose up -d
```

### Rebuild & Push Updates to Docker Hub
```bash
docker build -t richards7/codepanel:latest .
docker push richards7/codepanel:latest
```

Verify container health and mounted volume status:
```bash
curl http://localhost:3000/api/health
```
