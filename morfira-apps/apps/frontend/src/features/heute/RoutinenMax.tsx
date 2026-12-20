import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { assistentApi } from '../mein-assistent/api.js';

const KEY = ['heute', 'routinen-max'] as const;

/**
 * How many routines a person has at most (ADR 0572, decision E29) — for the admin, next to the
 * model of "Heute" (Today). Default 10; the operator can only lower it, 0 means: no routines.
 */
export default function RoutinenMax() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: () => assistentApi.einstellungen(),
    select: (r) => ({ max: r.routinenMax ?? 10, vorgabe: r.routinenVorgabe ?? 10 }),
  });
  const [entwurf, setEntwurf] = useState<number | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  if (!data) return null;
  const wert = entwurf ?? data.max;
  const speichern = async () => {
    setFehler(null);
    try {
      await assistentApi.routinenMaxSetzen(wert);
      await qc.invalidateQueries({ queryKey: KEY });
      setEntwurf(null);
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };
  return (
    <div className="space-y-1 pt-2" data-testid="routinen-max">
      <label className="flex flex-col gap-1">
        {t('heute.routinen.admin.max')}
        <span className="text-content-muted">
          {t('heute.routinen.admin.hinweis', { vorgabe: data.vorgabe })}
        </span>
        <span className="flex gap-2">
          <input
            type="number"
            min={0}
            max={data.vorgabe}
            value={wert}
            onChange={(e) => setEntwurf(Number(e.target.value))}
            className="w-20 rounded border border-edge bg-surface px-2 py-1 text-content"
            data-testid="routinen-max-feld"
          />
          <button
            type="button"
            onClick={() => void speichern()}
            disabled={entwurf === null}
            className="rounded border border-edge px-2 py-1 font-medium text-content hover:bg-surface-raised disabled:opacity-50"
            data-testid="routinen-max-speichern"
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
