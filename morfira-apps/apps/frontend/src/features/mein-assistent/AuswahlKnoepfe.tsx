import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';

/**
 * **Answers to a follow-up question of the assistant** (ADR 0580): if a run has called
 * `apps_ask_choice`, the bar fetches the answers for its identifier and shows them as buttons. A
 * click sends the answer as the next question — literally, as typed.
 */
export default function AuswahlKnoepfe({
  runId,
  onWahl,
}: {
  runId: string;
  onWahl: (antwort: string) => void;
}) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['mein-assistent', 'auswahl', runId],
    queryFn: async () =>
      (
        await api.get<{ data: { frage: string; antworten: string[] } | null }>(
          `/api/assistent/auswahl/${encodeURIComponent(runId)}`
        )
      ).data,
    staleTime: Infinity,
    retry: false,
  });
  if (!data || data.antworten.length === 0) return null;
  return (
    <div
      className="mt-2 flex flex-wrap gap-2"
      role="group"
      aria-label={t('meinAssistent.auswahlHinweis')}
      data-testid="mein-assistent-auswahl"
    >
      {data.antworten.map((a) => (
        <button
          key={a}
          type="button"
          className="rounded-full border border-accent px-3 py-1 text-xs text-content hover:bg-surface-muted"
          onClick={() => onWahl(a)}
        >
          {a}
        </button>
      ))}
    </div>
  );
}
