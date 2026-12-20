import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';

export interface Erinnerung {
  id: number;
  text: string;
  faelligAm: string;
  ganztags: boolean;
  bezug: { app: string; tabelle?: string; schluessel?: string } | null;
  quelle: 'person' | 'assistent';
  vorschlag: boolean;
  auftrag: string | null;
  gemeldetAm: string | null;
  erledigtAm: string | null;
  /** Conditional resubmission (ADR 0581). */
  nurWenn?: {
    app: string;
    tabelle: string;
    schluessel: string;
    feld: string;
    vergleich: 'gleich' | 'ungleich';
    wert: string;
  } | null;
  entfallen?: string | null;
  /** The zone the time is meant in (missing on older servers: then the browser's). */
  zeitzone?: string;
}

/** Under the page's key: whoever reloads "Heute" (Today) reloads the reminders too. */
const HEUTE_KEY = ['heute'] as const;
export const ERINNERUNGEN_KEY = [...HEUTE_KEY, 'erinnerungen'] as const;

const KNOPF =
  'rounded border border-edge px-2.5 py-1 text-xs font-medium text-content hover:bg-surface-raised';
const FELD =
  'rounded border border-edge bg-surface px-2 py-1 text-sm text-content focus:outline-none focus:ring-1 focus:ring-accent';

/**
 * **Reminders** on "Heute" (Today) (ADR 0571): the upcoming ones and the assistant's suggestions,
 * plus a field for a new one. What is due stands at the top under "Fällig" (Due) — here stands
 * what is still to come.
 */
