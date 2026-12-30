import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api, ApiClientError } from '../../lib/api-client.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { formatSchemaLosses, schemaLossOf } from '../../lib/schema-loss.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import Vorlagen from '../elements/task-list/Vorlagen.js';
import { AUFSICHT_ZAEHLER_KEY } from './AufsichtKnopf.js';
import { verbundeneKontenSatz } from '../shared/verbundene-konten-satz.js';
import ConnectorAufrufe from './ConnectorAufrufe.js';
import AgentenAufsicht, { type AgentenAufsichtStand } from './AgentenAufsicht.js';

/** A waiting task, as `meineAufgaben` delivers it (ADR 0416). */
export interface AufsichtAufgabe {
  runId: number;
  workflowName: string;
  type: string;
  label: string;
  message: string | null;
  pageSlug: string | null;
  waitingSince: string | null;
  overdue: boolean;
  claimedBy: string | null;
  canAct: boolean;
}

export interface AufsichtStand {
  wartet: {
    apps: Array<{
      appId: number;
      slug: string;
      name: string;
      vorlagen: unknown[];
      aufgaben: AufsichtAufgabe[];
    }>;
    zugewiesen: AufsichtAufgabe[];
    anzahl: number;
  };
  inMeinemNamen: Array<{
    runId: number;
    appName: string | null;
    appSlug: string | null;
    kind: string;
    ausfuehrend: string;
    verantwortlich: string | null;
    startedAt: string;
    stopReason: string | null;
    werkzeug: string | null;
    datensaetze: number;
    /** Build run with checkpoint (ADR 0427/0428): the version of the app before the run. */
    checkpointVersion?: number | null;
    vonAussen?: boolean;
    zusammenfassung?: string | null;
    kannZurueckspringen?: boolean;
  }>;
  /** The core's agents (ADR 0510) — missing on a server before 0510. */
  agenten?: AgentenAufsichtStand;
}

const ZEITRAEUME = [1, 7, 30] as const;

/**
 * **Oversight** (ADR 0424): what is waiting for me and what agents have done in
 * my name — across all apps, in one place that no builder can forget (E20).
 * Decisions go through the existing paths (proposal approval, workflow resume), so that
 * permissions and evidence stay the same; the page only collects.
 */
export default function AufsichtPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  const [tage, setTage] = useState<number>(7);
  const [alle, setAlle] = useState(false);
  const key = ['aufsicht', 'stand', tage, alle] as const;
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () =>
      api.get<{ data: AufsichtStand }>(`/api/apps/aufsicht?tage=${tage}${alle ? '&alle=1' : ''}`),
    select: (r) => r.data,
  });
  const neuLaden = () => {
    void qc.invalidateQueries({ queryKey: ['aufsicht'] });
    void qc.invalidateQueries({ queryKey: AUFSICHT_ZAEHLER_KEY });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-4 sm:p-6" data-testid="aufsicht-seite">
      <header>
        <h1 className="text-xl font-semibold text-content">{t('aufsicht.titel')}</h1>
        <p className="mt-1 text-sm text-content-muted">
          {t('aufsicht.intro')}{' '}
          <Link to="/agenten" className="text-accent hover:underline">
            {t('aufsicht.agenten.zumArbeitsplatz')}
          </Link>
        </p>
      </header>
      {isLoading && <p className="text-sm text-content-muted">{t('aufsicht.laedt')}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(error, t)}
        </p>
      )}
      {data && (
        <>
          <Wartet stand={data.wartet} onGeaendert={neuLaden} />
          {data.agenten && (
            <AgentenAufsicht stand={data.agenten} isAdmin={isAdmin} onGeaendert={neuLaden} />
          )}
          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-content">
                  {alle ? t('aufsicht.alleTitel') : t('aufsicht.namenTitel')}
                </h2>
                <p className="text-sm text-content-muted">{t('aufsicht.namenIntro')}</p>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <select
                  value={tage}
                  onChange={(e) => setTage(Number(e.target.value))}
                  className="rounded border border-edge bg-surface px-2 py-1 text-content"
                  data-testid="aufsicht-tage"
                >
                  {ZEITRAEUME.map((n) => (
                    <option key={n} value={n}>
                      {t('aufsicht.letzteTage', { count: n })}
                    </option>
                  ))}
                </select>
                {isAdmin && (
                  <label className="flex items-center gap-1.5 text-content">
                    <input
                      type="checkbox"
                      checked={alle}
                      onChange={(e) => setAlle(e.target.checked)}
                      data-testid="aufsicht-alle"
                    />
                    {t('aufsicht.alle')}
                  </label>
                )}
              </div>
            </div>
            <Laeufe laeufe={data.inMeinemNamen} onGeaendert={neuLaden} />
          </section>
          <ConnectorAufrufe tage={tage} alle={alle} />
        </>
      )}
    </div>
  );
}

