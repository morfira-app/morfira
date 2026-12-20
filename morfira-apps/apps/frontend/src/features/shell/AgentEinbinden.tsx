import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useEigeneCa } from '../../lib/eigene-ca.js';
import { AGENT_CLIENTS, einbindung, type AgentClient } from './einbindung.js';

/**
 * “So bindest du deinen Agenten an” (How to connect your agent) (ADR 0425, E29): per client the
 * finished building block — with the freshly created token, otherwise with a placeholder — and,
 * where the instance has its own CA, the download of the root certificate. Without this, Claude
 * Code failed silently in V1; the instructions therefore belong at the place where the access is
 * created.
 */
export default function AgentEinbinden({ token }: { token: string | null }) {
  const { t } = useTranslation();
  const [client, setClient] = useState<AgentClient>('claude-code');
  const eigeneCa = useEigeneCa();
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const e = einbindung(client, { origin, token, eigeneCa });

  return (
    <div className="space-y-2" data-testid="agent-einbinden">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
        {t('userMenu.agents.einbinden.titel')}
      </p>
      <div className="flex flex-wrap gap-1">
        {AGENT_CLIENTS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setClient(c)}
            aria-pressed={c === client}
            className={[
              'rounded-md border px-2 py-1 text-xs font-medium',
              c === client
                ? 'border-[var(--accent-linie,var(--app-accent,#2563eb))] text-[var(--accent-text)]'
                : 'border-gray-200 text-gray-600 dark:border-gray-600 dark:text-gray-300',
            ].join(' ')}
          >
            {t(`userMenu.agents.einbinden.client.${c}`)}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-300">
        {t(`userMenu.agents.einbinden.hinweis.${client}`)}
      </p>
      {e.code && (
        <pre
          className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-2 font-mono text-[11px] text-gray-900 dark:bg-gray-900 dark:text-gray-100"
          data-testid="agent-einbinden-code"
        >
          {e.code}
        </pre>
      )}
      {e.brauchtZertifikat && (
        <p className="text-xs text-gray-600 dark:text-gray-300" data-testid="agent-einbinden-ca">
          {t('userMenu.agents.einbinden.zertifikat')}{' '}
          <a href="/morfira-root.crt" download className="text-[var(--accent-text)] underline">
            morfira-root.crt
          </a>
          {client === 'claude-code' && (
            <code className="mt-1 block font-mono text-[11px]">
              export NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt
            </code>
          )}
        </p>
      )}
    </div>
  );
}
