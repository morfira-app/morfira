import { useTranslation } from 'react-i18next';
import { geltenderTon, safeCssColor, type Ton, type TonSchwelle } from '@morfira/builder-shared';
import type { ElementProps } from '../registry.js';
import { thresholdColor, type Threshold } from '../thresholds.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import { useEigeneKarte } from '../abschnitt.js';
import { TON_ZEICHEN, tonKlassen } from '../ton.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface ProgressConfig {
  label?: string;
  valueColumn?: string;
  max?: number;
  showValue?: boolean;
  unit?: string;
  /** `[{ value, color }]` (existing) or `[{ value, tone }]` (from generation 2, ADR 0495). */
  thresholds?: TonSchwelle[];
  /** Fixed tone of the bar; thresholds with `tone` take precedence (ADR 0495). */
  tone?: string;
}

/**
 * The color of the bar from look generation 2 on (ADR 0495) — pure, so that the default stays checkable.
 *
 * A tone (from thresholds with `tone`, otherwise `tone`) wins; otherwise a free threshold color (`color`,
 * existing — set colors win, ADR 0475); otherwise the **app's accent** instead of the fixed blue
 * `#3b82f6`, which generation 1 keeps.
 */
export function fortschrittFarbe(
  wert: number,
  config: Pick<ProgressConfig, 'thresholds' | 'tone'>
): { ton: Ton } | { farbe: string } | { akzent: true } {
  const ton = geltenderTon(wert, config.tone, config.thresholds);
  if (ton) return { ton };
  const mitFarbe = (config.thresholds ?? []).filter(
    (s): s is Threshold => typeof s?.color === 'string' && s.color !== ''
  );
  const frei = thresholdColor(wert, mitFarbe, '');
  const sicher = frei ? safeCssColor(frei) : null;
  return sicher ? { farbe: sicher } : { akzent: true };
}

export default function ProgressElement({ element, initialData }: ElementProps) {
  const { locale } = useFormatLocale();
  const config = element.config as unknown as ProgressConfig;
  const row = (initialData[0] ?? {}) as Record<string, unknown>;
  const generation = useOptikGeneration();
  const karte = useEigeneKarte(element);

  const raw = row[config.valueColumn ?? 'value'];
  const value = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '0'));
  const max = config.max ?? 100;
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  if (generation >= 2) {
    return (
      <ProgressGen2
        config={config}
        value={value}
        pct={pct}
        flaeche={karte.flaeche}
        attribut={karte.attribut}
      />
    );
  }

  const color = thresholdColor(value, config.thresholds as Threshold[] | undefined, '#3b82f6');
  return (
    <div className={`h-full flex flex-col justify-center px-4 py-3 ${karte.flaeche}`}>
      <div className="flex items-baseline justify-between mb-1.5">
        {config.label && (
          <span className="text-sm font-medium text-gray-600 dark:text-gray-300">
            {config.label}
          </span>
        )}
        {config.showValue !== false && (
          <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {Number.isFinite(value)
              ? value.toLocaleString(locale, { maximumFractionDigits: 1 })
              : '–'}
            {config.unit ?? ''}
          </span>
        )}
      </div>
      <div className="w-full h-2.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all"
          style={{
            width: `${pct}%`,
            ...(safeCssColor(color) ? { backgroundColor: safeCssColor(color)! } : {}),
          }}
        />
      </div>
    </div>
  );
}

/**
 * The progress from generation 2 on (ADR 0495): on the section card, the bar in the accent or in the tone
 * (mark and screen-reader text for the colored tone), track in the row's quiet surface, rounding like the
 * badge (`--plakette-rundung`, “soft” round). Readable as a `progressbar` with value and bounds.
 */
function ProgressGen2({
  config,
  value,
  pct,
  flaeche,
  attribut,
}: {
  config: ProgressConfig;
  value: number;
  pct: number;
  flaeche: string;
  attribut: Record<string, string | undefined>;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const farbe = fortschrittFarbe(value, config);
  const ton = 'ton' in farbe ? farbe.ton : null;
  const Zeichen = ton && ton !== 'neutral' ? TON_ZEICHEN[ton] : null;
  const text = Number.isFinite(value)
    ? `${value.toLocaleString(locale, { maximumFractionDigits: 1 })}${config.unit ?? ''}`
    : '–';
  const balken =
    'ton' in farbe
      ? tonKlassen(farbe.ton).grund
      : 'akzent' in farbe
        ? 'bg-[var(--accent-linie,var(--app-accent,#2563eb))]'
        : '';
  return (
    <div
      {...attribut}
      data-fortschritt-ton={ton ?? ''}
      className={`flex h-full min-w-0 flex-col justify-center gap-2 p-[var(--abschnitt-innenabstand,16px)] ${flaeche}`}
    >
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        {config.label && (
          <span
            className="min-w-0 truncate text-[13.5px] font-medium leading-5 text-content-muted"
            title={config.label}
          >
            {config.label}
          </span>
        )}
        {config.showValue !== false && (
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[15px] font-semibold leading-5 tabular-nums text-content">
            {Zeichen && <Zeichen aria-hidden className={`h-4 w-4 ${tonKlassen(ton!).schrift}`} />}
            {ton && ton !== 'neutral' && (
              <span className="sr-only">{t(`elements.kachel.ton.${ton}`)}: </span>
            )}
            {text}
          </span>
        )}
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={config.max ?? 100}
        aria-valuenow={Number.isFinite(value) ? value : 0}
        aria-label={config.label}
        className="h-2.5 w-full overflow-hidden rounded-[var(--plakette-rundung,4px)] bg-surface-muted"
      >
        <div
          className={`h-full rounded-[var(--plakette-rundung,4px)] transition-all ${balken}`}
          style={{
            width: `${pct}%`,
            ...('farbe' in farbe ? { backgroundColor: farbe.farbe } : {}),
          }}
        />
      </div>
    </div>
  );
}
