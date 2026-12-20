import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Ban } from 'lucide-react';
import type { SchemaChange } from '@morfira/zod-schemas';

import { api, ApiClientError } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { dependentQueriesOf, type DependentQueries } from '../../../lib/schema-loss.js';
import {
  BLOCKING_KINDS,
  LOSS_KINDS,
  type ChangeImpact,
} from '../schema-editor/SchemaImpactDialog.js';

type DdlOp =
  | { kind: 'schema'; collection: string; created: boolean }
  | { kind: 'drop_table'; collection: string }
  | { kind: 'rename_table'; collection: string; to: string }
  | { kind: 'create_view'; name: string; replace: boolean }
  | { kind: 'drop_view'; name: string };

interface PlanEntry {
  op: DdlOp;
  changes?: SchemaChange[];
  impact?: { totalRecords: number; impacts: ChangeImpact[] };
}
interface DdlNote {
  code: string;
  table?: string;
  field?: string;
  value?: string;
}
interface Plan {
  entries: PlanEntry[];
  notes: DdlNote[];
}

interface Props {
  appId: number;
  sql: string;
  /** After running — the caller reloads or jumps to the table. */
  onApplied: (plan: Plan) => void;
}

/**
 * Plan of a DDL script (ADR 0237): what the translator makes of it, what it costs the existing
 * records (the same calculation as the preview of the data model dialog) and — if nothing
 * blocks it — “Ausführen” (run). What cannot be translated is shown with number and reason; nothing is
 * run then. Shared by the console and the “SQL” tab.
 */
