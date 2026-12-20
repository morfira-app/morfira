import { useContext, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { PageContext } from '../../page-context/PageContextProvider.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import type { ElementProps } from '../registry.js';
import {
  budgetProzent,
  kachelTon,
  sortiert,
  ueberfaellig,
  type AgentenZeile,
  type Ton,
} from './agent-overview.js';

interface AgentOverviewConfig {
  label?: string;
  /** `app` (default): the agents of this page's app · `all`: every agent the person sees. */
  scope?: 'app' | 'all';
  days?: number;
}

interface Stand {
  verfuegbar: boolean;
  agenten: AgentenZeile[];
}

const PUNKT: Record<Ton, string> = {
  neutral: 'bg-gray-400 dark:bg-gray-500',
  gut: 'bg-green-500',
  warnung: 'bg-amber-500',
  kritisch: 'bg-red-500',
};
const KANTE: Record<Ton, string> = {
  neutral: 'border-edge',
  gut: 'border-edge',
  warnung: 'border-amber-400 dark:border-amber-700',
  kritisch: 'border-red-400 dark:border-red-700',
};
const knopf =
  'rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted disabled:opacity-50';

/**
 * **Element `agent-overview`** (ADR 0594): one tile per agent the
 * person sees — state, last run and its outcome, the next run that starts by itself, what is
 * waiting (approvals, tasks), the daily budget. From here she pauses an agent, cancels a running
 * run, and jumps to where the rest is done: deciding happens in oversight, building in the
 * workspace. The element shows and stops; it does not decide and does not build.
 *
 * Which agents appear is decided by the server from the person's permissions; scope and period
 * come from the configuration. A click selects the agent as the element's value
 * (`${page.elements.<ref>.value.agent}`) — a list of runs beside it follows.
 */
export default function AgentOverviewElement({ element, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const ctx = useContext(PageContext);
  const config = (element.config ?? {}) as unknown as AgentOverviewConfig;
  const refName = element.ref_name ?? null;
  const [gewaehlt, setGewaehlt] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);

  const schluessel = ['agent-overview', appId, element.id];
  const { data, isLoading, isError } = useQuery({
    queryKey: schluessel,
    queryFn: () =>
      api.get<{ data: Stand }>(
        `/api/apps/${appId}/agenten/uebersicht?pageId=${pageId}&elementId=${element.id}`
      ),
    select: (r) => r.data,
    // While something runs the tiles follow closely; otherwise once a minute is enough.
    refetchInterval: (q) => (q.state.data?.data.agenten.some((a) => a.running) ? 5_000 : 60_000),
    retry: false,
  });

  // The selection is the element's value. Registered from the start with an empty agent, so that
  // a source reading the token gets "nothing selected" instead of an unresolved token.
  useEffect(() => {
    if (!ctx || !refName) return;
    ctx.register(refName, { value: { agent: gewaehlt }, _type: 'agent-overview' });
  }, [ctx, refName, gewaehlt]);
  useEffect(() => {
    if (!ctx || !refName) return;
    return () => ctx.unregister(refName);
  }, [ctx, refName]);

  const neu = () => void qc.invalidateQueries({ queryKey: schluessel });
  const melde = (err: unknown) => setFehler(apiErrorLine(err, t));

  const pausieren = useMutation({
    mutationFn: (a: AgentenZeile) =>
      api.post(`/api/agenten/${encodeURIComponent(a.agent)}/pausieren`, {
        pausiert: a.state !== 'paused',
      }),
    onMutate: () => setFehler(null),
    onSuccess: neu,
    onError: melde,
  });
  const abbrechen = useMutation({
    mutationFn: (runId: string) =>
      api.post(`/api/apps/aufsicht/agenten-laeufe/${encodeURIComponent(runId)}/abbrechen`, {}),
    onMutate: () => setFehler(null),
    onSuccess: neu,
    onError: melde,
  });

  const zeit = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })
      : t('agentOverview.nie');

  const frageAbbrechen = async (a: AgentenZeile) => {
    if (!a.cancel_run_id) return;
    const ja = await confirm({
      title: t('aufsicht.agenten.abbrechenTitel'),
      text: t('aufsicht.agenten.abbrechenText', { agent: a.agent }),
      confirmLabel: t('agentOverview.abbrechen'),
    });
    if (ja) abbrechen.mutate(a.cancel_run_id);
  };

  const agenten = sortiert(data?.agenten ?? []);

  return (
    <div className="flex h-full flex-col gap-3" data-testid="agent-overview">
      {config.label && <h3 className="text-sm font-semibold text-content">{config.label}</h3>}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
      {isLoading && <p className="text-sm text-content-muted">{t('agentOverview.laedt')}</p>}
      {isError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('agentOverview.fehler')}
        </p>
      )}
      {data && !data.verfuegbar && (
        <p className="text-sm text-content-muted">{t('agentOverview.ohneCore')}</p>
      )}
      {data?.verfuegbar && agenten.length === 0 && (
        <p className="text-sm text-content-muted">{t('agentOverview.leer')}</p>
      )}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {agenten.map((a) => {
          const ton = kachelTon(a);
          const budget = budgetProzent(a);
          const aktiv = gewaehlt === a.agent;
          return (
            <li
              key={a.agent}
              data-testid={`agent-kachel-${a.agent}`}
              data-ton={ton}
              className={`flex flex-col gap-2 rounded-lg border bg-surface p-3 text-sm ${KANTE[ton]} ${aktiv ? 'ring-2 ring-accent' : ''}`}
            >
              <button
                type="button"
                aria-pressed={aktiv}
                onClick={() => setGewaehlt(aktiv ? '' : a.agent)}
                className="flex items-center gap-2 text-left"
              >
                <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${PUNKT[ton]}`} />
                <span className="min-w-0 flex-1 truncate font-medium text-content">{a.agent}</span>
                <span className="shrink-0 text-xs text-content-muted">
                  {t(`agentOverview.zustand.${a.state}`)}
                </span>
              </button>
              {a.autonomy_level && (
                <p
                  className="text-xs text-content-muted"
                  data-testid="agent-stufe"
                  title={t(`agentOverview.stufe.${a.autonomy_level}.hilfe`, { defaultValue: '' })}
                >
                  {t(`agentOverview.stufe.${a.autonomy_level}.name`, {
                    defaultValue: a.autonomy_level,
                  })}
                </p>
              )}

              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-content-muted">{t('agentOverview.letzterLauf')}</dt>
                <dd className="text-content">
                  {zeit(a.last_run_at)}
                  {a.last_run_status && (
                    <span className="text-content-muted">
                      {' · '}
                      {t(`agentOverview.ausgang.${a.last_run_status}`, {
                        defaultValue: a.last_run_status,
                      })}
                    </span>
                  )}
                </dd>
                <dt className="text-content-muted">{t('agentOverview.naechsterLauf')}</dt>
                <dd className="text-content">
                  {a.next_run_at
                    ? ueberfaellig(a)
                      ? t('agentOverview.faellig')
                      : zeit(a.next_run_at)
                    : a.schedule_enabled
                      ? t('agentOverview.ruht')
                      : t('agentOverview.keinZeitplan')}
                </dd>
                <dt className="text-content-muted">{t('agentOverview.laeufe')}</dt>
                <dd className="text-content">
                  {a.runs}
                  {a.delegated_runs > 0 && (
                    <span className="text-content-muted">
                      {' · '}
                      {t('agentOverview.delegiert', { count: a.delegated_runs })}
                    </span>
                  )}
                  {a.intervention_rate !== null && a.runs > 0 && (
                    <span className="text-content-muted">
                      {' · '}
                      {t('agentOverview.eingriffe', {
                        prozent: Math.round(a.intervention_rate * 100),
                      })}
                    </span>
                  )}
                </dd>
                {a.tasks_open !== null && a.tasks_open > 0 && (
                  <>
                    <dt className="text-content-muted">{t('agentOverview.aufgaben')}</dt>
                    <dd className="truncate text-content" title={a.next_task ?? undefined}>
                      {a.tasks_open}
                      {a.next_task && (
                        <span className="text-content-muted">
                          {' · '}
                          {a.next_task}
                        </span>
                      )}
                    </dd>
                  </>
                )}
              </dl>

              {a.approvals_pending > 0 && (
                <button
                  type="button"
                  onClick={() => void navigate({ to: '/aufsicht' })}
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-left text-xs text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900"
                >
                  {t('agentOverview.wartet', { count: a.approvals_pending })}
                </button>
              )}
              {a.rule_suggestion_tool && (
                <button
                  type="button"
                  data-testid="agent-regel-vorschlag"
                  onClick={() =>
                    void navigate({
                      to: '/agenten',
                      search: {
                        agent: a.agent,
                        reiter: 'regeln',
                        werkzeug: a.rule_suggestion_tool,
                      } as never,
                    })
                  }
                  className="rounded border border-edge px-2 py-1 text-left text-xs text-content hover:bg-surface-muted"
                >
                  {t('agentOverview.regelVorschlag', {
                    werkzeug: a.rule_suggestion_label ?? a.rule_suggestion_tool,
                    count: a.rule_suggestion_approved ?? 0,
                  })}
                </button>
              )}
              {(a.rated_up ?? 0) + (a.rated_down ?? 0) > 0 && (
                <p className="text-xs text-content-muted" data-testid="agent-rueckmeldung">
                  {t('agentOverview.rueckmeldung', {
                    gut: a.rated_up ?? 0,
                    schlecht: a.rated_down ?? 0,
                  })}
                </p>
              )}
              {(a.questions_open ?? 0) > 0 && (
                <button
                  type="button"
                  data-testid="agent-overview-rueckfrage"
                  onClick={() => void navigate({ to: '/aufsicht' })}
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-left text-xs text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900"
                >
                  {t('agentOverview.fragt', { count: a.questions_open ?? 0 })}
                </button>
              )}

              {budget !== null && (
                <div>
                  <div className="flex justify-between text-[11px] text-content-muted">
                    <span>{t('agentOverview.budget')}</span>
                    <span>{budget} %</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={budget}
                    className="h-1.5 overflow-hidden rounded bg-surface-muted"
                  >
                    <div
                      className={`h-full ${budget >= 90 ? 'bg-red-500' : budget >= 70 ? 'bg-amber-500' : 'bg-green-500'}`}
                      style={{ width: `${budget}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                {a.running ? (
                  <span role="status" className="text-xs font-medium text-content">
                    {t('agentOverview.laeuft')}
                  </span>
                ) : null}
                {a.cancel_run_id && (
                  <button
                    type="button"
                    disabled={abbrechen.isPending}
                    onClick={() => void frageAbbrechen(a)}
                    className="rounded border border-red-300 px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950"
                  >
                    {t('agentOverview.abbrechen')}
                  </button>
                )}
                {a.state !== 'off' && (
                  <button
                    type="button"
                    disabled={pausieren.isPending}
                    onClick={() => pausieren.mutate(a)}
                    className={knopf}
                  >
                    {t(
                      a.state === 'paused' ? 'agentOverview.fortsetzen' : 'agentOverview.pausieren'
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void navigate({ to: '/agenten', search: { agent: a.agent } as never })
                  }
                  className={`${knopf} ml-auto`}
                >
                  {t('agentOverview.oeffnen')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
