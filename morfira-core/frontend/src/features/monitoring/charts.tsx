// Recharts wrappers for the monitoring views. Kept small and themed to match
// the Tailwind primitives used elsewhere.

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { localeOf, useT, type Lang } from '../../lib/i18n'
import type { TimeWindow, TimeseriesPoint } from '../../lib/types'

const AXIS = { fontSize: 11, fill: '#64748b' }

function formatBucket(iso: string, window: TimeWindow, lang: Lang): string {
  const date = new Date(iso)
  if (window === '7d' || window === '30d') {
    return date.toLocaleDateString(localeOf(lang), { day: '2-digit', month: '2-digit' })
  }
  return date.toLocaleTimeString(localeOf(lang), { hour: '2-digit', minute: '2-digit' })
}

export function TimeAreaChart({
  data,
  window,
  series,
}: {
  data: TimeseriesPoint[]
  window: TimeWindow
  series: { key: keyof TimeseriesPoint; label: string; color: string }[]
}) {
  const { lang } = useT()
  const rows = data.map((p) => ({ ...p, label: formatBucket(p.bucket, window, lang) }))
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={s.color} stopOpacity={0.35} />
              <stop offset="95%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey="label" tick={AXIS} interval="preserveStartEnd" />
        <YAxis tick={AXIS} width={48} />
        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
        {series.map((s) => (
          <Area
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            stroke={s.color}
            fill={`url(#g-${s.key})`}
            strokeWidth={2}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function HBarChart({
  data,
  color = '#6366f1',
}: {
  data: { label: string; value: number }[]
  color?: string
}) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(120, data.length * 34)}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
        <XAxis type="number" tick={AXIS} />
        <YAxis type="category" dataKey="label" tick={AXIS} width={120} />
        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
        <Bar dataKey="value" radius={[0, 4, 4, 0]}>
          {data.map((_, i) => (
            <Cell key={i} fill={color} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
