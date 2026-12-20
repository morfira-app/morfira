// Small shared helpers for the monitoring views.

import { authHeaders, withBase } from '../../lib/api'
import type { TimeWindow } from '../../lib/types'
import { SegmentedControl } from '../ui/primitives'

export const WINDOWS: TimeWindow[] = ['1h', '24h', '7d', '30d']

export function WindowSelect({
  value,
  onChange,
}: {
  value: TimeWindow
  onChange: (w: TimeWindow) => void
}) {
  return <SegmentedControl options={WINDOWS} value={value} onChange={onChange} />
}

/** Download an admin CSV export, attaching the admin key (fetch, not <a>). */
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const response = await fetch(withBase(path), { headers: authHeaders() })
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function formatEuro(value: number, locale = 'de-DE'): string {
  return value.toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 4 })
}

export function formatDuration(seconds: number): string {
  if (seconds <= 0) return '—'
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`
  return `${(seconds / 3600).toFixed(1)} h`
}
