import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import Erinnerungen from './Erinnerungen.js';
import RueckkehrBriefing, { type Rueckkehr } from './RueckkehrBriefing.js';
import Routinen from './Routinen.js';
import Uebergabe from './Uebergabe.js';
import Zustellung from './Zustellung.js';
import PushGeraet from './PushGeraet.js';
import { useFormatLocale } from '../../lib/format-locale.js';

export type Dringlichkeit = 'ueberfaellig' | 'heute' | 'bald';

export interface HeuteEintrag {
  schluessel: string;
  art: 'aufgabe' | 'vorlage' | 'freigabe' | 'notiz' | 'erinnerung';
  titel: string;
  zusatz: string | null;
  ort: {
    appSlug: string;
    appName: string;
    pageSlug: string | null;
    note: string | null;
    /** The address parameter from which the notebook reads the open page — missing on older servers. */
    noteParam?: string | null;
  } | null;
  frist: string | null;
  dringlichkeit: Dringlichkeit | null;
  seit: string | null;
}

export interface HeuteAenderung {
  appSlug: string;
  appName: string;
  tabelle: string;
  titel: string;
  pageSlug: string | null;
  neu: number;
  geaendert: number;
  geloescht: number;
  von: string[];
}

export interface HeuteStand {
  tag: string;
  zeitzone: string;
  stand: string;
  faellig: HeuteEintrag[];
  wartet: HeuteEintrag[];
  /** Put back with "später" (later) (ADR 0558) — missing on older servers. */
  zurueckgestellt?: Array<HeuteEintrag & { bis: string }>;
  neu: {
    seit: string;
    gekuerzt: boolean;
    markiert: boolean;
    aenderungen: HeuteAenderung[];
    masse: Array<{
      appSlug: string;
      appName: string;
      von: string;
      datensaetze: number;
      tabellen: number;
    }>;
  };
  quellen: { notizen: 'ok' | 'teilweise' | 'nicht-erreichbar' | 'keine'; agenten: boolean };
  leer: boolean;
  /** Return briefing (ADR 0582) — only after at least three days without a visit. */
  rueckkehr?: Rueckkehr | null;
}

export const HEUTE_KEY = ['heute'] as const;

const MARKE: Record<Dringlichkeit, string> = {
  ueberfaellig: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  heute: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  bald: 'bg-surface-raised text-content-muted',
};

const KNOPF =
  'rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised';

/**
 * "Später" (Later) on an entry (ADR 0558): until tomorrow or a week. Only the click on "Später"
 * shows the two options — a mis-click puts nothing back.
 */
