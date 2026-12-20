import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LockOpen } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import AccountDialog from './AccountDialog.js';
import type { Account } from './use-accounts.js';

/** A person on the device, as `GET /api/admin/konten/:id/personen` returns it (ADR 0328). */
interface DevicePerson {
  id: number;
  login: string;
  displayName: string;
  hasPin: boolean;
  pinBlocked: boolean;
  failedPins: number;
  lastUsedAt: string | null;
}

interface Props {
  device: Account;
  /** All accounts — their people are available to choose from. */
  accounts: Account[];
  onDone: () => void;
  onClose: () => void;
}

/**
 * Which people a shared device offers for selection (ADR 0328) — and whose PIN is currently
 * locked there. The admin lifts the lock here; the person can also release it themselves on the device with
 * their password.
 */
export default function DevicePersonsDialog({ device, accounts, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = ['admin-device-persons', device.id] as const;

  const current = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ data: DevicePerson[] }>(`/api/admin/konten/${device.id}/personen`),
    select: (r) => r.data,
  });
  useEffect(() => {
    if (current.data && selected === null) setSelected(new Set(current.data.map((p) => p.id)));
  }, [current.data, selected]);

  const save = useMutation({
    mutationFn: () =>
      api.put(`/api/admin/konten/${device.id}/personen`, { personIds: [...(selected ?? [])] }),
    onSuccess: () => onDone(),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const unblock = useMutation({
    mutationFn: (personId: number) =>
      api.post(`/api/admin/konten/${device.id}/personen/${personId}/entsperren`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const persons = accounts.filter((a) => a.kind === 'person');
  const state = new Map((current.data ?? []).map((p) => [p.id, p]));

  return (
    <AccountDialog
      title={t('accounts.devicePersonsTitle', { login: device.login })}
      submitLabel={save.isPending ? t('common.saving') : t('common.save')}
      submitting={save.isPending || selected === null}
      error={error}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <p className="text-xs text-content-muted">{t('accounts.devicePersonsHint')}</p>
      {persons.length === 0 ? (
        <p className="text-sm text-content-muted">{t('accounts.noPersonsYet')}</p>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-auto">
          {persons.map((p) => {
            const s = state.get(p.id);
            return (
              <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                <label className="flex items-center gap-2 text-content-strong">
                  <input
                    type="checkbox"
                    checked={selected?.has(p.id) ?? false}
                    disabled={selected === null}
                    onChange={(e) =>
                      setSelected((prev) => {
                        const next = new Set(prev ?? []);
                        if (e.target.checked) next.add(p.id);
                        else next.delete(p.id);
                        return next;
                      })
                    }
                    data-testid={`device-person-${p.login}`}
                  />
                  {p.displayName ?? p.login}
                  {!p.hasPin && (
                    <span className="text-xs text-content-faint">{t('accounts.noPinYet')}</span>
                  )}
                </label>
                {s?.pinBlocked && (
                  <button
                    type="button"
                    onClick={() => unblock.mutate(p.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40"
                    data-testid={`device-unblock-${p.login}`}
                  >
                    <LockOpen className="h-3.5 w-3.5" />
                    {t('accounts.unblockPin')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </AccountDialog>
  );
}
