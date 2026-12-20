import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import type { AiConvertedCost, AiUsageBucket, AiUsageOverview } from './ai-usage/types.js';
import { anteil, betrag, herkunftsAnteile } from './ai-usage/format.js';
import AiBudgetRules from './ai-usage/AiBudgetRules.js';
import AiPiiMeasurement from './ai-usage/AiPiiMeasurement.js';
import AiCorePrivacy from './ai-usage/AiCorePrivacy.js';
import PreiseVerweis from './ai-usage/PreiseVerweis.js';
import KiKostenGesamt from './ai-usage/KiKostenGesamt.js';

const AiUsageChart = lazy(() => import('./ai-usage/AiUsageChart.js'));

/** How many entries per ranking — the server delivers at most ten. */
const TOP = 10;

/**
 * “KI-Verbrauch” (AI usage) in the operations bundle (ADR 0180): What does the
 * AI cost us? Today and the last 30 days, per app, cost bearer, kind and model, plus the daily trend.
 *
 * One source: the usage record per model call (`ai_usage`). The assistant evaluation in the
 * “Zugriff & Audit” bundle stays as it is — it answers a different question (which form
 * is missing?), not the one about costs.
 *
 * Costs are in the **instance currency** (ADR 0182): reported by the provider or from the price list,
 * converted with the maintained rate. What has no rate is shown separately in its currency next to it
 * — it is never added, and a notice says that a cost limit does not see it. The share per
 * origin (provider / price list / no price) says how much of the usage is priced at all;
 * estimated numbers are shown as a share, so that nobody mistakes an estimate for an
 * invoice.
 *
 * Below that the measuring mode of PII protection (ADR 0186): what went to external connections in
 * personal-data patterns and files — clearly marked that nothing is redacted yet.
 *
 * Below that the rules of the AI quota (ADR 0181) with their current state — even when nothing
 * has been consumed yet: A limit is best set before it is needed.
 *
 * **At the top the total across both worlds** (ADR 0463): what Morfira counted and what the core
 * itself triggered (picked up), without double counting — `KiKostenGesamt`. All numbers below
 * (tiles, rankings, trend) count both origins; the quota rules only Morfira.
 *
 * **Prices and rates** have been under “KI & Wissen › KI-Modelle › Preise” since ADR 0462 — next to the
 * connections and models whose prices they are. Here only the link there is shown (below the
 * intro and at a missing conversion); computation continues to use them.
 */
export default function AdminAiUsage() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-ai-usage'],
    queryFn: () => api.get<{ data: AiUsageOverview }>('/api/admin/operations/ai-usage'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });

  const zahl = (n: number) =>
    new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  // In the instance currency; amounts without a rate hang on separately — never computed in.
  const kosten = (b: { costs: unknown[]; converted: AiConvertedCost }) => {
    if (b.costs.length === 0) return '—';
    const c = b.converted;
    const ohneKurs = c.missing.map((m) =>
      t('aiUsage.withoutRate', { amount: betrag(m.amount, m.currency, locale) })
    );
    const hatUmgerechnetes = c.missing.length < b.costs.length;
    return [...(hatUmgerechnetes ? [betrag(c.amount, c.currency, locale)] : []), ...ohneKurs].join(
      ' + '
    );
  };
  const tokens = (b: { inputTokens: number; outputTokens: number }) =>
    t('aiUsage.tokensInOut', { in: zahl(b.inputTokens), out: zahl(b.outputTokens) });

  const beschriftung = {
    app: (b: AiUsageBucket) => (b.key === '' ? t('aiUsage.noApp') : b.label || `#${b.key}`),
    bearer: (b: AiUsageBucket) => (b.key === 'unbekannt' ? t('aiUsage.unknownBearer') : b.label),
    kind: (b: AiUsageBucket) => t(`aiUsage.kind_${b.key}`, b.key),
    model: (b: AiUsageBucket) => b.label || t('aiUsage.unknownModel'),
  };

  return (
    <AdminPageShell
      scope="instance"
      intro={t('aiUsage.intro')}
      verweis={<PreiseVerweis />}
      width="wide"
    >
      <div className="space-y-5">
        {isLoading || !data ? (
          <p className="text-sm text-content-faint">{t('common.loading')}</p>
        ) : (
          <div className="space-y-5">
            {data.writeFailures > 0 && (
              <p
                role="alert"
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
              >
                {t('aiUsage.writeFailures', { count: data.writeFailures })}
              </p>
            )}

            <KiKostenGesamt data={data} kosten={kosten} zahl={zahl} />

            {data.total.calls === 0 ? (
              <p className="text-sm text-content-muted">{t('aiUsage.noData')}</p>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Kachel
                    label={t('aiUsage.today')}
                    value={tokens(data.total.today)}
                    sub={t('aiUsage.calls', { count: data.total.today.calls })}
                  />
                  <Kachel
                    label={t('aiUsage.todayCost')}
                    value={kosten(data.total.today)}
                    sub={t('aiUsage.costHint', { currency: data.currency })}
                  />
                  <Kachel
                    label={t('aiUsage.period', { days: data.days })}
                    value={tokens(data.total)}
                    sub={t('aiUsage.calls', { count: data.total.calls })}
                  />
                  <Kachel
                    label={t('aiUsage.periodCost', { days: data.days })}
                    value={kosten(data.total)}
                    sub={t('aiUsage.estimatedShare', {
                      percent: anteil(data.total),
                    })}
                  />
                </div>

                <Herkunft tokens={data.total.sourceTokens} />

                {data.missingRates.length > 0 && (
                  <p
                    role="status"
                    className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
                  >
                    {t('aiUsage.missingRates', {
                      currencies: data.missingRates.join(', '),
                      currency: data.currency,
                    })}
                  </p>
                )}

                <div className="rounded-lg border border-edge bg-surface p-4">
                  <h3 className="mb-3 text-sm font-semibold text-content-muted">
                    {t('aiUsage.daily', { timezone: data.timezone })}
                  </h3>
                  <div className="h-56">
                    <Suspense
                      fallback={<p className="text-sm text-content-faint">{t('common.loading')}</p>}
                    >
                      <AiUsageChart days={data.daily} />
                    </Suspense>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <Rangliste
                    title={t('aiUsage.byApp')}
                    rows={data.byApp}
                    label={beschriftung.app}
                    wert={tokens}
                    heute={(b) => zahl(b.today.inputTokens + b.today.outputTokens)}
                    kosten={kosten}
                  />
                  <Rangliste
                    title={t('aiUsage.byBearer')}
                    rows={data.byBearer}
                    label={beschriftung.bearer}
                    wert={tokens}
                    heute={(b) => zahl(b.today.inputTokens + b.today.outputTokens)}
                    kosten={kosten}
                  />
                  <Rangliste
                    title={t('aiUsage.byKind')}
                    rows={data.byKind}
                    label={beschriftung.kind}
                    wert={tokens}
                    heute={(b) => zahl(b.today.inputTokens + b.today.outputTokens)}
                    kosten={kosten}
                  />
                  <Rangliste
                    title={t('aiUsage.byModel')}
                    rows={data.byModel}
                    label={beschriftung.model}
                    wert={tokens}
                    heute={(b) => zahl(b.today.inputTokens + b.today.outputTokens)}
                    kosten={kosten}
                    ohnePreisZeigen
                  />
                </div>
              </>
            )}
          </div>
        )}
        <AiPiiMeasurement />
        <AiCorePrivacy />
        <AiBudgetRules />
      </div>
    </AdminPageShell>
  );
}

