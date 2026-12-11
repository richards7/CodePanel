import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { ReviewPipelineState, StateTransition } from '../types/review';

interface StateInspectorViewProps {
  pipelineState: ReviewPipelineState | null;
  liveTransitions: StateTransition[];
  onBackToWorkbench: () => void;
}

export function StateInspectorView({
  pipelineState,
  liveTransitions,
  onBackToWorkbench,
}: StateInspectorViewProps) {
  const [expandedStep, setExpandedStep] = useState<number | null>(1);
  const [copiedFull, setCopiedFull] = useState(false);

  const transitions = pipelineState ? pipelineState.stateTransitions : liveTransitions;

  if (transitions.length === 0) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-12 text-center">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          Explicit State Graph Inspector
        </h2>
        <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-md mx-auto">
          Every stage passes an explicit, typed <code className="font-mono text-xs">ReviewPipelineState</code>{' '}
          object forward. Run a review to inspect the exact JSON snapshot passed between
          Orchestrator, Parallel Specialists, Judge, and Aggregator.
        </p>
        <button
          type="button"
          onClick={onBackToWorkbench}
          className="mt-5 px-4 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-bg)] rounded-md hover:opacity-90 transition-opacity"
        >
          Return to Workbench
        </button>
      </div>
    );
  }

  const handleCopyFullState = async () => {
    const payload = pipelineState ?? { stateTransitions: transitions };
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    setCopiedFull(true);
    setTimeout(() => setCopiedFull(false), 1800);
  };

  return (
    <div className="space-y-4 pb-8">
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Explicit Inter-Agent State Transitions
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Each node receives the explicit typed pipeline state, validates its JSON output
            with Zod, and emits an immutable transition snapshot.
          </p>
        </div>

        <button
          type="button"
          onClick={handleCopyFullState}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-md hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          {copiedFull ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" aria-hidden="true" />
              Copied State JSON
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              Copy Full State JSON
            </>
          )}
        </button>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg divide-y divide-[var(--border-subtle)] overflow-hidden">
        {transitions.map((t) => {
          const isOpen = expandedStep === t.step;
          return (
            <div key={t.step}>
              <button
                type="button"
                onClick={() => setExpandedStep(isOpen ? null : t.step)}
                className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                  )}
                  <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                    0{t.step}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {t.stage}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">{t.summary}</div>
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap shrink-0">
                  {new Date(t.timestamp).toLocaleTimeString()}
                </span>
              </button>

              {isOpen && (
                <div className="px-5 pb-4 pt-2 bg-[var(--bg-subtle)]/60 border-t border-[var(--border-subtle)]">
                  <pre className="p-4 text-xs font-mono leading-relaxed text-[#D4D4D4] bg-[#161B22] border border-[#30363D] rounded-md overflow-x-auto max-h-[420px]">
                    {JSON.stringify(t.snapshot, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
