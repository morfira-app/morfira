import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import type { AiPrice } from './types.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface Props {
  /** Set ⇒ edit, otherwise create. */
  price?: AiPrice;
  /** Prefill when creating, e.g. a model without a price from the ranking “Je Modell”. */
  initialModelRef?: string;
  /** The currency a new price carries first (the instance currency). */
  defaultCurrency: string;
  /** Model identifiers to choose from — those that already occur in the usage. */
  suggestions: string[];
  onSaved: () => void;
  onClose: () => void;
}

const BEZUG = /^@[a-z0-9][a-z0-9-]*(\/\S.*)?$/;

/**
 * Form of a price in the AI price list (ADR 0182): for what (`@verbindung/modell` or `@verbindung`
 * as a fallback for every model of the connection), price per 1 million input and output tokens and the
 * currency. A price of 0 is allowed — a local model costs nothing, and that should be shown as such instead of
 * as “ohne Preis” (no price).
 *
 * A changed price affects only future calls; what has already been counted keeps its amount.
 */
export default function AiPriceFormModal({
  price,
  initialModelRef,
  defaultCurrency,
  suggestions,
  onSaved,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const isEdit = price !== undefined;
  const [modelRef, setModelRef] = useState(price?.modelRef ?? initialModelRef ?? '');
  const [input, setInput] = useState(price ? String(price.inputPerMillion) : '');
  const [output, setOutput] = useState(price ? String(price.outputPerMillion) : '');
  const [currency, setCurrency] = useState(price?.currency ?? defaultCurrency);
  const [note, setNote] = useState(price?.note ?? '');
  const [error, setError] = useState('');

  const ein = Number(input);
  const aus = Number(output);
  const gueltig =
    BEZUG.test(modelRef.trim()) &&
    input.trim() !== '' &&
    output.trim() !== '' &&
    Number.isFinite(ein) &&
    ein >= 0 &&
    Number.isFinite(aus) &&
    aus >= 0 &&
    /^[A-Z]{3}$/.test(currency);

  const mutation = useMutation({
    mutationFn: () => {
      const body = {
        modelRef: modelRef.trim(),
        inputPerMillion: ein,
        outputPerMillion: aus,
        currency,
        note: note.trim() ? note.trim() : null,
      };
      return isEdit
        ? api.put(`/api/admin/operations/ai-costs/prices/${price.id}`, body)
        : api.post('/api/admin/operations/ai-costs/prices', body);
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
        aria-label={isEdit ? t('aiCost.priceEditTitle') : t('aiCost.priceCreateTitle')}
        className="bg-surface rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto"
      >
        <h3 className="text-base font-semibold text-content mb-4">
          {isEdit ? t('aiCost.priceEditTitle') : t('aiCost.priceCreateTitle')}
        </h3>

        <div className="space-y-3">
          <div>
            <label className={labelCls} htmlFor="ai-price-model">
              {t('aiCost.priceModelLabel')}
            </label>
            <input
              id="ai-price-model"
              value={modelRef}
              onChange={(e) => setModelRef(e.target.value)}
              list="ai-price-model-options"
              placeholder="@openrouter/anthropic/claude-sonnet-5"
              className={`${inputCls} font-mono`}
            />
            <datalist id="ai-price-model-options">
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <p className="text-xs text-content-faint mt-1">{t('aiCost.priceModelHint')}</p>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label className={labelCls} htmlFor="ai-price-in">
                {t('aiCost.priceInputLabel')}
              </label>
              <input
                id="ai-price-in"
                type="number"
                min={0}
                step="0.01"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="flex-1">
              <label className={labelCls} htmlFor="ai-price-out">
                {t('aiCost.priceOutputLabel')}
              </label>
              <input
                id="ai-price-out"
                type="number"
                min={0}
                step="0.01"
                value={output}
                onChange={(e) => setOutput(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="w-24">
              <label className={labelCls} htmlFor="ai-price-currency">
                {t('aiBudget.currencyLabel')}
              </label>
              <input
                id="ai-price-currency"
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className={inputCls}
              />
            </div>
          </div>
          <p className="text-xs text-content-faint">{t('aiCost.priceHint')}</p>

          <div>
            <label className={labelCls} htmlFor="ai-price-note">
              {t('aiBudget.noteLabel')}
            </label>
            <input
              id="ai-price-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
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
