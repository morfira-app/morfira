import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import ChartLegendContent from '../../shared/ChartLegendContent.js';

import type { AiUsageDay } from './types.js';

const CONTAINER = { width: '100%', height: '100%' } as const;
const GRID = { strokeDasharray: '3 3', stroke: '#e5e7eb', opacity: 0.4 } as const;
const TICK = { tick: { fontSize: 11 } } as const;

/**
 * Daily trend of AI usage (ADR 0180): input and output tokens per day, stacked. Like the
 * monitoring charts lazily loaded, so that Recharts does not end up in the first admin bundle
 * (coding rule 28). The days come gapless from the server — an empty day is a zero, not a gap.
 */
export default function AiUsageChart({ days }: { days: AiUsageDay[] }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const kurz = new Intl.NumberFormat(locale, { notation: 'compact' });
  const series = days.map((d) => ({ ...d, label: d.day.slice(5) }));
  return (
    <ResponsiveContainer {...CONTAINER}>
      <BarChart data={series}>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="label" {...TICK} />
        <YAxis {...TICK} tickFormatter={(v: number) => kurz.format(v)} />
        <Tooltip />
        <Legend content={ChartLegendContent} wrapperStyle={{ fontSize: 12 }} />
        <Bar stackId="t" dataKey="inputTokens" name={t('aiUsage.legendInput')} fill="#6366f1" />
        <Bar stackId="t" dataKey="outputTokens" name={t('aiUsage.legendOutput')} fill="#10b981" />
      </BarChart>
    </ResponsiveContainer>
  );
}
