import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import {
  ABFRAGE_STOERUNG_AB_FEHLERN,
  abfrageIstStoerung as istStoerung,
} from '@morfira/builder-shared';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { inputCls } from '../workflow-step-fields/shared.js';
import { abfrageFehlertext, pauseVerlangt } from './stand-rueckfrage.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

export { abfrageFehlertext };

/** What `GET /api/admin/workflows/:id/abfrage` returns (ADR 0445). */
export interface AbfrageZustandDaten {
  stand: {
    einrichtung: 'ab_jetzt' | 'alles' | null;
    marke: string | null;
    folge: string | null;
    folgeArt: 'delta' | 'seite' | null;
    /** Examples only — the count is in `gesehenAnzahl` (K6). */
    gesehen: unknown[];
    gesehenAnzahl?: number;
    letzterAbruf: string | null;
    naechsterAbruf: string | null;
    letzterErfolg: string | null;
    fehlerArt: string | null;
    fehler: string | null;
    fehlerGegenstelle: string | null;
    fehlerInFolge: number;
    pauseBis?: string | null;
    hinweis?: string | null;
    zugestellt: number;
    abrufe: number;
    sperre: string | null;
    gesperrtBis: string | null;
    sperreVerwaist?: boolean;
  } | null;
  abrufe: Array<{
    id: number;
    begonnen: string;
    dauerMs: number;
    seiten: number;
    elemente: number;
    neu: number;
    laeufe: number;
    ergebnis: string;
    fehlerArt: string | null;
    ausloeser: 'takt' | 'hand';
  }>;
  angelegt: number;
  angelegtVerfaelltAm?: string | null;
  /** Runs aborted twice by a restart whose element is still waiting (N5). */
  abgebrochen?: Array<{ runId: number; versuch: number; beendet: string | null }>;
}

/**
 * The state of a poll on a schedule (ADR 0445): last and next poll, requested pause, the state
 * readable, anomalies, last error (with the remote system's text — the page is administration,
 * so admin), number of delivered elements, created runs including expiry, the most recent polls.
 * Plus “Jetzt abrufen” (poll now), “Stand zurücksetzen” (reset state) and “Angelegte Läufe verwerfen” (discard created runs) with a confirmation.
 */
