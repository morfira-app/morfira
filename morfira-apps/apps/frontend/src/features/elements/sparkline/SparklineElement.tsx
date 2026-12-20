import { LineChart, Line, ResponsiveContainer, YAxis } from 'recharts';
import { safeCssColor } from '@morfira/builder-shared';
import type { ElementProps } from '../registry.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import EmptyState, { emptyReason } from '../EmptyState.js';

interface SparklineConfig {
  label?: string;
  valueColumn?: string;
  color?: string;
  /** 'line' (default) or 'area' fill. */
  variant?: 'line' | 'area';
  showLast?: boolean;
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  const n = parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Compact inline trend chart (no axes/grid) over a single value column. Optionally
 * shows the latest value alongside. Built on Recharts like the `chart` element.
 */
export default function SparklineElement({ element, initialData }: ElementProps) {
  const { locale } = useFormatLocale();
  const config = element.config as unknown as SparklineConfig;
  const valueColumn = config.valueColumn ?? 'value';
  const color = config.color ?? '#3b82f6';

  const data = (initialData as Record<string, unknown>[]).map((r, i) => ({
    i,
    v: toNumber(r[valueColumn]),
  }));

  const last = data.length > 0 ? (data[data.length - 1]?.v ?? 0) : 0;

  return (
    <div className="h-full flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm">
      {config.label && (
        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{config.label}</p>
      )}
      <div className="flex items-end gap-3">
        <div className="flex-1 h-12 min-w-0">
          {data.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
                <YAxis hide domain={['dataMin', 'dataMax']} />
                <Line
                  type="monotone"
                  dataKey="v"
                  stroke={color}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  {...(config.variant === 'area' ? { fill: color, fillOpacity: 0.15 } : {})}
                />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState reason={emptyReason(element)} element={element} compact />
          )}
        </div>
        {config.showLast !== false && (
          <span
            className="text-lg font-bold leading-none"
            style={{ ...(safeCssColor(color) ? { color: safeCssColor(color)! } : {}) }}
          >
            {last.toLocaleString(locale, { maximumFractionDigits: 2 })}
          </span>
        )}
      </div>
    </div>
  );
}