export default function DdlPlanPanel({ appId, sql, onApplied }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<{ text: string; statement?: string } | null>(null);
  const [deps, setDeps] = useState<DependentQueries | null>(null);
  const url = `/api/admin/apps/${appId}/db/ddl`;

  const check = useMutation({
    mutationFn: () => api.post<{ data: Plan }>(url, { sql, dryRun: true }),
    onSuccess: (res) => setPlan(res.data),
    onError: (err: unknown) => setError(errorOf(err)),
  });
  useEffect(() => {
    setPlan(null);
    setError(null);
    setDeps(null);
    check.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, appId]);

  const run = useMutation({
    mutationFn: (opts: { confirmLoss: boolean; dependentQueries?: 'recreate' | 'drop' }) =>
      api.post<{ data: Plan }>(url, { sql, ...opts }),
    onSuccess: (res) => {
      for (const key of [
        'admin-records-collections',
        'admin-records-schemas',
        'database-introspection',
        'database-snapshots',
        'record-schemas',
        'saved-queries',
        'database-ddl',
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      onApplied(res.data);
    },
    onError: (err: unknown) => {
      const found = dependentQueriesOf(err);
      if (found) {
        setDeps(found);
        return;
      }
      setError(errorOf(err));
    },
  });

  function errorOf(err: unknown): { text: string; statement?: string } {
    const details =
      err instanceof ApiClientError
        ? (err.details as { text?: string; statement?: number } | undefined)
        : undefined;
    return {
      text: apiErrorLine(err, t),
      ...(details?.text && details.statement ? { statement: details.text } : {}),
    };
  }

  const impacts = (plan?.entries ?? []).flatMap((e) => e.impact?.impacts ?? []);
  const lost = impacts
    .filter((i) => i.affected > 0 && LOSS_KINDS.has(i.change.kind))
    .reduce((sum, i) => sum + i.affected, 0);
  const blocked = impacts.some((i) => i.affected > 0 && BLOCKING_KINDS.has(i.change.kind));
  const destructive = (plan?.entries ?? []).some((e) => e.op.kind === 'drop_table');

  return (
    <div className="space-y-2 text-sm" data-testid="database-ddl-plan">
      {check.isPending && <p className="text-content-subtle">{t('database.ddl.checking')}</p>}
      {error && (
        <div className="rounded border border-red-300 bg-red-50 p-3 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300">
          <p className="flex items-start gap-2">
            <Ban className="mt-0.5 h-4 w-4 shrink-0" />
            {error.text}
          </p>
          {error.statement && (
            <pre className="mt-2 overflow-auto font-mono text-xs opacity-80">{error.statement}</pre>
          )}
        </div>
      )}
      {plan && (
        <>
          {plan.entries.length === 0 && (
            <p className="text-content-muted">{t('database.ddl.nothing')}</p>
          )}
          <ul className="space-y-2">
            {plan.entries.map((e, i) => (
              <li key={i} className="rounded border border-edge p-3">
                <p className="font-medium text-content">{opLabel(e.op)}</p>
                {e.changes && e.changes.length === 0 && (
                  <p className="text-content-muted">{t('schemaImpact.noChanges')}</p>
                )}
                {e.impact && e.impact.impacts.length > 0 && (
                  <ul className="mt-1 space-y-1">
                    {e.impact.impacts.map((item, j) => (
                      <li
                        key={j}
                        className={
                          item.affected > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-content-muted'
                        }
                      >
                        {t(`schemaImpact.change_${item.change.kind}`, {
                          field: item.change.field,
                          previous: item.change.previousName ?? '',
                          from: item.change.from ?? '',
                          to: item.change.to ?? '',
                          options: (item.change.removedOptions ?? []).join(', '),
                        })}
                        {item.affected > 0 &&
                          ` — ${t(`schemaImpact.effect_${item.change.kind}`, { count: item.affected })}`}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {plan.notes.length > 0 && (
            <div className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
              <p className="mb-1 font-medium">{t('database.ddl.notes')}</p>
              <ul className="list-inside list-disc text-xs">
                {plan.notes.map((n, i) => (
                  <li key={i}>
                    {t(`database.ddl.note_${n.code}`, {
                      table: n.table ?? '',
                      field: n.field ?? '',
                      value: n.value ?? '',
                      defaultValue: [n.table, n.field, n.code].filter(Boolean).join(' · '),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {blocked && (
            <p className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-3 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300">
              <Ban className="mt-0.5 h-4 w-4 shrink-0" />
              {t('schemaImpact.blocked')}
            </p>
          )}
          {!blocked && (lost > 0 || destructive) && (
            <p className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-3 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {destructive
                ? t('database.ddl.dropWarning')
                : t('schemaImpact.lossWarning', { count: lost })}
            </p>
          )}
          {deps ? (
            <div className="rounded border border-amber-300 p-3 dark:border-amber-700">
              <p className="mb-2 text-content">
                {t('database.ddl.dependentQueries', {
                  names: deps.queries.map((q) => q.name).join(', '),
                })}
              </p>
              <div className="flex gap-2">
                {deps.choose.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => run.mutate({ confirmLoss: lost > 0, dependentQueries: c })}
                    className="rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted"
                  >
                    {t(`database.ddl.dependent_${c}`)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            plan.entries.length > 0 && (
              <button
                type="button"
                data-testid="database-ddl-run"
                disabled={blocked || run.isPending}
                onClick={() => run.mutate({ confirmLoss: lost > 0 })}
                className={`rounded px-3 py-1.5 text-sm text-white disabled:opacity-50 ${
                  lost > 0 || destructive
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {lost > 0 ? t('database.ddl.runLoss', { count: lost }) : t('database.ddl.run')}
              </button>
            )
          )}
        </>
      )}
    </div>
  );

  function opLabel(op: DdlOp): string {
    switch (op.kind) {
      case 'schema':
        return op.created
          ? t('database.ddl.opCreate', { name: op.collection })
          : t('database.ddl.opAlter', { name: op.collection });
      case 'drop_table':
        return t('database.ddl.opDrop', { name: op.collection });
      case 'rename_table':
        return t('database.ddl.opRename', { name: op.collection, to: op.to });
      case 'create_view':
        return t(op.replace ? 'database.ddl.opViewReplace' : 'database.ddl.opView', {
          name: op.name,
        });
      case 'drop_view':
        return t('database.ddl.opViewDrop', { name: op.name });
    }
  }
}