export default function AbfrageZustand({
  workflowId,
  isActive,
  maxItems,
}: {
  workflowId: number;
  isActive: boolean;
  maxItems: string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const modusId = useId();
  const [modus, setModus] = useState<'from_now' | 'all'>('from_now');
  const [meldung, setMeldung] = useState('');
  const key = ['admin-workflow-abfrage', workflowId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () =>
      api.get<{ data: AbfrageZustandDaten }>(`/api/admin/workflows/${workflowId}/abfrage`),
    select: (r) => r.data,
    refetchInterval: 15_000,
  });
  const zeit = (v: string | null | undefined) =>
    v ? new Date(v).toLocaleString(locale) : t('workflows.poll.status.never');

  const fehlertext = (e: unknown) => abfrageFehlertext(e, t, (v) => zeit(v));
  const jetzt = useMutation({
    mutationFn: (trotzPause: boolean) =>
      api.post<{ data: { ergebnis: string; neu: number } }>(
        `/api/admin/workflows/${workflowId}/abfrage/jetzt`,
        trotzPause ? { trotzPause: true } : {}
      ),
    onSuccess: (r) => {
      setMeldung(
        t('workflows.poll.status.pollNowDone', {
          ergebnis: t(`workflows.poll.result.${r.data.ergebnis}`),
          neu: r.data.neu,
        })
      );
      void qc.invalidateQueries({ queryKey: key });
    },
    // The pause only began after the state was last loaded: confirmation as with the button (K-a).
    onError: (e) => {
      const bis = pauseVerlangt(e);
      if (bis) {
        void pauseFragen(bis);
        return;
      }
      setMeldung(fehlertext(e));
    },
  });
  /** “Jetzt abrufen” (poll now) despite the remote system's pause only after an explicit confirmation (K-a). */
  const pauseFragen = async (bis: string) => {
    const ok = await confirm({
      title: t('workflows.poll.status.pauseConfirmTitle'),
      text: t('workflows.poll.status.pauseConfirmText', { zeit: zeit(bis) }),
      confirmLabel: t('workflows.poll.status.pauseConfirmLabel'),
    });
    if (ok) {
      setMeldung('');
      jetzt.mutate(true);
    }
  };
  const zuruecksetzen = useMutation({
    mutationFn: (firstRun: 'from_now' | 'all') =>
      api.post(`/api/admin/workflows/${workflowId}/abfrage/zuruecksetzen`, { firstRun }),
    onSuccess: () => {
      setMeldung(t('workflows.poll.status.resetDone'));
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setMeldung(fehlertext(e)),
  });
  const verwerfen = useMutation({
    mutationFn: () =>
      api.post<{ data: { verworfen: number } }>(
        `/api/admin/workflows/${workflowId}/abfrage/verwerfen`,
        {}
      ),
    onSuccess: (r) => {
      setMeldung(t('workflows.poll.status.discardDone', { count: r.data.verworfen }));
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setMeldung(fehlertext(e)),
  });
  // Runs aborted twice (N5): deliver the element again or discard it.
  const abgebrochenEntscheiden = useMutation({
    mutationFn: ({ runId, wie }: { runId: number; wie: 'erneut' | 'verwerfen' }) =>
      api.post<{ data: { runId?: number; verworfen?: number } }>(
        `/api/admin/workflows/${workflowId}/abfrage/laeufe/${runId}/${wie}`,
        {}
      ),
    onSuccess: (r, v) => {
      setMeldung(
        v.wie === 'erneut'
          ? t('workflows.poll.status.redeliverDone', { id: r.data.runId ?? '?' })
          : t('workflows.poll.status.dropDone')
      );
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setMeldung(fehlertext(e)),
  });
  const entscheiden = async (runId: number, wie: 'erneut' | 'verwerfen') => {
    const ok = await confirm({
      title: t(
        wie === 'erneut'
          ? 'workflows.poll.status.redeliverTitle'
          : 'workflows.poll.status.dropTitle'
      ),
      text: t(
        wie === 'erneut' ? 'workflows.poll.status.redeliverText' : 'workflows.poll.status.dropText',
        { id: runId }
      ),
      confirmLabel: t(
        wie === 'erneut' ? 'workflows.poll.status.redeliver' : 'workflows.poll.status.drop'
      ),
      ...(wie === 'erneut' ? { tone: 'neutral' as const } : {}),
    });
    if (ok) {
      setMeldung('');
      abgebrochenEntscheiden.mutate({ runId, wie });
    }
  };
  /** “Stand zurücksetzen” (reset state) — with confirmation; a pause by the remote system stays (K-a). */
  const zuruecksetzenFragen = async (pauseBis: string | null) => {
    const text = t(
      modus === 'all'
        ? 'workflows.poll.status.resetTextAll'
        : 'workflows.poll.status.resetTextFromNow',
      { max: maxItems || '?', count: Number(maxItems) || 0 }
    );
    const ok = await confirm({
      title: t('workflows.poll.status.resetTitle'),
      text: pauseBis
        ? `${text} ${t('workflows.poll.status.resetPauseStays', { zeit: zeit(pauseBis) })}`
        : text,
      confirmLabel: t('workflows.poll.status.reset'),
    });
    if (ok) {
      setMeldung('');
      zuruecksetzen.mutate(modus);
    }
  };

  const s = data?.stand ?? null;
  const gesperrt = s?.sperre && s.gesperrtBis && new Date(s.gesperrtBis).getTime() > Date.now();
  const zukunft = /^zukunft:(\d+)$/.exec(s?.hinweis ?? '')?.[1];
  const pause = s?.pauseBis && new Date(s.pauseBis).getTime() > Date.now() ? s.pauseBis : null;
  const gemerkt = s?.gesehenAnzahl ?? s?.gesehen.length ?? 0;
  // A saved follow-up URL with which polling repeatedly fails (K-c): it may be outdated
  // — the state offers resetting instead of the admin having to look for it.
  const folgeHaengt = !!s?.folge && !!s.fehlerArt && s.fehlerInFolge >= ABFRAGE_STOERUNG_AB_FEHLERN;
  const abgebrochen = data?.abgebrochen ?? [];

  return (
    <div className="rounded-lg border border-edge bg-surface p-3 text-xs flex flex-col gap-2 break-words">
      <h4 className="text-sm font-medium text-content-strong">
        {t('workflows.poll.status.title')}
      </h4>
      {!isActive ? (
        <p className="text-amber-700 dark:text-amber-400">{t('workflows.poll.status.inactive')}</p>
      ) : null}
      {s && istStoerung(s.fehlerArt, s.fehlerInFolge) ? (
        <p className="text-red-600 dark:text-red-400">{t('workflows.poll.status.disturbance')}</p>
      ) : null}
      <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-2 gap-y-0.5 text-content-muted">
        <dt>{t('workflows.poll.status.lastPoll')}</dt>
        <dd>{zeit(s?.letzterAbruf)}</dd>
        <dt>{t('workflows.poll.status.nextPoll')}</dt>
        <dd>
          {isActive
            ? s?.naechsterAbruf
              ? zeit(s.naechsterAbruf)
              : t('workflows.poll.status.nextTick')
            : '—'}
        </dd>
        <dt>{t('workflows.poll.status.lastSuccess')}</dt>
        <dd>{zeit(s?.letzterErfolg)}</dd>
        <dt>{t('workflows.poll.status.delivered')}</dt>
        <dd>
          {s?.zugestellt ?? 0} · {t('workflows.poll.status.polls', { count: s?.abrufe ?? 0 })}
        </dd>
        <dt>{t('workflows.poll.status.pending')}</dt>
        <dd>
          {data?.angelegt ?? 0}
          {data && data.angelegt > 0 && data.angelegtVerfaelltAm && !isActive
            ? ` · ${t('workflows.poll.status.verfaellt', { zeit: zeit(data.angelegtVerfaelltAm) })}`
            : ''}
        </dd>
        <dt>{t('workflows.poll.status.stand')}</dt>
        <dd className="break-words">
          {/* Only remembered identifiers (kind “seen_ids”) without a marker: no “— ·” in front (existing-data finding). */}
          {[
            !s || s.einrichtung
              ? t('workflows.poll.status.setup', {
                  mode: t(
                    s?.einrichtung === 'alles'
                      ? 'workflows.poll.firstRunShort.all'
                      : 'workflows.poll.firstRunShort.from_now'
                  ),
                })
              : s.marke
                ? t('workflows.poll.status.marker', { value: zeit(s.marke) })
                : s.folge
                  ? s.folgeArt === 'seite'
                    ? t('workflows.poll.status.followPage')
                    : t('workflows.poll.status.follow', { value: s.folge })
                  : '',
            gemerkt > 0 ? t('workflows.poll.status.seen', { count: gemerkt }) : '',
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </dd>
      </dl>
      {pause ? (
        <p className="text-amber-700 dark:text-amber-400">
          {t('workflows.poll.status.pause', { zeit: zeit(pause) })}
        </p>
      ) : null}
      {zukunft ? (
        <p className="text-amber-700 dark:text-amber-400">
          {t('workflows.poll.status.zukunft', { count: Number(zukunft) })}
        </p>
      ) : null}
      {s?.fehlerArt ? (
        <div className="rounded bg-red-50 dark:bg-red-950/40 p-2 text-red-700 dark:text-red-300">
          <div className="font-medium">
            {t('workflows.poll.status.lastError')}: {t(`workflows.poll.fail.${s.fehlerArt}`)}
            {s.fehlerInFolge > 0
              ? ` (${t('workflows.poll.status.errorsInRow', { count: s.fehlerInFolge })})`
              : ''}
          </div>
          {s.fehler ? <div className="font-mono break-words">{s.fehler}</div> : null}
          {s.fehlerGegenstelle ? (
            <div className="break-words">
              {t('workflows.poll.status.serviceSaid')} {s.fehlerGegenstelle}
            </div>
          ) : null}
          {folgeHaengt ? (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span>{t('workflows.poll.status.folgeHaengt')}</span>
              <button
                type="button"
                onClick={() => void zuruecksetzenFragen(pause)}
                disabled={zuruecksetzen.isPending}
                className="px-2 py-0.5 rounded border border-red-300 dark:border-red-700 hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50"
              >
                {t('workflows.poll.status.reset')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {abgebrochen.length > 0 ? (
        <div className="rounded bg-red-50 dark:bg-red-950/40 p-2 text-red-700 dark:text-red-300">
          <div className="font-medium">
            {t('workflows.poll.status.abgebrochenTitle', { count: abgebrochen.length })}
          </div>
          <p>{t('workflows.poll.status.abgebrochenText')}</p>
          <ul className="mt-1 space-y-1">
            {abgebrochen.map((a) => (
              <li key={a.runId} className="flex flex-wrap items-center gap-2">
                <span>
                  {t('workflows.poll.status.abgebrochenRow', {
                    id: a.runId,
                    versuch: a.versuch,
                    zeit: zeit(a.beendet),
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => void entscheiden(a.runId, 'erneut')}
                  disabled={abgebrochenEntscheiden.isPending}
                  className="px-2 py-0.5 rounded bg-gray-700 text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {t('workflows.poll.status.redeliver')}
                </button>
                <button
                  type="button"
                  onClick={() => void entscheiden(a.runId, 'verwerfen')}
                  disabled={abgebrochenEntscheiden.isPending}
                  className="px-2 py-0.5 rounded border border-red-300 dark:border-red-700 hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50"
                >
                  {t('workflows.poll.status.drop')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {gesperrt ? (
        <p className="text-content-subtle">
          {s?.sperreVerwaist
            ? t('workflows.poll.status.sperreVerwaist', { zeit: zeit(s.gesperrtBis) })
            : t('workflows.poll.status.locked')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setMeldung('');
            if (pause) void pauseFragen(pause);
            else jetzt.mutate(false);
          }}
          disabled={!isActive || jetzt.isPending}
          className="px-2 py-1 rounded bg-gray-700 text-white hover:bg-gray-800 disabled:opacity-50"
        >
          {t('workflows.poll.status.pollNow')}
        </button>
        <label htmlFor={modusId} className="sr-only">
          {t('workflows.poll.status.resetMode')}
        </label>
        <select
          id={modusId}
          value={modus}
          onChange={(e) => setModus(e.target.value as 'from_now' | 'all')}
          className={`${inputCls} w-auto`}
        >
          <option value="from_now">{t('workflows.poll.firstRunShort.from_now')}</option>
          <option value="all">{t('workflows.poll.firstRunShort.all')}</option>
        </select>
        <button
          type="button"
          onClick={() => void zuruecksetzenFragen(pause)}
          disabled={zuruecksetzen.isPending}
          className="px-2 py-1 rounded border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
        >
          {t('workflows.poll.status.reset')}
        </button>
        {data && data.angelegt > 0 ? (
          <button
            type="button"
            onClick={() =>
              void (async () => {
                const ok = await confirm({
                  title: t('workflows.poll.status.discardTitle'),
                  text: t('workflows.poll.status.discardText', { count: data.angelegt }),
                  confirmLabel: t('workflows.poll.status.discard'),
                });
                if (ok) {
                  setMeldung('');
                  verwerfen.mutate();
                }
              })()
            }
            disabled={verwerfen.isPending}
            className="px-2 py-1 rounded border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
          >
            {t('workflows.poll.status.discard')}
          </button>
        ) : null}
      </div>
      {meldung ? <p className="text-content-muted">{meldung}</p> : null}
      {data && data.abrufe.length > 0 ? (
        <div>
          <h5 className="font-medium text-content-muted mb-1">
            {t('workflows.poll.status.recent')}
          </h5>
          <ul className="space-y-0.5 text-content-subtle">
            {data.abrufe.slice(0, 10).map((a) => (
              <li key={a.id}>
                {new Date(a.begonnen).toLocaleString(locale)} ·{' '}
                {t(`workflows.poll.result.${a.ergebnis}`)}
                {a.fehlerArt ? ` (${t(`workflows.poll.fail.${a.fehlerArt}`)})` : ''} ·{' '}
                {t('workflows.poll.status.row', {
                  elemente: a.elemente,
                  neu: a.neu,
                  seiten: a.seiten,
                  ms: a.dauerMs,
                })}
                {a.ausloeser === 'hand' ? ` · ${t('workflows.poll.status.byHand')}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
