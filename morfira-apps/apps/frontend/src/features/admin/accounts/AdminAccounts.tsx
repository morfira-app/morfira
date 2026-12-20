import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import {
  ClipboardCheck,
  Crown,
  Hash,
  KeyRound,
  Lock,
  LockOpen,
  ShieldMinus,
  ShieldPlus,
  Trash2,
  UserPlus,
  Users,
  ShieldOff,
} from 'lucide-react';
import type { TFunction } from 'i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import DataTable, { type DataTableColumn } from '../../elements/table/DataTable.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { useAuthProviders } from '../../auth/use-auth-providers.js';
import AdminPageShell from '../AdminPageShell.js';
import AccountCreateDialog from './AccountCreateDialog.js';
import PasswordResetDialog from './PasswordResetDialog.js';
import PinDialog from './PinDialog.js';
import PrueflisteDialog, { holePruefliste } from './PrueflisteDialog.js';
import DevicePersonsDialog from './DevicePersonsDialog.js';
import { ACCOUNTS_QUERY_KEY, isOwnAccount, useAccounts, type Account } from './use-accounts.js';

type AccountChange = { displayName?: string | null } & Partial<
  Pick<Account, 'isAdmin' | 'isSuperAdmin' | 'locked'>
>;

const iconBtn =
  'rounded-lg p-1.5 text-content-muted transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-30';

