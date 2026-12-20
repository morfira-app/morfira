import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import type { Application } from '@morfira/types';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import AiBudgetFormModal from './AiBudgetFormModal.js';
import type { AiBudgetList, AiBudgetRule } from './types.js';

/** Color of the bar and the state — the tint carries the same message as the word next to it. */
const TON: Record<AiBudgetRule['state'], { bar: string; badge: string }> = {
  ok: {
    bar: 'bg-emerald-500 dark:bg-emerald-400',
    badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  },
  warning: {
    bar: 'bg-amber-500 dark:bg-amber-400',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  },
  exhausted: {
    bar: 'bg-red-500 dark:bg-red-400',
    badge: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  },
};

/**
 * The AI quota rules in the “KI-Verbrauch” (AI usage) tab (ADR 0181): per rule scope, limit and
 * today's state as a bar with percent and state (ok · warning · exhausted), plus create,
 * edit, delete — and the time zone in which a “day” begins.
 *
 * A rule that does not block says so next to the state: “exhausted” on a warn rule means
 * that calls continue to run — nobody should mistake that for a block. A rule per cost bearer
 * (ADR 0183) shows the state of the most exhausted bearer and names it.
 */
export default function AiBudgetRules() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [bearbeiten, setBearbeiten] = useState<AiBudgetRule | null>(null);
  const [anlegen, setAnlegen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-ai-budgets'],
    queryFn: () => api.get<{ data: AiBudgetList }>('/api/admin/operations/ai-budgets'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });
  const brauchtApps = (data?.rules ?? []).some((r) => r.scope === 'app');
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: brauchtApps,
  });

  const neuLaden = () => {
    void qc.invalidateQueries({ queryKey: ['admin-ai-budgets'] });
    void qc.invalidateQueries({ queryKey: ['admin-ai-usage'] });
  };

  const loeschen = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/operations/ai-budgets/${id}`),
    onSuccess: neuLaden,
  });

  const zahl = (n: number) => new Intl.NumberFormat(locale).format(n);
  const bereich = (r: AiBudgetRule): string => {
    switch (r.scope) {
      case 'instance':
        return t('aiBudget.scope_instance');
      case 'app': {
        const app = apps?.find((a) => String(a.id) === r.scopeRef);
        return t('aiBudget.ruleApp', { name: app?.name ?? `#${r.scopeRef ?? ''}` });
      }
      case 'user':
        return t('aiBudget.ruleUser', { name: r.scopeRef ?? '' });
      case 'function':
        return t(r.perBearer ? 'aiBudget.ruleFunctionPerBearer' : 'aiBudget.ruleFunction', {
          name: t(`aiUsage.kind_${r.scopeRef ?? ''}`, r.scopeRef ?? ''),
        });
    }
  };

  const fragenUndLoeschen = async (r: AiBudgetRule) => {
    const ok = await confirm({
      text: t('aiBudget.deleteConfirm', { rule: bereich(r) }),
      confirmLabel: t('common.delete'),
    });
    if (ok) loeschen.mutate(r.id);
  };

  return (
    <section className="rounded-lg border border-edge bg-surface p-4" data-testid="ai-budget-rules">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-content-muted">{t('aiBudget.title')}</h3>
          <p className="text-xs text-content-faint">{t('aiBudget.intro')}</p>
          {/* ADR 0463: the runs fetched from Core count toward the total, not toward these rules. */}
          <p className="text-xs text-content-faint" data-testid="ai-budget-nur-morfira">
            {t('aiBudget.nurMorfira')}
          </p>
        </div>
        <button
          onClick={() => setAnlegen(true)}
          className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
        >
          {t('aiBudget.create')}
        </button>
      </div>

      {(data?.legacy ?? []).map((l) => (
        // Not silent (ADR 0183): a superseded setting that someone has set again has no effect
        // — nobody should mistake that for a limit.
        <p
          key={l.key}
          className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200"
          data-testid="ai-budget-legacy"
        >
          {t('aiBudget.legacySetting', { key: l.key, value: l.value })}
        </p>
      ))}

      {isLoading || !data ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : data.rules.length === 0 ? (
        <p className="text-sm text-content-muted">{t('aiBudget.none')}</p>
      ) : (
        <ul className="space-y-3">
          {data.rules.map((r) => {
            const prozent = Math.floor(r.ratio * 100);
            const ton = TON[r.state];
            return (
              <li key={r.id} className="text-sm" data-testid={`ai-budget-rule-${r.id}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-content-strong">{bereich(r)}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={`rounded-full px-2 py-0.5 ${ton.badge}`}>
                      {t(`aiBudget.state_${r.state}`)}
                    </span>
                    <span className="rounded-full bg-surface-muted px-2 py-0.5 text-content-muted">
                      {r.enforce ? t('aiBudget.enforcing') : t('aiBudget.warnOnly')}
                    </span>
                    {!r.active && (
                      <span className="rounded-full bg-surface-muted px-2 py-0.5 text-content-subtle">
                        {t('common.inactive')}
                      </span>
                    )}
                  </span>
                </div>
                <div
                  className="mt-1 h-2 w-full overflow-hidden rounded-full bg-surface-muted"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(prozent, 100)}
                  aria-label={bereich(r)}
                >
                  {/* The width is a measured value — not expressible as a class (rule 19). */}
                  <div
                    className={`h-full ${ton.bar}`}
                    style={{ width: `${Math.min(r.ratio, 1) * 100}%` }}
                  />
                </div>
                <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-content-faint">
                  <span>
                    {t('aiBudget.usedOf', {
                      percent: prozent,
                      used: zahl(r.usedTokens),
                      limit: zahl(r.limitTokens),
                    })}
                    {r.limitCost != null && r.currency && (
                      <>
                        {' · '}
                        {t('aiBudget.costOf', {
                          used: r.usedCost.toFixed(4),
                          limit: r.limitCost,
                          currency: r.currency,
                        })}
                      </>
                    )}
                    {' · '}
                    {t('aiBudget.warnAt', { percent: r.warnPercent })}
                  </span>
                  <span className="flex gap-2">
                    <button
                      onClick={() => setBearbeiten(r)}
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {t('common.edit')}
                    </button>
                    <button
                      onClick={() => void fragenUndLoeschen(r)}
                      className="text-red-600 dark:text-red-400 hover:underline"
                    >
                      {t('common.delete')}
                    </button>
                  </span>
                </div>
                {r.limitCost != null && r.unconvertedCurrencies.length > 0 && (
                  // Not silent (ADR 0182): costs without a rate are not part of the limit's state.
                  <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
                    {t('aiBudget.unconverted', {
                      currencies: r.unconvertedCurrencies.join(', '),
                      currency: r.currency ?? '',
                    })}
                  </p>
                )}
                {r.perBearer && (
                  // The state of a rule per cost bearer is that of the most exhausted
                  // bearer — who that is belongs with it, otherwise the bar reads as a total.
                  <p className="mt-0.5 text-xs text-content-faint">
                    {r.bearer
                      ? t('aiBudget.perBearerTop', { bearer: r.bearer })
                      : t('aiBudget.perBearerNone')}
                  </p>
                )}
                {r.note && <p className="mt-0.5 text-xs text-content-faint">{r.note}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {data && <Zeitzone aktuell={data.timezone} onSaved={neuLaden} />}

      {(anlegen || bearbeiten) && (
        <AiBudgetFormModal
          {...(bearbeiten ? { rule: bearbeiten } : {})}
          defaultCurrency={data?.currency ?? 'EUR'} // format-locale: ok (AI cost currency, ADR 0182)
          onClose={() => {
            setAnlegen(false);
            setBearbeiten(null);
          }}
          onSaved={() => {
            setAnlegen(false);
            setBearbeiten(null);
            neuLaden();
          }}
        />
      )}
    </section>
  );
}

/**
 * When a “day” of the quota and the view begins (`ai.usage.timezone`). The selection offers only
 * named zones — a bare offset like `+03:00` would mean the opposite in PostgreSQL (ADR 0181).
 */
function Zeitzone({ aktuell, onSaved }: { aktuell: string; onSaved: () => void }) {
  const { t } = useTranslation();
  const [wahl, setWahl] = useState(aktuell);
  const [fehler, setFehler] = useState('');
  const zonen = useMemo(() => {
    const liste = ['UTC', ...Intl.supportedValuesOf('timeZone')];
    return liste.includes(aktuell) ? liste : [aktuell, ...liste];
  }, [aktuell]);

  const speichern = useMutation({
    mutationFn: () => api.put('/api/admin/operations/ai-usage/timezone', { timezone: wahl }),
    onSuccess: () => {
      setFehler('');
      onSaved();
    },
    onError: (err) => setFehler(apiErrorLine(err, t)),
  });

  return (
    <div className="mt-4 border-t border-edge pt-3">
      <label className="block text-xs font-medium text-content-muted mb-1" htmlFor="ai-usage-tz">
        {t('aiBudget.timezoneLabel')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id="ai-usage-tz"
          value={wahl}
          onChange={(e) => setWahl(e.target.value)}
          className="px-2 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface text-content"
        >
          {zonen.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        <button
          onClick={() => speichern.mutate()}
          disabled={wahl === aktuell || speichern.isPending}
          className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
        >
          {t('common.save')}
        </button>
      </div>
      <p className="text-xs text-content-faint mt-1">{t('aiBudget.timezoneHint')}</p>
      {fehler && <p className="text-xs text-red-500 dark:text-red-400 mt-1">{fehler}</p>}
    </div>
  );
}