/** How much of the usage is priced — by tokens, per origin of the costs (ADR 0182). */
function Herkunft({ tokens }: { tokens: AiUsageBucket['sourceTokens'] }) {
  const { t } = useTranslation();
  const a = herkunftsAnteile(tokens);
  const teile = [
    { key: 'provider', prozent: a.provider, farbe: 'bg-emerald-500 dark:bg-emerald-400' },
    { key: 'price_list', prozent: a.price_list, farbe: 'bg-blue-500 dark:bg-blue-400' },
    { key: 'none', prozent: a.none, farbe: 'bg-slate-300 dark:bg-slate-600' },
  ] as const;
  return (
    <div className="rounded-lg border border-edge bg-surface p-4" data-testid="ai-cost-sources">
      <p className="text-xs text-content-subtle mb-2">{t('aiUsage.sourcesTitle')}</p>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-muted">
        {teile.map((teil) => (
          // The width is a measured value — not expressible as a class (rule 19).
          <div key={teil.key} className={teil.farbe} style={{ width: `${teil.prozent}%` }} />
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-content-muted">
        {teile.map((teil) => (
          <span key={teil.key} className="flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${teil.farbe}`} />
            {t(`aiUsage.source_${teil.key}`, { percent: teil.prozent })}
          </span>
        ))}
      </p>
    </div>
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
  wert,
  heute,
  kosten,
  ohnePreisZeigen = false,
}: {
  title: string;
  rows: AiUsageBucket[];
  label: (b: AiUsageBucket) => string;
  wert: (b: AiUsageBucket) => string;
  heute: (b: AiUsageBucket) => string;
  kosten: (b: AiUsageBucket) => string;
  /** Mark rows without a price — in “Je Modell” (per model) the hint where a price is missing. */
  ohnePreisZeigen?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section className="rounded-lg border border-edge bg-surface p-4">
      <h3 className="mb-3 text-sm font-semibold text-content-muted">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-content-faint">{t('aiUsage.noData')}</p>
      ) : (
        <ul className="space-y-2">
          {rows.slice(0, TOP).map((b) => (
            <li key={b.key} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-content-strong">{label(b)}</span>
                <span className="shrink-0 font-medium text-content">{wert(b)}</span>
              </div>
              <div className="flex justify-between gap-3 text-xs text-content-faint">
                <span>
                  {t('aiUsage.calls', { count: b.calls })} ·{' '}
                  {t('aiUsage.todayShort', { value: heute(b) })}
                </span>
                <span>
                  {ohnePreisZeigen && b.sourceTokens.none > 0 && (
                    <span className="mr-2 text-amber-700 dark:text-amber-300">
                      {t('aiUsage.unpriced')}
                    </span>
                  )}
                  {kosten(b)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
