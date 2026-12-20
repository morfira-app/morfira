import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import AiPriceFormModal from './AiPriceFormModal.js';
import AiCostBackfillModal from './AiCostBackfillModal.js';
import type { AiCostSettings as Einstellungen, AiExchangeRate, AiPrice } from './types.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface Props {
  /** Currencies with costs but without a rate (from the view) — offered for quick filling in. */
  missingRates: string[];
  /** Model identifiers from the usage, as a selection in the price form. */
  modelSuggestions: string[];
}

const LEER: Einstellungen = { currency: 'EUR', rates: [], prices: [] }; // format-locale: ok (AI cost currency, ADR 0182)

/**
 * “Preise und Kurse” (prices and rates; ADR 0182): instance currency, conversion rates and the price list per connection
 * and model — plus the explicitly triggered recalculation for rows without costs. Since ADR 0462
 * the content of the “KI & Wissen › KI-Modelle › Preise” tab (`AdminKiPreise`), before, a section
 * in the AI usage.
 *
 * A tab of its own and not a field on the connection: a price applies instance-wide (also for the
 * env connection, which is not editable there) and affects cost limits; which models still run
 * without a price and which currencies without a rate is handed in by the usage view as a suggestion.
 * Rates are maintained **by hand** — the instance asks no exchange-rate service on the internet; hence
 * every rate shows when and by whom.
 */
