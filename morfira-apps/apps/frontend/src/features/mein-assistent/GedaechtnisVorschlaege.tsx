import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { GEDAECHTNIS_KEY, gedaechtnisApi, type GedaechtnisEintrag } from './gedaechtnis-api.js';

const KNOPF =
  'rounded border border-edge px-2 py-0.5 text-xs font-medium text-content hover:bg-surface-raised disabled:opacity-50';

/**
 * **What the assistant would like to remember** (ADR 0552; Core ADR-098; decisions E6, E16). A
 * proposal applies only once the person accepts it — until then it appears in no prompt. Beside
 * it stand their own words from which it arose: they decide on what they said, not on what a
 * model made of it. Discarding deletes it.
 *
 * Appears in the account dialog and in the bar right after the answer — only if something is waiting.
 *
 * A **condensation proposal** (ADR 0555; Core ADR-100) summarizes several entries. Instead of the
 * person's words, the entries it replaces stand beside it — in their current wording. Accepting
 * deletes them in the same step.
 */
export default function GedaechtnisVorschlaege({
  vorschlaege,
  eintraege = [],
}: {
  vorschlaege: readonly GedaechtnisEintrag[];
  /** The whole own memory — from it the wording of the entries that a condensation replaces. */
  eintraege?: readonly GedaechtnisEintrag[];
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  if (vorschlaege.length === 0) return null;

  const tun = async (was: () => Promise<unknown>) => {
    setFehler(null);
    setLaeuft(true);
    try {
      await was();
      await qc.invalidateQueries({ queryKey: GEDAECHTNIS_KEY });
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <section
      className="space-y-2 rounded border border-edge bg-surface-raised p-2"
      data-testid="gedaechtnis-vorschlaege"
    >
      <div>
        <h3 className="text-xs font-semibold text-content">
          {t('gedaechtnis.vorschlaege.titel', { count: vorschlaege.length })}
        </h3>
        <p className="text-xs text-content-muted">{t('gedaechtnis.vorschlaege.intro')}</p>
      </div>
      <ul className="space-y-2">
        {vorschlaege.map((v) => (
          <li key={v.id} data-testid={`gedaechtnis-vorschlag-${v.id}`}>
            <p className="text-sm text-content">{v.content}</p>
            {v.beleg && (
              <p className="text-xs italic text-content-muted">
                {t('gedaechtnis.beleg', { text: v.beleg })}
              </p>
            )}
            {(v.ersetzt?.length ?? 0) > 0 && (
              <div className="mt-1" data-testid={`gedaechtnis-ersetzt-${v.id}`}>
                <p className="text-xs text-content-muted">
                  {t('gedaechtnis.vorschlaege.ersetzt', { count: v.ersetzt!.length })}
                </p>
                <ul className="ml-4 list-disc text-xs text-content-muted">
                  {v.ersetzt!.map((id) => {
                    const alt = eintraege.find((e) => e.id === id);
                    return (
                      <li key={id} className={alt ? 'line-through' : 'italic'}>
                        {alt ? alt.content : t('gedaechtnis.vorschlaege.ersetztWeg')}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <div className="mt-1 flex gap-2">
              <button
                type="button"
                disabled={laeuft}
                onClick={() => void tun(() => gedaechtnisApi.bestaetigen(v.id))}
                className={KNOPF}
                data-testid={`gedaechtnis-uebernehmen-${v.id}`}
              >
                {(v.ersetzt?.length ?? 0) > 0
                  ? t('gedaechtnis.vorschlaege.uebernehmenErsetzt', { count: v.ersetzt!.length })
                  : t('gedaechtnis.vorschlaege.uebernehmen')}
              </button>
              <button
                type="button"
                disabled={laeuft}
                onClick={() => void tun(() => gedaechtnisApi.loeschen(v.id))}
                className="text-xs text-content-muted hover:text-content hover:underline"
                data-testid={`gedaechtnis-verwerfen-${v.id}`}
              >
                {t('gedaechtnis.vorschlaege.verwerfen')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {fehler && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </section>
  );
}
