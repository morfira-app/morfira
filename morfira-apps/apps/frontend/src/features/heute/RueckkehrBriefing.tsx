import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import type { HeuteStand } from './HeutePage.js';
import { useFormatLocale } from '../../lib/format-locale.js';

export interface Rueckkehr {
  seit: string;
  tage: number;
  meldungen: number;
  erinnerungen: number;
  routinen: number;
  entfallen: number;
}

/**
 * **Return briefing** (ADR 0582): after at least three days without a visit, once at the top of
 * "Heute" (Today) — what happened in between, counted without a model. It stays until the person closes it.
 */
export default function RueckkehrBriefing({ r, heute }: { r: Rueckkehr; heute: HeuteStand }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const gelesen = useMutation({
    mutationFn: () => api.post('/api/heute/rueckkehr/gelesen', {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['heute'] }),
  });
  const aenderungen = heute.neu.aenderungen.reduce(
    (s, a) => s + a.neu + a.geaendert + a.geloescht,
    0
  );
  const zeilen = [
    aenderungen > 0 &&
      t('heute.rueckkehr.aenderungen', { n: aenderungen, tabellen: heute.neu.aenderungen.length }),
    (heute.faellig.length > 0 || heute.wartet.length > 0) &&
      t('heute.rueckkehr.faellig', { faellig: heute.faellig.length, wartet: heute.wartet.length }),
    r.meldungen > 0 &&
      t('heute.rueckkehr.meldungen', {
        n: r.meldungen,
        erinnerungen: r.erinnerungen,
        routinen: r.routinen,
      }),
    r.entfallen > 0 && t('heute.rueckkehr.entfallen', { n: r.entfallen }),
  ].filter((z): z is string => typeof z === 'string');
  const datum = new Date(r.seit).toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return (
    <section
      className="space-y-2 rounded border border-accent bg-surface p-4"
      data-testid="heute-rueckkehr"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-content">{t('heute.rueckkehr.titel')}</h2>
          <p className="text-sm text-content-muted">
            {t('heute.rueckkehr.seit', { datum, tage: r.tage })}
          </p>
        </div>
        <button
          type="button"
          className="rounded border border-edge px-2.5 py-1 text-xs text-content hover:bg-surface-muted"
          disabled={gelesen.isPending}
          onClick={() => gelesen.mutate()}
          data-testid="heute-rueckkehr-gelesen"
        >
          {t('heute.rueckkehr.gelesen')}
        </button>
      </div>
      {zeilen.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-content">
          {zeilen.map((z) => (
            <li key={z}>{z}</li>
          ))}
        </ul>
      )}
      <p className="text-xs text-content-muted">{t('heute.rueckkehr.hinweis')}</p>
    </section>
  );
}
