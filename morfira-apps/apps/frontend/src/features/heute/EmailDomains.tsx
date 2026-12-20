import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { assistentApi } from '../mein-assistent/api.js';
import { ZUSTELLUNG_KEY } from './Zustellung.js';

export const EMAIL_DOMAINS_KEY = ['heute', 'email-domains'] as const;

/**
 * To which domains the summary may be sent by email (ADR 0549, decision E13) — for the admin,
 * next to the assistant's switch. Empty means: to none. The person enters their address
 * themselves; the operator limits where content of the instance may go by email.
 */
export default function EmailDomains() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: EMAIL_DOMAINS_KEY,
    queryFn: () => assistentApi.einstellungen(),
    select: (r) => (r.emailDomains ?? []).join(', '),
  });
  const [entwurf, setEntwurf] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const wert = entwurf ?? data ?? '';

  const speichern = async () => {
    setLaeuft(true);
    setFehler(null);
    try {
      const domains = wert
        .split(/[\s,;]+/)
        .map((d) => d.trim())
        .filter(Boolean);
      await assistentApi.emailDomainsSetzen(domains);
      await qc.invalidateQueries({ queryKey: EMAIL_DOMAINS_KEY });
      await qc.invalidateQueries({ queryKey: ZUSTELLUNG_KEY });
      setEntwurf(null);
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <div className="space-y-1 pt-2" data-testid="heute-email-domains">
      <label className="flex flex-col gap-1">
        {t('heute.zustellung.admin.domains')}
        <span className="text-content-muted">{t('heute.zustellung.admin.hinweis')}</span>
        <span className="flex gap-2">
          <input
            value={wert}
            onChange={(e) => setEntwurf(e.target.value)}
            placeholder={t('heute.zustellung.admin.domainsBeispiel')}
            className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 text-content"
            data-testid="heute-email-domains-feld"
          />
          <button
            type="button"
            onClick={() => void speichern()}
            disabled={laeuft || entwurf === null}
            className="rounded border border-edge px-2 py-1 font-medium text-content hover:bg-surface-raised disabled:opacity-50"
            data-testid="heute-email-domains-speichern"
          >
            {t('heute.zustellung.speichern')}
          </button>
        </span>
      </label>
      {fehler && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </div>
  );
}
