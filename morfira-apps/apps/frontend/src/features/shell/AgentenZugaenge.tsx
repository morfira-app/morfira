import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { McpClientMeta } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AgentEinbinden from './AgentEinbinden.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

/** Was `GET /api/auth/agent-access` liefert. */
export interface AgentenZugaengeStand {
  erlaubt: boolean;
  /** Building from outside (ADR 0427): offered only to an instance admin, only with the switch `mcp.bauen`. */
  bauen?: boolean;
  zugaenge: McpClientMeta[];
}

export const AGENTEN_ZUGAENGE_KEY = ['agent-access'] as const;

/** Selectable lifetimes — at most 90 days (ADR 0423, E18). */
const LAUFZEITEN = [7, 30, 90] as const;

/**
 * The access for one's **own** agent (ADR 0423): a person gives their
 * AI agent (Claude, Copilot …) access in their name. It may do what the person may do, never more,
 * and everything it does is logged under their name. The token appears exactly once.
 */
export default function AgentenZugaenge({ stand }: { stand: AgentenZugaengeStand }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [tage, setTage] = useState<number>(30);
  const [bauen, setBauen] = useState(false);
  const [neu, setNeu] = useState<{ name: string; token: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const anlegen = useMutation({
    mutationFn: () =>
      api.post<{ data: McpClientMeta & { token: string } }>('/api/auth/agent-access', {
        name: name.trim(),
        tage,
        ...(bauen ? { bauen: true } : {}),
      }),
    onSuccess: (r) => {
      setNeu({ name: r.data.name, token: r.data.token });
      setName('');
      setBauen(false);
      setFehler(null);
      void qc.invalidateQueries({ queryKey: AGENTEN_ZUGAENGE_KEY });
    },
    onError: (e: Error) => setFehler(apiErrorLine(e, t)),
  });
  const entziehen = useMutation({
    mutationFn: (id: number) => api.delete(`/api/auth/agent-access/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: AGENTEN_ZUGAENGE_KEY }),
  });

  const fragEntziehen = async (z: McpClientMeta) => {
    const ok = await confirm({
      text: t('userMenu.agents.confirmRevoke', { name: z.name }),
      confirmLabel: t('userMenu.agents.revoke'),
    });
    if (ok) entziehen.mutate(z.id);
  };

  const offen = stand.zugaenge.filter((z) => !z.revokedAt);

  return (
    <div className="space-y-5" data-testid="agenten-zugaenge">
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('userMenu.agents.intro')}</p>

      {neu && (
        <div
          className="rounded-lg border border-amber-400 bg-amber-50 p-3 dark:border-amber-600 dark:bg-amber-950"
          data-testid="agenten-token"
        >
          <p className="mb-2 text-sm font-medium text-gray-900 dark:text-gray-100">
            {t('userMenu.agents.tokenOnce', { name: neu.name })}
          </p>
          <code className="block break-all rounded bg-white p-2 font-mono text-xs text-gray-900 dark:bg-gray-900 dark:text-gray-100">
            {neu.token}
          </code>
          <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
            {t('userMenu.agents.howTo', { url: `${window.location.origin}/mcp` })}
          </p>
          <button
            type="button"
            className="mt-2 text-sm text-gray-500 hover:underline dark:text-gray-400"
            onClick={() => setNeu(null)}
          >
            {t('userMenu.agents.tokenDismiss')}
          </button>
        </div>
      )}

      {stand.erlaubt ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) anlegen.mutate();
          }}
        >
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('userMenu.agents.name')}
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('userMenu.agents.namePlaceholder')}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900"
              data-testid="agenten-name"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('userMenu.agents.laufzeit')}
            </span>
            <select
              value={tage}
              onChange={(e) => setTage(Number(e.target.value))}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900"
              data-testid="agenten-laufzeit"
            >
              {LAUFZEITEN.map((n) => (
                <option key={n} value={n}>
                  {t('userMenu.agents.tage', { count: n })}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={!name.trim() || anlegen.isPending}
            className="rounded-lg bg-[var(--app-accent,#2563eb)] px-3 py-2 text-sm font-medium text-[var(--accent-contrast,#fff)] disabled:opacity-50"
            data-testid="agenten-anlegen"
          >
            {t('userMenu.agents.create')}
          </button>
          {stand.bauen && (
            <label className="flex w-full items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={bauen}
                onChange={(e) => setBauen(e.target.checked)}
                data-testid="agenten-bauen"
              />
              <span>
                <span className="font-medium">{t('userMenu.agents.bauen')}</span>
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  {t('userMenu.agents.bauenHint')}
                </span>
              </span>
            </label>
          )}
        </form>
      ) : (
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600 dark:bg-gray-900 dark:text-gray-300">
          {t('userMenu.agents.nichtErlaubt')}
        </p>
      )}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}

      {offen.length > 0 && (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {offen.map((z) => (
            <li key={z.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium text-gray-900 dark:text-gray-100">{z.name}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('userMenu.agents.laeuftAb', {
                    datum: z.expiresAt ? new Date(z.expiresAt).toLocaleDateString(locale) : '—',
                  })}
                  {z.bauenBis && new Date(z.bauenBis).getTime() > Date.now() && (
                    <>
                      {' · '}
                      <span data-testid="agenten-baut">
                        {t('userMenu.agents.bautBis', {
                          datum: new Date(z.bauenBis).toLocaleDateString(locale),
                        })}
                      </span>
                    </>
                  )}
                  {' · '}
                  {z.lastUsedAt
                    ? t('userMenu.agents.zuletzt', {
                        zeit: new Date(z.lastUsedAt).toLocaleString(locale),
                      })
                    : t('userMenu.agents.nieBenutzt')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fragEntziehen(z)}
                className="shrink-0 text-sm text-red-600 hover:underline dark:text-red-400"
              >
                {t('userMenu.agents.revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(stand.erlaubt || offen.length > 0) && <AgentEinbinden token={neu?.token ?? null} />}
    </div>
  );
}
