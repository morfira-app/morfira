import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';

interface AiSuggestion {
  nodeId?: string;
  fromType: string;
  toType: string;
  /** English, for the build agent; the person reads `reasonKey` (AP9). */
  reason: string;
  reasonKey?: string;
}

/**
 * P2.4 — proactive “KI-Vorschläge” (AI suggestions) panel in the action builder: makes the replacement advisor
 * (`GET /api/admin/actions/:id/ai-suggestions`, purely heuristic, no LLM call), previously reachable only through
 * the builder agent, visible directly in the editor — which manual steps an existing
 * `ai_*` step could replace and why. Read-only hint; the human makes the replacement via the
 * step type picker. Refers to the most recently **saved** state of the action.
 */
export default function AiSuggestionsPanel({ actionId }: { actionId: number }) {
  const { t } = useTranslation();
  const { data: suggestions = [] } = useQuery({
    queryKey: ['action-ai-suggestions', actionId],
    queryFn: () =>
      api.get<{ data: AiSuggestion[] }>(`/api/admin/actions/${actionId}/ai-suggestions`),
    select: (r) => r.data,
  });

  if (suggestions.length === 0) return null;

  return (
    <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs dark:border-amber-900/60 dark:bg-amber-950/40">
      <h4 className="mb-1 font-medium text-amber-800 dark:text-amber-300">
        {t('actions.aiSuggestions.title', { count: suggestions.length })}
      </h4>
      <ul className="space-y-1.5">
        {suggestions.map((s, i) => (
          <li key={s.nodeId ?? `${s.fromType}-${i}`}>
            <span className="font-mono text-amber-900 dark:text-amber-200">{s.fromType}</span>
            <span className="mx-1 text-amber-600 dark:text-amber-400">→</span>
            <span className="font-mono text-amber-900 dark:text-amber-200">{s.toType}</span>
            <p className="text-amber-700 dark:text-amber-400">
              {s.reasonKey ? t(s.reasonKey) : s.reason}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
