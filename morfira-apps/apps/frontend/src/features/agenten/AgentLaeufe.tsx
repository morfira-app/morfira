import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import AgentTestlauf from './AgentTestlauf.js';
import AiMarkdown from '../shared/AiMarkdown.js';
import { agentenApi, type AgentVoll, type Lauf } from './agenten-api.js';
import { useFormatLocale } from '../../lib/format-locale.js';

/** Runs that are not repeated on their own: sub-agent runs and continuations after an answer. */
const NICHT_WIEDERHOLBAR = new Set(['subagent', 'answer']);

/**
 * The latest runs of an agent, with the tool chain per run (Core ADR-084: run ID per call).
 *
 * A run can be **repeated** with a changed task (Core ADR-116, ADR 0596): the test run opens below
 * it with its task, and the repetition names it as predecessor. The server decides who may: who
 * may edit the agent, and who oversees that run (its responsible person, its starter, an admin).
 */
export default function AgentLaeufe({ name, agent }: { name: string; agent?: AgentVoll }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const [offen, setOffen] = useState<string | null>(null);
  const [wiederholen, setWiederholen] = useState<string | null>(null);
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['agenten', 'laeufe', name],
    queryFn: () => agentenApi.laeufe(name),
  });
  const { data: detail } = useQuery({
    queryKey: ['agenten', 'lauf', name, offen],
    queryFn: () => agentenApi.lauf(name, offen!),
    enabled: offen !== null,
  });
  const herkunft = (l: Lauf): string | null => {
    if (!l.previous_run_id) return null;
    const vorher = data?.find((x) => x.id === l.previous_run_id);
    const wann = vorher?.created_at ? new Date(vorher.created_at).toLocaleString(locale) : null;
    const key =
      l.trigger === 'answer' ? 'agenten.laeufe.fortsetzung' : 'agenten.laeufe.wiederholung';
    return wann ? t(`${key}Von`, { wann }) : t(key);
  };
  if (isLoading) return <p className="text-sm text-content-muted">{t('agenten.laedt')}</p>;
  if (error) return <p className="text-sm text-red-600">{apiErrorLine(error, t)}</p>;
  if (!data || data.length === 0)
    return <p className="text-sm text-content-muted">{t('agenten.laeufe.keine')}</p>;
  return (
    <ul className="space-y-2" data-testid="agent-laeufe">
      {data.map((l) => (
        <li key={l.id} className="rounded border border-edge p-2 text-sm">
          <button
            type="button"
            onClick={() => setOffen(offen === l.id ? null : l.id)}
            className="w-full text-left"
          >
            <span
              className={
                l.status === 'error'
                  ? 'text-red-600 dark:text-red-400'
                  : l.status === 'cancelled'
                    ? 'text-content-muted'
                    : 'text-content'
              }
            >
              {l.created_at ? new Date(l.created_at).toLocaleString(locale) : ''} · {l.trigger} ·{' '}
              {l.status}
            </span>
            {typeof l.rating === 'number' && (
              <span
                data-testid="lauf-bewertung"
                className="ml-2 text-xs"
                title={t(l.rating > 0 ? 'agenten.laeufe.gut' : 'agenten.laeufe.schlecht')}
              >
                {l.rating > 0 ? '👍' : '👎'}
              </span>
            )}
            {l.finish_reason === 'question' && (
              <span
                data-testid="lauf-rueckfrage"
                className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] text-sky-900 dark:bg-sky-900 dark:text-sky-100"
              >
                {t('agenten.laeufe.rueckfrage')}
              </span>
            )}
            {l.dry_run && (
              <span
                data-testid="lauf-probe"
                className="ml-2 rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-content"
              >
                {t('agenten.laeufe.probelauf')}
              </span>
            )}
            <span className="ml-2 text-xs text-content-muted">
              {l.tokens_in + l.tokens_out} Tokens · {(l.duration_ms / 1000).toFixed(1)} s
              {l.started_by ? ` · ${t('agenten.laeufe.von', { wer: l.started_by })}` : ''}
            </span>
            <p className="mt-1 line-clamp-2 text-content-muted">{l.question}</p>
            {herkunft(l) && (
              <p className="mt-1 text-xs text-content-muted" data-testid="lauf-herkunft">
                ↻ {herkunft(l)}
              </p>
            )}
          </button>
          {/* A sub-agent run belongs to its parent; a continuation after an answer carries a
              conversation that a repetition would not have (Core ADR-117). */}
          {agent && !NICHT_WIEDERHOLBAR.has(l.trigger) && wiederholen !== l.id && (
            <button
              type="button"
              data-testid="lauf-wiederholen"
              onClick={() => setWiederholen(l.id)}
              className="mt-1 text-xs text-accent hover:underline"
            >
              {t('agenten.laeufe.wiederholen')}
            </button>
          )}
          {agent && wiederholen === l.id && (
            <div className="mt-2 border-t border-edge pt-2" data-testid="lauf-wiederholung">
              <p className="mb-2 text-xs text-content-muted">
                {t('agenten.laeufe.wiederholenIntro')}
              </p>
              <AgentTestlauf
                agent={agent}
                vorgabe={l.question}
                wiederholt={l.id}
                onFertig={() =>
                  void qc.invalidateQueries({ queryKey: ['agenten', 'laeufe', name] })
                }
              />
            </div>
          )}
          {offen === l.id && detail && (
            <div className="mt-2 space-y-1 border-t border-edge pt-2 text-xs">
              <p>
                <strong>{t('agenten.laeufe.weg')}:</strong> {detail.agent_path.join(' → ')}
              </p>
              {(detail.tools ?? []).length > 0 ? (
                <ol className="list-decimal pl-5">
                  {(detail.tools ?? []).map((w, i) => (
                    <li key={i} className={w.status === 'error' ? 'text-red-600' : undefined}>
                      {w.tool_name} ·{' '}
                      {w.status === 'dry'
                        ? t('agenten.laeufe.nichtAusgefuehrt')
                        : `${w.status} · ${w.duration_ms} ms`}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-content-muted">{t('agenten.laeufe.keineWerkzeuge')}</p>
              )}
              {detail.error && <p className="text-red-600">{detail.error}</p>}
              {detail.answer && <AiMarkdown text={detail.answer} className="text-content" />}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
