import type { ElementProps } from '../registry.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { thresholdColor, type Threshold } from '../thresholds.js';

interface GaugeConfig {
  label?: string;
  valueColumn?: string;
  min?: number;
  max?: number;
  unit?: string;
  thresholds?: Threshold[];
}

const R = 50;
const CX = 60;
const CY = 60;
const ARC_LEN = Math.PI * R; // semicircle length

export default function GaugeElement({ element, initialData }: ElementProps) {
  const { locale } = useFormatLocale();
  const config = element.config as unknown as GaugeConfig;
  const row = (initialData[0] ?? {}) as Record<string, unknown>;

  const raw = row[config.valueColumn ?? 'value'];
  const value = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '0'));
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  const frac = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  const color = thresholdColor(value, config.thresholds, '#3b82f6');

  // Upper semicircle from left to right.
  const arc = `M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`;

  return (
    <div className="h-full flex flex-col items-center justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm">
      {config.label && (
        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">{config.label}</p>
      )}
      <svg viewBox="0 0 120 72" className="w-full max-w-[180px]">
        <path d={arc} fill="none" stroke="#e5e7eb" strokeWidth={10} strokeLinecap="round" />
        <path
          d={arc}
          fill="none"
          stroke={color}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={`${frac * ARC_LEN} ${ARC_LEN}`}
        />
        <text
          x={CX}
          y={CY - 6}
          textAnchor="middle"
          className="fill-gray-900"
          style={{ fontSize: 16, fontWeight: 700 }}
        >
          {Number.isFinite(value)
            ? value.toLocaleString(locale, { maximumFractionDigits: 1 })
            : '–'}
          {config.unit ?? ''}
        </text>
      </svg>
      <div className="flex justify-between w-full max-w-[180px] text-[10px] text-gray-400 dark:text-gray-500 -mt-1">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}
