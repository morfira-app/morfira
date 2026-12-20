import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { ArrowRight } from 'lucide-react';
import type { TypeConversionReading } from '@morfira/zod-schemas';

/**
 * Type change: how the existing values are read (ADR 0267). The server calculates every reading
 * through; here the human chooses — with “vorher → nachher” (before → after) examples and the values that do not fit.
 * For an ambiguous column (`03/04/2014`, `1.234`) nothing is preselected: there is no
 * right default there.
 */

export type ColumnKind = 'text' | 'numeric' | 'boolean' | 'date' | 'timestamptz';

export interface ConversionPreview {
  from: ColumnKind;
  to: ColumnKind;
  emptied: number;
  recommended: TypeConversionReading | null;
  ambiguous: boolean;
  readings: Array<{
    reading: TypeConversionReading | null;
    converted: number;
    lost: number;
    samples: Array<{ value: string; result: string }>;
    failures: Array<{ value: string; count: number }>;
  }>;
}

/** The reading that applies without action — none if the column is ambiguous. */
export function initialReading(c: ConversionPreview): TypeConversionReading | null | undefined {
  if (c.readings.length <= 1) return c.readings[0]?.reading ?? null;
  return c.ambiguous ? undefined : c.recommended;
}

/** A result the way a human reads it: `2014-08-03` → “3. August 2014”. */
function useShowResult(to: ColumnKind): (result: string) => string {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  return (result) => {
    if (to === 'date' || to === 'timestamptz') {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(result);
      if (!m) return result;
      const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(
        locale,
        { day: 'numeric', month: 'long', year: 'numeric' }
      );
      const offset = /(Z|[+-]\d{2}:\d{2})$/.exec(result)?.[1];
      return m[4] === undefined
        ? day
        : `${day}, ${m[4]}:${m[5]}${offset ? ` (${offset === 'Z' ? 'UTC' : `UTC${offset}`})` : ''}`;
    }
    if (to === 'numeric') {
      const n = Number(result);
      return Number.isFinite(n) ? n.toLocaleString(locale, { maximumFractionDigits: 20 }) : result;
    }
    if (to === 'boolean')
      return t(result === 'true' ? 'schemaImpact.bool_true' : 'schemaImpact.bool_false');
    return `„${result}“`;
  };
}

interface Props {
  field: string;
  conversion: ConversionPreview;
  value: TypeConversionReading | null | undefined;
  onChange: (reading: TypeConversionReading) => void;
}

export default function SchemaConversionChoice({ field, conversion, value, onChange }: Props) {
  const { t } = useTranslation();
  const show = useShowResult(conversion.to);
  const choosable = conversion.readings.length > 1;
  const chosen = conversion.readings.find((r) => r.reading === value);
  const outward = conversion.to === 'text';

  return (
    <div className="mt-2 space-y-2" data-conversion={field}>
      {choosable && (
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-content-muted">
            {t(outward ? 'schemaImpact.readingFormat' : 'schemaImpact.readingLegend')}
          </legend>
          {conversion.ambiguous && value === undefined && (
            <p className="mb-1 text-xs text-amber-700 dark:text-amber-300">
              {t('schemaImpact.readingAmbiguous')}
            </p>
          )}
          <div className="space-y-1">
            {conversion.readings.map((r) => (
              <label
                key={r.reading}
                className={`flex cursor-pointer items-start gap-2 rounded border px-2 py-1.5 text-sm ${
                  r.reading === value
                    ? 'border-[var(--accent-linie,var(--app-accent,#2563eb))] bg-surface'
                    : 'border-edge'
                }`}
              >
                <input
                  type="radio"
                  name={`reading-${field}`}
                  className="mt-0.5"
                  checked={r.reading === value}
                  onChange={() => r.reading && onChange(r.reading)}
                />
                <span className="min-w-0">
                  <span className="text-content">
                    {t(`schemaImpact.reading_${r.reading}_${outward ? 'out' : conversion.to}`)}
                  </span>
                  {r.reading === conversion.recommended && !conversion.ambiguous && (
                    <span className="ml-1 text-xs text-content-subtle">
                      {t('schemaImpact.readingRecommended')}
                    </span>
                  )}
                  {!outward && (
                    <span className="block text-xs text-content-muted">
                      {t('schemaImpact.readingCounts', { converted: r.converted, lost: r.lost })}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {chosen && (
        <>
          <p className="text-content-muted">
            {chosen.lost > 0
              ? t('schemaImpact.effect_type_changed', { count: chosen.lost })
              : t('schemaImpact.conversionAll', { count: chosen.converted })}
            {conversion.emptied > 0 &&
              ` ${t('schemaImpact.conversionEmptied', { count: conversion.emptied })}`}
          </p>
          {chosen.samples.length > 0 && (
            <div>
              <p className="text-xs font-medium text-content-muted">{t('schemaImpact.samples')}</p>
              <ul className="mt-0.5 space-y-0.5 text-xs">
                {chosen.samples.map((s) => (
                  <li key={s.value} className="flex items-center gap-1.5">
                    <code className="rounded bg-surface-sunken px-1 font-mono text-content">
                      {s.value}
                    </code>
                    <ArrowRight className="h-3 w-3 shrink-0 text-content-subtle" />
                    <span className="text-content">{show(s.result)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {chosen.failures.length > 0 && (
            <div>
              <p className="text-xs font-medium text-content-muted">{t('schemaImpact.failures')}</p>
              <ul className="mt-0.5 flex flex-wrap gap-1 text-xs">
                {chosen.failures.map((f) => (
                  <li key={f.value}>
                    <code className="rounded bg-surface-sunken px-1 font-mono text-content">
                      {f.value}
                    </code>
                    {f.count > 1 && <span className="ml-0.5 text-content-subtle">×{f.count}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
