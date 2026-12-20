import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';

import { api } from '../../../lib/api-client.js';
import type { AiPiiEimer, AiPiiOverview, AiPiiType } from './types.js';

/**
 * “Personenbezogene Daten an externe Verbindungen” (personal data to external connections) in the “KI-Verbrauch” tab (ADR 0186, 0255):
 * what the PII protection found at the choke point — today and in the last 30 days, per type, app,
 * kind and connection, the share of calls with hits and the files (images, PDFs) that
 * went out — and what happened to the values (pseudonymized, redacted, rejected, counted).
 *
 * Explicitly marked whether it is protected or only measured (after the most recent call; without
 * data the cautious statement “Messmodus” (measurement mode) applies). And explicitly with the limit of detection —
 * no rule protects names, addresses, free text and files (rule “no false
 * security in the interface”).
 */
export default function AiPiiMeasurement() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-ai-usage-pii'],
    queryFn: () => api.get<{ data: AiPiiOverview }>('/api/admin/operations/ai-usage/pii'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });

  const zahl = (n: number) => new Intl.NumberFormat(locale).format(n);
  const prozent = (teil: number, ganz: number) =>
    ganz === 0 ? 0 : Math.round((teil / ganz) * 100);
  const typName = (typ: AiPiiType) => t(`aiUsage.pii.type_${typ}`);
  const schuetzt = data?.mode === 'protect';
  const aktionen = Object.entries(data?.modes ?? {})
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([aktion, n]) => `${t(`aiUsage.pii.mode_${aktion}`)} ${zahl(n ?? 0)}`);
  const trefferText = (b: AiPiiEimer) => {
    const teile = (Object.entries(b.byType) as Array<[AiPiiType, number]>)
      .filter(([, n]) => n > 0)
      .map(([typ, n]) => `${typName(typ)} ${zahl(n)}`);
    return teile.length > 0 ? teile.join(' · ') : t('aiUsage.pii.noHits');
  };

  return (
    <section
      className="space-y-4 rounded-lg border border-edge bg-surface p-4"
      data-testid="ai-pii-measurement"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-content">{t('aiUsage.pii.title')}</h3>
        <span
          className={
            schuetzt
              ? 'rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
              : 'rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
          }
        >
          {t(schuetzt ? 'aiUsage.pii.modeBadgeProtect' : 'aiUsage.pii.modeBadge')}
        </span>
      </div>
      <p className="text-sm text-content-muted">
        {t(schuetzt ? 'aiUsage.pii.modeNoteProtect' : 'aiUsage.pii.modeNote')}
      </p>
      <p className="text-xs text-content-faint">{t('aiUsage.pii.limits')}</p>

      {isLoading || !data ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : data.measuredSince === null ? (
        <p className="text-sm text-content-muted">{t('aiUsage.pii.notYet')}</p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-content-faint">
            {t('aiUsage.pii.since', {
              date: new Date(data.measuredSince).toLocaleString(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
          </p>
          {aktionen.length > 0 && (
            <p className="text-xs text-content-muted" data-testid="ai-pii-modes">
              {t('aiUsage.pii.modes', { list: aktionen.join(' · ') })}
            </p>
          )}

          {data.measureFailures > 0 && (
            <p
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
            >
              {t('aiUsage.pii.measureFailures', { count: data.measureFailures })}
            </p>
          )}
          {data.total.incomplete > 0 && (
            <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
              {t('aiUsage.pii.incomplete', { count: data.total.incomplete })}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kachel
              label={t('aiUsage.pii.externalCalls', { days: data.days })}
              value={zahl(data.total.calls)}
              sub={t('aiUsage.pii.externalShare', {
                percent: prozent(data.total.calls, data.allCalls.period),
                today: zahl(data.total.today.calls),
              })}
            />
            <Kachel
              label={t('aiUsage.pii.withHits')}
              value={`${prozent(data.total.callsWithHits, data.total.calls)} %`}
              sub={t('aiUsage.pii.withHitsSub', {
                count: data.total.callsWithHits,
                today: zahl(data.total.today.callsWithHits),
              })}
            />
            <Kachel
              label={t('aiUsage.pii.hits', { days: data.days })}
              value={zahl(data.total.hits)}
              sub={t('aiUsage.pii.todayValue', { value: zahl(data.total.today.hits) })}
            />
            <Kachel
              label={t('aiUsage.pii.files', { days: data.days })}
              value={zahl(data.total.files)}
              sub={t('aiUsage.pii.filesSub', { today: zahl(data.total.today.files) })}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <section className="rounded-lg border border-edge p-4">
              <h4 className="mb-3 text-sm font-semibold text-content-muted">
                {t('aiUsage.pii.byType')}
              </h4>
              {data.byType.length === 0 ? (
                <p className="text-sm text-content-faint">{t('aiUsage.pii.noHits')}</p>
              ) : (
                <ul className="space-y-2">
                  {data.byType.map((e) => (
                    <li key={e.type} className="flex justify-between gap-3 text-sm">
                      <span className="text-content-strong">{typName(e.type)}</span>
                      <span className="text-content">
                        {zahl(e.hits)}{' '}
                        <span className="text-xs text-content-faint">
                          {t('aiUsage.pii.inCalls', { count: e.calls })} ·{' '}
                          {t('aiUsage.pii.todayValue', { value: zahl(e.todayHits) })}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Rangliste
              title={t('aiUsage.pii.byApp')}
              rows={data.byApp}
              label={(b) => (b.key === '' ? t('aiUsage.noApp') : b.label || `#${b.key}`)}
              details={trefferText}
            />
            <Rangliste
              title={t('aiUsage.pii.byKind')}
              rows={data.byKind}
              label={(b) => t(`aiUsage.kind_${b.key}`, b.key)}
              details={trefferText}
            />
            <Rangliste
              title={t('aiUsage.pii.byConnection')}
              rows={data.byConnection}
              label={(b) => (b.key ? `@${b.key}` : t('aiUsage.unknownModel'))}
              details={trefferText}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function Kachel({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-edge bg-surface p-4">
      <p className="text-xs text-content-subtle">{label}</p>
      <p className="text-lg font-semibold text-content">{value}</p>
      <p className="text-xs text-content-faint">{sub}</p>
    </div>
  );
}

function Rangliste({
  title,
  rows,
  label,
  details,
}: {
  title: string;
  rows: AiPiiEimer[];
  label: (b: AiPiiEimer) => string;
  details: (b: AiPiiEimer) => string;
}) {
  const { t } = useTranslation();
  return (
    <section className="rounded-lg border border-edge p-4">
      <h4 className="mb-3 text-sm font-semibold text-content-muted">{title}</h4>
      <ul className="space-y-2">
        {rows.slice(0, 10).map((b) => (
          <li key={b.key} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate text-content-strong">{label(b)}</span>
              <span className="shrink-0 text-xs text-content-muted">
                {t('aiUsage.pii.callsWithHitsShort', {
                  hits: b.callsWithHits,
                  count: b.calls,
                })}
              </span>
            </div>
            <div className="flex justify-between gap-3 text-xs text-content-faint">
              <span className="truncate">{details(b)}</span>
              {b.files > 0 && (
                <span className="shrink-0">{t('aiUsage.pii.filesShort', { count: b.files })}</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
