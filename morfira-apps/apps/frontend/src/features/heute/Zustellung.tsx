import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

export const REGLER = ['aus', 'zusammenfassung', 'zusammenfassung-und-dringendes'] as const;
export type Regler = (typeof REGLER)[number];

export interface HeuteEinstellungen {
  regler: Regler;
  stunde: number;
  zeitzone: string | null;
  ruheVon: number | null;
  ruheBis: number | null;
  email: string | null;
  perEmail: boolean;
  /** What the instance allows — not part of what the person sets. */
  emailDomains: string[];
  emailVerfuegbar: boolean;
}

export const ZUSTELLUNG_KEY = ['heute', 'einstellungen'] as const;

const STUNDEN = Array.from({ length: 24 }, (_, i) => i);
const uhr = (s: number) => `${String(s).padStart(2, '0')}:00`;
const FELD = 'rounded border border-edge bg-surface px-2 py-1 text-sm text-content';

/**
 * **How I hear from "Heute" (Today)** (ADR 0549). Off until the person switches it on. Three
 * settings: nothing · a
 * summary in the morning · plus urgent items as soon as something becomes overdue. The summary
 * comes only if something has changed; urgent items never during quiet time. By email only to an
 * address whose domain the operator has approved.
 */
export default function Zustellung() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ZUSTELLUNG_KEY,
    queryFn: () => api.get<{ data: HeuteEinstellungen }>('/api/heute/einstellungen'),
    select: (r) => r.data,
  });
  // The draft lives only as long as the person has changed something — otherwise what the server says applies.
  const [entwurf, setEntwurf] = useState<HeuteEinstellungen | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState(false);
  const form = entwurf ?? data ?? null;
  if (!form) return null;

  const setze = (teil: Partial<HeuteEinstellungen>) => {
    setEntwurf({ ...form, ...teil });
    setGespeichert(false);
  };
  const ruhe = form.ruheVon !== null && form.ruheBis !== null;
  const an = form.regler !== 'aus';
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const speichern = async () => {
    setLaeuft(true);
    setFehler(null);
    try {
      await api.put('/api/heute/einstellungen', {
        regler: form.regler,
        stunde: form.stunde,
        zeitzone: form.zeitzone?.trim() ? form.zeitzone.trim() : null,
        ruheVon: form.ruheVon,
        ruheBis: form.ruheBis,
        email: form.email ?? '',
        perEmail: form.perEmail,
      });
      await qc.invalidateQueries({ queryKey: ZUSTELLUNG_KEY });
      setEntwurf(null);
      setGespeichert(true);
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <section className="space-y-3 border-t border-edge pt-6" data-testid="heute-zustellung">
      <div>
        <h2 className="text-base font-semibold text-content">{t('heute.zustellung.titel')}</h2>
        <p className="text-sm text-content-muted">{t('heute.zustellung.intro')}</p>
      </div>
      <fieldset className="space-y-1.5">
        {REGLER.map((r) => (
          <label key={r} className="flex items-start gap-2 text-sm text-content">
            <input
              type="radio"
              name="heute-regler"
              checked={form.regler === r}
              onChange={() => setze({ regler: r })}
              data-testid={`heute-regler-${r}`}
            />
            <span>
              {t(`heute.zustellung.regler.${r}`)}
              <span className="block text-xs text-content-muted">
                {t(`heute.zustellung.reglerHinweis.${r}`)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {an && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1 text-xs text-content-muted">
              {t('heute.zustellung.stunde')}
              <select
                value={form.stunde}
                onChange={(e) => setze({ stunde: Number(e.target.value) })}
                className={FELD}
                data-testid="heute-stunde"
              >
                {STUNDEN.map((s) => (
                  <option key={s} value={s}>
                    {uhr(s)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-content-muted">
              {t('heute.zustellung.zeitzone')}
              <input
                value={form.zeitzone ?? ''}
                onChange={(e) => setze({ zeitzone: e.target.value || null })}
                placeholder={t('heute.zustellung.zeitzoneInstanz')}
                list="heute-zeitzonen"
                className={`${FELD} w-52`}
                data-testid="heute-zeitzone"
              />
              <datalist id="heute-zeitzonen">
                <option value={browserZone} />
              </datalist>
            </label>
          </div>
          {form.regler === 'zusammenfassung-und-dringendes' && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex items-center gap-2 text-sm text-content">
                <input
                  type="checkbox"
                  checked={ruhe}
                  onChange={(e) =>
                    setze(
                      e.target.checked
                        ? { ruheVon: 20, ruheBis: 7 }
                        : { ruheVon: null, ruheBis: null }
                    )
                  }
                  data-testid="heute-ruhe"
                />
                {t('heute.zustellung.ruhe')}
              </label>
              {ruhe && (
                <>
                  <select
                    value={form.ruheVon ?? 20}
                    onChange={(e) => setze({ ruheVon: Number(e.target.value) })}
                    className={FELD}
                    aria-label={t('heute.zustellung.ruheVon')}
                    data-testid="heute-ruhe-von"
                  >
                    {STUNDEN.map((s) => (
                      <option key={s} value={s}>
                        {uhr(s)}
                      </option>
                    ))}
                  </select>
                  <span className="text-sm text-content-muted">–</span>
                  <select
                    value={form.ruheBis ?? 7}
                    onChange={(e) => setze({ ruheBis: Number(e.target.value) })}
                    className={FELD}
                    aria-label={t('heute.zustellung.ruheBis')}
                    data-testid="heute-ruhe-bis"
                  >
                    {STUNDEN.map((s) => (
                      <option key={s} value={s}>
                        {uhr(s)}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          )}
          {form.emailVerfuegbar && form.emailDomains.length > 0 ? (
            <div className="space-y-1.5">
              <label className="flex flex-col gap-1 text-xs text-content-muted">
                {t('heute.zustellung.email', { domains: form.emailDomains.join(', ') })}
                <input
                  type="email"
                  value={form.email ?? ''}
                  onChange={(e) => setze({ email: e.target.value || null })}
                  className={`${FELD} w-72 max-w-full`}
                  data-testid="heute-email"
                />
              </label>
              <label className="flex items-center gap-2 text-sm text-content">
                <input
                  type="checkbox"
                  checked={form.perEmail}
                  disabled={!form.email}
                  onChange={(e) => setze({ perEmail: e.target.checked })}
                  data-testid="heute-per-email"
                />
                {t('heute.zustellung.perEmail')}
              </label>
            </div>
          ) : (
            <p className="text-xs text-content-muted" data-testid="heute-email-aus">
              {t('heute.zustellung.emailAus')}
            </p>
          )}
        </div>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void speichern()}
          disabled={laeuft}
          className="rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised"
          data-testid="heute-zustellung-speichern"
        >
          {t('heute.zustellung.speichern')}
        </button>
        {gespeichert && (
          <span className="text-xs text-content-muted" data-testid="heute-zustellung-gespeichert">
            {t('heute.zustellung.gespeichert')}
          </span>
        )}
      </div>
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </section>
  );
}
