import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';
import type { MailAuth } from '@morfira/zod-schemas';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { IntakeFormModal } from './IntakeFormModal.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';
import {
  mailFehlerSatz,
  tokenFehlerSatz,
  type MailFehler,
  type TokenFehler,
} from './token-fehler.js';

export interface IntakeListItem {
  id: number;
  name: string;
  intake_type: string;
  config: {
    // shared
    mimeWhitelist?: string[];
    targetEvent?: string;
    pollIntervalSeconds?: number;
    // imap
    host?: string;
    port?: number;
    ssl?: boolean;
    username?: string;
    mailbox?: string;
    /** Sign-in method (ADR 0438); if it is missing, the password applies. */
    auth?: MailAuth;
    // filesystem / webdav
    path?: string;
    recursive?: boolean;
    readyDelaySeconds?: number;
    processedAction?: 'none' | 'delete' | 'move';
    movePath?: string;
    // webdav
    baseUrl?: string;
  };
  secret_ref: string | null;
  is_active: boolean;
}

type TestState = { status: 'ok' | 'error'; message: string } | undefined;

/** Short description of the source per channel type (for the list cell). */
function sourceDetail(c: IntakeListItem): string {
  if (c.intake_type === 'imap') {
    return `${c.config.username ?? ''}@${c.config.host ?? ''}${c.config.mailbox ? ` · ${c.config.mailbox}` : ''}`;
  }
  if (c.intake_type === 'webdav') {
    return `${c.config.baseUrl ?? ''}${c.config.path ? c.config.path : ''}`;
  }
  return c.config.path ?? '';
}

export function AdminIntake() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const app = apps?.find((a) => a.slug === params.appSlug);
  const appId = app?.id;

  const [showCreate, setShowCreate] = useState(false);
  const [editItem, setEditItem] = useState<IntakeListItem | null>(null);
  const [tests, setTests] = useState<Record<number, TestState>>({});

  const { data: intakes, isLoading } = useQuery({
    queryKey: ['admin-intakes', appId],
    queryFn: () => api.get<{ data: IntakeListItem[] }>(`/api/admin/apps/${appId}/intakes`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['admin-intakes', appId] });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/intakes/${id}`),
    onSuccess: invalidate,
  });

  const askDelete = async (id: number, name: string) => {
    const ok = await confirm({
      text: t('intake.deleteConfirm', { name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(id);
  };

  const testMutation = useMutation({
    mutationFn: (id: number) =>
      api.post<{
        data: MailFehler & {
          ok: boolean;
          message?: string;
          token?: TokenFehler;
        };
      }>(`/api/admin/intakes/${id}/test`, {}),
    // Two stages (ADR 0438): if even the token retrieval fails, the mail server was never asked;
    // if the server rejects the sign-in, its response is shown readably next to it.
    onSuccess: (res, id) =>
      setTests((s) => ({
        ...s,
        [id]: res.data.ok
          ? { status: 'ok', message: t('intake.testOk') }
          : res.data.stage === 'token'
            ? {
                status: 'error',
                message: t('intake.testTokenFailed', {
                  message: res.data.token
                    ? tokenFehlerSatz(res.data.token, t, {
                        freigabeFeld: t('intake.oauth2AllowHostsName'),
                      })
                    : (res.data.message ?? ''),
                }),
              }
            : {
                status: 'error',
                message: t(
                  res.data.stage === 'protocol'
                    ? 'intake.testProtocol'
                    : res.data.stage === 'connection'
                      ? 'intake.testConnection'
                      : 'intake.testLoginRejected',
                  // The sentence comes from translations; only server and library text stay verbatim.
                  { message: mailFehlerSatz(res.data, t) || (res.data.message ?? '') }
                ),
              },
      })),
    onError: (err, id) =>
      setTests((s) => ({
        ...s,
        [id]: { status: 'error', message: apiErrorLine(err, t) },
      })),
  });

  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';
  const columns = useMemo<DataTableColumn<IntakeListItem>[]>(
    () => [
      {
        id: 'intake',
        header: t('intake.colChannel'),
        accessor: (c) => c.name,
        sortable: true,
        filterable: true,
        cell: (c) => (
          <div className="min-w-0">
            <p className="font-medium text-content text-sm">{c.name}</p>
            <p className="text-xs text-content-faint font-mono truncate">{sourceDetail(c)}</p>
          </div>
        ),
      },
      {
        id: 'type',
        header: t('intake.colType'),
        accessor: (c) => c.intake_type,
        sortable: true,
        cell: (c) => {
          const label =
            c.intake_type === 'imap'
              ? t('intake.type_imap')
              : c.intake_type === 'webdav'
                ? t('intake.type_webdav')
                : c.intake_type === 'filesystem'
                  ? t('intake.type_filesystem')
                  : c.intake_type;
          return (
            <span className="text-xs px-2 py-0.5 rounded-full bg-surface-muted text-content-muted">
              {label}
            </span>
          );
        },
      },
      {
        id: 'status',
        header: t('intake.colStatus'),
        accessor: (c) => (c.is_active ? 'active' : 'inactive'),
        sortable: true,
        cell: (c) =>
          c.is_active ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300">
              {t('common.active')}
            </span>
          ) : (
            <span className="text-xs px-2 py-0.5 rounded-full bg-surface-muted text-content-subtle">
              {t('common.inactive')}
            </span>
          ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (c) => (
          <div className="flex gap-1 justify-end">
            <button
              onClick={() => testMutation.mutate(c.id)}
              disabled={testMutation.isPending}
              className={`${btn} text-content-muted hover:bg-surface-muted disabled:opacity-50`}
            >
              {t('intake.test')}
            </button>
            <button
              onClick={() => setEditItem(c)}
              className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
            >
              {t('common.edit')}
            </button>
            <button
              onClick={() => void askDelete(c.id, c.name)}
              className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
            >
              {t('common.delete')}
            </button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, testMutation.isPending]
  );

  if (!app) return <p className="text-sm text-content-faint">{t('common.loading')}</p>;

  return (
    <AdminPageShell
      scope="app"
      intro={t('intake.intro')}
      actions={
        <button
          onClick={() => setShowCreate(true)}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700"
        >
          {t('intake.newChannel')}
        </button>
      }
    >
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-surface-muted" />
          ))}
        </div>
      ) : (
        <DataTable
          data={intakes ?? []}
          columns={columns}
          getRowId={(c) => String(c.id)}
          emptyText={t('intake.empty')}
          className="h-auto"
          renderExpanded={(c) => {
            const test = tests[c.id];
            return test ? (
              <p
                className={`px-4 pb-2 text-xs ${test.status === 'ok' ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}
              >
                {test.message}
              </p>
            ) : null;
          }}
        />
      )}

      {showCreate && appId !== undefined && (
        <IntakeFormModal
          appId={appId}
          onSaved={() => {
            setShowCreate(false);
            invalidate();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editItem && appId !== undefined && (
        <IntakeFormModal
          appId={appId}
          intake={editItem}
          onSaved={() => {
            setEditItem(null);
            invalidate();
          }}
          onClose={() => setEditItem(null)}
        />
      )}
    </AdminPageShell>
  );
}