/** Date + time in the language of the interface; “—” for never. */
function formatWhen(iso: string | null, locale: string, never: string): string {
  if (!iso) return never;
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? never
    : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

function levelLabel(a: Account, t: TFunction): string {
  if (a.isSuperAdmin) return t('accounts.levelSuperAdmin');
  if (a.isAdmin) return t('accounts.levelAdmin');
  return t('accounts.levelUser');
}

/**
 * “Konten” (accounts) in the instance bundle “Einstellungen” (ADR 0280):
 * create, lock, reset, change the level of, and delete local user accounts. Which roles an
 * account has in an app stays with the app's roles tab — here it is only about signing in.
 *
 * What the server rejects on one's own account (lock, change level, delete — and the reset, which would
 * sign the admin themselves out), the list does not offer there in the first place. A superadmin account
 * is changed only by a superadmin; for everyone else the buttons in this row are grayed out.
 */
export default function AdminAccounts() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const me = useAuthStore((s) => s.user);
  const viewerIsSuperAdmin = me?.isSuperAdmin ?? false;

  const { data: accounts, isLoading, error: loadError } = useAccounts();
  const { data: providers } = useAuthProviders();
  const kontenActive = providers?.some((p) => p.type === 'konten');

  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<Account | null>(null);
  // Shared devices (ADR 0328): a person's PIN, the people of a device.
  const [pinFor, setPinFor] = useState<Account | null>(null);
  const [personsFor, setPersonsFor] = useState<Account | null>(null);
  // Checklist on departure (ADR 0573): what hangs on the person.
  const [prueflisteFor, setPrueflisteFor] = useState<Account | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const invalidate = () => void qc.invalidateQueries({ queryKey: ACCOUNTS_QUERY_KEY });

  const update = useMutation({
    mutationFn: ({ account, change }: { account: Account; change: AccountChange }) =>
      api.patch<{ data: Account }>(`/api/admin/konten/${account.id}`, change),
    onSuccess: (_res, { account, change }) => {
      invalidate();
      const key =
        change.locked === true
          ? 'accounts.lockedDone'
          : change.locked === false
            ? 'accounts.unlockedDone'
            : 'accounts.levelDone';
      setMessage({ tone: 'ok', text: t(key, { login: account.login }) });
    },
    onError: (err) => setMessage({ tone: 'error', text: apiErrorLine(err, t) }),
  });

  const resetTotp = useMutation({
    mutationFn: (a: Account) => api.delete(`/api/admin/konten/${a.id}/totp`),
    onSuccess: (_r, a) => {
      void qc.invalidateQueries({ queryKey: ACCOUNTS_QUERY_KEY });
      setMessage({ tone: 'ok', text: t('accounts.totpReset', { login: a.login }) });
    },
    onError: (err) => setMessage({ tone: 'error', text: apiErrorLine(err, t) }),
  });
  const askResetTotp = async (a: Account) => {
    const ok = await confirm({
      text: t('accounts.confirmResetTotp', { login: a.login }),
      confirmLabel: t('accounts.resetTotp'),
      tone: 'danger',
    });
    if (ok) resetTotp.mutate(a);
  };

  const remove = useMutation({
    mutationFn: (account: Account) => api.delete(`/api/admin/konten/${account.id}`),
    onSuccess: (_res, account) => {
      invalidate();
      setMessage({ tone: 'ok', text: t('accounts.deletedDone', { login: account.login }) });
    },
    onError: (err) => setMessage({ tone: 'error', text: apiErrorLine(err, t) }),
  });

  /**
   * Does anything still hang on the person that should be reassigned (ADR 0573, E31)? Then the
   * confirmation prompt says so — it prevents nothing. If the list cannot be read, it asks as before.
   */
  const prueflistenWarnung = async (a: Account): Promise<string> => {
    if (a.kind === 'geraet') return '';
    try {
      const p = await holePruefliste(a.id);
      return p.offen > 0 ? ` ${t('accounts.pruefliste.warnung', { count: p.offen })}` : '';
    } catch {
      return '';
    }
  };

  const askLock = async (a: Account) => {
    setMessage(null);
    if (a.locked) {
      // Unlocking takes nothing away — no confirmation prompt.
      update.mutate({ account: a, change: { locked: false } });
      return;
    }
    const warnung = await prueflistenWarnung(a);
    const ok = await confirm({
      title: t('accounts.lockTitle'),
      text: t('accounts.lockConfirm', { login: a.login }) + warnung,
      confirmLabel: t('accounts.lock'),
    });
    if (ok) update.mutate({ account: a, change: { locked: true } });
  };

  const askAdmin = async (a: Account) => {
    setMessage(null);
    const grant = !a.isAdmin;
    const ok = await confirm({
      title: grant ? t('accounts.grantAdminTitle') : t('accounts.revokeAdminTitle'),
      text: grant
        ? t('accounts.grantAdminConfirm', { login: a.login })
        : t(a.isSuperAdmin ? 'accounts.revokeSuperAdminConfirm' : 'accounts.revokeAdminConfirm', {
            login: a.login,
          }),
      confirmLabel: grant ? t('accounts.grantAdmin') : t('accounts.revokeAdmin'),
      tone: grant ? 'neutral' : 'danger',
    });
    if (ok) update.mutate({ account: a, change: { isAdmin: grant } });
  };

  const askSuperAdmin = async (a: Account) => {
    setMessage(null);
    const grant = !a.isSuperAdmin;
    const ok = await confirm({
      title: grant ? t('accounts.grantSuperAdminTitle') : t('accounts.revokeSuperAdminTitle'),
      text: t(grant ? 'accounts.grantSuperAdminConfirm' : 'accounts.revokeSuperAdminOnlyConfirm', {
        login: a.login,
      }),
      confirmLabel: grant ? t('accounts.grantSuperAdmin') : t('accounts.revokeSuperAdmin'),
      tone: grant ? 'neutral' : 'danger',
    });
    if (ok) update.mutate({ account: a, change: { isSuperAdmin: grant } });
  };

  const askDelete = async (a: Account) => {
    setMessage(null);
    const warnung = await prueflistenWarnung(a);
    const ok = await confirm({
      title: t('accounts.deleteTitle'),
      text: t('accounts.deleteConfirm', { login: a.login }) + warnung,
      confirmLabel: t('common.delete'),
    });
    if (ok) remove.mutate(a);
  };

  const columns = useMemo<DataTableColumn<Account>[]>(
    () => [
      {
        id: 'login',
        header: t('accounts.colLogin'),
        accessor: (a) => a.login,
        sortable: true,
        filterable: true,
        cell: (a) => (
          <span className="flex items-center gap-2 text-sm font-medium text-content">
            <span className="font-mono">{a.login}</span>
            {isOwnAccount(a, me?.username) && (
              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-normal text-content-muted">
                {t('accounts.you')}
              </span>
            )}
            {a.kind === 'geraet' && (
              <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-normal text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">
                {t('accounts.badgeDevice')}
              </span>
            )}
            {a.kind === 'person' && a.hasPin && (
              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-normal text-content-muted">
                {t('accounts.badgePin')}
              </span>
            )}
            {a.hasTotp && (
              <span
                data-testid={`account-totp-${a.login}`}
                className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-normal text-green-700 dark:bg-green-950/40 dark:text-green-300"
              >
                {t('accounts.badgeTotp')}
              </span>
            )}
          </span>
        ),
      },
      {
        id: 'displayName',
        header: t('accounts.colDisplayName'),
        accessor: (a) => a.displayName ?? '',
        sortable: true,
        filterable: true,
        cell: (a) => <span className="text-sm text-content-muted">{a.displayName ?? '—'}</span>,
      },
      {
        id: 'level',
        header: t('accounts.colLevel'),
        accessor: (a) => levelLabel(a, t),
        sortable: true,
        cell: (a) =>
          a.isAdmin ? (
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
              {levelLabel(a, t)}
            </span>
          ) : (
            <span className="text-xs text-content-faint">{levelLabel(a, t)}</span>
          ),
      },
      {
        id: 'status',
        header: t('accounts.colStatus'),
        accessor: (a) =>
          a.locked
            ? t('accounts.statusLocked')
            : a.mustChangePassword
              ? t('accounts.statusMustChange')
              : t('accounts.statusActive'),
        sortable: true,
        cell: (a) => (
          <span className="flex flex-wrap gap-1">
            {a.locked && (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {t('accounts.statusLocked')}
              </span>
            )}
            {a.mustChangePassword && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                {t('accounts.statusMustChange')}
              </span>
            )}
            {!a.locked && !a.mustChangePassword && (
              <span className="text-xs text-content-faint">{t('accounts.statusActive')}</span>
            )}
          </span>
        ),
      },
      {
        id: 'lastLogin',
        header: t('accounts.colLastLogin'),
        accessor: (a) => a.lastLoginAt ?? '',
        sortable: true,
        cell: (a) => (
          <span className="text-sm text-content-muted">
            {formatWhen(a.lastLoginAt, locale, t('accounts.never'))}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (a) => {
          const own = isOwnAccount(a, me?.username);
          // A superadmin account is changed only by a superadmin (server: 403) — grayed out with a reason.
          const guarded = a.isSuperAdmin && !viewerIsSuperAdmin;
          const why = guarded ? t('accounts.onlySuperAdmin') : undefined;
          if (own) {
            return <span className="text-xs text-content-faint">{t('accounts.ownHint')}</span>;
          }
          const geraet = a.kind === 'geraet';
          return (
            <div className="flex justify-end gap-0.5">
              {geraet ? (
                <button
                  type="button"
                  onClick={() => {
                    setMessage(null);
                    setPersonsFor(a);
                  }}
                  title={t('accounts.devicePersons')}
                  aria-label={t('accounts.devicePersons')}
                  data-testid={`account-persons-${a.login}`}
                  className={iconBtn}
                >
                  <Users className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMessage(null);
                    setPinFor(a);
                  }}
                  disabled={guarded}
                  title={why ?? t('accounts.setPin')}
                  aria-label={t('accounts.setPin')}
                  data-testid={`account-pin-${a.login}`}
                  className={iconBtn}
                >
                  <Hash className="h-4 w-4" />
                </button>
              )}
              {!geraet && (
                <button
                  type="button"
                  onClick={() => {
                    setMessage(null);
                    setPrueflisteFor(a);
                  }}
                  title={t('accounts.pruefliste.knopf')}
                  aria-label={t('accounts.pruefliste.knopf')}
                  data-testid={`account-pruefliste-${a.login}`}
                  className={iconBtn}
                >
                  <ClipboardCheck className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void askLock(a)}
                disabled={guarded}
                title={why ?? (a.locked ? t('accounts.unlock') : t('accounts.lock'))}
                aria-label={a.locked ? t('accounts.unlock') : t('accounts.lock')}
                data-testid={`account-lock-${a.login}`}
                className={iconBtn}
              >
                {a.locked ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMessage(null);
                  setResetting(a);
                }}
                disabled={guarded}
                title={why ?? t('accounts.resetPassword')}
                aria-label={t('accounts.resetPassword')}
                data-testid={`account-reset-${a.login}`}
                className={iconBtn}
              >
                <KeyRound className="h-4 w-4" />
              </button>
              {/* Lost phone (ADR 0616): clear the second factor; the person sets up a new one. */}
              {a.hasTotp && (
                <button
                  type="button"
                  onClick={() => void askResetTotp(a)}
                  title={t('accounts.resetTotp')}
                  aria-label={t('accounts.resetTotp')}
                  data-testid={`account-totp-reset-${a.login}`}
                  className={iconBtn}
                >
                  <ShieldOff className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void askAdmin(a)}
                disabled={guarded || geraet}
                title={why ?? (a.isAdmin ? t('accounts.revokeAdmin') : t('accounts.grantAdmin'))}
                aria-label={a.isAdmin ? t('accounts.revokeAdmin') : t('accounts.grantAdmin')}
                data-testid={`account-admin-${a.login}`}
                className={iconBtn}
              >
                {a.isAdmin ? (
                  <ShieldMinus className="h-4 w-4" />
                ) : (
                  <ShieldPlus className="h-4 w-4" />
                )}
              </button>
              {viewerIsSuperAdmin && !geraet && (
                <button
                  type="button"
                  onClick={() => void askSuperAdmin(a)}
                  title={
                    a.isSuperAdmin ? t('accounts.revokeSuperAdmin') : t('accounts.grantSuperAdmin')
                  }
                  aria-label={
                    a.isSuperAdmin ? t('accounts.revokeSuperAdmin') : t('accounts.grantSuperAdmin')
                  }
                  data-testid={`account-superadmin-${a.login}`}
                  aria-pressed={a.isSuperAdmin}
                  className={
                    a.isSuperAdmin
                      ? 'rounded-lg p-1.5 text-amber-600 transition-colors hover:bg-surface-muted dark:text-amber-400'
                      : iconBtn
                  }
                >
                  <Crown className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void askDelete(a)}
                disabled={guarded}
                title={why ?? t('common.delete')}
                aria-label={t('common.delete')}
                data-testid={`account-delete-${a.login}`}
                className="rounded-lg p-1.5 text-red-500 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-30 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          );
        },
      },
    ],
    // The question functions are new on every render, but read only stable hooks (confirm,
    // mutations) — adding them to the dependencies would rebuild the columns on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, locale, me?.username, viewerIsSuperAdmin]
  );

  return (
    <AdminPageShell
      scope="instance"
      intro={t('accounts.intro')}
      actions={
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setCreating(true);
          }}
          data-testid="account-create"
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
        >
          <UserPlus className="h-4 w-4" />
          {t('accounts.create')}
        </button>
      }
    >
      {providers !== undefined && !kontenActive && (
        <p
          role="status"
          data-testid="accounts-provider-off"
          className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          {t('accounts.providerOff')}
        </p>
      )}
      <p className="text-xs text-content-faint">{t('accounts.rolesHint')}</p>

      {message && (
        <p
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={
            message.tone === 'error'
              ? 'text-sm text-red-600 dark:text-red-400'
              : 'text-sm text-content-muted'
          }
        >
          {message.text}
        </p>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-muted" />
          ))}
        </div>
      ) : loadError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(loadError, t)}
        </p>
      ) : (
        <DataTable
          data={accounts ?? []}
          columns={columns}
          getRowId={(a) => String(a.id)}
          emptyText={t('accounts.empty')}
          className="h-auto"
        />
      )}

      {creating && (
        <AccountCreateDialog
          canGrantSuperAdmin={viewerIsSuperAdmin}
          onClose={() => setCreating(false)}
          onCreated={(a) => {
            setCreating(false);
            invalidate();
            setMessage({ tone: 'ok', text: t('accounts.createdDone', { login: a.login }) });
          }}
        />
      )}
      {prueflisteFor && (
        <PrueflisteDialog
          account={prueflisteFor}
          kandidaten={(accounts ?? []).filter(
            (k) => k.kind === 'person' && !k.locked && k.id !== prueflisteFor.id
          )}
          onClose={() => setPrueflisteFor(null)}
        />
      )}
      {pinFor && (
        <PinDialog
          account={pinFor}
          onClose={() => setPinFor(null)}
          onDone={(a) => {
            setPinFor(null);
            invalidate();
            setMessage({ tone: 'ok', text: t('accounts.pinDone', { login: a.login }) });
          }}
        />
      )}
      {personsFor && (
        <DevicePersonsDialog
          device={personsFor}
          accounts={accounts ?? []}
          onClose={() => setPersonsFor(null)}
          onDone={() => {
            const login = personsFor.login;
            setPersonsFor(null);
            setMessage({ tone: 'ok', text: t('accounts.personsDone', { login }) });
          }}
        />
      )}
      {resetting && (
        <PasswordResetDialog
          account={resetting}
          onClose={() => setResetting(null)}
          onDone={(a) => {
            setResetting(null);
            invalidate();
            setMessage({ tone: 'ok', text: t('accounts.resetDone', { login: a.login }) });
          }}
        />
      )}
    </AdminPageShell>
  );
}
