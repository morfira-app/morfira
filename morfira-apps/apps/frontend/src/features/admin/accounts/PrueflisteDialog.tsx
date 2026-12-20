import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import AccountDialog from './AccountDialog.js';
import type { Account } from './use-accounts.js';

export interface PrueflistenPunkt {
  art:
    | 'workflows'
    | 'verantwortete-zugaenge'
    | 'app-agenten'
    | 'persoenliche-zugaenge'
    | 'persoenliche-agenten'
    | 'assistent'
    | 'vorlagen'
    | 'routinen'
    | 'erinnerungen';
  umhaengen: boolean;
  anzahl: number;
  eintraege: Array<{ id: string; name: string; zusatz: string | null }>;
}

export interface Pruefliste {
  login: string;
  punkte: PrueflistenPunkt[];
  offen: number;
  ohneCore: boolean;
}

export const prueflistenKey = (id: number) => ['admin', 'pruefliste', id] as const;

export function holePruefliste(id: number): Promise<Pruefliste> {
  return api.get<{ data: Pruefliste }>(`/api/admin/konten/${id}/pruefliste`).then((r) => r.data);
}

interface Props {
  account: Account;
  /** Who can take over: active person accounts other than this one. */
  kandidaten: Account[];
  onClose: () => void;
}

/**
 * **Checklist on departure** (ADR 0573): what
 * hangs on this account — things, not contents. The admin reassigns workflows and accesses of foreign agents
 * to another human here; what the deletion takes along anyway is shown as a note. It
 * does not bind: locking and deleting remain possible.
 */
export default function PrueflisteDialog({ account, kandidaten, onClose }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, error: ladeFehler } = useQuery({
    queryKey: prueflistenKey(account.id),
    queryFn: () => holePruefliste(account.id),
  });
  const [wahl, setWahl] = useState<Record<string, string>>({});
  const [fehler, setFehler] = useState<string | null>(null);
  const umhaengen = useMutation({
    mutationFn: ({ art, id, neu }: { art: 'workflows' | 'zugaenge'; id: string; neu: string }) =>
      api.put(`/api/admin/konten/${account.id}/pruefliste/${art}/${id}`, { verantwortlich: neu }),
    onSuccess: () => {
      setFehler(null);
      void qc.invalidateQueries({ queryKey: prueflistenKey(account.id) });
    },
    onError: (err) => setFehler(apiErrorLine(err, t)),
  });

  return (
    <AccountDialog
      title={t('accounts.pruefliste.titel', { login: account.login })}
      submitLabel={t('accounts.pruefliste.fertig')}
      submitting={false}
      error={fehler ?? (ladeFehler ? apiErrorLine(ladeFehler, t) : null)}
      onSubmit={onClose}
      onClose={onClose}
    >
      <p className="text-sm text-content-muted">{t('accounts.pruefliste.intro')}</p>
      {data?.ohneCore && (
        <p className="text-sm text-amber-700 dark:text-amber-300">
          {t('accounts.pruefliste.ohneCore')}
        </p>
      )}
      {data && data.punkte.length === 0 && (
        <p className="text-sm text-content" data-testid="pruefliste-leer">
          {t('accounts.pruefliste.leer')}
        </p>
      )}
      {data?.punkte.map((p) => (
        <div key={p.art} className="space-y-1" data-testid={`pruefliste-${p.art}`}>
          <p className="text-sm font-medium text-content-strong">
            {t(`accounts.pruefliste.art.${p.art}`, { count: p.anzahl })}
          </p>
          <p className="text-xs text-content-muted">{t(`accounts.pruefliste.hinweis.${p.art}`)}</p>
          {p.eintraege.length > 0 && (
            <ul className="space-y-1">
              {p.eintraege.map((e) => {
                const art = p.art === 'workflows' ? 'workflows' : 'zugaenge';
                const schluessel = `${p.art}:${e.id}`;
                const kannUmhaengen = p.art === 'workflows' || p.art === 'verantwortete-zugaenge';
                return (
                  <li
                    key={schluessel}
                    className="flex flex-wrap items-center gap-2 text-sm text-content"
                  >
                    <span className="min-w-0 flex-1">
                      {e.name}
                      {e.zusatz && <span className="text-content-muted"> · {e.zusatz}</span>}
                    </span>
                    {kannUmhaengen && (
                      <>
                        <select
                          className="rounded border border-edge bg-surface px-2 py-1 text-xs text-content"
                          value={wahl[schluessel] ?? ''}
                          onChange={(ev) => setWahl({ ...wahl, [schluessel]: ev.target.value })}
                          aria-label={t('accounts.pruefliste.neu')}
                          data-testid={`pruefliste-wahl-${schluessel}`}
                        >
                          <option value="">{t('accounts.pruefliste.neu')}</option>
                          {kandidaten.map((k) => (
                            <option key={k.id} value={k.login}>
                              {k.login}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="rounded border border-edge px-2 py-1 text-xs font-medium text-content hover:bg-surface-muted disabled:opacity-50"
                          disabled={!wahl[schluessel] || umhaengen.isPending}
                          onClick={() =>
                            umhaengen.mutate({ art, id: e.id, neu: wahl[schluessel]! })
                          }
                          data-testid={`pruefliste-umhaengen-${schluessel}`}
                        >
                          {t('accounts.pruefliste.umhaengen')}
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
    </AccountDialog>
  );
}
