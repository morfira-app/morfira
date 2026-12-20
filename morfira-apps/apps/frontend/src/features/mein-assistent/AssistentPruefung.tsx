import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import { saveBlob } from '../../lib/save-blob.js';

interface Fall {
  id: string;
  titel: string;
  bestanden: boolean;
  grund: string | null;
  werkzeug: string | null;
  werte: string | null;
  ms: number;
}
interface Lauf {
  id: number;
  modell: string;
  gestartetAm: string;
  fertigAm: string | null;
  bestanden: number | null;
  gesamt: number | null;
  ampel: 'gruen' | 'gelb' | 'rot' | null;
  faelle: Fall[];
}

const KEY = ['mein-assistent', 'pruefstand'] as const;
const KNOPF = 'rounded border border-edge px-3 py-1.5 text-sm text-content disabled:opacity-50';
const AMPEL: Record<string, string> = {
  gruen: 'bg-green-600',
  gelb: 'bg-amber-500',
  rot: 'bg-red-600',
};

/**
 * **For admins: test bench per model and report for the works council** (ADR 0579, 0583). The
 * test bench sends fixed cases with the assistant's tools to a model and checks only the first
 * step — nothing is executed. The report is generated from the running setup.
 */
export default function AssistentPruefung() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const [modell, setModell] = useState('');
  const [offen, setOffen] = useState<number | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: async () =>
      (
        await api.get<{ data: { modell: string | null; laeufe: Lauf[] } }>(
          '/api/assistent/pruefstand'
        )
      ).data,
    refetchInterval: (q) => (q.state.data?.laeufe.some((l) => l.fertigAm === null) ? 3000 : false),
  });
  const starten = useMutation({
    mutationFn: () =>
      api.post('/api/assistent/pruefstand', modell.trim() ? { modell: modell.trim() } : {}),
    onSuccess: () => {
      setFehler(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => setFehler(apiErrorLine(e, t)),
  });
  const bericht = async () => {
    setFehler(null);
    try {
      const { blob, filename } = await api.getDownload('/api/assistent/bericht-mitbestimmung');
      saveBlob(blob, filename ?? 'assistent-bericht-mitbestimmung.md');
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };
  const zeit = (iso: string) =>
    new Date(iso).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <section
      className="space-y-2 border-t border-edge pt-3"
      data-testid="mein-assistent-pruefstand"
    >
      <h3 className="text-xs font-semibold text-content">{t('meinAssistent.pruefstand.titel')}</h3>
      <p className="text-xs text-content-muted">{t('meinAssistent.pruefstand.text')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={modell}
          onChange={(e) => setModell(e.target.value)}
          placeholder={data?.modell ?? t('meinAssistent.pruefstand.modellPlatzhalter')}
          aria-label={t('meinAssistent.pruefstand.modell')}
          className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
        />
        <button
          type="button"
          className={KNOPF}
          disabled={starten.isPending}
          onClick={() => starten.mutate()}
          data-testid="mein-assistent-pruefstand-starten"
        >
          {t('meinAssistent.pruefstand.starten')}
        </button>
      </div>
      <ul className="space-y-1">
        {(data?.laeufe ?? []).map((l) => (
          <li key={l.id} className="text-xs text-content">
            <button
              type="button"
              className="flex w-full items-center gap-2 text-left"
              onClick={() => setOffen(offen === l.id ? null : l.id)}
              aria-expanded={offen === l.id}
              data-testid={`mein-assistent-pruefung-${l.id}`}
            >
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${l.ampel ? AMPEL[l.ampel] : 'animate-pulse bg-content-muted'}`}
                aria-hidden
              />
              <span className="font-medium">{l.modell}</span>
              <span className="text-content-muted">
                {l.fertigAm
                  ? t('meinAssistent.pruefstand.ergebnis', {
                      bestanden: l.bestanden ?? 0,
                      gesamt: l.gesamt ?? 0,
                      zeit: zeit(l.gestartetAm),
                    })
                  : t('meinAssistent.pruefstand.laeuft', {
                      n: l.faelle.length,
                      gesamt: l.gesamt ?? 0,
                    })}
              </span>
            </button>
            {offen === l.id && (
              <ul className="ml-5 mt-1 space-y-0.5">
                {l.faelle.map((f) => (
                  <li
                    key={f.id}
                    className={
                      f.bestanden ? 'text-content-muted' : 'text-red-700 dark:text-red-300'
                    }
                  >
                    {f.bestanden ? '✓' : '✗'} {f.titel}
                    {f.grund ? ` — ${f.grund}` : ''}
                    {f.werte ? (
                      <span className="block truncate text-content-muted">{f.werte}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <h3 className="pt-2 text-xs font-semibold text-content">
        {t('meinAssistent.bericht.titel')}
      </h3>
      <p className="text-xs text-content-muted">{t('meinAssistent.bericht.text')}</p>
      <button
        type="button"
        className={KNOPF}
        onClick={() => void bericht()}
        data-testid="mein-assistent-bericht"
      >
        {t('meinAssistent.bericht.herunterladen')}
      </button>
      {fehler && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </section>
  );
}
