import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import ElementGearSlot from '../ElementGearSlot.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { useErrorLine } from '../../../lib/use-error-line.js';

interface ApprovalInboxConfig {
  title?: string;
  maxEntries?: number;
  confirm?: boolean;
  emptyText?: string;
  /** Page read-only (ADR 0335): show open approvals, do not decide. */
  readOnly?: boolean;
}

interface PendingApproval {
  id: number;
  workflowId: number;
  workflowName: string;
  startedBy: string | null;
  startedAt: string;
  message: string | null;
  /** Justification: never, required when rejecting, or always (ADR 0416). */
  requireComment?: 'never' | 'reject' | 'always';
}

/**
 * Approval inbox (R12 enabler): lists waiting workflow runs via
 * `GET /api/apps/:appId/approvals` (RBAC viewer) and decides them via
 * `POST /api/apps/:appId/workflow-runs/:runId/resume` (RBAC editor — the server enforces the role,
 * a 403 is shown as an error message).
 */
export default function ApprovalInboxElement({ element, appId }: ElementProps) {
  // The own card — from look generation 2 from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const { t } = useTranslation();
  const fehlerZeile = useErrorLine();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const config = element.config as unknown as ApprovalInboxConfig;
  const [items, setItems] = useState<PendingApproval[]>([]);
  const [loading, setLoading] = useState(false);
  const [deciding, setDeciding] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comments, setComments] = useState<Record<number, string>>({});

  const maxEntries = config.maxEntries ?? 10;
  const needsConfirm = config.confirm !== false;

  // Jump-off from the workflow-status element: `?runId=` highlights the affected run + sorts it
  // to the top, so that you land directly on the right approval.
  const focusRunId = Number(new URLSearchParams(window.location.search).get('runId')) || null;
  const ordered = focusRunId
    ? [...items].sort((a, b) => (a.id === focusRunId ? -1 : b.id === focusRunId ? 1 : 0))
    : items;

  const fetchApprovals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: PendingApproval[] }>(
        `/api/apps/${appId}/approvals?limit=${maxEntries}`
      );
      setItems(res.data);
    } catch (err) {
      setError(fehlerZeile(err));
    } finally {
      setLoading(false);
    }
  }, [appId, maxEntries, fehlerZeile]);

  useEffect(() => {
    void fetchApprovals();
  }, [fetchApprovals]);

  const decide = async (runId: number, decision: 'approved' | 'rejected') => {
    const item = items.find((i) => i.id === runId);
    const comment = (comments[runId] ?? '').trim();
    const pflicht = item?.requireComment ?? 'never';
    if (!comment && (pflicht === 'always' || (pflicht === 'reject' && decision === 'rejected'))) {
      setError(t('element.approvalInbox.commentRequired'));
      return;
    }
    const confirmKey =
      decision === 'approved'
        ? 'element.approvalInbox.confirmApprove'
        : 'element.approvalInbox.confirmReject';
    if (needsConfirm && !(await confirm({ text: t(confirmKey) }))) return;
    setDeciding(runId);
    setError(null);
    try {
      await api.post(`/api/apps/${appId}/workflow-runs/${runId}/resume`, {
        decision,
        ...(comment ? { comment } : {}),
      });
      setComments((prev) => {
        const rest = { ...prev };
        delete rest[runId];
        return rest;
      });
      await fetchApprovals();
    } catch (err) {
      setError(fehlerZeile(err));
    } finally {
      setDeciding(null);
    }
  };

  return (
    <div className={`flex flex-col gap-2 h-full ${karte.flaeche} p-4`} {...karte.attribut}>
      <div className="flex items-center justify-between">
        <h3 className={karte.titel('text-sm font-semibold text-gray-700 dark:text-gray-200')}>
          {config.title || t('element.approvalInbox.defaultTitle')}
          {items.length > 0 && (
            <span className="ml-2 inline-block px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-xs font-medium">
              {items.length}
            </span>
          )}
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void fetchApprovals()}
            disabled={loading}
            className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {loading ? t('element.approvalInbox.loading') : t('element.approvalInbox.refresh')}
          </button>
          <ElementGearSlot />
        </div>
      </div>

      {error && (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 rounded-lg p-3">
          {error}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
        {ordered.map((item) => (
          <div
            key={item.id}
            className={`rounded-lg border p-3 ${
              item.id === focusRunId
                ? 'border-amber-400 ring-2 ring-amber-300 dark:ring-amber-500/40'
                : 'border-gray-200 dark:border-gray-700'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                  {item.workflowName}
                </p>
                {item.message && (
                  <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5">{item.message}</p>
                )}
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                  {t('element.approvalInbox.startedBy', {
                    user: item.startedBy ?? '—',
                    date: new Date(item.startedAt).toLocaleString(locale),
                  })}
                </p>
                {!config.readOnly && (
                  <input
                    type="text"
                    value={comments[item.id] ?? ''}
                    onChange={(e) =>
                      setComments((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder={
                      item.requireComment === 'always'
                        ? t('element.approvalInbox.commentRequiredPlaceholder')
                        : item.requireComment === 'reject'
                          ? t('element.approvalInbox.commentOnRejectPlaceholder')
                          : t('element.approvalInbox.commentPlaceholder')
                    }
                    aria-label={t('element.approvalInbox.comment')}
                    className="mt-2 w-full px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-400"
                  />
                )}
              </div>
              {!config.readOnly && (
                <div className="flex shrink-0 gap-1.5">
                  <button
                    onClick={() => void decide(item.id, 'approved')}
                    disabled={deciding !== null}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition-colors"
                  >
                    {deciding === item.id
                      ? t('element.approvalInbox.deciding')
                      : t('element.approvalInbox.approve')}
                  </button>
                  <button
                    onClick={() => void decide(item.id, 'rejected')}
                    disabled={deciding !== null}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50 transition-colors"
                  >
                    {t('element.approvalInbox.reject')}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        {!loading && items.length === 0 && !error && (
          <p className="text-xs text-gray-400 dark:text-gray-500 text-center py-6">
            {config.emptyText || t('element.approvalInbox.empty')}
          </p>
        )}
      </div>
    </div>
  );
}
