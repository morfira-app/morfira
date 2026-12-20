import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GERAET_PIN_PATTERN } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import AccountDialog from './AccountDialog.js';
import type { Account } from './use-accounts.js';

interface Props {
  account: Account;
  onDone: (account: Account) => void;
  onClose: () => void;
}

/**
 * Set a person's PIN for shared devices (ADR 0328). The PIN applies only on devices to which
 * the person is assigned, never opens admin rights and lifts existing locks. The sequence/
 * repetition check is done by the server (`PIN_POLICY`) — here only the form, so that the error comes early.
 */
export default function PinDialog({ account, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => api.put<{ data: Account }>(`/api/admin/konten/${account.id}/pin`, { pin }),
    onSuccess: (res) => onDone(res.data),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  return (
    <AccountDialog
      title={t('accounts.pinTitle', { login: account.login })}
      submitLabel={save.isPending ? t('common.saving') : t('accounts.setPin')}
      submitting={save.isPending}
      error={error}
      onSubmit={() => {
        if (!GERAET_PIN_PATTERN.test(pin)) {
          setError(t('accounts.pinInvalid'));
          return;
        }
        setError(null);
        save.mutate();
      }}
      onClose={onClose}
    >
      <label className="block text-sm font-medium text-content-strong">
        {t('accounts.fieldPin')}
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
          autoFocus
          className="mt-1 w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 font-mono text-lg tracking-widest text-content focus:outline-none focus:ring-2 focus:ring-blue-500"
          data-testid="account-pin"
        />
      </label>
      <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-content-muted">
        {t('accounts.pinHint')}
      </p>
    </AccountDialog>
  );
}
