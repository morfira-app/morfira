import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import type { TFunction } from 'i18next';

import { api } from '../../../lib/api-client.js';
import type { AiConvertedCost, AiUsageBucket, AiUsageOverview, CoreKostenStand } from './types.js';
import { verbindungsName } from '../connections/verbindungs-name.js';

/** The two origins in a fixed order — Morfira first, it counts as leading (E3 b). */
export const HERKUENFTE = ['apps', 'core'] as const;
export type Herkunft = (typeof HERKUENFTE)[number];

/**
 * Pure: per origin the bucket and its breakdown (`apps|<kind>`, `core|<cost bearer>`). An
 * origin without usage gets an empty bucket — it is shown anyway, so that “in Core: 0” does not
 * look like “Core is missing”.
 */
export function nachHerkunft(
  d: Pick<AiUsageOverview, 'bySource' | 'bySourceDetail'>
): { key: Herkunft; bucket: AiUsageBucket | null; details: AiUsageBucket[] }[] {
  return HERKUENFTE.map((key) => ({
    key,
    bucket: d.bySource.find((b) => b.key === key) ?? null,
    details: d.bySourceDetail
      .filter((b) => b.key.startsWith(`${key}|`))
      .sort((x, y) => y.converted.amount - x.converted.amount || y.calls - x.calls),
  }));
}

/** Pure: the sentence on the state of the retrieval — `null` if there is nothing to say. */
export function coreSatz(
  core: CoreKostenStand,
  t: TFunction,
  zeit: (iso: string) => string
): { text: string; warnung: boolean } | null {
  switch (core.kind) {
    case 'no-core':
      return { text: t('kiKosten.core.ohneCore'), warnung: false };
    case 'pending':
      return {
        text: t('kiKosten.core.gleich', { connection: verbindungsName(t, core.connection) }),
        warnung: false,
      };
    case 'ok':
      return { text: t('kiKosten.core.ok', { time: zeit(core.at) }), warnung: false };
    case 'outdated':
      return {
        text: t('kiKosten.core.veraltet', { connection: verbindungsName(t, core.connection) }),
        warnung: true,
      };
    case 'unreachable':
      return {
        text: t('kiKosten.core.nichtErreichbar', {
          connection: verbindungsName(t, core.connection),
          reason: core.reason,
          time: zeit(core.at),
        }),
        warnung: true,
      };
  }
}

/**
 * **“KI-Kosten” at the top of the tab** (ADR 0463): what has this
 * instance's AI cost in the last 30 days — one total, split into “aus Morfira” (everything
 * Morfira counts itself, including every call through Core) and “im Core (eigene Läufe)” (heartbeats,
 * MCP accesses, internal calls, administration — fetched from Core). No call is in both: Core
 * does not hand out calls from Morfira when fetching. Expandable per origin.
 *
 * Below it, how the retrieval is doing — without Core or with an unreachable Core a calm sentence
 * instead of an error; “Jetzt abholen” (fetch now) fetches immediately instead of on the next pass (every five minutes).
 */
export default function KiKostenGesamt({
  data,
  kosten,
  zahl,
}: {
  data: AiUsageOverview;
  kosten: (b: { costs: unknown[]; converted: AiConvertedCost }) => string;
  zahl: (n: number) => string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const abholen = useMutation({
    mutationFn: () => api.post('/api/admin/operations/ai-usage/core-import', {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['admin-ai-usage'] }),
  });
  const zeit = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
      new Date(iso)
    );
  const satz = coreSatz(data.core, t, zeit);
  const tokens = (b: { inputTokens: number; outputTokens: number }) =>
    zahl(b.inputTokens + b.outputTokens);
  const detailName = (herkunft: Herkunft, b: AiUsageBucket) =>
    herkunft === 'apps' ? t(`aiUsage.kind_${b.label}`, b.label) : b.label;

  return (
    <section
      className="rounded-lg border border-edge bg-surface p-4"
      data-testid="ki-kosten-gesamt"
    >
      <p className="text-xs text-content-subtle">
        {t('kiKosten.gesamtTitel', { days: data.days })}
      </p>
      <p className="text-2xl font-semibold text-content" data-testid="ki-kosten-summe">
        {kosten(data.total)}
      </p>
      <p className="text-xs text-content-faint">
        {t('kiKosten.gesamtUnter', {
          calls: data.total.calls,
          tokens: tokens(data.total),
          currency: data.currency,
        })}
      </p>

      <ul className="mt-3 divide-y divide-edge border-t border-edge">
        {nachHerkunft(data).map(({ key, bucket, details }) => (
          <li key={key} data-testid={`ki-kosten-herkunft-${key}`}>
            <details className="group py-2">
              <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                <span className="flex items-baseline gap-1.5 text-content-strong">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3 text-content-faint transition-transform group-open:rotate-90"
                  >
                    ›
                  </span>
                  {t(`kiKosten.herkunft.${key}`)}
                </span>
                <span className="font-medium text-content">{bucket ? kosten(bucket) : '—'}</span>
                <span className="w-full pl-4 text-xs text-content-faint">
                  {t('aiUsage.calls', { count: bucket?.calls ?? 0 })} ·{' '}
                  {t('kiKosten.tokens', { value: bucket ? tokens(bucket) : '0' })}
                </span>
              </summary>
              <p className="mt-1 pl-4 text-xs text-content-muted">
                {t(`kiKosten.herkunftHilfe.${key}`)}
              </p>
              {details.length === 0 ? (
                <p className="mt-1 pl-4 text-xs text-content-faint">{t('aiUsage.noData')}</p>
              ) : (
                <ul className="mt-2 space-y-1 pl-4">
                  {details.map((b) => (
                    <li
                      key={b.key}
                      className="flex flex-wrap justify-between gap-x-3 text-xs text-content-muted"
                    >
                      <span className="min-w-0 break-all text-content-strong">
                        {detailName(key, b)}
                      </span>
                      <span>
                        {t('aiUsage.calls', { count: b.calls })} · {kosten(b)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </li>
        ))}
      </ul>

      {satz && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            data-testid="ki-kosten-core-stand"
            className={
              satz.warnung
                ? 'text-xs text-amber-700 dark:text-amber-300'
                : 'text-xs text-content-faint'
            }
          >
            {satz.text}
          </p>
          {data.core.kind !== 'no-core' && (
            <button
              type="button"
              onClick={() => abholen.mutate()}
              disabled={abholen.isPending}
              className="rounded-lg border border-edge px-2.5 py-1 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50"
            >
              {abholen.isPending ? t('kiKosten.abholenLaeuft') : t('kiKosten.abholen')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
