import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  LeitstandInstanzDetail,
  LeitstandInstanzMeta,
  LeitstandZustand,
} from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AdminPageShell from './AdminPageShell.js';
import StatusberichtAnsicht from './StatusberichtAnsicht.js';
import { useFormatLocale } from '../../lib/format-locale.js';

const ZUSTAND_TONES: Record<LeitstandZustand, string> = {
  OK: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  WARNING: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  CRITICAL: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  veraltet: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  UNKNOWN: 'bg-surface-muted text-content-subtle',
  wartet: 'bg-surface-muted text-content-subtle',
  widerrufen: 'bg-surface-muted text-content-faint',
};

const inputCls =
  'w-full rounded border border-edge-strong bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';
const knopf =
  'rounded border border-edge px-2 py-0.5 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-50';

function Detail({ id }: { id: number }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['leitstand', id],
    queryFn: () => api.get<{ data: LeitstandInstanzDetail }>(`/api/admin/leitstand/${id}`),
    select: (r) => r.data,
  });
  if (!data) return <p className="text-xs text-content-faint">{t('common.loading')}</p>;
  return data.bericht ? (
    <StatusberichtAnsicht bericht={data.bericht} />
  ) : (
    <p className="text-xs text-content-faint">{t('leitstand.keinBericht')}</p>
  );
}

/**
 * Leitstand (control center; ADR 0517) — the instances that report
 * here, by urgency: critical and silent first. An entry is created here; address and secret go once
 * to the customer, who enters them on their side under “Push”. What the page shows comes from the
 * instances' reports — numbers, timestamps, keys.
 */
export default function AdminLeitstand() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [kontakt, setKontakt] = useState('');
  const [neu, setNeu] = useState<{ name: string; adresse: string; geheimnis: string } | null>(null);
  const [offen, setOffen] = useState<number | null>(null);

  const liste = useQuery({
    queryKey: ['leitstand'],
    queryFn: () => api.get<{ data: LeitstandInstanzMeta[] }>('/api/admin/leitstand'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });
  const anlegen = useMutation({
    mutationFn: () =>
      api.post<{ data: LeitstandInstanzMeta & { eingangsPfad: string; geheimnis: string } }>(
        '/api/admin/leitstand',
        { name: name.trim(), ...(kontakt.trim() ? { kontakt: kontakt.trim() } : {}) }
      ),
    onSuccess: (r) => {
      setNeu({
        name: r.data.name,
        adresse: `${window.location.origin}${r.data.eingangsPfad}`,
        geheimnis: r.data.geheimnis,
      });
      setName('');
      setKontakt('');
      void qc.invalidateQueries({ queryKey: ['leitstand'] });
    },
  });
  const widerrufen = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/leitstand/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['leitstand'] }),
  });
  const zeit = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale) : t('leitstand.nie');

  const eintraege = liste.data ?? [];
  const zaehl = (z: LeitstandZustand[]) => eintraege.filter((e) => z.includes(e.zustand)).length;

  return (
    <AdminPageShell scope="instance" intro={t('leitstand.intro')} width="wide">
      <div className="space-y-6">
        <p data-testid="leitstand-summe" className="text-sm text-content">
          {t('leitstand.summe', {
            kritisch: zaehl(['CRITICAL', 'veraltet']),
            warnung: zaehl(['WARNING', 'UNKNOWN']),
            ok: zaehl(['OK']),
            wartet: zaehl(['wartet']),
          })}
        </p>

        {neu && (
          <div
            data-testid="leitstand-neu"
            className="space-y-2 rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
          >
            <p className="font-semibold">{t('leitstand.neuEinmal', { name: neu.name })}</p>
            <p>{t('leitstand.adresse')}</p>
            <code className="block break-all rounded bg-surface p-2 font-mono text-content">
              {neu.adresse}
            </code>
            <p>{t('leitstand.geheimnis')}</p>
            <code className="block break-all rounded bg-surface p-2 font-mono text-content">
              {neu.geheimnis}
            </code>
            <p>{t('leitstand.anleitung')}</p>
            <div className="flex gap-2">
              <button
                className={knopf}
                onClick={() => void copyToClipboard(`${neu.adresse}\n${neu.geheimnis}`)}
              >
                {t('leitstand.kopieren')}
              </button>
              <button className={knopf} onClick={() => setNeu(null)}>
                {t('leitstand.ausblenden')}
              </button>
            </div>
          </div>
        )}

        <form
          className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) anlegen.mutate();
          }}
        >
          <label className="text-xs text-content-subtle">
            {t('leitstand.name')}
            <input
              data-testid="leitstand-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              className={inputCls}
            />
          </label>
          <label className="text-xs text-content-subtle">
            {t('leitstand.kontakt')}
            <input
              value={kontakt}
              onChange={(e) => setKontakt(e.target.value)}
              maxLength={200}
              className={inputCls}
            />
          </label>
          <button
            type="submit"
            data-testid="leitstand-anlegen"
            disabled={!name.trim() || anlegen.isPending}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {t('leitstand.anlegen')}
          </button>
        </form>

        {eintraege.length === 0 ? (
          <p className="text-sm text-content-faint">{t('leitstand.leer')}</p>
        ) : (
          <ul className="space-y-2" data-testid="leitstand-liste">
            {eintraege.map((e) => (
              <li
                key={e.id}
                data-zustand={e.zustand}
                className="rounded-lg border border-edge p-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium text-content">
                      <span
                        className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${ZUSTAND_TONES[e.zustand]}`}
                      >
                        {t(`leitstand.zustand.${e.zustand}`)}
                      </span>
                      {e.name}
                    </p>
                    {e.kontakt && <p className="text-content-subtle">{e.kontakt}</p>}
                    <p className="text-content-faint">
                      {t('leitstand.zuletzt', { am: zeit(e.zuletztAm), anzahl: e.meldungen })}
                      {e.version ? ` · ${t('leitstand.version', { version: e.version })}` : ''}
                    </p>
                    {e.offen.length > 0 && (
                      <p className="font-mono text-content-subtle">
                        {t('leitstand.offen')}: {e.offen.join(', ')}
                      </p>
                    )}
                    {e.alarme.length > 0 && (
                      <p className="font-mono text-red-700 dark:text-red-300">
                        {t('leitstand.alarme')}: {e.alarme.join(', ')}
                      </p>
                    )}
                    {e.abgelehntGrund && (
                      <p className="text-amber-700 dark:text-amber-300">
                        {t('leitstand.abgelehnt', {
                          am: zeit(e.abgelehntAm),
                          grund: t(`leitstand.grund.${e.abgelehntGrund}`, {
                            defaultValue: e.abgelehntGrund,
                          }),
                        })}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {e.zuletztAm && (
                      <button
                        className={knopf}
                        onClick={() => setOffen(offen === e.id ? null : e.id)}
                      >
                        {offen === e.id ? t('leitstand.zuklappen') : t('leitstand.bericht')}
                      </button>
                    )}
                    {e.zustand !== 'widerrufen' && (
                      <button
                        className={`${knopf} text-red-600 dark:text-red-400`}
                        onClick={() =>
                          void confirm({
                            text: t('leitstand.widerrufenFrage', { name: e.name }),
                            confirmLabel: t('leitstand.widerrufen'),
                          }).then((ja) => ja && widerrufen.mutate(e.id))
                        }
                      >
                        {t('leitstand.widerrufen')}
                      </button>
                    )}
                  </div>
                </div>
                {offen === e.id && (
                  <div className="mt-3 border-t border-edge pt-3">
                    <Detail id={e.id} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </AdminPageShell>
  );
}