export default function AiCostSettings({ missingRates, modelSuggestions }: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [preisForm, setPreisForm] = useState<{ price?: AiPrice } | null>(null);
  const [nachberechnen, setNachberechnen] = useState(false);
  const [fehler, setFehler] = useState('');

  const { data: roh, isLoading } = useQuery({
    queryKey: ['admin-ai-costs'],
    queryFn: () => api.get<{ data: Einstellungen }>('/api/admin/operations/ai-costs'),
    select: (r) => r.data,
  });
  // Defensive: a response without these fields (older backend) should not topple the tab.
  const data: Einstellungen = {
    currency: roh?.currency ?? LEER.currency,
    rates: Array.isArray(roh?.rates) ? roh.rates : [],
    prices: Array.isArray(roh?.prices) ? roh.prices : [],
  };

  const neuLaden = () => {
    void qc.invalidateQueries({ queryKey: ['admin-ai-costs'] });
    void qc.invalidateQueries({ queryKey: ['admin-ai-usage'] });
    void qc.invalidateQueries({ queryKey: ['admin-ai-budgets'] });
  };
  const fehlerZeigen = (err: unknown) => setFehler(apiErrorLine(err, t));

  const preisLoeschen = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/operations/ai-costs/prices/${id}`),
    onSuccess: neuLaden,
    onError: fehlerZeigen,
  });
  const kursLoeschen = useMutation({
    mutationFn: (k: AiExchangeRate) =>
      api.delete(`/api/admin/operations/ai-costs/rates/${k.from}/${k.to}`),
    onSuccess: neuLaden,
    onError: fehlerZeigen,
  });

  const datum = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso)) : '—';
  const preis = (n: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(n);

  const gueltigeKurse = data.rates.filter((k) => k.to === data.currency);
  const fremdeKurse = data.rates.filter((k) => k.to !== data.currency);

  return (
    <section
      className="rounded-lg border border-edge bg-surface p-4"
      data-testid="ai-cost-settings"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-content-muted">{t('aiCost.title')}</h3>
          <p className="text-xs text-content-faint">{t('aiCost.intro')}</p>
        </div>
        <button
          onClick={() => setNachberechnen(true)}
          className="px-3 py-1.5 text-xs border border-edge-strong text-content rounded-lg hover:bg-surface-muted transition-colors"
        >
          {t('aiCost.backfillOpen')}
        </button>
      </div>

      {isLoading ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : (
        <div className="space-y-4">
          <Waehrung aktuell={data.currency} onSaved={neuLaden} onError={fehlerZeigen} />

          <div>
            <h4 className="text-xs font-semibold text-content-muted mb-1">
              {t('aiCost.ratesTitle', { currency: data.currency })}
            </h4>
            <p className="text-xs text-content-faint mb-2">{t('aiCost.ratesHint')}</p>
            {gueltigeKurse.length === 0 ? (
              <p className="text-xs text-content-muted mb-2">{t('aiCost.ratesNone')}</p>
            ) : (
              <ul className="space-y-1 mb-2">
                {gueltigeKurse.map((k) => (
                  <li
                    key={`${k.from}/${k.to}`}
                    className="flex flex-wrap items-baseline justify-between gap-2 text-sm"
                    data-testid={`ai-rate-${k.from}`}
                  >
                    <span className="text-content-strong">
                      {t('aiCost.rateLine', { from: k.from, rate: preis(k.rate), to: k.to })}
                    </span>
                    <span className="flex items-baseline gap-2 text-xs text-content-faint">
                      {t('aiCost.maintained', { date: datum(k.updatedAt), by: k.updatedBy ?? '—' })}
                      <button
                        onClick={async () => {
                          const ok = await confirm({
                            text: t('aiCost.rateDeleteConfirm', { from: k.from, to: k.to }),
                            confirmLabel: t('common.delete'),
                          });
                          if (ok) kursLoeschen.mutate(k);
                        }}
                        className="text-red-600 dark:text-red-400 hover:underline"
                      >
                        {t('common.delete')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <KursSetzen
              // Rebuild when the view reports a missing currency — the suggestion is the initial value.
              key={missingRates.join(',')}
              ziel={data.currency}
              vorschlag={missingRates.find((c) => c !== data.currency) ?? ''}
              onSaved={neuLaden}
              onError={fehlerZeigen}
            />
            {missingRates.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
                {t('aiCost.ratesMissing', {
                  currencies: missingRates.join(', '),
                  currency: data.currency,
                })}
              </p>
            )}
            {fremdeKurse.length > 0 && (
              <ul className="mt-2 space-y-1">
                {fremdeKurse.map((k) => (
                  <li
                    key={`${k.from}/${k.to}`}
                    className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-content-faint"
                  >
                    <span>
                      {t('aiCost.rateLine', { from: k.from, rate: preis(k.rate), to: k.to })} —{' '}
                      {t('aiCost.rateInactive', { currency: data.currency })}
                    </span>
                    <button
                      onClick={async () => {
                        const ok = await confirm({
                          text: t('aiCost.rateDeleteConfirm', { from: k.from, to: k.to }),
                          confirmLabel: t('common.delete'),
                        });
                        if (ok) kursLoeschen.mutate(k);
                      }}
                      className="text-red-600 dark:text-red-400 hover:underline"
                    >
                      {t('common.delete')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
              <h4 className="text-xs font-semibold text-content-muted">
                {t('aiCost.pricesTitle')}
              </h4>
              <button
                onClick={() => setPreisForm({})}
                className="px-3 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                {t('aiCost.priceCreate')}
              </button>
            </div>
            <p className="text-xs text-content-faint mb-2">{t('aiCost.pricesHint')}</p>
            {data.prices.length === 0 ? (
              <p className="text-xs text-content-muted">{t('aiCost.pricesNone')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-content-subtle border-b border-edge">
                      <th className="py-1 pr-2 font-medium">{t('aiCost.colModel')}</th>
                      <th className="py-1 pr-2 font-medium text-right">{t('aiCost.colInput')}</th>
                      <th className="py-1 pr-2 font-medium text-right">{t('aiCost.colOutput')}</th>
                      <th className="py-1 pr-2 font-medium">{t('aiCost.colMaintained')}</th>
                      <th className="py-1" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.prices.map((p) => (
                      <tr
                        key={p.id}
                        className="border-b border-edge last:border-0"
                        data-testid={`ai-price-${p.id}`}
                      >
                        <td className="py-1 pr-2">
                          <span className="font-mono text-content-strong break-all">
                            {p.modelRef}
                          </span>
                          {p.model === null && (
                            <span className="ml-1 rounded-full bg-surface-muted px-1.5 py-0.5 text-content-muted">
                              {t('aiCost.fallback')}
                            </span>
                          )}
                          {p.note && <span className="block text-content-faint">{p.note}</span>}
                        </td>
                        <td className="py-1 pr-2 text-right text-content">
                          {preis(p.inputPerMillion)} {p.currency}
                        </td>
                        <td className="py-1 pr-2 text-right text-content">
                          {preis(p.outputPerMillion)} {p.currency}
                        </td>
                        <td className="py-1 pr-2 text-content-faint">
                          {t('aiCost.maintained', {
                            date: datum(p.updatedAt),
                            by: p.updatedBy ?? '—',
                          })}
                        </td>
                        <td className="py-1 text-right whitespace-nowrap">
                          <button
                            onClick={() => setPreisForm({ price: p })}
                            className="text-blue-600 dark:text-blue-400 hover:underline mr-2"
                          >
                            {t('common.edit')}
                          </button>
                          <button
                            onClick={async () => {
                              const ok = await confirm({
                                text: t('aiCost.priceDeleteConfirm', { model: p.modelRef }),
                                confirmLabel: t('common.delete'),
                              });
                              if (ok) preisLoeschen.mutate(p.id);
                            }}
                            className="text-red-600 dark:text-red-400 hover:underline"
                          >
                            {t('common.delete')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {fehler && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{fehler}</p>}

      {preisForm && (
        <AiPriceFormModal
          {...(preisForm.price ? { price: preisForm.price } : {})}
          defaultCurrency={data.currency}
          suggestions={modelSuggestions}
          onClose={() => setPreisForm(null)}
          onSaved={() => {
            setPreisForm(null);
            neuLaden();
          }}
        />
      )}
      {nachberechnen && (
        <AiCostBackfillModal onDone={neuLaden} onClose={() => setNachberechnen(false)} />
      )}
    </section>
  );
}

/** The instance currency: conversion goes into it, cost limits are in it. */
function Waehrung({
  aktuell,
  onSaved,
  onError,
}: {
  aktuell: string;
  onSaved: () => void;
  onError: (err: unknown) => void;
}) {
  const { t } = useTranslation();
  const [wahl, setWahl] = useState(aktuell);
  const speichern = useMutation({
    mutationFn: () => api.put('/api/admin/operations/ai-costs/currency', { currency: wahl }),
    onSuccess: onSaved,
    onError,
  });
  return (
    <div>
      <label
        className="block text-xs font-medium text-content-muted mb-1"
        htmlFor="ai-cost-currency"
      >
        {t('aiCost.currencyLabel')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="ai-cost-currency"
          value={wahl}
          maxLength={3}
          onChange={(e) => setWahl(e.target.value.toUpperCase())}
          className="w-20 px-2 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface text-content"
        />
        <button
          onClick={() => speichern.mutate()}
          disabled={wahl === aktuell || !/^[A-Z]{3}$/.test(wahl) || speichern.isPending}
          className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
        >
          {t('common.save')}
        </button>
      </div>
      <p className="text-xs text-content-faint mt-1">{t('aiCost.currencyHint')}</p>
    </div>
  );
}

/** Set or replace a rate into the instance currency: 1 <foreign currency> = <rate> <instance>. */
function KursSetzen({
  ziel,
  vorschlag,
  onSaved,
  onError,
}: {
  ziel: string;
  vorschlag: string;
  onSaved: () => void;
  onError: (err: unknown) => void;
}) {
  const { t } = useTranslation();
  const [von, setVon] = useState(vorschlag);
  const [kurs, setKurs] = useState('');
  const wert = Number(kurs.replace(',', '.'));
  const gueltig =
    /^[A-Z]{3}$/.test(von) &&
    von !== ziel &&
    kurs.trim() !== '' &&
    Number.isFinite(wert) &&
    wert > 0;
  const speichern = useMutation({
    mutationFn: () => api.put(`/api/admin/operations/ai-costs/rates/${von}`, { rate: wert }),
    onSuccess: () => {
      setKurs('');
      onSaved();
    },
    onError,
  });
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-content">
      <span>1</span>
      <input
        aria-label={t('aiCost.rateFromLabel')}
        value={von}
        maxLength={3}
        onChange={(e) => setVon(e.target.value.toUpperCase())}
        placeholder="USD"
        className="w-20 px-2 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface text-content"
      />
      <span>=</span>
      <input
        aria-label={t('aiCost.rateLabel')}
        value={kurs}
        inputMode="decimal"
        onChange={(e) => setKurs(e.target.value)}
        placeholder="0.92"
        className="w-28 px-2 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface text-content"
      />
      <span>{ziel}</span>
      <button
        onClick={() => speichern.mutate()}
        disabled={!gueltig || speichern.isPending}
        className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
      >
        {t('aiCost.rateSave')}
      </button>
    </div>
  );
}
