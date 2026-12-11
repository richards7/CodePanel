interface ArchitectureGuideViewProps {
  onTryExample: () => void;
}

export function ArchitectureGuideView({ onTryExample }: ArchitectureGuideViewProps) {
  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-8">
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
              All-in-One Polyglot Multi-Agent Code Reviewer
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
              CodePanel reviews source code, unified git diffs, public GitHub pull requests,
              and uploaded multi-file project folders across any programming language or API
              style (TypeScript, Python, Java, Go, Rust, C#, SQL, REST, GraphQL, gRPC).
            </p>
          </div>
          <button
            type="button"
            onClick={onTryExample}
            className="px-4 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            Open Workbench
          </button>
        </div>

        <div className="mt-8 grid grid-cols-1 md:grid-cols-5 gap-4 pt-6 border-t border-[var(--border-subtle)]">
          <div>
            <div className="text-xs font-mono text-[var(--text-muted)]">01</div>
            <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              Polyglot Orchestrator
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              Detects languages, files, and API risk signals locally in under 5ms and
              dispatches targeted briefs.
            </p>
          </div>
          <div>
            <div className="text-xs font-mono text-[var(--text-muted)]">02</div>
            <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              3 Parallel Specialists
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              Security, Performance, and Readability run simultaneously via{' '}
              <code className="font-mono">Promise.all</code> with Zod-validated JSON.
            </p>
          </div>
          <div>
            <div className="text-xs font-mono text-[var(--text-muted)]">03</div>
            <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              Parallel Judge
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              Audits every candidate finding against the source lines and filters out
              low-confidence or false-positive alerts.
            </p>
          </div>
          <div>
            <div className="text-xs font-mono text-[var(--text-muted)]">04</div>
            <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              Aggregator
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              Merges duplicate findings across agents and ranks unique defects strictly from
              Critical to Low severity.
            </p>
          </div>
          <div>
            <div className="text-xs font-mono text-[var(--text-muted)]">05</div>
            <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
              Fixer &amp; Reports
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              Produces corrected code with diffs, interactive pie/bar charts, and
              downloadable Word (.doc) &amp; Markdown reports.
            </p>
          </div>
        </div>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          Quick Verification Checklist for Demos
        </h2>
        <div className="mt-4 divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-md text-xs">
          <div className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="font-semibold text-[var(--text-primary)]">1. Source / Multi-Language</div>
            <div className="md:col-span-3 text-[var(--text-secondary)] leading-relaxed">
              Paste code in TypeScript, Python, Java, or Go (or pick from the language menu),
              click <strong className="text-[var(--text-primary)]">Run Review</strong>, and
              verify VS Code syntax coloring plus multi-color inline highlights on the exact
              conditions to change.
            </div>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="font-semibold text-[var(--text-primary)]">2. Git Diff &amp; GitHub PR</div>
            <div className="md:col-span-3 text-[var(--text-secondary)] leading-relaxed">
              Switch to <strong className="text-[var(--text-primary)]">Git Diff</strong> or{' '}
              <strong className="text-[var(--text-primary)]">GitHub PR</strong>, load any
              public PR URL, and verify added/removed diff lines alongside ranked findings.
            </div>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="font-semibold text-[var(--text-primary)]">3. Project Folder Upload</div>
            <div className="md:col-span-3 text-[var(--text-secondary)] leading-relaxed">
              Switch to <strong className="text-[var(--text-primary)]">Project Folder</strong>,
              upload any local directory (or load the 3-file sample project), edit files directly
              in-place, run a cross-file review, and click any finding to jump to its exact file
              and line.
            </div>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="font-semibold text-[var(--text-primary)]">4. Charts, Fixer &amp; Export</div>
            <div className="md:col-span-3 text-[var(--text-secondary)] leading-relaxed">
              Open <strong className="text-[var(--text-primary)]">Charts &amp; Metrics</strong>{' '}
              to view interactive Pie &amp; Bar charts, per-agent benefit tips, and latency
              reduction stats — then click{' '}
              <strong className="text-[var(--text-primary)]">Download Report (.doc)</strong> to
              export the complete review document.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
