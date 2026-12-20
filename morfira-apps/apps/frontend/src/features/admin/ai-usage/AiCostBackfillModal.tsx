import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { betrag } from './format.js';
import type { AiCostBackfillPreview, AiUsageCost } from './types.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface Props {
  onDone: () => void;
  onClose: () => void;
}

/**
 * The recalculation of costs for usage rows without costs (ADR 0182) — **preview first**:
 * per connection and model the rows, the price that would apply, and the amount; rows whose
 * connection was not in the row (existing data from before ADR 0180) are marked as “angenommen: Standardverbindung” (assumed: default connection).
 * It is executed only after a confirmation prompt, and only for rows without costs: what
 * already has an amount — reported or computed at call time — stays untouched.
 */
export default function AiCostBackfillModal({ onDone, onClose }: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const [ergebnis, setErgebnis] = useState<{ rows: number; costs: AiUsageCost[] } | null>(null);
  const [error, setError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-ai-cost-backfill'],
    queryFn: () =>
      api.get<{ data: AiCostBackfillPreview }>('/api/admin/operations/ai-costs/backfill'),
    select: (r) => r.data,
    // The preview must show the state from now, not the one from the last opening.
    gcTime: 0,
  });

  const ausfuehren = useMutation({
    mutationFn: () =>
      api.post<{ data: { rows: number; costs: AiUsageCost[] } }>(
        '/api/admin/operations/ai-costs/backfill',
        {}
      ),
    onSuccess: (r) => {
      setErgebnis(r.data);
      onDone();
    },
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const zahl = (n: number) => new Intl.NumberFormat(locale).format(n);
  const summen = (c: AiUsageCost[]) =>
    c.length === 0 ? '—' : c.map((k) => betrag(k.amount, k.currency, locale)).join(' · ');

  const fragenUndAusfuehren = async () => {
    if (!data) return;
    const ok = await confirm({
      text: t('aiCost.backfillConfirm', {
        rows: zahl(data.pricedRows),
        amount: summen(data.costs),
      }),
      confirmLabel: t('aiCost.backfillRun'),
      tone: 'neutral',
    });
    if (ok) ausfuehren.mutate();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div
        role="dialog"
        aria-label={t('aiCost.backfillTitle')}
        className="bg-surface rounded-xl shadow-2xl p-6 max-w-3xl w-full mx-4 max-h-[90vh] overflow-y-auto"
      >
        <h3 className="text-base font-semibold text-content mb-1">{t('aiCost.backfillTitle')}</h3>
        <p className="text-xs text-content-faint mb-4">{t('aiCost.backfillIntro')}</p>

        {isLoading || !data ? (
          <p className="text-sm text-content-faint">{t('common.loading')}</p>
        ) : ergebnis ? (
          <p className="text-sm text-content" data-testid="ai-cost-backfill-result">
            {t('aiCost.backfillDone', {
              rows: zahl(ergebnis.rows),
              amount: summen(ergebnis.costs),
            })}
          </p>
        ) : data.rows === 0 ? (
          <p className="text-sm text-content-muted">{t('aiCost.backfillNothing')}</p>
        ) : (
          <>
            <p className="text-sm text-content mb-3" data-testid="ai-cost-backfill-summary">
              {t('aiCost.backfillSummary', {
                rows: zahl(data.rows),
                priced: zahl(data.pricedRows),
                amount: summen(data.costs),
              })}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-content-subtle border-b border-edge">
                    <th className="py-1 pr-2 font-medium">{t('aiCost.colModel')}</th>
                    <th className="py-1 pr-2 font-medium text-right">{t('aiCost.colRows')}</th>
                    <th className="py-1 pr-2 font-medium text-right">{t('aiCost.colTokens')}</th>
                    <th className="py-1 pr-2 font-medium">{t('aiCost.colPrice')}</th>
                    <th className="py-1 font-medium text-right">{t('aiCost.colCost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.groups.map((g) => {
                    const bezug = g.connectionSlug
                      ? `@${g.connectionSlug}${g.model ? `/${g.model}` : ''}`
                      : (g.model ?? t('aiUsage.unknownModel'));
                    return (
                      <tr
                        key={`${g.connectionSlug ?? ''}|${g.model ?? ''}|${String(g.connectionAssumed)}`}
                        className="border-b border-edge last:border-0 align-top"
                      >
                        <td className="py-1 pr-2">
                          <span className="font-mono text-content-strong break-all">{bezug}</span>
                          {g.connectionAssumed && (
                            <span className="block text-content-faint">
                              {g.connectionSlug
                                ? t('aiCost.backfillAssumed')
                                : t('aiCost.backfillNoConnection')}
                            </span>
                          )}
                          {g.estimated && (
                            <span className="block text-content-faint">
                              {t('aiCost.backfillEstimated')}
                            </span>
                          )}
                        </td>
                        <td className="py-1 pr-2 text-right text-content">{zahl(g.rows)}</td>
                        <td className="py-1 pr-2 text-right text-content">
                          {t('aiUsage.tokensInOut', {
                            in: zahl(g.inputTokens),
                            out: zahl(g.outputTokens),
                          })}
                        </td>
                        <td className="py-1 pr-2 text-content">
                          {g.price ? (
                            <>
                              <span className="font-mono">{g.price.modelRef}</span>
                              {g.price.fallback && (
                                <span className="text-content-faint">
                                  {' '}
                                  ({t('aiCost.fallback')})
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-300">
                              {t('aiCost.noPrice')}
                            </span>
                          )}
                        </td>
                        <td className="py-1 text-right text-content">
                          {g.price && g.cost != null
                            ? betrag(g.cost, g.price.currency, locale)
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {error && <p className="mt-3 text-xs text-red-500 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg transition-colors"
          >
            {ergebnis ? t('common.close') : t('common.cancel')}
          </button>
          {!ergebnis && (
            <button
              onClick={() => void fragenUndAusfuehren()}
              disabled={!data || data.pricedRows === 0 || ausfuehren.isPending}
              className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {t('aiCost.backfillRun')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