function SpaeterKnopf({ schluessel }: { schluessel: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [offen, setOffen] = useState(false);
  const zurueck = useMutation({
    mutationFn: (dauer: 'morgen' | 'woche') =>
      api.post('/api/heute/spaeter', { schluessel, dauer }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: HEUTE_KEY }),
  });
  if (!offen) {
    return (
      <button
        type="button"
        className={KNOPF}
        onClick={() => setOffen(true)}
        data-testid={`heute-spaeter-${schluessel}`}
      >
        {t('heute.spaeter.knopf')}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5" role="group">
      {(['morgen', 'woche'] as const).map((dauer) => (
        <button
          key={dauer}
          type="button"
          className={KNOPF}
          disabled={zurueck.isPending}
          onClick={() => zurueck.mutate(dauer)}
          data-testid={`heute-spaeter-${dauer}-${schluessel}`}
        >
          {t(`heute.spaeter.${dauer}`)}
        </button>
      ))}
      <button
        type="button"
        className="px-1 text-xs text-content-muted hover:text-content"
        onClick={() => setOffen(false)}
      >
        {t('heute.spaeter.abbrechen')}
      </button>
      {zurueck.error && (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {apiErrorLine(zurueck.error, t)}
        </span>
      )}
    </span>
  );
}

/**
 * **Heute** (Today) (ADR 0548): what is due, what is waiting for me, what has changed — across
 * all apps, in one place.
 * Everything here is **computed**; the page shows numbers and titles that the server reads from
 * the database, and not a word from a model. Every entry leads to the place where it happens;
 * decisions and edits are made there.
 */
export default function HeutePage() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: HEUTE_KEY,
    queryFn: () => api.get<{ data: HeuteStand }>('/api/heute'),
    select: (r) => r.data,
  });
  // The worded text (ADR 0550) arrives after the page and only for a collection that contains
  // something. It hangs on the state of the collection: a new collection queries anew — the server
  // remembers whether it has already worded the same content.
  const { data: text } = useQuery({
    queryKey: [...HEUTE_KEY, 'text', data?.stand ?? ''],
    queryFn: () =>
      api.post<{ data: { text: string | null; grund: string | null } }>('/api/heute/text', {}),
    select: (r) => r.data,
    enabled: !!data && !data.leer,
    retry: false,
    staleTime: Infinity,
  });
  const gesehen = useMutation({
    mutationFn: (bis: string) => api.post('/api/heute/gesehen', { bis }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: HEUTE_KEY }),
  });
  const erledigt = useMutation({
    mutationFn: (schluessel: string) =>
      api.post(`/api/heute/erinnerungen/${schluessel.slice('erinnerung:'.length)}/erledigt`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: HEUTE_KEY }),
  });
  const zeigen = useMutation({
    mutationFn: (schluessel: string) =>
      api.delete(`/api/heute/spaeter/${encodeURIComponent(schluessel)}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: HEUTE_KEY }),
  });

  // Noon: a calendar day stays the same day in every time zone of the browser.
  const datum = (tag: string) =>
    new Date(`${tag}T12:00:00`).toLocaleDateString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  const zeitpunkt = (iso: string) =>
    new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

  const eintrag = (e: HeuteEintrag) => (
    <li
      key={e.schluessel}
      className="flex flex-wrap items-center justify-between gap-3 rounded border border-edge bg-surface p-3"
      data-testid={`heute-eintrag-${e.schluessel}`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-content">{e.titel}</p>
        <p className="mt-0.5 text-xs text-content-muted">
          {[t(`heute.art.${e.art}`), e.zusatz, e.ort?.appName].filter(Boolean).join(' · ')}
        </p>
      </div>
      {e.dringlichkeit ? (
        <span
          className={`rounded px-2 py-0.5 text-xs font-medium ${MARKE[e.dringlichkeit]}`}
          data-testid={`heute-marke-${e.dringlichkeit}`}
        >
          {e.dringlichkeit === 'bald' && e.frist
            ? t('heute.bis', { datum: datum(e.frist) })
            : t(`heute.dringlichkeit.${e.dringlichkeit}`)}
        </span>
      ) : (
        e.frist && (
          <span className="text-xs text-content-muted">
            {t('heute.bis', { datum: datum(e.frist) })}
          </span>
        )
      )}
      {e.ort ? (
        <Link
          to={e.ort.pageSlug ? '/$appSlug/$pageSlug' : '/$appSlug'}
          params={
            e.ort.pageSlug
              ? { appSlug: e.ort.appSlug, pageSlug: e.ort.pageSlug }
              : { appSlug: e.ort.appSlug }
          }
          // The note is in the notebook's address — under the name that **this** notebook reads
          // (`noteParam` on the element, default `note`).
          {...(e.ort.note ? { search: { [e.ort.noteParam ?? 'note']: e.ort.note } as never } : {})}
          className={KNOPF}
        >
          {t('heute.oeffnen')}
        </Link>
      ) : (
        e.art !== 'erinnerung' && (
          <Link to="/aufsicht" className={KNOPF}>
            {t('heute.inAufsicht')}
          </Link>
        )
      )}
      {e.art === 'erinnerung' && (
        <button
          type="button"
          className={KNOPF}
          disabled={erledigt.isPending}
          onClick={() => erledigt.mutate(e.schluessel)}
          data-testid={`heute-erledigt-${e.schluessel}`}
        >
          {t('heute.erinnerungen.erledigt')}
        </button>
      )}
      <SpaeterKnopf schluessel={e.schluessel} />
    </li>
  );

  const zahlen = (a: HeuteAenderung) =>
    [
      a.neu > 0 && t('heute.neu.neu', { count: a.neu }),
      a.geaendert > 0 && t('heute.neu.geaendert', { count: a.geaendert }),
      a.geloescht > 0 && t('heute.neu.geloescht', { count: a.geloescht }),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-4 sm:p-6" data-testid="heute-seite">
      <header>
        <h1 className="text-xl font-semibold text-content">{t('heute.titel')}</h1>
        <p className="mt-1 text-sm text-content-muted">{t('heute.intro')}</p>
      </header>
      {isLoading && <p className="text-sm text-content-muted">{t('heute.laedt')}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(error, t)}
        </p>
      )}
      {data && (
        <>
          {data.rueckkehr && <RueckkehrBriefing r={data.rueckkehr} heute={data} />}
          {data.quellen.notizen === 'nicht-erreichbar' && (
            <p
              className="text-sm text-amber-700 dark:text-amber-300"
              data-testid="heute-notizen-fehlen"
            >
              {t('heute.notizenFehlen')}
            </p>
          )}
          {data.quellen.notizen === 'teilweise' && (
            <p
              className="text-sm text-amber-700 dark:text-amber-300"
              data-testid="heute-notizen-teilweise"
            >
              {t('heute.notizenTeilweise')}
            </p>
          )}
          {data.leer && (
            <p className="text-sm text-content" data-testid="heute-leer">
              {t('heute.nichts')}
            </p>
          )}
          {text?.text && (
            <section
              className="rounded border border-edge bg-surface-raised p-3"
              data-testid="heute-text"
            >
              <p className="text-sm text-content">{text.text}</p>
              <p className="mt-1.5 text-xs text-content-muted">{t('heute.textHinweis')}</p>
            </section>
          )}
          {data.faellig.length > 0 && (
            <section className="space-y-3" data-testid="heute-faellig">
              <h2 className="text-base font-semibold text-content">{t('heute.faelligTitel')}</h2>
              <ul className="space-y-2">{data.faellig.map(eintrag)}</ul>
            </section>
          )}
          {data.wartet.length > 0 && (
            <section className="space-y-3" data-testid="heute-wartet">
              <h2 className="text-base font-semibold text-content">{t('heute.wartetTitel')}</h2>
              <ul className="space-y-2">{data.wartet.map(eintrag)}</ul>
            </section>
          )}
          {(data.neu.aenderungen.length > 0 || data.neu.masse.length > 0) && (
            <section className="space-y-3" data-testid="heute-neu">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-content">{t('heute.neuTitel')}</h2>
                  <p className="text-sm text-content-muted">
                    {t('heute.neuSeit', { zeit: zeitpunkt(data.neu.seit) })}
                    {data.neu.gekuerzt && ` ${t('heute.neuGekuerzt')}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => gesehen.mutate(data.stand)}
                  disabled={gesehen.isPending}
                  className={KNOPF}
                  data-testid="heute-gesehen"
                >
                  {t('heute.gesehen')}
                </button>
              </div>
              <ul className="space-y-2">
                {data.neu.aenderungen.map((a) => (
                  <li
                    key={`${a.appSlug}/${a.tabelle}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded border border-edge bg-surface p-3"
                    data-testid={`heute-aenderung-${a.appSlug}-${a.tabelle}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-content">{a.titel}</p>
                      <p className="mt-0.5 text-xs text-content-muted">
                        {[
                          a.appName,
                          a.von.length > 0 && t('heute.neu.von', { namen: a.von.join(', ') }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <span className="text-sm text-content">{zahlen(a)}</span>
                    {a.pageSlug && (
                      <Link
                        to="/$appSlug/$pageSlug"
                        params={{ appSlug: a.appSlug, pageSlug: a.pageSlug }}
                        className={KNOPF}
                      >
                        {t('heute.oeffnen')}
                      </Link>
                    )}
                  </li>
                ))}
                {data.neu.masse.map((m) => (
                  <li
                    key={`${m.appSlug}/${m.von}`}
                    className="rounded border border-dashed border-edge bg-surface p-3 text-sm text-content"
                    data-testid={`heute-masse-${m.appSlug}`}
                  >
                    {t('heute.neu.masse', {
                      count: m.tabellen,
                      von: m.von || t('heute.neu.system'),
                      datensaetze: m.datensaetze,
                      app: m.appName,
                    })}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {(data.zurueckgestellt?.length ?? 0) > 0 && (
            <details className="space-y-3" data-testid="heute-zurueckgestellt">
              <summary className="cursor-pointer text-base font-semibold text-content">
                {t('heute.spaeter.titel', { count: data.zurueckgestellt!.length })}
              </summary>
              <p className="mt-1 text-sm text-content-muted">{t('heute.spaeter.hinweis')}</p>
              <ul className="mt-3 space-y-2">
                {data.zurueckgestellt!.map((e) => (
                  <li
                    key={e.schluessel}
                    className="flex flex-wrap items-center justify-between gap-3 rounded border border-dashed border-edge bg-surface p-3"
                    data-testid={`heute-zurueck-${e.schluessel}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-content">{e.titel}</p>
                      <p className="mt-0.5 text-xs text-content-muted">
                        {[t(`heute.art.${e.art}`), e.zusatz, e.ort?.appName]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <span className="text-xs text-content-muted">
                      {t('heute.spaeter.ab', { datum: datum(e.bis) })}
                    </span>
                    <button
                      type="button"
                      className={KNOPF}
                      disabled={zeigen.isPending}
                      onClick={() => zeigen.mutate(e.schluessel)}
                      data-testid={`heute-zeigen-${e.schluessel}`}
                    >
                      {t('heute.spaeter.zeigen')}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <Erinnerungen />
      <Routinen />
      <Uebergabe />
      <Zustellung />
      <PushGeraet />
    </div>
  );
}