function Wartet({
  stand,
  onGeaendert,
}: {
  stand: AufsichtStand['wartet'];
  onGeaendert: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="space-y-4">
      <h2 className="text-base font-semibold text-content">
        {t('aufsicht.wartetTitel')} <span className="text-content-muted">({stand.anzahl})</span>
      </h2>
      {stand.anzahl === 0 && (
        <p className="text-sm text-content-muted" data-testid="aufsicht-nichts">
          {t('aufsicht.nichtsWartet')}
        </p>
      )}
      {stand.apps.map((app) => (
        <div
          key={app.appId}
          className="rounded-lg border border-edge p-4"
          data-testid="aufsicht-app"
        >
          <h3 className="mb-3 text-sm font-semibold text-content">
            <Link to="/$appSlug" params={{ appSlug: app.slug }} className="hover:underline">
              {app.name}
            </Link>
          </h3>
          {app.vorlagen.length > 0 && (
            // After a decision the counter is no longer correct — so fetch the state again.
            <Vorlagen
              appId={app.appId}
              refreshKey={0}
              onAnzahl={(n) => {
                if (n !== app.vorlagen.length) onGeaendert();
              }}
            />
          )}
          {app.aufgaben.length > 0 && (
            <ul className="space-y-2">
              {app.aufgaben.map((a) => (
                <Aufgabe
                  key={a.runId}
                  aufgabe={a}
                  appSlug={app.slug}
                  entscheiden={(decision, comment) =>
                    api.post(`/api/apps/${app.appId}/workflow-runs/${a.runId}/resume`, {
                      decision,
                      ...(comment ? { comment } : {}),
                    })
                  }
                  onGeaendert={onGeaendert}
                />
              ))}
            </ul>
          )}
        </div>
      ))}
      {stand.zugewiesen.length > 0 && (
        <div className="rounded-lg border border-edge p-4" data-testid="aufsicht-zugewiesen">
          <h3 className="text-sm font-semibold text-content">{t('aufsicht.zugewiesenTitel')}</h3>
          <p className="mb-3 text-xs text-content-muted">{t('aufsicht.zugewiesenIntro')}</p>
          <ul className="space-y-2">
            {stand.zugewiesen.map((a) => (
              <Aufgabe
                key={a.runId}
                aufgabe={a}
                appSlug={null}
                entscheiden={(decision, comment) =>
                  api.post(`/api/apps/aufsicht/aufgaben/${a.runId}/entscheiden`, {
                    decision,
                    ...(comment ? { comment } : {}),
                  })
                }
                onGeaendert={onGeaendert}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Aufgabe({
  aufgabe: a,
  appSlug,
  entscheiden,
  onGeaendert,
}: {
  aufgabe: AufsichtAufgabe;
  appSlug: string | null;
  entscheiden: (decision: 'approved' | 'rejected', comment: string) => Promise<unknown>;
  onGeaendert: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const [offen, setOffen] = useState<'approved' | 'rejected' | null>(null);
  const [kommentar, setKommentar] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const senden = async () => {
    if (!offen) return;
    setBusy(true);
    setFehler(null);
    try {
      await entscheiden(offen, kommentar.trim());
      setOffen(null);
      setKommentar('');
      onGeaendert();
    } catch (e) {
      setFehler(
        e instanceof ApiClientError && e.code === 'COMMENT_REQUIRED'
          ? t('aufsicht.begruendungPflicht')
          : apiErrorLine(e, t)
      );
    } finally {
      setBusy(false);
    }
  };

  const freigabe = a.type === 'approval';
  return (
    <li className="rounded border border-edge p-3 text-sm" data-testid="aufsicht-aufgabe">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-content">{a.label}</p>
          <p className="text-xs text-content-muted">
            {a.workflowName}
            {a.waitingSince ? ` · ${new Date(a.waitingSince).toLocaleString(locale)}` : ''}
            {a.overdue ? ` · ${t('aufsicht.ueberfaellig')}` : ''}
            {a.claimedBy ? ` · ${t('aufsicht.uebernommen', { name: a.claimedBy })}` : ''}
          </p>
          {a.message && <p className="mt-1 whitespace-pre-wrap text-content">{a.message}</p>}
        </div>
        <div className="flex shrink-0 gap-2">
          {freigabe && a.canAct && !offen && (
            <>
              <button
                type="button"
                onClick={() => setOffen('approved')}
                className="rounded bg-green-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-green-700"
              >
                {t('aufsicht.freigeben')}
              </button>
              <button
                type="button"
                onClick={() => setOffen('rejected')}
                className="rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised"
              >
                {t('aufsicht.ablehnen')}
              </button>
            </>
          )}
          {!freigabe &&
            (appSlug ? (
              <Link
                to={a.pageSlug ? '/$appSlug/$pageSlug' : '/$appSlug'}
                params={a.pageSlug ? { appSlug, pageSlug: a.pageSlug } : { appSlug }}
                className="rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised"
              >
                {t('aufsicht.oeffnen')}
              </Link>
            ) : (
              <span className="text-xs text-content-muted">{t('aufsicht.nurAufSeite')}</span>
            ))}
        </div>
      </div>
      {offen && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <input
            value={kommentar}
            onChange={(e) => setKommentar(e.target.value)}
            placeholder={t('aufsicht.begruendung')}
            className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
            data-testid="aufsicht-begruendung"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void senden()}
            className="rounded bg-[var(--app-accent,#2563eb)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast,#fff)] disabled:opacity-50"
            data-testid="aufsicht-entscheiden"
          >
            {offen === 'approved' ? t('aufsicht.freigeben') : t('aufsicht.ablehnen')}
          </button>
          <button
            type="button"
            onClick={() => setOffen(null)}
            className="text-xs text-content-muted hover:underline"
          >
            {t('common.cancel')}
          </button>
        </div>
      )}
      {fehler && (
        <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </li>
  );
}

function Laeufe({
  laeufe,
  onGeaendert,
}: {
  laeufe: AufsichtStand['inMeinemNamen'];
  onGeaendert: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const [meldung, setMeldung] = useState<string | null>(null);

  const zuruecknehmen = async (runId: number, datensaetze: number) => {
    const ok = await confirm({
      text: t('aufsicht.ruecknahmeFrage', { count: datensaetze }),
      confirmLabel: t('aufsicht.zuruecknehmen'),
    });
    if (!ok) return;
    try {
      const r = await api.post<{ data: Array<{ ergebnis: string }> }>(
        `/api/apps/aufsicht/laeufe/${runId}/ruecknahme`,
        {}
      );
      const zurueck = r.data.filter(
        (p) => p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen'
      ).length;
      const offen = r.data.filter(
        (p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis)
      ).length;
      setMeldung(t('aufsicht.ruecknahmeErgebnis', { zurueck, offen }));
      onGeaendert();
    } catch (e) {
      setMeldung(apiErrorLine(e, t));
    }
  };

  // A build run back as a whole (ADR 0428): the app to the checkpoint, the current state is
  // saved. If it costs values (ADR 0212), the page explicitly asks again with the bill.
  const zumStandVorher = async (runId: number, version: number, confirmLoss = false) => {
    if (!confirmLoss) {
      const ok = await confirm({
        text: t('aufsicht.zurueckFrage', { version }),
        confirmLabel: t('aufsicht.zurueck'),
        tone: 'neutral',
      });
      if (!ok) return;
    }
    try {
      const r = await api.post(`/api/apps/aufsicht/laeufe/${runId}/zurueck`, {
        keepTitle: t('aufsicht.zurueckSicherung', { runId }),
        ...(confirmLoss ? { confirmLoss: true } : {}),
      });
      setMeldung(
        [t('aufsicht.zurueckErgebnis', { version }), verbundeneKontenSatz(r, t)]
          .filter(Boolean)
          .join(' ')
      );
      onGeaendert();
    } catch (e) {
      const losses = schemaLossOf(e);
      if (losses && !confirmLoss) {
        const ok = await confirm({
          text: t('aufsicht.zurueckVerlust', { list: formatSchemaLosses(losses, t) }),
          confirmLabel: t('aufsicht.zurueck'),
        });
        if (ok) await zumStandVorher(runId, version, true);
        return;
      }
      setMeldung(apiErrorLine(e, t));
    }
  };

  if (laeufe.length === 0) {
    return <p className="text-sm text-content-muted">{t('aufsicht.keineLaeufe')}</p>;
  }
  return (
    <>
      {meldung && (
        <p role="status" className="text-sm text-content">
          {meldung}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="aufsicht-laeufe">
          <thead className="text-xs text-content-muted">
            <tr>
              <th className="py-1 pr-3 font-medium">{t('aufsicht.spalte.zeit')}</th>
              <th className="py-1 pr-3 font-medium">{t('aufsicht.spalte.app')}</th>
              <th className="py-1 pr-3 font-medium">{t('aufsicht.spalte.agent')}</th>
              <th className="py-1 pr-3 font-medium">{t('aufsicht.spalte.verantwortlich')}</th>
              <th className="py-1 pr-3 font-medium">{t('aufsicht.spalte.aenderungen')}</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {laeufe.map((l) => (
              <tr key={l.runId} className="border-t border-edge">
                <td className="whitespace-nowrap py-1.5 pr-3 text-content">
                  {new Date(l.startedAt).toLocaleString(locale)}
                </td>
                <td className="py-1.5 pr-3 text-content">{l.appName ?? '—'}</td>
                <td className="py-1.5 pr-3 text-content">
                  {l.vonAussen
                    ? t('aufsicht.art.vonAussen')
                    : t(`aufsicht.art.${l.kind}`, { defaultValue: l.kind })}
                  {l.zusammenfassung && (
                    <span
                      className="block text-xs text-content-muted"
                      data-testid="aufsicht-bau-zusammenfassung"
                    >
                      {l.zusammenfassung}
                    </span>
                  )}
                  {l.kind === 'mcp' && (
                    <span className="block text-xs text-content-muted">
                      {l.ausfuehrend}
                      {l.werkzeug ? ` · ${l.werkzeug}` : ''}
                    </span>
                  )}
                </td>
                <td className="py-1.5 pr-3 text-content">{l.verantwortlich ?? '—'}</td>
                <td className="py-1.5 pr-3 text-content">{l.datensaetze}</td>
                <td className="py-1.5 text-right">
                  {l.datensaetze > 0 && (
                    <button
                      type="button"
                      onClick={() => void zuruecknehmen(l.runId, l.datensaetze)}
                      className="text-xs text-red-600 hover:underline dark:text-red-400"
                      data-testid="aufsicht-ruecknahme"
                    >
                      {t('aufsicht.zuruecknehmen')}
                    </button>
                  )}
                  {l.kannZurueckspringen && l.checkpointVersion != null && (
                    <button
                      type="button"
                      onClick={() => void zumStandVorher(l.runId, l.checkpointVersion!)}
                      className="ml-3 text-xs text-red-600 hover:underline dark:text-red-400"
                      data-testid="aufsicht-zurueck"
                    >
                      {t('aufsicht.zurueck')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
