import type { ElementProps } from '../registry.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface ComparisonConfig {
  label?: string;
  currentColumn?: string;
  previousColumn?: string;
  prefix?: string;
  suffix?: string;
  /** 'percent' (default) or 'absolute' delta display. */
  deltaFormat?: 'percent' | 'absolute';
  /** When true, a falling value is the "good" direction (inverts colors). */
  invert?: boolean;
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  const n = parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : 0;
}

function formatValue(n: number, locale: string): string {
  return n.toLocaleString(locale, { maximumFractionDigits: 2 });
}

/**
 * Compares a current value against a previous one (two columns of the first row)
 * and shows the value plus a signed, colour-coded delta. `invert` flips the
 * good/bad colours for metrics where lower is better.
 */
export default function ComparisonElement({ element, initialData }: ElementProps) {
  const { locale } = useFormatLocale();
  const config = element.config as unknown as ComparisonConfig;
  const row = (initialData[0] ?? {}) as Record<string, unknown>;

  const current = toNumber(row[config.currentColumn ?? 'current']);
  const previous = toNumber(row[config.previousColumn ?? 'previous']);
  const diff = current - previous;
  const pct = previous !== 0 ? (diff / Math.abs(previous)) * 100 : 0;

  const rising = diff >= 0;
  const good = config.invert ? !rising : rising;
  const colorClass =
    diff === 0
      ? 'text-gray-400 dark:text-gray-500'
      : good
        ? 'text-green-600 dark:text-green-400'
        : 'text-red-600 dark:text-red-400';

  const deltaText =
    config.deltaFormat === 'absolute'
      ? `${rising ? '+' : '−'}${formatValue(Math.abs(diff), locale)}`
      : `${rising ? '+' : '−'}${Math.abs(pct).toFixed(1)} %`;

  return (
    <div className="h-full flex flex-col justify-center px-5 py-4 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm">
      {config.label && (
        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">{config.label}</p>
      )}
      <div className="flex items-end gap-3">
        <span className="text-3xl font-bold leading-none text-gray-800 dark:text-gray-100">
          {config.prefix}
          {formatValue(current, locale)}
          {config.suffix}
        </span>
        <span className={`text-sm font-medium mb-0.5 ${colorClass}`}>
          {diff === 0 ? '▬' : rising ? '▲' : '▼'}&nbsp;{deltaText}
        </span>
      </div>
      <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
        Vorher: {config.prefix}
        {formatValue(previous, locale)}
        {config.suffix}
      </p>
    </div>
  );
}
