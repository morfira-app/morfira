import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import AiMarkdown from '../shared/AiMarkdown.js';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';

type Takt = 'taeglich' | 'werktags' | 'woechentlich' | 'monatlich';

export interface Routine {
  id: number;
  titel: string;
  wortlaut: string;
  auftrag: string | null;
  takt: Takt;
  wochentag: number | null;
  monatstag: number | null;
  stunde: number;
  stand: 'vorgeschlagen' | 'aus' | 'an' | 'pausiert';
  quelle: 'person' | 'assistent';
  spur: unknown[] | null;
  vorschau: string | null;
  vorschauAm: string | null;
  letzterLaufAm: string | null;
  letzteMeldung: string | null;
  letzteMeldungAm: string | null;
  fehler: string | null;
}

/** Under the page's key: whoever reloads "Heute" (Today) reloads the routines too. */
export const ROUTINEN_KEY = ['heute', 'routinen'] as const;

const KNOPF =
  'rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised disabled:opacity-50';
const FELD =
  'rounded border border-edge bg-surface px-2 py-1 text-sm text-content focus:outline-none focus:ring-1 focus:ring-accent';
const STAND: Record<Routine['stand'], string> = {
  an: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200',
  aus: 'bg-surface-raised text-content-muted',
  pausiert: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  vorgeschlagen: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
};

/**
 * Text of a model (test run, message) as Markdown — models often answer with tables and lists
 * that are unreadable raw (acceptance 2026-12-02). `react-markdown` executes no HTML.
 */
function Meldungstext({ text }: { text: string }) {
  return (
    <div className="max-h-64 overflow-auto text-xs text-content">
      <AiMarkdown text={text} />
    </div>
  );
}

/** The preview of a suggestion — from the trace, without a model, only on click. */
function VorschauOhneModell({ id }: { id: number }) {
  const { t } = useTranslation();
  const [an, setAn] = useState(false);
  const { data, isFetching } = useQuery({
    queryKey: [...ROUTINEN_KEY, 'vorschau', id],
    queryFn: () => api.get<{ data: { text: string } }>(`/api/heute/routinen/${id}/vorschau`),
    select: (r) => r.data.text,
    enabled: an,
  });
  if (!an) {
    return (
      <button
        type="button"
        className={KNOPF}
        onClick={() => setAn(true)}
        data-testid={`routine-vorschau-${id}`}
      >
        {t('heute.routinen.vorschauZeigen')}
      </button>
    );
  }
  return (
    <p className="w-full text-xs text-content" data-testid={`routine-vorschau-text-${id}`}>
      {isFetching ? t('heute.laedt') : t('heute.routinen.haetteGemeldet', { text: data ?? '' })}
    </p>
  );
}

/**
 * **Routines** on "Heute" (Today) (ADR 0572): what the person wants to know regularly. A test
 * run of the assistant plans
 * once which data that is; after that Morfira checks at the set time without a model and reports
 * only if something has changed. Only the person can switch one on — also what the assistant suggests.
 */