export default function Erinnerungen() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ERINNERUNGEN_KEY,
    queryFn: () => api.get<{ data: Erinnerung[] }>('/api/heute/erinnerungen'),
    select: (r) => r.data,
  });
  const { data: entfallen } = useQuery({
    queryKey: [...ERINNERUNGEN_KEY, 'entfallen'],
    queryFn: () => api.get<{ data: Erinnerung[] }>('/api/heute/erinnerungen/entfallen'),
    select: (r) => (Array.isArray(r?.data) ? r.data : []),
  });
  const [text, setText] = useState('');
  const [tag, setTag] = useState('');
  const [uhrzeit, setUhrzeit] = useState('');
  const neu = () => void qc.invalidateQueries({ queryKey: HEUTE_KEY });
  const anlegen = useMutation({
    mutationFn: () =>
      api.post('/api/heute/erinnerungen', {
        text,
        faellig: uhrzeit ? `${tag}T${uhrzeit}` : tag,
      }),
    onSuccess: () => {
      setText('');
      setTag('');
      setUhrzeit('');
      neu();
    },
  });
  const tun = useMutation({
    mutationFn: ({ id, was }: { id: number; was: 'uebernehmen' | 'loeschen' }) =>
      was === 'loeschen'
        ? api.delete(`/api/heute/erinnerungen/${id}`)
        : api.post(`/api/heute/erinnerungen/${id}/uebernehmen`, {}),
    onSuccess: neu,
  });

  const wann = (e: Erinnerung) => {
    const d = new Date(e.faelligAm);
    // In the zone in which the person meant the time — not in the browser's.
    const zone = e.zeitzone ? { timeZone: e.zeitzone } : {};
    return e.ganztags
      ? t('heute.erinnerungen.ganztags', {
          datum: d.toLocaleDateString(locale, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            ...zone,
          }),
        })
      : d.toLocaleString(locale, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          ...zone,
        });
  };
  const jetzt = Date.now();
  const vorgeschlagen = (data ?? []).filter((e) => e.vorschlag);
  // What is already due stands at the top under "Fällig" (Due).
  const kommend = (data ?? []).filter(
    (e) => !e.vorschlag && new Date(e.faelligAm).getTime() > jetzt
  );

  const absenden = (ev: FormEvent) => {
    ev.preventDefault();
    if (text.trim() && tag) anlegen.mutate();
  };

  return (
    <>
      {vorgeschlagen.length > 0 && (
        <section className="space-y-3" data-testid="heute-vorgeschlagen">
          <div>
            <h2 className="text-base font-semibold text-content">
              {t('heute.erinnerungen.vorgeschlagenTitel')}
            </h2>
            <p className="text-sm text-content-muted">
              {t('heute.erinnerungen.vorgeschlagenHinweis')}
            </p>
          </div>
          <ul className="space-y-2">
            {vorgeschlagen.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded border border-dashed border-edge bg-surface p-3"
                data-testid={`heute-vorschlag-${e.id}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-content">{e.text}</p>
                  <p className="mt-0.5 text-xs text-content-muted">
                    {[t('heute.art.erinnerung'), wann(e)].join(' · ')}
                  </p>
                  {e.auftrag && (
                    <p className="mt-0.5 text-xs text-content-muted">
                      {t('heute.erinnerungen.auftrag', { auftrag: e.auftrag })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className={KNOPF}
                  disabled={tun.isPending}
                  onClick={() => tun.mutate({ id: e.id, was: 'uebernehmen' })}
                  data-testid={`heute-vorschlag-uebernehmen-${e.id}`}
                >
                  {t('heute.erinnerungen.uebernehmen')}
                </button>
                <button
                  type="button"
                  className={KNOPF}
                  disabled={tun.isPending}
                  onClick={() => tun.mutate({ id: e.id, was: 'loeschen' })}
                  data-testid={`heute-vorschlag-verwerfen-${e.id}`}
                >
                  {t('heute.erinnerungen.verwerfen')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-3" data-testid="heute-erinnerungen">
        <div>
          <h2 className="text-base font-semibold text-content">{t('heute.erinnerungen.titel')}</h2>
          <p className="text-sm text-content-muted">{t('heute.erinnerungen.intro')}</p>
        </div>
        {kommend.length === 0 ? (
          <p className="text-sm text-content-muted">{t('heute.erinnerungen.keine')}</p>
        ) : (
          <ul className="space-y-2">
            {kommend.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded border border-edge bg-surface p-3"
                data-testid={`heute-erinnerung-${e.id}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-content">{e.text}</p>
                  <p className="mt-0.5 text-xs text-content-muted">
                    {[
                      wann(e),
                      e.quelle === 'assistent' && t('heute.erinnerungen.vomAssistenten'),
                      e.nurWenn &&
                        t(
                          e.nurWenn.vergleich === 'gleich'
                            ? 'heute.erinnerungen.nurWennGleich'
                            : 'heute.erinnerungen.nurWennUngleich',
                          {
                            feld: e.nurWenn.feld,
                            wert: e.nurWenn.wert,
                            schluessel: e.nurWenn.schluessel,
                          }
                        ),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  className={KNOPF}
                  disabled={tun.isPending}
                  onClick={() => tun.mutate({ id: e.id, was: 'loeschen' })}
                  data-testid={`heute-erinnerung-loeschen-${e.id}`}
                >
                  {t('heute.erinnerungen.loeschen')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {(entfallen?.length ?? 0) > 0 && (
          <div className="space-y-1" data-testid="heute-erinnerungen-entfallen">
            <p className="text-xs font-medium text-content-muted">
              {t('heute.erinnerungen.entfallenTitel')}
            </p>
            <ul className="space-y-1 text-xs text-content-muted">
              {entfallen!.map((e) => (
                <li key={e.id}>
                  {t('heute.erinnerungen.entfallenZeile', {
                    text: e.text,
                    grund: e.entfallen ?? '',
                  })}
                </li>
              ))}
            </ul>
          </div>
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={absenden}>
          <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-content-muted">
            {t('heute.erinnerungen.text')}
            <input
              className={FELD}
              value={text}
              maxLength={500}
              onChange={(ev) => setText(ev.target.value)}
              data-testid="heute-erinnerung-text"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-content-muted">
            {t('heute.erinnerungen.tag')}
            <input
              type="date"
              className={FELD}
              value={tag}
              onChange={(ev) => setTag(ev.target.value)}
              data-testid="heute-erinnerung-tag"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-content-muted">
            {t('heute.erinnerungen.uhrzeit')}
            <input
              type="time"
              className={FELD}
              value={uhrzeit}
              onChange={(ev) => setUhrzeit(ev.target.value)}
              data-testid="heute-erinnerung-uhrzeit"
            />
          </label>
          <button
            type="submit"
            className={KNOPF}
            disabled={anlegen.isPending || !text.trim() || !tag}
            data-testid="heute-erinnerung-anlegen"
          >
            {t('heute.erinnerungen.anlegen')}
          </button>
        </form>
        {(anlegen.error || tun.error) && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {(anlegen.error ?? tun.error)!.message}
          </p>
        )}
      </section>
    </>
  );
}
