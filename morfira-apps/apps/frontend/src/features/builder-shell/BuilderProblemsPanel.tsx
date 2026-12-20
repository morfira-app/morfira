import { useTranslation } from 'react-i18next';
import { X, CircleAlert, TriangleAlert, CircleCheck, Info, Sparkles } from 'lucide-react';

import { sortProblems, type BuilderProblem } from '@morfira/builder-shared';
import { useAiAssistantStore } from '../../stores/ai-assistant-store.js';

/**
 * “Probleme” (problems) panel (live linter, addendum to ADR 0041): right slide-in panel in the shared
 * `BuilderShellLayout` — lists the problems collected by the respective builder (pure
 * collectors in `builder-problems.ts`); a click jumps to the affected object (`onSelect`).
 */
interface Props {
  problems: BuilderProblem[];
  onSelect?: (problem: BuilderProblem) => void;
  onClose: () => void;
}

export default function BuilderProblemsPanel({ problems, onSelect, onClose }: Props) {
  const { t } = useTranslation();
  const sorted = sortProblems(problems);

  return (
    <aside
      data-testid="builder-problems"
      className="absolute inset-y-0 right-0 z-20 flex w-80 flex-col border-l border-edge bg-surface shadow-lg"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
        <h3 className="flex-1 text-sm font-semibold text-content">{t('problems.title')}</h3>
        <button
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded p-1 text-content-muted hover:bg-surface-muted"
        >
          <X size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 text-xs">
        {sorted.length === 0 && (
          <p className="flex items-center gap-2 p-2 text-content-faint">
            <CircleCheck size={14} className="text-green-600 dark:text-green-400" />
            {t('problems.empty')}
          </p>
        )}
        <ul>
          {sorted.map((problem) => {
            const clickable = onSelect !== undefined && problem.targetId !== undefined;
            const message = t(problem.messageKey, problem.messageParams ?? {});
            return (
              <li key={problem.id} className="group flex items-start gap-1">
                <button
                  onClick={clickable ? () => onSelect(problem) : undefined}
                  disabled={!clickable}
                  className={[
                    'flex min-w-0 flex-1 items-start gap-2 rounded px-1.5 py-1 text-left',
                    clickable ? 'hover:bg-surface-muted' : 'cursor-default',
                  ].join(' ')}
                >
                  {problem.severity === 'error' ? (
                    <CircleAlert size={13} className="mt-0.5 shrink-0 text-red-500" />
                  ) : problem.severity === 'info' ? (
                    // Hint (ADR 0486): not a problem, only a suggestion — muted, without warning color.
                    <Info
                      size={13}
                      aria-label={t('problems.hintLabel')}
                      className="mt-0.5 shrink-0 text-content-faint"
                    />
                  ) : (
                    <TriangleAlert
                      size={13}
                      className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                    />
                  )}
                  <span className="min-w-0 flex-1 text-content-muted">{message}</span>
                </button>
                {/* Analysis entry (ADR 0084): opens the assistant with the finding as a
                    prepared message — it is sent only on click. */}
                <button
                  data-testid="problem-analyze-ai"
                  onClick={() =>
                    useAiAssistantStore
                      .getState()
                      .openWithPrompt(t('ai.analyzeProblem', { message }))
                  }
                  title={t('ai.analyzeButton')}
                  aria-label={t('ai.analyzeButton')}
                  className="mt-0.5 shrink-0 rounded p-1 text-blue-600 opacity-0 hover:bg-surface-muted group-hover:opacity-100 focus:opacity-100 dark:text-blue-400"
                >
                  <Sparkles size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="shrink-0 border-t border-edge p-2 text-[11px] leading-snug text-content-faint">
        {t('problems.hint')}
      </p>
    </aside>
  );
}
