import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { useAuthStore } from '../../stores/auth-store.js';
import AdminPageShell from './AdminPageShell.js';
import { useAccounts } from './accounts/use-accounts.js';
import PersonRolesDialog from './roles/PersonRolesDialog.js';
import RoleDialog from './roles/RoleDialog.js';
import PageRightsMatrix, { type RechteArt } from './roles/PageRightsMatrix.js';
import {
  appRolesKey,
  roleLabel,
  useAppRoles,
  type AppRoleDef,
  type ElementRight,
  type PageRight,
  type PersonRoles,
} from './roles/use-app-roles.js';
import { RowRightsList } from './roles/RowRightsList.js';

const button =
  'px-3 py-1 text-xs text-content-muted hover:bg-surface-muted rounded-lg transition-colors';
const dangerButton =
  'px-3 py-1 text-xs text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors';
const chip =
  'text-xs px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300';

/**
 * Roles of an app (ADR 0329): people with their **app roles** and the app roles themselves. A
 * person can have several; their level in the app is the highest. The three base roles exist in
 * every app, custom ones (`meister`, `geselle`) are added with a freely chosen level.
 */
export function AdminRoles({ title }: { title?: string } = {}) {
  const { t } = useTranslation();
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

  // Suggestions from the local accounts (ADR 0280) — readable only for global admins; app managers
  // keep typing freely. Free text is allowed anyway: the list does not know OIDC and LDAP names.
  const isGlobalAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  const { data: accounts } = useAccounts(isGlobalAdmin);

  const { data, isLoading } = useAppRoles(appId);
  const roles = data?.rollen ?? [];
  const invalidate = () => void qc.invalidateQueries({ queryKey: appRolesKey(appId) });
  const confirm = useConfirm();
  const [message, setMessage] = useState('');
  const [personDialog, setPersonDialog] = useState<PersonRoles | 'new' | null>(null);
  const [roleDialog, setRoleDialog] = useState<AppRoleDef | 'new' | null>(null);

  const removePerson = useMutation({
    mutationFn: (user: string) =>
      api.put(`/api/apps/${appId}/rollen/personen/${encodeURIComponent(user)}`, { rollen: [] }),
    onSuccess: invalidate,
    onError: (err) => setMessage(apiErrorLine(err, t)),
  });

  // Page permission (ADR 0333): a page's own entry, as a whole list — who sees or, since
  // ADR 0335, who writes.
  const [rechteArt, setRechteArt] = useState<RechteArt>('sehen');
  const setPageRight = useMutation({
    mutationFn: ({ page, roles: neu, art }: { page: PageRight; roles: string[]; art: RechteArt }) =>
      api.put(`/api/apps/${appId}/rollen/seiten/${page.id}`, {
        [art === 'sehen' ? 'roles' : 'writeRoles']: neu,
      }),
    onSuccess: invalidate,
    onError: (err) => setMessage(apiErrorLine(err, t)),
  });
  // Permission of an element (ADR 0336): the same form, own path.
  const setElementRight = useMutation({
    mutationFn: ({
      element,
      roles: neu,
      art,
    }: {
      element: ElementRight;
      roles: string[];
      art: RechteArt;
    }) =>
      api.put(`/api/apps/${appId}/rollen/elemente/${element.id}`, {
        [art === 'sehen' ? 'roles' : 'writeRoles']: neu,
      }),
    onSuccess: invalidate,
    onError: (err) => setMessage(apiErrorLine(err, t)),
  });
  const changePageRight = async (page: PageRight, neu: string[], art: RechteArt) => {
    setMessage('');
    // A top-level page without an entry is seen by every member — we say that before it happens.
    // Not when writing: it only opens up for those who see the page anyway.
    if (art === 'sehen' && neu.length === 0 && page.parentId === null) {
      const ok = await confirm({
        title: t('roles.matrixOpenTitle'),
        text: t('roles.matrixOpenConfirm', { page: page.title }),
        confirmLabel: t('roles.matrixOpen'),
      });
      if (!ok) return;
    }
    setPageRight.mutate({ page, roles: neu, art });
  };

  const deleteRole = useMutation({
    mutationFn: (role: AppRoleDef) => api.delete(`/api/apps/${appId}/rollen/${role.id}`),
    onSuccess: invalidate,
    onError: (err) => setMessage(apiErrorLine(err, t)),
  });

  // End all sessions of the user (ADR 0171) — instance-wide, not only for this app: a
  // revoked role used to take effect only at the next sign-in, and that was up to seven days
  // away. The app ID only determines in which audit log the entry appears.
  const endSessionsMutation = useMutation({
    mutationFn: (user: string) =>
      api.post(`/api/admin/users/${encodeURIComponent(user)}/revoke-sessions`, { appId }),
    onSuccess: (_res, user) => setMessage(t('roles.endSessionsDone', { username: user })),
    onError: (err) => setMessage(apiErrorLine(err, t)),
  });

  const askEndSessions = async (user: string) => {
    setMessage('');
    const ok = await confirm({
      title: t('roles.endSessionsTitle'),
      text: t('roles.endSessionsConfirm', { username: user }),
      confirmLabel: t('roles.endSessions'),
    });
    if (ok) endSessionsMutation.mutate(user);
  };

  const askDeleteRole = async (role: AppRoleDef) => {
    setMessage('');
    const ok = await confirm({
      title: t('roles.deleteRoleTitle'),
      text: t('roles.deleteRoleConfirm', { name: role.name, count: role.members.length }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteRole.mutate(role);
  };

  const byName = useMemo(() => new Map(roles.map((r) => [r.name, r])), [roles]);

  const personColumns = useMemo<DataTableColumn<PersonRoles>[]>(
    () => [
      {
        id: 'username',
        header: t('roles.colUser'),
        accessor: (p) => p.username,
        sortable: true,
        filterable: true,
        cell: (p) => <span className="text-sm font-medium text-content">{p.username}</span>,
      },
      {
        id: 'roles',
        header: t('roles.colRoles'),
        accessor: (p) => p.roles.join(', '),
        cell: (p) => (
          <div className="flex flex-wrap gap-1">
            {p.roles.map((name) => {
              const r = byName.get(name);
              return (
                <span key={name} className={chip}>
                  {r ? roleLabel(r, t) : name}
                </span>
              );
            })}
          </div>
        ),
      },
      {
        id: 'level',
        header: t('roles.colLevel'),
        accessor: (p) => p.level,
        sortable: true,
        cell: (p) => (
          <span className="text-xs text-content-muted">{t(`roles.level.${p.level}`)}</span>
        ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (p) => (
          <div className="flex justify-end gap-1">
            <button onClick={() => setPersonDialog(p)} className={button}>
              {t('roles.changeRoles')}
            </button>
            {/* Ending sessions is instance-wide (ADR 0171) — a matter for the instance admin. */}
            {isGlobalAdmin && (
              <button onClick={() => void askEndSessions(p.username)} className={button}>
                {t('roles.endSessions')}
              </button>
            )}
            <button onClick={() => removePerson.mutate(p.username)} className={dangerButton}>
              {t('roles.removePerson')}
            </button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, byName, isGlobalAdmin]
  );

  const roleColumns = useMemo<DataTableColumn<AppRoleDef>[]>(
    () => [
      {
        id: 'label',
        header: t('roles.colRole'),
        accessor: (r) => roleLabel(r, t),
        cell: (r) => (
          <span className="text-sm font-medium text-content">
            {roleLabel(r, t)}
            <span className="ml-2 text-xs font-normal text-content-faint">
              {r.builtin ? t('roles.builtin') : r.name}
            </span>
          </span>
        ),
      },
      {
        id: 'level',
        header: t('roles.colLevel'),
        accessor: (r) => r.level,
        cell: (r) => (
          <span className="text-xs text-content-muted">{t(`roles.level.${r.level}`)}</span>
        ),
      },
      {
        id: 'startPage',
        header: t('roles.colStartPage'),
        accessor: (r) => r.startPage ?? '',
        cell: (r) => (
          <span className="text-xs text-content-muted font-mono">{r.startPage ?? '—'}</span>
        ),
      },
      {
        id: 'members',
        header: t('roles.colMembers'),
        accessor: (r) => r.members.length,
        cell: (r) => <span className="text-xs text-content-muted">{r.members.length}</span>,
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (r) => (
          <div className="flex justify-end gap-1">
            <button onClick={() => setRoleDialog(r)} className={button}>
              {t('common.edit')}
            </button>
            {!r.builtin && (
              <button onClick={() => void askDeleteRole(r)} className={dangerButton}>
                {t('common.delete')}
              </button>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t]
  );

  if (!app || appId === undefined) {
    return <p className="text-sm text-content-faint">{t('common.loading')}</p>;
  }

  const skeleton = (
    <div className="space-y-2">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-12 bg-surface-muted rounded-lg animate-pulse" />
      ))}
    </div>
  );

  return (
    <AdminPageShell scope="app" intro={t('roles.intro')} {...(title ? { title } : {})}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-content">{t('roles.personsTitle')}</h3>
        <button
          onClick={() => setPersonDialog('new')}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
          data-testid="roles-add-person"
        >
          {t('roles.addPerson')}
        </button>
      </div>
      <p className="text-xs text-content-faint mb-3">{t('roles.optInHint')}</p>
      {message && (
        <p role="status" className="text-sm text-content-muted mb-3">
          {message}
        </p>
      )}
      {isLoading ? (
        skeleton
      ) : (
        <DataTable
          data={data?.personen ?? []}
          columns={personColumns}
          getRowId={(p) => p.username}
          emptyText={t('roles.empty')}
          className="h-auto"
        />
      )}

      <div className="mt-8 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-content">{t('roles.rolesTitle')}</h3>
        <button
          onClick={() => setRoleDialog('new')}
          className="px-4 py-2 border border-edge-strong text-sm rounded-lg hover:bg-surface-muted"
          data-testid="roles-new-role"
        >
          {t('roles.newRole')}
        </button>
      </div>
      <p className="text-xs text-content-faint mb-3">{t('roles.rolesHint')}</p>
      {isLoading ? (
        skeleton
      ) : (
        <DataTable
          data={roles}
          columns={roleColumns}
          getRowId={(r) => String(r.id)}
          className="h-auto"
        />
      )}

      <div className="mt-8 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-content">{t('roles.matrixTitle')}</h3>
        <div className="inline-flex rounded-lg border border-edge p-0.5 text-xs" role="group">
          {(['sehen', 'schreiben'] as const).map((art) => (
            <button
              key={art}
              type="button"
              aria-pressed={rechteArt === art}
              onClick={() => setRechteArt(art)}
              data-testid={`rights-art-${art}`}
              className={`rounded-md px-2.5 py-1 ${
                rechteArt === art
                  ? 'bg-blue-600 text-white dark:bg-blue-500'
                  : 'text-content-muted hover:text-content'
              }`}
            >
              {t(art === 'sehen' ? 'roles.matrixArtSee' : 'roles.matrixArtWrite')}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-content-faint mb-3">
        {t(rechteArt === 'sehen' ? 'roles.matrixHint' : 'roles.matrixWriteHint')}
      </p>
      {(data?.hinweise ?? []).length > 0 && (
        <ul className="mb-3 space-y-1" data-testid="access-hints">
          {(data?.hinweise ?? []).map((h, i) => (
            <li
              key={i}
              className={`text-xs ${
                h.severity === 'warning'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-content-muted'
              }`}
            >
              {t(`roles.hint.${h.code}`, {
                // A note about an element names page and element (ADR 0336).
                page: h.element ? `${h.page ?? ''} › ${h.element}` : (h.page ?? ''),
                role: h.role
                  ? byName.get(h.role)
                    ? roleLabel(byName.get(h.role)!, t)
                    : h.role
                  : '',
                roles: (h.roles ?? []).join(', '),
                collection: h.collection ?? '',
                action: h.action ?? '',
                workflow: h.workflow ?? '',
              })}
            </li>
          ))}
        </ul>
      )}
      {isLoading ? (
        skeleton
      ) : (
        <PageRightsMatrix
          seiten={data?.seiten ?? []}
          rollen={roles}
          onChange={(page, neu) => void changePageRight(page, neu, rechteArt)}
          busy={setPageRight.isPending || setElementRight.isPending}
          art={rechteArt}
          elemente={data?.elemente ?? []}
          onElementChange={(element, neu) => {
            setMessage('');
            setElementRight.mutate({ element, roles: neu, art: rechteArt });
          }}
        />
      )}
      <RowRightsList zeilen={data?.zeilen ?? []} rollen={roles} />

      {personDialog && (
        <PersonRolesDialog
          appId={appId}
          {...(personDialog === 'new' ? {} : { username: personDialog.username })}
          current={personDialog === 'new' ? [] : personDialog.roles}
          roles={roles}
          accounts={accounts ?? []}
          onDone={() => {
            setPersonDialog(null);
            invalidate();
          }}
          onClose={() => setPersonDialog(null)}
        />
      )}
      {roleDialog && (
        <RoleDialog
          appId={appId}
          seiten={data?.seiten ?? []}
          {...(roleDialog === 'new' ? {} : { role: roleDialog })}
          onDone={() => {
            setRoleDialog(null);
            invalidate();
          }}
          onClose={() => setRoleDialog(null)}
        />
      )}
    </AdminPageShell>
  );
}
