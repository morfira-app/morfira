import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';

interface SolverResultConfig {
  source?: string;
  label?: string;
  showExplanation?: boolean;
  maxRows?: number;
}

interface SolverPayload {
  rows?: Array<Record<string, unknown>>;
  metrics?: {
    status?: string;
    objective?: number;
    durationMs?: number;
    engine?: string;
    seed?: number;
  };
  explanation?: {
    bottlenecks?: Array<{ constraint: string; group: string; used: number; limit: number }>;
    violated?: Array<{ constraint: string; group: string }>;
    relaxation?: Array<{
      constraint: string;
      group: string;
      needed: number;
      direction: 'over' | 'under';
    }>;
  };
  issues?: Array<{ path: string; message: string }>;
}

/**
 * `solver-result` — show the result of an optimization run (ADR 0150).
 *
 * **The status comes first and in plain language.** A solver result without it is a number whose
 * reliability you cannot tell: `optimal` means provably the best possible, `feasible` only
 * feasible, `timeout` “the best that was found in the time” (ADR 0148). Whoever
 * suppresses that lets a decision be made on a promise that nobody gave.
 *
 * **The three bad outcomes get more room than the good one.** For `infeasible` the
 * violated condition is shown, for `invalid_values` the path of the missing value. “There is no solution”
 * alone is useless to a user — they cannot do anything about it.
 */
export default function SolverResultElement({ element }: ElementProps) {
  const config = element.config as unknown as SolverResultConfig;
  const { t } = useTranslation();
  const ctx = usePageContext();
  const version = usePageValuesVersion();

  const payload = useMemo<SolverPayload | null>(() => {
    const template = config.source;
    if (!template) return null;
    const raw = ctx.resolve(template).trim();
    if (raw === '' || raw === template) return null; // unresolved ⇒ no run yet
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed !== null && typeof parsed === 'object' ? (parsed as SolverPayload) : null;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.source, version]);

  if (!payload) {
    return <p className="text-sm text-content-faint">{t('solverResult.empty')}</p>;
  }

  const status = payload.metrics?.status ?? 'unknown';
  const rows = payload.rows ?? [];
  const limit = config.maxRows ?? 100;
  const spalten = rows.length > 0 ? Object.keys(rows[0]!) : [];

  const statusTon =
    status === 'optimal'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
      : status === 'feasible' || status === 'timeout'
        ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
        : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300';

  return (
    <div className="space-y-3">
      {config.label && (
        <h3 className="text-sm font-semibold text-content-strong">{config.label}</h3>
      )}

      <div className={`rounded-lg border p-3 text-xs ${statusTon}`}>
        <p className="font-medium">
          {t(`solverResult.status.${status}`, { defaultValue: status })}
        </p>
        {payload.metrics?.objective !== undefined && status !== 'invalid_values' && (
          <p className="mt-1">
            {t('solverResult.objective')}: <strong>{payload.metrics.objective}</strong>
            {payload.metrics.durationMs !== undefined && ` · ${payload.metrics.durationMs} ms`}
            {payload.metrics.engine && ` · ${payload.metrics.engine}`}
          </p>
        )}
      </div>

      {/* Values do not fit: the path is the answer, not the message. */}
      {payload.issues && payload.issues.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/30">
          {payload.issues.map((iss, i) => (
            <li key={`${iss.path}-${i}`} className="text-xs text-red-800 dark:text-red-300">
              <code className="font-mono font-semibold">{iss.path}</code> — {iss.message}
            </li>
          ))}
        </ul>
      )}

      {/* No solution: which condition tips it. */}
      {(payload.explanation?.violated?.length ?? 0) > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/30">
          <p className="mb-1 text-xs font-medium text-red-800 dark:text-red-300">
            {t('solverResult.violated')}
          </p>
          <ul className="space-y-0.5">
            {payload.explanation!.violated!.map((v, i) => (
              <li key={i} className="text-xs text-red-800 dark:text-red-300">
                {v.constraint} · {v.group}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* What is missing for it to work out — the actual answer for “does not work” (ADR 0153). */}
      {(payload.explanation?.relaxation?.length ?? 0) > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
          <p className="mb-1 text-xs font-medium text-amber-900 dark:text-amber-200">
            {t('solverResult.relaxation')}
          </p>
          <ul className="space-y-0.5">
            {payload.explanation!.relaxation!.map((r, i) => (
              <li key={i} className="text-xs text-amber-900 dark:text-amber-200">
                {t(`solverResult.needed.${r.direction}`, {
                  constraint: r.constraint,
                  group: r.group,
                  amount: r.needed,
                })}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-amber-800/80 dark:text-amber-200/70">
            {t('solverResult.relaxationHint')}
          </p>
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-edge">
          <table className="w-full text-xs">
            <thead className="bg-surface-muted">
              <tr>
                {spalten.map((c) => (
                  <th key={c} className="px-2 py-1.5 text-left font-medium text-content-muted">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((row, i) => (
                <tr key={i} className="border-t border-edge">
                  {spalten.map((c) => (
                    <td key={c} className="px-2 py-1.5 text-content">
                      {String(row[c] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > limit && (
            <p className="border-t border-edge px-2 py-1 text-[11px] text-content-faint">
              {t('solverResult.truncated', { shown: limit, total: rows.length })}
            </p>
          )}
        </div>
      )}

      {/* Bottlenecks: the answer to “why not more?” */}
      {config.showExplanation !== false && (payload.explanation?.bottlenecks?.length ?? 0) > 0 && (
        <div className="rounded-lg border border-edge bg-surface-muted p-3">
          <p className="mb-1 text-xs font-medium text-content-strong">
            {t('solverResult.bottlenecks')}
          </p>
          <ul className="space-y-0.5">
            {payload.explanation!.bottlenecks!.map((b, i) => (
              <li key={i} className="text-xs text-content-muted">
                {b.constraint} · {b.group} — {b.used} / {b.limit}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
