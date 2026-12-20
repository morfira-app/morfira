import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KONTO_LOGIN_PATTERN } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { generatePassword } from '../../../lib/password-generator.js';
import { PASSWORD_RULE_VALUES, passwordProblem } from '../../auth/password-rules.js';
import AccountDialog from './AccountDialog.js';
import InitialPasswordInput from './InitialPasswordInput.js';
import type { Account } from './use-accounts.js';

interface Props {
  /** Only a superadmin grants the superadmin level — otherwise the checkbox does not appear at all. */
  canGrantSuperAdmin: boolean;
  onCreated: (account: Account) => void;
  onClose: () => void;
}

const inputCls =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';
const labelCls = 'mb-1 block text-sm font-medium text-content-strong';

/**
 * “Konto anlegen” (create account; ADR 0280): login name, display name, initial password, admin level. The
 * initial password is prefilled (provided the browser has a source of randomness) and must be changed on the first
 * sign-in — the admin only passes it on.
 */
export default function AccountCreateDialog({ canGrantSuperAdmin, onCreated, onClose }: Props) {
  const { t } = useTranslation();
  const [login, setLogin] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState(() => generatePassword() ?? '');
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  // Person or shared device (ADR 0328) — a device is never admin and has nothing to change.
  const [kind, setKind] = useState<'person' | 'geraet'>('person');
  const geraet = kind === 'geraet';
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api.post<{ data: Account }>('/api/admin/konten', {
        login: login.trim(),
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        password,
        isAdmin: !geraet && (isAdmin || isSuperAdmin),
        isSuperAdmin: !geraet && isSuperAdmin,
        kind,
      }),
    onSuccess: (res) => onCreated(res.data),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const submit = () => {
    if (!KONTO_LOGIN_PATTERN.test(login.trim())) {
      setError(t('accounts.loginInvalid'));
      return;
    }
    const problem = passwordProblem({ username: login, next: password });
    if (problem) {
      setError(t(problem, PASSWORD_RULE_VALUES));
      return;
    }
    setError(null);
    create.mutate();
  };

  return (
    <AccountDialog
      title={t('accounts.createTitle')}
      submitLabel={create.isPending ? t('common.creating') : t('accounts.create')}
      submitting={create.isPending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <fieldset className="flex gap-4 text-sm text-content-strong">
        <legend className={labelCls}>{t('accounts.fieldKind')}</legend>
        {(['person', 'geraet'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input
              type="radio"
              name="account-kind"
              checked={kind === k}
              onChange={() => setKind(k)}
              data-testid={`account-kind-${k}`}
            />
            {t(k === 'person' ? 'accounts.kindPerson' : 'accounts.kindDevice')}
          </label>
        ))}
      </fieldset>
      <div>
        <label className={labelCls}>
          {t('accounts.fieldLogin')}
          <input
            type="text"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            className={`${inputCls} mt-1 font-normal`}
            required
            autoFocus
            autoComplete="off"
            spellCheck={false}
            data-testid="account-login"
          />
        </label>
        <p className="mt-1 text-xs text-content-faint">{t('accounts.loginHint')}</p>
      </div>
      <div>
        <label className={labelCls}>
          {t('accounts.fieldDisplayName')}
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className={`${inputCls} mt-1 font-normal`}
            maxLength={200}
            autoComplete="off"
          />
        </label>
      </div>
      <InitialPasswordInput
        value={password}
        onChange={setPassword}
        label={t('accounts.fieldInitialPassword')}
      />
      {!geraet && (
        <div className="space-y-2 pt-1">
          <label className="flex items-center gap-2 text-sm text-content-strong">
            <input
              type="checkbox"
              checked={isAdmin || isSuperAdmin}
              disabled={isSuperAdmin}
              onChange={(e) => setIsAdmin(e.target.checked)}
              data-testid="account-is-admin"
            />
            {t('accounts.fieldIsAdmin')}
          </label>
          {canGrantSuperAdmin && (
            <label className="flex items-center gap-2 text-sm text-content-strong">
              <input
                type="checkbox"
                checked={isSuperAdmin}
                onChange={(e) => setIsSuperAdmin(e.target.checked)}
                data-testid="account-is-superadmin"
              />
              {t('accounts.fieldIsSuperAdmin')}
            </label>
          )}
        </div>
      )}
      <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-content-muted">
        {t(geraet ? 'accounts.deviceHint' : 'accounts.mustChangeHint')}
      </p>
    </AccountDialog>
  );
}
