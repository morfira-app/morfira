import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import AccountDialog from '../accounts/AccountDialog.js';
import type { Account } from '../accounts/use-accounts.js';
import { roleLabel, type AppRoleDef } from './use-app-roles.js';

interface Props {
  appId: number;
  /** The person whose roles are being changed — empty when a new person is added. */
  username?: string;
  current: string[];
  roles: AppRoleDef[];
  /** Suggestions for a new person (only global admins see the accounts). */
  accounts: Account[];
  onDone: () => void;
  onClose: () => void;
}

/**
 * The roles of a person in this app (ADR 0329). Several are allowed — the foreman is also
 * office —, and the highest level applies. The whole list is saved.
 */
export default function PersonRolesDialog({
  appId,
  username,
  current,
  roles,
  accounts,
  onDone,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(username ?? '');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(current));
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.put(`/api/apps/${appId}/rollen/personen/${encodeURIComponent(name.trim())}`, {
        rollen: [...selected],
      }),
    onSuccess: () => onDone(),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const toggle = (role: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(role);
      else next.delete(role);
      return next;
    });

  return (
    <AccountDialog
      title={username ? t('roles.personDialogTitle', { username }) : t('roles.addPerson')}
      submitLabel={save.isPending ? t('common.saving') : t('common.save')}
      submitting={save.isPending || !name.trim()}
      error={error}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      {!username && (
        <>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('roles.usernamePlaceholder')}
            list="role-account-suggestions"
            autoComplete="off"
            autoFocus
            data-testid="person-roles-username"
            className="w-full rounded-lg border border-edge-strong px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <datalist id="role-account-suggestions">
            {/* A shared device gets no role — it never works by itself (ADR 0328). */}
            {accounts
              .filter((a) => a.kind !== 'geraet')
              .map((a) => (
                <option key={a.id} value={a.login}>
                  {a.displayName ?? a.login}
                </option>
              ))}
          </datalist>
        </>
      )}
      <p className="text-xs text-content-muted">{t('roles.personDialogHint')}</p>
      <ul className="max-h-72 space-y-1 overflow-auto">
        {roles.map((r) => (
          <li key={r.id}>
            <label className="flex items-center gap-2 text-sm text-content-strong">
              <input
                type="checkbox"
                checked={selected.has(r.name)}
                onChange={(e) => toggle(r.name, e.target.checked)}
                data-testid={`person-role-${r.name}`}
              />
              {roleLabel(r, t)}
              <span className="text-xs text-content-faint">
                {r.builtin ? t('roles.builtin') : r.name} · {t(`roles.level.${r.level}`)}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </AccountDialog>
  );
}
