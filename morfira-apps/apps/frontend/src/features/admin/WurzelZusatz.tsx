import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { AUSHANG_PFAD, useWurzel, type WurzelAuskunft } from './wurzel-api.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

const KNOPF =
  'inline-flex items-center rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted disabled:opacity-50';

/**
 * What the `wurzelzertifikat` item in the operations check additionally offers (ADR 0584):
 * - the **notice**, as long as the root applies (OK or expiring soon);
 * - on a **change**, the confirmation of the new root, in two steps. The fingerprint the admin
 *   has seen is sent along. If the root changes in between, the server rejects.
 */
export default function WurzelZusatz({ status, grund }: { status: string; grund?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const gewechselt = grund === 'gewechselt';
  const { data } = useWurzel(gewechselt);
  const [frage, setFrage] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);

  const bestaetige = async (w: WurzelAuskunft) => {
    if (!w.fingerabdruck) return;
    setLaeuft(true);
    setMeldung(null);
    try {
      await api.post('/api/admin/operations/wurzelzertifikat/bestaetigen', {
        fingerabdruck: w.fingerabdruck,
      });
      setFrage(false);
      setMeldung(t('betriebsCheck.wurzel.bestaetigt'));
      await qc.invalidateQueries({ queryKey: ['betriebs-check'] });
    } catch (err) {
      setMeldung(`${t('betriebsCheck.wurzel.fehler')} ${apiErrorLine(err, t)}`);
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <div className="mt-2 space-y-2" data-testid="wurzel-zusatz">
      {(status === 'ok' || status === 'warn') && (
        <a
          href={AUSHANG_PFAD}
          target="_blank"
          rel="noopener"
          className={KNOPF}
          data-testid="wurzel-aushang-link"
        >
          {t('betriebsCheck.wurzel.aushang')}
        </a>
      )}
      {gewechselt && data?.fingerabdruck && (
        <div className="space-y-2">
          {!frage ? (
            <button
              type="button"
              className={KNOPF}
              onClick={() => setFrage(true)}
              data-testid="wurzel-bestaetigen"
            >
              {t('betriebsCheck.wurzel.bestaetigen')}
            </button>
          ) : (
            <div className="space-y-2 rounded border border-edge p-2">
              <p className="text-xs text-content">{t('betriebsCheck.wurzel.frage')}</p>
              <p className="break-all font-mono text-[11px] text-content-faint">
                SHA-256 {data.fingerabdruck}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={KNOPF}
                  disabled={laeuft}
                  onClick={() => void bestaetige(data)}
                  data-testid="wurzel-bestaetigen-ja"
                >
                  {t('betriebsCheck.wurzel.ja')}
                </button>
                <button
                  type="button"
                  className={KNOPF}
                  disabled={laeuft}
                  onClick={() => setFrage(false)}
                >
                  {t('betriebsCheck.wurzel.abbrechen')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {meldung && (
        <p role="status" className="text-xs text-content">
          {meldung}
        </p>
      )}
    </div>
  );
}
