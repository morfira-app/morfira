import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import { AlertTriangle, ArrowRight, Check, CircleAlert, HelpCircle } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import WurzelZusatz from './WurzelZusatz.js';
import { checkDetailText } from './betriebs-check-detail.js';

export type CheckThema =
  | 'sicherheit'
  | 'sicherung'
  | 'benachrichtigung'
  | 'betrieb'
  | 'core'
  | 'updates';
export type CheckSchwere = 'muss' | 'sollte' | 'info';
export type CheckStatus = 'ok' | 'warn' | 'todo' | 'unbekannt';

export interface CheckErgebnis {
  key: string;
  thema: CheckThema;
  schwere: CheckSchwere;
  status: CheckStatus;
  grund?: string;
  detail?: string;
  /** The detail as a key with raw values (ADR 0591) — see `checkDetailText`. */
  detailKey?: string;
  detailWerte?: Record<string, string | number | boolean>;
  href?: string;
  tab?: string;
}

export interface BetriebsCheckStand {
  ergebnisse: CheckErgebnis[];
  ampel: 'gruen' | 'gelb' | 'rot';
  offenMuss: number;
  offen: number;
  geprueftAm: string;
}

/** Loads the operations check (admin-only endpoint, ADR 0376). */
export function useBetriebsCheck(enabled = true) {
  return useQuery({
    queryKey: ['betriebs-check'],
    queryFn: () => api.get<{ data: BetriebsCheckStand }>('/api/admin/operations/check'),
    select: (r) => r.data,
    enabled,
    staleTime: 60_000,
    // A non-admin gets 403 here — that is not an error that would need to be retried.
    retry: false,
  });
}

const ICONS: Record<CheckStatus, typeof Check> = {
  ok: Check,
  warn: AlertTriangle,
  todo: CircleAlert,
  unbekannt: HelpCircle,
};

const TONES: Record<CheckStatus, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  todo: 'text-red-600 dark:text-red-400',
  unbekannt: 'text-content-faint',
};

export const AMPEL_TONES: Record<BetriebsCheckStand['ampel'], string> = {
  gruen:
    'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200',
  gelb: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200',
  rot: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200',
};

/** Order of the topics in the display: what costs data or access comes first. The core stands as a
 *  section of its own after the running operations — one item per core check (ADR 0464). */
const THEMEN: CheckThema[] = [
  'sicherheit',
  'sicherung',
  'benachrichtigung',
  'betrieb',
  'core',
  'updates',
];

function CheckZeile({ e }: { e: CheckErgebnis }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const Icon = ICONS[e.status];
  const basis = `betriebsCheck.check.${e.key}`;
  // A finer cause (`grund`) has its own text; if it is missing, the general one for the status applies.
  const text = t(
    e.grund ? [`${basis}.${e.grund}`, `${basis}.${e.status}`] : `${basis}.${e.status}`
  );
  const { locale } = useFormatLocale();
  const detail = checkDetailText(e, t, locale);
  return (
    <li
      data-testid="betriebs-check-punkt"
      data-key={e.key}
      data-status={e.status}
      className="flex items-start gap-3 rounded-lg border border-edge p-3"
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONES[e.status]}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-content">
          {t(`${basis}.title`)}
          {e.status !== 'ok' && e.schwere === 'muss' && (
            <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-700 dark:bg-red-950/50 dark:text-red-300">
              {t('betriebsCheck.schwere.muss')}
            </span>
          )}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-content-subtle">{text}</p>
        {detail && (
          <p className="mt-1 break-words font-mono text-[11px] text-content-faint">{detail}</p>
        )}
        {/* Notice and confirmation of a switch (ADR 0584) — only this item has both. */}
        {e.key === 'wurzelzertifikat' && (
          <WurzelZusatz status={e.status} {...(e.grund ? { grund: e.grund } : {})} />
        )}
      </div>
      {e.href && e.status !== 'ok' && (
        <button
          onClick={() =>
            void navigate({ to: e.href!, ...(e.tab ? { search: { tab: e.tab } } : {}) })
          }
          className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
        >
          {t('betriebsCheck.beheben')}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}

/**
 * Operations check (ADR 0376) — “Is my instance OK, and what do I have to do?”
 *
 * At the top a traffic light with one sentence, below it the items by topic; open ones come first
 * within a topic (the server sorts). Every item explains in everyday language why it matters, and
 * leads with “Beheben” (fix) to the place where one resolves it. “Nicht prüfbar” (cannot be checked) is a state of its own
 * and is never drawn green.
 */
export default function AdminBetriebsCheck() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data, isLoading, error, refetch, isFetching } = useBetriebsCheck();
  const qc = useQueryClient();
  // The tab computes fresh and thereby refreshes the server's state — the counter in the menu should say
  // the same as the page, not the state from five minutes ago.
  const geprueftAm = data?.geprueftAm;
  useEffect(() => {
    if (geprueftAm) void qc.invalidateQueries({ queryKey: ['admin-nav-status'] });
  }, [geprueftAm, qc]);

  return (
    <AdminPageShell
      scope="instance"
      intro={t('betriebsCheck.intro')}
      width="wide"
      actions={
        <button
          onClick={() => void refetch()}
          disabled={isFetching}
          className="rounded border border-edge px-2.5 py-1 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50"
        >
          {t('betriebsCheck.neuPruefen')}
        </button>
      }
    >
      {isLoading ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : error || !data ? (
        <p className="text-sm text-red-600 dark:text-red-400">{t('betriebsCheck.loadError')}</p>
      ) : (
        <div className="space-y-6">
          <div
            data-testid="betriebs-check-ampel"
            data-ampel={data.ampel}
            className={`rounded-lg border p-4 ${AMPEL_TONES[data.ampel]}`}
          >
            <p className="text-sm font-semibold">{t(`betriebsCheck.ampel.${data.ampel}`)}</p>
            <p className="mt-0.5 text-xs opacity-80">
              {data.offen === 0
                ? t('betriebsCheck.allesOk')
                : t('betriebsCheck.offenHinweis', { count: data.offen, muss: data.offenMuss })}
              {' · '}
              {t('betriebsCheck.geprueftAm', {
                zeit: new Date(data.geprueftAm).toLocaleTimeString(locale),
              })}
            </p>
          </div>

          {THEMEN.map((thema) => {
            const punkte = data.ergebnisse.filter((e) => e.thema === thema);
            if (punkte.length === 0) return null;
            return (
              <section key={thema} className="space-y-2">
                <h2 className="text-sm font-semibold text-content-muted">
                  {t(`betriebsCheck.thema.${thema}`)}
                </h2>
                <ul className="space-y-2">
                  {punkte.map((e) => (
                    <CheckZeile key={e.key} e={e} />
                  ))}
                </ul>
              </section>
            );
          })}

          <p className="text-xs text-content-faint">{t('betriebsCheck.grenze')}</p>
        </div>
      )}
    </AdminPageShell>
  );
}
