import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { assistentApi } from '../mein-assistent/api.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

export const HEUTE_MODELL_KEY = ['heute', 'modell'] as const;

/**
 * Which model writes the text above the page "Heute" (Today) (ADR 0550, decision E7) — for the
 * admin, next to the assistant's switch. Empty means: no text, the page stays as it is computed.
 * A model whose connection leaves the house needs the checkmark for it: the collection contains
 * titles of tasks and notes.
 */
export default function HeuteModell() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: HEUTE_MODELL_KEY,
    queryFn: () => assistentApi.einstellungen(),
    select: (r) => ({ modell: r.heuteModell ?? '', extern: r.heuteModellExtern === true }),
  });
  const [entwurf, setEntwurf] = useState<{ modell: string; extern: boolean } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const wert = entwurf ?? data ?? { modell: '', extern: false };

  const speichern = async () => {
    setLaeuft(true);
    setFehler(null);
    try {
      await assistentApi.heuteModellSetzen(wert.modell.trim(), wert.extern);
      await qc.invalidateQueries({ queryKey: HEUTE_MODELL_KEY });
      // The page "Heute" (Today) queries the text anew with the new model.
      await qc.invalidateQueries({ queryKey: ['heute'] });
      setEntwurf(null);
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <div className="space-y-1 pt-2" data-testid="heute-modell">
      <label className="flex flex-col gap-1">
        {t('heute.text.admin.modell')}
        <span className="text-content-muted">{t('heute.text.admin.hinweis')}</span>
        <span className="flex gap-2">
          <input
            value={wert.modell}
            onChange={(e) => setEntwurf({ ...wert, modell: e.target.value })}
            placeholder={t('heute.text.admin.modellBeispiel')}
            className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 font-mono text-content"
            data-testid="heute-modell-feld"
          />
          <button
            type="button"
            onClick={() => void speichern()}
            disabled={laeuft || entwurf === null}
            className="rounded border border-edge px-2 py-1 font-medium text-content hover:bg-surface-raised disabled:opacity-50"
            data-testid="heute-modell-speichern"
          >
            {t('heute.zustellung.speichern')}
          </button>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={wert.extern}
          onChange={(e) => setEntwurf({ ...wert, extern: e.target.checked })}
          data-testid="heute-modell-extern"
        />
        <span>{t('heute.text.admin.extern')}</span>
      </label>
      {fehler && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </div>
  );
}
