import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { generatePassword } from '../../../lib/password-generator.js';
import { PASSWORD_RULE_VALUES, passwordProblem } from '../../auth/password-rules.js';
import AccountDialog from './AccountDialog.js';
import InitialPasswordInput from './InitialPasswordInput.js';
import type { Account } from './use-accounts.js';

interface Props {
  account: Account;
  onDone: (account: Account) => void;
  onClose: () => void;
}

/**
 * Reset password (ADR 0280): the admin assigns a new password, the owner has to change it at
 * the next sign-in, and all running sessions of the account end. The dialog itself is
 * the confirmation prompt (rule 19d): it names the consequence and has its own button — a second prompt
 * in front would ask the same thing twice.
 */
export default function PasswordResetDialog({ account, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const [password, setPassword] = useState(() => generatePassword() ?? '');
  const [error, setError] = useState<string | null>(null);

  const reset = useMutation({
    mutationFn: () =>
      api.post<{ data: Account }>(`/api/admin/konten/${account.id}/reset-password`, { password }),
    onSuccess: (res) => onDone(res.data),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const submit = () => {
    const problem = passwordProblem({ username: account.login, next: password });
    if (problem) {
      setError(t(problem, PASSWORD_RULE_VALUES));
      return;
    }
    setError(null);
    reset.mutate();
  };

  return (
    <AccountDialog
      title={t('accounts.resetTitle', { login: account.login })}
      submitLabel={reset.isPending ? t('common.saving') : t('accounts.resetPassword')}
      submitting={reset.isPending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <InitialPasswordInput
        value={password}
        onChange={setPassword}
        label={t('accounts.fieldNewPassword')}
      />
      <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-content-muted">
        {t('accounts.resetHint', { login: account.login })}
      </p>
    </AccountDialog>
  );
}
