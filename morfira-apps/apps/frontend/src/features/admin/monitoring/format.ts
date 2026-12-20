import type { RunSummary, TimeBucket, MonitoringRange } from './types.js';

// Pure presentation helpers for the monitoring dashboard (unit-tested).

/** Human-readable duration from milliseconds (`—` for unknown). */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s % 60);
  if (m < 60) return `${m} min ${rest} s`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

/** Success rate (0–100, rounded) over the finished runs of a summary; `null` when nothing ran. */
export function successRate(s: RunSummary): number | null {
  const finished = s.success + s.error;
  if (finished === 0) return null;
  return Math.round((s.success / finished) * 100);
}

/** Tailwind text-colour class for a run/step status. */
export function statusTone(status: string): string {
  switch (status) {
    case 'success':
      return 'text-green-600 dark:text-green-400';
    case 'error':
    case 'aborted':
      return 'text-red-600 dark:text-red-400';
    case 'running':
    case 'pending':
      return 'text-blue-600 dark:text-blue-400';
    case 'skipped':
      return 'text-gray-400 dark:text-gray-500';
    // Rejected on business grounds (ADR 0387) — not an error, but not a success either.
    case 'rejected':
      return 'text-amber-600 dark:text-amber-400';
    default:
      return 'text-gray-600 dark:text-gray-300';
  }
}

/** Formats a time-series bucket label for the chart axis depending on the selected range. */
export function bucketLabel(bucket: string, range: MonitoringRange): string {
  const d = new Date(bucket);
  if (Number.isNaN(d.getTime())) return bucket;
  if (range === '1h' || range === '24h') {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** Adds labelled buckets for the chart while keeping the raw counts. */
export function withBucketLabels(
  series: TimeBucket[],
  range: MonitoringRange
): (TimeBucket & { label: string })[] {
  return series.map((b) => ({ ...b, label: bucketLabel(b.bucket, range) }));
}

/** RFC-4180-ish CSV from rows of primitives (for the failures export). */
export function toCsv(headers: string[], rows: (string | number | null)[][]): string {
  const esc = (v: string | number | null) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}
