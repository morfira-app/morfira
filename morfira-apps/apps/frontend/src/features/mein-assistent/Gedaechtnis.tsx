import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';

import { useAuthStore } from '../../stores/auth-store.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import GedaechtnisVorschlaege from './GedaechtnisVorschlaege.js';
import {
  GEDAECHTNIS_KEY,
  PFAD,
  gedaechtnisApi,
  type GedaechtnisEintrag,
  type GedaechtnisStand,
} from './gedaechtnis-api.js';

export { useGedaechtnis } from './gedaechtnis-api.js';
export type { AgentenEintrag, GedaechtnisEintrag, GedaechtnisStand } from './gedaechtnis-api.js';

const FELD = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
const KNOPF =
  'rounded border border-edge px-2 py-0.5 text-xs font-medium text-content hover:bg-surface-raised disabled:opacity-50';
const LEISE = 'text-xs text-content-muted hover:text-content hover:underline';

/** The file comes with the session's token — a link alone would not carry it. */
async function herunterladen(): Promise<void> {
  const token = useAuthStore.getState().token;
  const res = await fetch(`${PFAD}/download`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mein-gedaechtnis.json';
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * **My memory** (ADR 0551) — in "Mein Konto" (My account). What the assistant has remembered
 * about me belongs to me:
 * read, change, delete individually, delete per conversation, delete all, download. Every entry
 * says where it comes from. Below that, what specialist agents have remembered about me — to read and delete.
 */
export default function Gedaechtnis({ stand }: { stand: GedaechtnisStand }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [neu, setNeu] = useState('');
  const [bearbeitet, setBearbeitet] = useState<{ id: string; text: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const tun = async (was: () => Promise<unknown>, danach?: () => void) => {
    setFehler(null);
    setLaeuft(true);
    try {
      await was();
      await qc.invalidateQueries({ queryKey: GEDAECHTNIS_KEY });
      danach?.();
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };
  const sicher = async (titel: string, text: string, was: () => Promise<unknown>) => {
    if (await confirm({ title: titel, text, tone: 'danger' })) await tun(was);
  };
  const tag = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' }) : '';
  const herkunft = (e: GedaechtnisEintrag) => {
    if (e.herkunft === 'person') return t('gedaechtnis.herkunft.person');
    if (e.herkunft === 'migrated') {
      return t('gedaechtnis.herkunft.migrated', { agent: e.quelle ?? '?' });
    }
    return e.faden
      ? t('gedaechtnis.herkunft.faden', { titel: e.faden.titel })
      : t('gedaechtnis.herkunft.gespraech');
  };

  // What applies, and what the assistant only proposes (Core ADR-098).
  const vorschlaege = stand.eigene.filter((e) => e.status === 'proposed');
  const eigene = stand.eigene.filter((e) => e.status !== 'proposed');

  return (
    <div className="space-y-6" data-testid="gedaechtnis">
      <GedaechtnisVorschlaege vorschlaege={vorschlaege} eintraege={stand.eigene} />
      <section className="space-y-2">
        <div>
          <h3 className="text-sm font-semibold text-content">{t('gedaechtnis.titel')}</h3>
          <p className="text-xs text-content-muted">{t('gedaechtnis.intro')}</p>
          {typeof stand.grenze === 'number' && (
            <p className="text-xs text-content-muted" data-testid="gedaechtnis-fuellstand">
              {t('gedaechtnis.fuellstand', { anzahl: stand.eigene.length, grenze: stand.grenze })}
            </p>
          )}
        </div>
        {eigene.length === 0 && (
          <p className="text-sm text-content-muted" data-testid="gedaechtnis-leer">
            {t('gedaechtnis.leer')}
          </p>
        )}
        <ul className="space-y-2">
          {eigene.map((e) => (
            <li
              key={e.id}
              className="rounded border border-edge bg-surface p-2"
              data-testid={`gedaechtnis-eintrag-${e.id}`}
            >
              {bearbeitet?.id === e.id ? (
                <div className="space-y-1.5">
                  <textarea
                    value={bearbeitet.text}
                    onChange={(ev) => setBearbeitet({ id: e.id, text: ev.target.value })}
                    rows={2}
                    maxLength={1000}
                    className={FELD}
                    data-testid="gedaechtnis-aendern-feld"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={laeuft || !bearbeitet.text.trim()}
                      onClick={() =>
                        void tun(
                          () => gedaechtnisApi.aendern(e.id, bearbeitet.text.trim()),
                          () => setBearbeitet(null)
                        )
                      }
                      className={KNOPF}
                      data-testid="gedaechtnis-aendern-speichern"
                    >
                      {t('gedaechtnis.speichern')}
                    </button>
                    <button type="button" onClick={() => setBearbeitet(null)} className={LEISE}>
                      {t('gedaechtnis.abbrechen')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-sm text-content">{e.content}</p>
                  <p className="mt-0.5 text-xs text-content-muted">
                    {[herkunft(e), tag(e.erstelltAm)].filter(Boolean).join(' · ')}
                  </p>
                  {e.beleg && (
                    <p className="mt-0.5 text-xs italic text-content-muted">
                      {t('gedaechtnis.beleg', { text: e.beleg })}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => setBearbeitet({ id: e.id, text: e.content })}
                      className={LEISE}
                      data-testid={`gedaechtnis-aendern-${e.id}`}
                    >
                      {t('gedaechtnis.aendern')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void tun(() => gedaechtnisApi.loeschen(e.id))}
                      className={LEISE}
                      data-testid={`gedaechtnis-loeschen-${e.id}`}
                    >
                      {t('gedaechtnis.loeschen')}
                    </button>
                    {e.faden && (
                      <button
                        type="button"
                        onClick={() =>
                          void sicher(
                            t('gedaechtnis.fadenTitel'),
                            t('gedaechtnis.fadenText', { titel: e.faden!.titel }),
                            () => gedaechtnisApi.vergessen('faden', e.faden!.id)
                          )
                        }
                        className={LEISE}
                        data-testid={`gedaechtnis-faden-${e.id}`}
                      >
                        {t('gedaechtnis.fadenLoeschen')}
                      </button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <input
            value={neu}
            onChange={(e) => setNeu(e.target.value)}
            placeholder={t('gedaechtnis.neuPlatzhalter')}
            maxLength={1000}
            className={FELD}
            data-testid="gedaechtnis-neu-feld"
          />
          <button
            type="button"
            disabled={laeuft || !neu.trim()}
            onClick={() =>
              void tun(
                () => gedaechtnisApi.ergaenzen(neu.trim()),
                () => setNeu('')
              )
            }
            className={KNOPF}
            data-testid="gedaechtnis-neu-speichern"
          >
            {t('gedaechtnis.merken')}
          </button>
        </div>
        <div className="flex flex-wrap gap-4 pt-1">
          <button
            type="button"
            onClick={() => void tun(herunterladen)}
            className={LEISE}
            data-testid="gedaechtnis-herunterladen"
          >
            {t('gedaechtnis.herunterladen')}
          </button>
          {stand.eigene.length > 0 && (
            <button
              type="button"
              onClick={() =>
                void sicher(t('gedaechtnis.allesTitel'), t('gedaechtnis.allesText'), () =>
                  gedaechtnisApi.vergessen('eigene')
                )
              }
              className={LEISE}
              data-testid="gedaechtnis-alles-loeschen"
            >
              {t('gedaechtnis.allesLoeschen')}
            </button>
          )}
        </div>
      </section>

      {stand.agenten.length > 0 && (
        <section className="space-y-2" data-testid="gedaechtnis-agenten">
          <div>
            <h3 className="text-sm font-semibold text-content">{t('gedaechtnis.agenten.titel')}</h3>
            <p className="text-xs text-content-muted">{t('gedaechtnis.agenten.intro')}</p>
          </div>
          <ul className="space-y-2">
            {stand.agenten.map((a) => (
              <li
                key={a.id}
                className="rounded border border-edge bg-surface p-2"
                data-testid={`gedaechtnis-agent-${a.id}`}
              >
                <p className="text-sm text-content">{a.content}</p>
                <p className="mt-0.5 text-xs text-content-muted">
                  {[
                    a.agentEntfernt
                      ? t('gedaechtnis.agenten.entfernt', { agent: a.agent })
                      : t('gedaechtnis.agenten.von', { agent: a.agent }),
                    tag(a.erstelltAm),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <button
                  type="button"
                  onClick={() => void tun(() => gedaechtnisApi.loescheAgentenEintrag(a.id))}
                  className={`${LEISE} mt-1`}
                  data-testid={`gedaechtnis-agent-loeschen-${a.id}`}
                >
                  {t('gedaechtnis.loeschen')}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() =>
              void sicher(
                t('gedaechtnis.agenten.allesTitel'),
                t('gedaechtnis.agenten.allesText'),
                () => gedaechtnisApi.vergessen('agenten')
              )
            }
            className={LEISE}
            data-testid="gedaechtnis-agenten-alles"
          >
            {t('gedaechtnis.agenten.allesLoeschen')}
          </button>
        </section>
      )}

      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </div>
  );
}