export default function Routinen() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ROUTINEN_KEY,
    queryFn: () => api.get<{ data: { routinen: Routine[]; max: number } }>('/api/heute/routinen'),
    select: (r) => r.data,
  });
  const [wortlaut, setWortlaut] = useState('');
  const [takt, setTakt] = useState<Takt>('woechentlich');
  const [wochentag, setWochentag] = useState(1);
  const [monatstag, setMonatstag] = useState(1);
  const [stunde, setStunde] = useState(7);
  const neu = () => void qc.invalidateQueries({ queryKey: ROUTINEN_KEY });

  const probelauf = useMutation({
    mutationFn: (id: number) => api.post(`/api/heute/routinen/${id}/probelauf`, {}),
    onSettled: neu,
  });
  const anlegen = useMutation({
    mutationFn: () =>
      api.post<{ data: Routine }>('/api/heute/routinen', {
        wortlaut,
        takt,
        stunde,
        ...(takt === 'woechentlich' ? { wochentag } : {}),
        ...(takt === 'monatlich' ? { monatstag } : {}),
      }),
    onSuccess: (r) => {
      setWortlaut('');
      neu();
      // Have it planned right away — only then can it be switched on.
      probelauf.mutate(r.data.id);
    },
  });
  const tun = useMutation({
    mutationFn: ({ id, was }: { id: number; was: 'einschalten' | 'ausschalten' | 'loeschen' }) =>
      was === 'loeschen'
        ? api.delete(`/api/heute/routinen/${id}`)
        : api.post(`/api/heute/routinen/${id}/${was}`, {}),
    onSettled: neu,
  });
  const pausieren = useMutation({
    mutationFn: (p: boolean) => api.post('/api/heute/routinen/pausieren', { pausieren: p }),
    onSettled: neu,
  });

  if (!data) return null;
  const routinen = data.routinen;
  const wochentagName = (n: number) =>
    // 2024-01-01 was a Monday.
    new Date(Date.UTC(2024, 0, n, 12)).toLocaleDateString(locale, { weekday: 'long' });
  const wann = (r: Routine) =>
    t(`heute.routinen.takt.${r.takt}`, {
      wochentag: r.wochentag ? wochentagName(r.wochentag) : '',
      monatstag: r.monatstag ?? '',
      stunde: r.stunde,
    });
  const zeit = (iso: string) =>
    new Date(iso).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
  const anzahlAn = routinen.filter((r) => r.stand === 'an').length;
  const anzahlPausiert = routinen.filter((r) => r.stand === 'pausiert').length;
  const fehler = anlegen.error ?? probelauf.error ?? tun.error ?? pausieren.error;

  const absenden = (ev: FormEvent) => {
    ev.preventDefault();
    if (wortlaut.trim()) anlegen.mutate();
  };

  return (
    <section className="space-y-3" data-testid="heute-routinen">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-content">{t('heute.routinen.titel')}</h2>
          <p className="text-sm text-content-muted">{t('heute.routinen.intro')}</p>
        </div>
        {(anzahlAn > 0 || anzahlPausiert > 0) && (
          <button
            type="button"
            className={KNOPF}
            disabled={pausieren.isPending}
            onClick={() => pausieren.mutate(anzahlAn > 0)}
            data-testid="routinen-pausieren"
          >
            {anzahlAn > 0 ? t('heute.routinen.allePausieren') : t('heute.routinen.fortsetzen')}
          </button>
        )}
      </div>
      {routinen.length === 0 ? (
        <p className="text-sm text-content-muted">{t('heute.routinen.keine')}</p>
      ) : (
        <ul className="space-y-2">
          {routinen.map((r) => (
            <li
              key={r.id}
              className={`flex flex-wrap items-center justify-between gap-3 rounded border bg-surface p-3 ${
                r.stand === 'vorgeschlagen' ? 'border-dashed border-edge' : 'border-edge'
              }`}
              data-testid={`routine-${r.id}`}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-content">
                  {r.titel}{' '}
                  <span
                    className={`ml-1 rounded px-1.5 py-0.5 text-xs font-medium ${STAND[r.stand]}`}
                    data-testid={`routine-stand-${r.id}`}
                  >
                    {t(`heute.routinen.stand.${r.stand}`)}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-content-muted">
                  {[wann(r), r.quelle === 'assistent' && t('heute.routinen.vomAssistenten')]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {r.wortlaut !== r.titel && (
                  <p className="mt-0.5 text-xs text-content">{r.wortlaut}</p>
                )}
                {r.auftrag && (
                  <p className="mt-0.5 text-xs text-content-muted">
                    {t('heute.erinnerungen.auftrag', { auftrag: r.auftrag })}
                  </p>
                )}
                {r.stand !== 'vorgeschlagen' && r.vorschau && !r.letzteMeldung && (
                  <div className="mt-1" data-testid={`routine-probelauf-${r.id}`}>
                    <p className="text-xs text-content-muted">
                      {t('heute.routinen.haetteGemeldetTitel')}
                    </p>
                    <Meldungstext text={r.vorschau} />
                  </div>
                )}
                {r.letzteMeldung && r.letzteMeldungAm && (
                  <div className="mt-1" data-testid={`routine-meldung-${r.id}`}>
                    <p className="text-xs text-content-muted">
                      {t('heute.routinen.letzteMeldungTitel', { zeit: zeit(r.letzteMeldungAm) })}
                    </p>
                    <Meldungstext text={r.letzteMeldung} />
                  </div>
                )}
                {r.fehler && (
                  <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {r.fehler}
                  </p>
                )}
              </div>
              {r.stand === 'vorgeschlagen' && <VorschauOhneModell id={r.id} />}
              {(r.stand === 'aus' || r.stand === 'vorgeschlagen') && r.quelle === 'person' && (
                <button
                  type="button"
                  className={KNOPF}
                  disabled={probelauf.isPending}
                  onClick={() => probelauf.mutate(r.id)}
                  data-testid={`routine-probelauf-knopf-${r.id}`}
                >
                  {probelauf.isPending && probelauf.variables === r.id
                    ? t('heute.routinen.plant')
                    : r.spur?.length
                      ? t('heute.routinen.probelaufNeu')
                      : t('heute.routinen.probelauf')}
                </button>
              )}
              {(r.stand === 'aus' || r.stand === 'vorgeschlagen') && (
                <button
                  type="button"
                  className={KNOPF}
                  disabled={tun.isPending || !r.spur?.length}
                  onClick={() => tun.mutate({ id: r.id, was: 'einschalten' })}
                  data-testid={`routine-einschalten-${r.id}`}
                >
                  {t('heute.routinen.einschalten')}
                </button>
              )}
              {(r.stand === 'an' || r.stand === 'pausiert') && (
                <button
                  type="button"
                  className={KNOPF}
                  disabled={tun.isPending}
                  onClick={() => tun.mutate({ id: r.id, was: 'ausschalten' })}
                  data-testid={`routine-ausschalten-${r.id}`}
                >
                  {t('heute.routinen.ausschalten')}
                </button>
              )}
              <button
                type="button"
                className={KNOPF}
                disabled={tun.isPending}
                onClick={() => tun.mutate({ id: r.id, was: 'loeschen' })}
                data-testid={`routine-loeschen-${r.id}`}
              >
                {r.stand === 'vorgeschlagen'
                  ? t('heute.erinnerungen.verwerfen')
                  : t('heute.erinnerungen.loeschen')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.max > 0 && routinen.length < data.max && (
        <form className="space-y-2" onSubmit={absenden}>
          <label className="flex flex-col gap-1 text-xs text-content-muted">
            {t('heute.routinen.wortlaut')}
            <textarea
              className={FELD}
              rows={2}
              maxLength={1000}
              value={wortlaut}
              placeholder={t('heute.routinen.beispiel')}
              onChange={(ev) => setWortlaut(ev.target.value)}
              data-testid="routine-wortlaut"
            />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-content-muted">
              {t('heute.routinen.wann')}
              <select
                className={FELD}
                value={takt}
                onChange={(ev) => setTakt(ev.target.value as Takt)}
                data-testid="routine-takt"
              >
                {(['taeglich', 'werktags', 'woechentlich', 'monatlich'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`heute.routinen.taktName.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            {takt === 'woechentlich' && (
              <select
                className={FELD}
                value={wochentag}
                onChange={(ev) => setWochentag(Number(ev.target.value))}
                data-testid="routine-wochentag"
              >
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    {wochentagName(n)}
                  </option>
                ))}
              </select>
            )}
            {takt === 'monatlich' && (
              <input
                type="number"
                min={1}
                max={28}
                className={`${FELD} w-20`}
                value={monatstag}
                onChange={(ev) => setMonatstag(Number(ev.target.value))}
                data-testid="routine-monatstag"
              />
            )}
            <select
              className={FELD}
              value={stunde}
              onChange={(ev) => setStunde(Number(ev.target.value))}
              data-testid="routine-stunde"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {`${String(h).padStart(2, '0')}:00`}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className={KNOPF}
              disabled={anlegen.isPending || !wortlaut.trim()}
              data-testid="routine-anlegen"
            >
              {t('heute.routinen.anlegen')}
            </button>
          </div>
          <p className="text-xs text-content-muted">
            {t('heute.routinen.formHinweis', { max: data.max })}
          </p>
        </form>
      )}
      {fehler && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {apiErrorLine(fehler, t)}
        </p>
      )}
    </section>
  );
}
