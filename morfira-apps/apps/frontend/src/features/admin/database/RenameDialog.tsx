import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface Finding {
  path: string;
  kind: 'rewritten' | 'blocked' | 'token';
  reason?: 'parse' | 'ambiguous';
  sql?: boolean;
}

interface PlanUsage {
  objectType: string;
  objectId: number;
  name: string;
  appId: number | null;
  appName?: string;
  pageName?: string;
  findings: Finding[];
  manual?: boolean;
}

interface Plan {
  from: string;
  to: string;
  usages: PlanUsage[];
  blocked: PlanUsage[];
  /** Notes in Morfira Core attached to the table (ADR 0349). */
  knowledge?:
    | { status: 'planned' | 'done'; notes: number; unproven: number }
    | { status: 'no-core' }
    | { status: 'failed'; reason: string };
}

interface Props {
  appId: number;
  collection: string;
  onDone: (to: string) => void;
  onClose: () => void;
}

/**
 * “Umbenennen” (rename) (ADR 0235): **check** first — the plan shows every location that moves along, and what
 * cannot be provably rewritten (then it does not work, E5b-2) —, then rename. The plan holds
 * only for the checked name and state; whoever changes the name checks again (also back to the old name —
 * the location may have changed in between).
 */
export default function RenameDialog({ appId, collection, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [to, setTo] = useState(collection);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);

  const url = `/api/admin/apps/${appId}/records/collections/${encodeURIComponent(collection)}/rename`;
  const check = useMutation({
    mutationFn: () => api.post<{ data: Plan }>(url, { to: to.trim(), dryRun: true }),
    onSuccess: (res) => setPlan(res.data),
    onError: (err: unknown) => {
      setPlan(null);
      setError(apiErrorLine(err, t));
    },
  });
  const run = useMutation({
    mutationFn: () => api.post<{ data: Plan }>(url, { to: to.trim() }),
    onSuccess: (res) => {
      for (const key of [
        'admin-records-collections',
        'admin-records-schemas',
        'database-introspection',
        'database-snapshots',
        'usages',
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      onDone(res.data.to);
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const current = plan !== null && plan.to === to.trim();
  const typeLabel = (u: PlanUsage) =>
    u.objectType === 'element'
      ? t('usages.typeElement', { page: u.pageName ?? '?' })
      : t(`usages.type_${u.objectType}`);
  const status = (u: PlanUsage): { text: string; tone: 'ok' | 'warn' | 'bad' } => {
    if (u.manual) return { text: t('database.renameManual'), tone: 'warn' };
    if (u.findings.some((f) => f.kind === 'blocked')) {
      return { text: t('database.renameBlockedOne'), tone: 'bad' };
    }
    if (u.findings.some((f) => f.kind === 'token')) {
      return { text: t('database.renameToken'), tone: 'warn' };
    }
    if (u.objectType === 'saved_query' && u.findings.some((f) => f.reason)) {
      return { text: t('database.renameViewdef'), tone: 'ok' };
    }
    return { text: t('database.renameRewritten'), tone: 'ok' };
  };
  const tone = {
    ok: 'text-green-700 dark:text-green-400',
    warn: 'text-amber-700 dark:text-amber-400',
    bad: 'text-red-600 dark:text-red-400',
  };

  const input = 'rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form
        className="flex max-h-[85vh] w-full max-w-lg flex-col gap-3 rounded-lg border border-edge bg-surface p-5 shadow-xl"
        data-testid="database-rename"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (current) run.mutate();
          else check.mutate();
        }}
      >
        <h2 className="text-sm font-semibold text-content">
          {t('database.renameTitle', { collection })}
        </h2>
        <label className="block space-y-1 text-sm">
          <span className="text-xs text-content-muted">{t('database.renameName')}</span>
          <input
            data-testid="database-rename-name"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPlan(null);
            }}
            className={`${input} w-full font-mono`}
            autoFocus
          />
        </label>
        <p className="text-xs text-content-faint">{t('database.renameHint')}</p>

        {current && (
          <div className="min-h-0 overflow-y-auto" data-testid="database-rename-plan">
            {plan.blocked.length > 0 && (
              <p className="mb-2 text-sm text-red-600 dark:text-red-400">
                {t('database.renameBlocked', { count: plan.blocked.length })}
              </p>
            )}
            <KnowledgeLine plan={plan} />
            {plan.usages.length === 0 ? (
              <p className="text-sm text-content-muted">{t('database.renameNothing')}</p>
            ) : (
              <>
                <p className="mb-2 text-xs text-content-faint">
                  {t('database.renamePlanCount', { count: plan.usages.length })}
                </p>
                <ul className="space-y-1">
                  {plan.usages.map((u) => {
                    const s = status(u);
                    return (
                      <li
                        key={`${u.objectType}:${u.objectId}`}
                        className="rounded border border-edge px-2 py-1.5 text-sm"
                      >
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-medium text-content">{u.name}</span>
                          <span className="text-xs text-content-faint">
                            {typeLabel(u)}
                            {u.appId !== null && u.appId !== appId && u.appName
                              ? ` · ${t('usages.otherApp', { app: u.appName })}`
                              : ''}
                          </span>
                          <span className={`ml-auto text-xs ${tone[s.tone]}`}>{s.text}</span>
                        </div>
                        {u.findings.some((f) => f.kind === 'blocked') && (
                          <ul className="mt-1 font-mono text-xs text-content-faint">
                            {u.findings
                              .filter((f) => f.kind === 'blocked')
                              .map((f) => (
                                <li key={f.path}>{f.path}</li>
                              ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          {current ? (
            <button
              type="submit"
              disabled={run.isPending || plan.blocked.length > 0}
              data-testid="database-rename-run"
              className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('database.renameRun')}
            </button>
          ) : (
            <button
              type="submit"
              disabled={check.isPending || to.trim().length === 0 || to.trim() === collection}
              data-testid="database-rename-check"
              className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('database.renameCheck')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/**
 * Knowledge at the place of work (ADR 0349): notes attached to the table live in Morfira Core — their
 * anchors move along. Advisory: if Core is not reachable, the rename happens anyway, and the dialog says
 * what then has to be adjusted by hand.
 */
function KnowledgeLine({ plan }: { plan: Plan }) {
  const { t } = useTranslation();
  const k = plan.knowledge;
  if (!k || k.status === 'no-core') return null;
  if (k.status === 'failed') {
    return (
      <p className="mb-2 text-xs text-amber-700 dark:text-amber-400">
        {t('database.renameKnowledgeFailed', { reason: k.reason })}
      </p>
    );
  }
  if (k.notes === 0 && k.unproven === 0) return null;
  return (
    <p className="mb-2 text-xs text-content-muted" data-testid="database-rename-knowledge">
      {t('database.renameKnowledge', { count: k.notes })}
      {k.unproven > 0 ? ` ${t('database.renameKnowledgeUnproven', { count: k.unproven })}` : ''}
    </p>
  );
}
