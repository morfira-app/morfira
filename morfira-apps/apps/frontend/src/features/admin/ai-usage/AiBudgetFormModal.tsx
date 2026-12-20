import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import type { Application } from '@morfira/types';
import { AI_USAGE_KINDS, type AiBudgetScope } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import type { AiBudgetRule } from './types.js';

interface Props {
  /** Set ⇒ edit (the scope stays), otherwise create. */
  rule?: AiBudgetRule;
  /** The instance currency — in it a cost limit counts all currencies that have a rate (ADR 0182). */
  defaultCurrency: string;
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Form of an AI quota rule (ADR 0181): scope (instance, app, cost bearer, function
 * — the latter optionally per cost bearer, ADR 0183) and its reference, the daily limit in tokens, optionally costs in a currency, warning threshold, whether the
 * rule blocks or only warns, and whether it is active.
 *
 * The scope is fixed when editing — a rule that changes it would be a different rule.
 */
export default function AiBudgetFormModal({ rule, defaultCurrency, onSaved, onClose }: Props) {
  const { t } = useTranslation();
  const isEdit = rule !== undefined;

  const [scope, setScope] = useState<AiBudgetScope>(rule?.scope ?? 'user');
  const [scopeRef, setScopeRef] = useState(rule?.scopeRef ?? '');
  const [perBearer, setPerBearer] = useState(rule?.perBearer ?? false);
  const [limitTokens, setLimitTokens] = useState(rule ? String(rule.limitTokens) : '1000000');
  const [limitCost, setLimitCost] = useState(rule?.limitCost != null ? String(rule.limitCost) : '');
  const [currency, setCurrency] = useState(rule?.currency ?? defaultCurrency);
  const [warnPercent, setWarnPercent] = useState(rule ? String(rule.warnPercent) : '80');
  const [enforce, setEnforce] = useState(rule?.enforce ?? false);
  const [active, setActive] = useState(rule?.active ?? true);
  const [note, setNote] = useState(rule?.note ?? '');
  const [error, setError] = useState('');

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: scope === 'app' && !isEdit,
  });

  const tokens = Number(limitTokens);
  const warn = Number(warnPercent);
  const kosten = limitCost.trim() === '' ? null : Number(limitCost);
  const gueltig =
    Number.isInteger(tokens) &&
    tokens > 0 &&
    Number.isInteger(warn) &&
    warn >= 1 &&
    warn <= 100 &&
    (kosten === null || (Number.isFinite(kosten) && kosten > 0 && /^[A-Z]{3}$/.test(currency))) &&
    (isEdit || scope === 'instance' || scopeRef.trim() !== '');

  const mutation = useMutation({
    mutationFn: () => {
      const felder = {
        limitTokens: tokens,
        limitCost: kosten,
        currency: kosten === null ? null : currency,
        warnPercent: warn,
        enforce,
        active,
        note: note.trim() ? note.trim() : null,
      };
      return isEdit
        ? api.put(`/api/admin/operations/ai-budgets/${rule.id}`, felder)
        : api.post('/api/admin/operations/ai-budgets', {
            scope,
            ...(scope === 'instance' ? {} : { scopeRef: scopeRef.trim() }),
            ...(scope === 'function' && perBearer ? { perBearer: true } : {}),
            ...felder,
          });
    },
    onSuccess: () => onSaved(),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const inputCls =
    'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface text-content focus:outline-none focus:ring-2 focus:ring-blue-500';
  const labelCls = 'block text-sm font-medium text-content-strong mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div
        role="dialog"
        aria-label={isEdit ? t('aiBudget.editTitle') : t('aiBudget.createTitle')}
        className="bg-surface rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto"
      >
        <h3 className="text-base font-semibold text-content mb-4">
          {isEdit ? t('aiBudget.editTitle') : t('aiBudget.createTitle')}
        </h3>

        <div className="space-y-3">
          <div>
            <label className={labelCls} htmlFor="ai-budget-scope">
              {t('aiBudget.scopeLabel')}
            </label>
            <select
              id="ai-budget-scope"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as AiBudgetScope);
                setScopeRef('');
              }}
              disabled={isEdit}
              className={`${inputCls} disabled:opacity-60`}
            >
              <option value="instance">{t('aiBudget.scope_instance')}</option>
              <option value="app">{t('aiBudget.scope_app')}</option>
              <option value="user">{t('aiBudget.scope_user')}</option>
              <option value="function">{t('aiBudget.scope_function')}</option>
            </select>
            <p className="text-xs text-content-faint mt-1">{t(`aiBudget.scopeHint_${scope}`)}</p>
          </div>

          {scope === 'app' && (
            <div>
              <label className={labelCls} htmlFor="ai-budget-ref">
                {t('aiBudget.appLabel')}
              </label>
              <select
                id="ai-budget-ref"
                value={scopeRef}
                onChange={(e) => setScopeRef(e.target.value)}
                disabled={isEdit}
                className={`${inputCls} disabled:opacity-60`}
              >
                <option value="">{t('aiBudget.selectApp')}</option>
                {isEdit && <option value={scopeRef}>#{scopeRef}</option>}
                {(apps ?? []).map((a) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {scope === 'user' && (
            <div>
              <label className={labelCls} htmlFor="ai-budget-ref">
                {t('aiBudget.bearerLabel')}
              </label>
              <input
                id="ai-budget-ref"
                value={scopeRef}
                onChange={(e) => setScopeRef(e.target.value)}
                disabled={isEdit}
                placeholder={t('aiBudget.bearerPlaceholder')}
                className={`${inputCls} disabled:opacity-60`}
              />
              <p className="text-xs text-content-faint mt-1">{t('aiBudget.bearerHint')}</p>
            </div>
          )}
          {scope === 'function' && (
            <div>
              <label className={labelCls} htmlFor="ai-budget-ref">
                {t('aiBudget.kindLabel')}
              </label>
              <select
                id="ai-budget-ref"
                value={scopeRef}
                onChange={(e) => setScopeRef(e.target.value)}
                disabled={isEdit}
                className={`${inputCls} disabled:opacity-60`}
              >
                <option value="">{t('aiBudget.selectKind')}</option>
                {AI_USAGE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`aiUsage.kind_${k}`, k)}
                  </option>
                ))}
              </select>
              {/* Per cost bearer (ADR 0183) belongs to the scope — fixed when editing, like it. */}
              <label className="mt-2 flex items-start gap-2 text-sm text-content-strong">
                <input
                  type="checkbox"
                  checked={perBearer}
                  onChange={(e) => setPerBearer(e.target.checked)}
                  disabled={isEdit}
                  className="mt-0.5"
                />
                <span>
                  {t('aiBudget.perBearerLabel')}
                  <span className="block text-xs text-content-faint">
                    {t('aiBudget.perBearerHint')}
                  </span>
                </span>
              </label>
            </div>
          )}

          <div className="flex gap-3">
            <div className="flex-1">
              <label className={labelCls} htmlFor="ai-budget-tokens">
                {t('aiBudget.limitTokensLabel')}
              </label>
              <input
                id="ai-budget-tokens"
                type="number"
                min={1}
                step={1000}
                value={limitTokens}
                onChange={(e) => setLimitTokens(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="w-28">
              <label className={labelCls} htmlFor="ai-budget-warn">
                {t('aiBudget.warnPercentLabel')}
              </label>
              <input
                id="ai-budget-warn"
                type="number"
                min={1}
                max={100}
                value={warnPercent}
                onChange={(e) => setWarnPercent(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label className={labelCls} htmlFor="ai-budget-cost">
                {t('aiBudget.limitCostLabel')}
              </label>
              <input
                id="ai-budget-cost"
                type="number"
                min={0}
                step="0.01"
                value={limitCost}
                onChange={(e) => setLimitCost(e.target.value)}
                placeholder={t('aiBudget.limitCostPlaceholder')}
                className={inputCls}
              />
            </div>
            <div className="w-28">
              <label className={labelCls} htmlFor="ai-budget-currency">
                {t('aiBudget.currencyLabel')}
              </label>
              <input
                id="ai-budget-currency"
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className={inputCls}
              />
            </div>
          </div>
          <p className="text-xs text-content-faint">
            {currency === defaultCurrency
              ? t('aiBudget.costHint', { currency: defaultCurrency })
              : t('aiBudget.costHintForeign', { currency, instance: defaultCurrency })}
          </p>

          <label className="flex items-start gap-2 text-sm text-content-strong">
            <input
              type="checkbox"
              checked={enforce}
              onChange={(e) => setEnforce(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              {t('aiBudget.enforceLabel')}
              <span className="block text-xs text-content-faint">{t('aiBudget.enforceHint')}</span>
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm text-content-strong">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            {t('aiBudget.activeLabel')}
          </label>

          <div>
            <label className={labelCls} htmlFor="ai-budget-note">
              {t('aiBudget.noteLabel')}
            </label>
            <textarea
              id="ai-budget-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className={inputCls}
            />
          </div>
        </div>

        {error && <p className="mt-3 text-xs text-red-500 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => mutation.mutate()}
            disabled={!gueltig || mutation.isPending}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
