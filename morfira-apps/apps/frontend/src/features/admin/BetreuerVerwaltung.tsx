import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import {
  WARTUNG_HANDLUNGEN,
  type BetreuerMeta,
  type WartungHandlung,
  type WartungProtokollEintrag,
} from '@morfira/zod-schemas';

import { api, ApiClientError } from '../../lib/api-client.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import { useConfirm } from '../shared/ConfirmProvider.js';

const inputCls =
  'w-full rounded border border-edge-strong bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';

/** State of a caretaker as the customer should see it: active, expired or revoked. */
export function betreuerZustand(
  b: BetreuerMeta,
  jetzt = Date.now()
): 'aktiv' | 'abgelaufen' | 'widerrufen' {
  if (b.revokedAt) return 'widerrufen';
  if (b.expiresAt && Date.parse(b.expiresAt) <= jetzt) return 'abgelaufen';
  return 'aktiv';
}

/**
 * Push to a caretaker (ADR 0516): enter the address, test, switch off. The last outcome is shown
 * next to it as a key; the secret for verifying the signature appears exactly once.
 */
function PushEinrichtung({ b, zeit }: { b: BetreuerMeta; zeit: (iso: string | null) => string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [offen, setOffen] = useState(false);
  const [url, setUrl] = useState('');
  const [privat, setPrivat] = useState(false);
  const [vorgabe, setVorgabe] = useState('');
  const [geheimnis, setGeheimnis] = useState<string | null>(null);
  const [test, setTest] = useState<{ ok: boolean; grund: string | null } | null>(null);

  const speichern = useMutation({
    mutationFn: (body: { url: string | null; privat: boolean; geheimnis?: string }) =>
      api.put<{ data: { geheimnis?: string } }>(`/api/admin/betreuer/${b.id}/push`, body),
    onSuccess: (r) => {
      setGeheimnis(r.data.geheimnis ?? null);
      setOffen(false);
      setTest(null);
      void qc.invalidateQueries({ queryKey: ['betreuer'] });
    },
  });
  const testen = useMutation({
    mutationFn: () =>
      api.post<{ data: { ok: boolean; grund: string | null } }>(
        `/api/admin/betreuer/${b.id}/push/test`,
        {}
      ),
    onSuccess: (r) => {
      setTest(r.data);
      void qc.invalidateQueries({ queryKey: ['betreuer'] });
    },
  });

  const knopf =
    'rounded border border-edge px-2 py-0.5 text-content-muted hover:bg-surface-muted disabled:opacity-50';
  return (
    <div className="mt-1 space-y-1" data-testid="betreuer-push">
      {b.push ? (
        <p className="text-content-subtle">
          {t('betreuer.push.an', { url: b.push.url })}
          {b.push.privat ? ` · ${t('betreuer.push.privatKurz')}` : ''}
          {' · '}
          {b.push.zuletztAm === null
            ? t('betreuer.push.nochNie')
            : b.push.zuletztOk
              ? t('betreuer.push.ok', { am: zeit(b.push.zuletztAm) })
              : t('betreuer.push.fehler', {
                  am: zeit(b.push.zuletztAm),
                  grund: b.push.grund ?? '?',
                })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {b.push && (
          <button className={knopf} disabled={testen.isPending} onClick={() => testen.mutate()}>
            {t('betreuer.push.testen')}
          </button>
        )}
        {!offen && (
          <button
            className={knopf}
            data-testid="betreuer-push-einrichten"
            onClick={() => {
              setUrl(b.push?.url ?? '');
              setPrivat(b.push?.privat ?? false);
              setOffen(true);
            }}
          >
            {b.push ? t('betreuer.push.aendern') : t('betreuer.push.einrichten')}
          </button>
        )}
        {b.push && (
          <button
            className={knopf}
            onClick={() =>
              void confirm({
                text: t('betreuer.push.abschaltenFrage', { name: b.name }),
                confirmLabel: t('betreuer.push.abschalten'),
                tone: 'neutral',
              }).then((ja) => ja && speichern.mutate({ url: null, privat: false }))
            }
          >
            {t('betreuer.push.abschalten')}
          </button>
        )}
      </div>
      {test && (
        <p
          className={
            test.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'
          }
        >
          {test.ok
            ? t('betreuer.push.testOk')
            : t('betreuer.push.testFehler', { grund: test.grund ?? '?' })}
        </p>
      )}
      {offen && (
        <form
          className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) {
              speichern.mutate({
                url: url.trim(),
                privat,
                ...(vorgabe.trim() ? { geheimnis: vorgabe.trim() } : {}),
              });
            }
          }}
        >
          <label className="text-content-subtle">
            {t('betreuer.push.adresse')}
            <input
              data-testid="betreuer-push-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://leitstand.systemhaus.example/eingang"
              className={inputCls}
            />
          </label>
          <label className="text-content-subtle sm:col-span-3">
            {t('betreuer.push.vorgabe')}
            <input
              data-testid="betreuer-push-vorgabe"
              value={vorgabe}
              onChange={(e) => setVorgabe(e.target.value)}
              placeholder={t('betreuer.push.vorgabeHinweis')}
              className={inputCls}
            />
          </label>
          <label className="flex items-center gap-1 text-content-subtle">
            <input type="checkbox" checked={privat} onChange={(e) => setPrivat(e.target.checked)} />
            {t('betreuer.push.privat')}
          </label>
          <div className="flex gap-2">
            <button type="submit" className={knopf} disabled={!url.trim() || speichern.isPending}>
              {t('betreuer.push.speichern')}
            </button>
            <button type="button" className={knopf} onClick={() => setOffen(false)}>
              {t('betreuer.push.abbrechen')}
            </button>
          </div>
        </form>
      )}
      {speichern.error && (
        <p className="text-red-600 dark:text-red-400">
          {speichern.error instanceof ApiClientError && speichern.error.status === 503
            ? t('betreuer.push.keinSchluessel')
            : t('betreuer.push.speichernFehler')}
        </p>
      )}
      {geheimnis && (
        <div
          data-testid="betreuer-push-geheimnis"
          className="space-y-1 rounded border border-emerald-200 bg-emerald-50 p-2 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          <p>{t('betreuer.push.geheimnisEinmal')}</p>
          <code className="block break-all rounded bg-surface p-1 font-mono text-content">
            {geheimnis}
          </code>
          <div className="flex gap-2">
            <button className={knopf} onClick={() => void copyToClipboard(geheimnis)}>
              {t('betreuer.kopieren')}
            </button>
            <button className={knopf} onClick={() => setGeheimnis(null)}>
              {t('betreuer.ausblenden')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Maintenance of a caretaker (ADR 0518): second factor, maintenance window, log. Without an open window
 * the caretaker can trigger nothing; every action, even a rejected one, is in the log.
 */
function WartungBereich({ b, zeit }: { b: BetreuerMeta; zeit: (iso: string | null) => string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [faktor, setFaktor] = useState<{ geheimnis: string; otpauth: string } | null>(null);
  const [stunden, setStunden] = useState(2);
  const [zweck, setZweck] = useState('');
  const [handlungen, setHandlungen] = useState<WartungHandlung[]>([]);
  const [protokollOffen, setProtokollOffen] = useState(false);
  const w = b.wartung;

  const aktualisieren = () => void qc.invalidateQueries({ queryKey: ['betreuer'] });
  const faktorEinrichten = useMutation({
    mutationFn: () =>
      api.post<{ data: { geheimnis: string; otpauth: string } }>(
        `/api/admin/betreuer/${b.id}/totp`,
        {}
      ),
    onSuccess: (r) => {
      setFaktor(r.data);
      aktualisieren();
    },
  });
  const oeffnen = useMutation({
    mutationFn: () =>
      api.post(`/api/admin/betreuer/${b.id}/fenster`, { stunden, zweck: zweck.trim(), handlungen }),
    onSuccess: () => {
      setZweck('');
      setHandlungen([]);
      aktualisieren();
    },
  });
  const schliessen = useMutation({
    mutationFn: () => api.delete(`/api/admin/betreuer/${b.id}/fenster`),
    onSuccess: aktualisieren,
  });
  const protokoll = useQuery({
    queryKey: ['betreuer-protokoll', b.id],
    queryFn: () =>
      api.get<{ data: WartungProtokollEintrag[] }>(`/api/admin/betreuer/${b.id}/protokoll`),
    select: (r) => r.data,
    enabled: protokollOffen,
  });

  if (!w) return null;
  const knopf =
    'rounded border border-edge px-2 py-0.5 text-content-muted hover:bg-surface-muted disabled:opacity-50';
  return (
    <div className="mt-2 space-y-1 border-t border-edge pt-2" data-testid="betreuer-wartung">
      <p className="font-medium text-content-subtle">{t('betreuer.wartung.titel')}</p>
      {!w.totpEingerichtet ? (
        <button
          className={knopf}
          data-testid="betreuer-faktor-einrichten"
          disabled={faktorEinrichten.isPending}
          onClick={() => faktorEinrichten.mutate()}
        >
          {t('betreuer.wartung.faktorEinrichten')}
        </button>
      ) : w.fenster ? (
        <div className="space-y-1" data-testid="betreuer-fenster-offen">
          <p className="text-amber-700 dark:text-amber-300">
            {t('betreuer.wartung.fensterOffen', {
              bis: zeit(w.fenster.endetAm),
              handlungen: w.fenster.handlungen
                .map((h) => t(`betreuer.wartung.handlung.${h}`))
                .join(', '),
            })}
          </p>
          <p className="text-content-faint">{w.fenster.zweck}</p>
          <button
            className={knopf}
            disabled={schliessen.isPending}
            onClick={() => schliessen.mutate()}
          >
            {t('betreuer.wartung.schliessen')}
          </button>
        </div>
      ) : (
        <form
          className="space-y-1"
          data-testid="betreuer-fenster-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (zweck.trim() && handlungen.length > 0) oeffnen.mutate();
          }}
        >
          <div className="flex flex-wrap gap-2">
            <select
              value={stunden}
              onChange={(e) => setStunden(Number(e.target.value))}
              className="rounded border border-edge-strong bg-surface px-1 py-0.5 text-content"
            >
              {[1, 2, 4, 8].map((h) => (
                <option key={h} value={h}>
                  {t('betreuer.wartung.stunden', { count: h })}
                </option>
              ))}
            </select>
            <input
              data-testid="betreuer-fenster-zweck"
              value={zweck}
              onChange={(e) => setZweck(e.target.value)}
              maxLength={200}
              placeholder={t('betreuer.wartung.zweck')}
              className="min-w-[12rem] flex-1 rounded border border-edge-strong bg-surface px-2 py-0.5 text-content"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            {WARTUNG_HANDLUNGEN.map((h) => (
              <label key={h} className="flex items-center gap-1 text-content-subtle">
                <input
                  type="checkbox"
                  data-testid={`betreuer-handlung-${h}`}
                  checked={handlungen.includes(h)}
                  onChange={(e) =>
                    setHandlungen((alt) =>
                      e.target.checked ? [...alt, h] : alt.filter((x) => x !== h)
                    )
                  }
                />
                {t(`betreuer.wartung.handlung.${h}`)}
              </label>
            ))}
          </div>
          <button
            type="submit"
            className={knopf}
            data-testid="betreuer-fenster-oeffnen"
            disabled={!zweck.trim() || handlungen.length === 0 || oeffnen.isPending}
          >
            {t('betreuer.wartung.oeffnen')}
          </button>
        </form>
      )}
      {w.totpEingerichtet && (
        <div className="flex flex-wrap gap-2">
          <button className={knopf} onClick={() => setProtokollOffen((x) => !x)}>
            {protokollOffen ? t('betreuer.wartung.protokollZu') : t('betreuer.wartung.protokoll')}
          </button>
          <button
            className={knopf}
            onClick={() =>
              void confirm({
                text: t('betreuer.wartung.faktorNeuFrage', { name: b.name }),
                confirmLabel: t('betreuer.wartung.faktorNeu'),
                tone: 'neutral',
              }).then((ja) => ja && faktorEinrichten.mutate())
            }
          >
            {t('betreuer.wartung.faktorNeu')}
          </button>
        </div>
      )}
      {faktor && (
        <div
          data-testid="betreuer-faktor"
          className="space-y-1 rounded border border-emerald-200 bg-emerald-50 p-2 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          <p>{t('betreuer.wartung.faktorEinmal')}</p>
          <code className="block break-all rounded bg-surface p-1 font-mono text-content">
            {faktor.geheimnis}
          </code>
          <code className="block break-all rounded bg-surface p-1 font-mono text-[10px] text-content">
            {faktor.otpauth}
          </code>
          <div className="flex gap-2">
            <button className={knopf} onClick={() => void copyToClipboard(faktor.otpauth)}>
              {t('betreuer.kopieren')}
            </button>
            <button className={knopf} onClick={() => setFaktor(null)}>
              {t('betreuer.ausblenden')}
            </button>
          </div>
        </div>
      )}
      {protokollOffen && (
        <ul className="space-y-0.5" data-testid="betreuer-protokoll">
          {(protokoll.data ?? []).length === 0 ? (
            <li className="text-content-faint">{t('betreuer.wartung.protokollLeer')}</li>
          ) : (
            (protokoll.data ?? []).map((p, i) => (
              <li
                key={i}
                className={p.ok ? 'text-content-subtle' : 'text-red-600 dark:text-red-400'}
              >
                {zeit(p.am)} ·{' '}
                {t(`betreuer.wartung.handlung.${p.handlung}`, { defaultValue: p.handlung })}
                {' · '}
                {p.ok
                  ? t('betreuer.wartung.ausgefuehrt')
                  : t('betreuer.wartung.abgelehnt', { grund: p.grund ?? '?' })}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Caretakers of the instance (ADR 0514) — who may query the status report. The customer enters their
 * IT service provider here and gives it the token, which appears **exactly once**; they see how often and
 * when it was last retrieved, and can revoke the access at any time. Plus the check scripts for
 * the RMM tools (spike V4) and a hint when the main switch is off.
 */
export default function BetreuerVerwaltung() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [kontakt, setKontakt] = useState('');
  const [ablauf, setAblauf] = useState('');
  const [bundle, setBundle] = useState(false);
  const [wartung, setWartung] = useState(false);
  const [neu, setNeu] = useState<{ name: string; token: string } | null>(null);
  const [kopiert, setKopiert] = useState<boolean | null>(null);

  const liste = useQuery({
    queryKey: ['betreuer'],
    queryFn: () => api.get<{ data: BetreuerMeta[] }>('/api/admin/betreuer'),
    select: (r) => r.data,
    retry: false,
  });
  const module = useQuery({
    queryKey: ['features'],
    queryFn: () => api.get<{ data: Record<string, boolean> }>('/api/features'),
    select: (r) => r.data,
    retry: false,
  });

  const anlegen = useMutation({
    mutationFn: () =>
      api.post<{ data: BetreuerMeta & { token: string } }>('/api/admin/betreuer', {
        name: name.trim(),
        ...(kontakt.trim() ? { kontakt: kontakt.trim() } : {}),
        ...(ablauf ? { expiresAt: new Date(`${ablauf}T23:59:59`).toISOString() } : {}),
        ...(bundle || wartung
          ? { scopes: [...(bundle ? ['bundle:read'] : []), ...(wartung ? ['wartung:act'] : [])] }
          : {}),
      }),
    onSuccess: (r) => {
      setNeu({ name: r.data.name, token: r.data.token });
      setKopiert(null);
      setName('');
      setKontakt('');
      setAblauf('');
      setBundle(false);
      setWartung(false);
      void qc.invalidateQueries({ queryKey: ['betreuer'] });
    },
  });

  const widerrufen = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/betreuer/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['betreuer'] }),
  });

  const zeit = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale) : t('betreuer.nie');
  const adresse = window.location.origin;

  return (
    <section
      data-testid="betreuer-verwaltung"
      className="space-y-4 rounded-lg border border-edge p-4"
    >
      <div>
        <h2 className="text-sm font-semibold text-content">{t('betreuer.titel')}</h2>
        <p className="mt-1 text-xs leading-relaxed text-content-subtle">{t('betreuer.intro')}</p>
      </div>

      {module.data && module.data['betreuung'] === false && (
        <p
          data-testid="betreuer-modul-aus"
          className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          {t('betreuer.modulAus')}
        </p>
      )}

      {neu && (
        <div
          data-testid="betreuer-token"
          className="space-y-2 rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          <p className="font-semibold">{t('betreuer.tokenEinmal', { name: neu.name })}</p>
          <code className="block break-all rounded bg-surface p-2 font-mono text-content">
            {neu.token}
          </code>
          <div className="flex gap-2">
            <button
              onClick={() => void copyToClipboard(neu.token).then(setKopiert)}
              className="rounded border border-edge px-2 py-1 text-content-muted hover:bg-surface-muted"
            >
              {kopiert === null
                ? t('betreuer.kopieren')
                : kopiert
                  ? t('betreuer.kopiert')
                  : t('betreuer.nichtKopiert')}
            </button>
            <button
              onClick={() => setNeu(null)}
              className="rounded border border-edge px-2 py-1 text-content-muted hover:bg-surface-muted"
            >
              {t('betreuer.ausblenden')}
            </button>
          </div>
        </div>
      )}

      <form
        className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) anlegen.mutate();
        }}
      >
        <label className="text-xs text-content-subtle">
          {t('betreuer.name')}
          <input
            data-testid="betreuer-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            className={inputCls}
          />
        </label>
        <label className="text-xs text-content-subtle">
          {t('betreuer.kontakt')}
          <input
            value={kontakt}
            onChange={(e) => setKontakt(e.target.value)}
            maxLength={200}
            className={inputCls}
          />
        </label>
        <label className="text-xs text-content-subtle">
          {t('betreuer.ablauf')}
          <input
            type="date"
            value={ablauf}
            onChange={(e) => setAblauf(e.target.value)}
            className={inputCls}
          />
        </label>
        <button
          type="submit"
          data-testid="betreuer-anlegen"
          disabled={!name.trim() || anlegen.isPending}
          className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {t('betreuer.anlegen')}
        </button>
      </form>
      <label className="flex items-start gap-2 text-xs text-content-subtle">
        <input
          type="checkbox"
          data-testid="betreuer-bundle"
          checked={bundle}
          onChange={(e) => setBundle(e.target.checked)}
          className="mt-0.5"
        />
        <span>{t('betreuer.bundleErlauben')}</span>
      </label>
      <label className="flex items-start gap-2 text-xs text-content-subtle">
        <input
          type="checkbox"
          data-testid="betreuer-wartung-erlauben"
          checked={wartung}
          onChange={(e) => setWartung(e.target.checked)}
          className="mt-0.5"
        />
        <span>{t('betreuer.wartungErlauben')}</span>
      </label>
      {anlegen.error && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {anlegen.error instanceof ApiClientError
            ? apiErrorLine(anlegen.error, t)
            : t('betreuer.anlegenFehler')}
        </p>
      )}

      {liste.data && liste.data.length > 0 ? (
        <ul className="space-y-2" data-testid="betreuer-liste">
          {liste.data.map((b) => {
            const zustand = betreuerZustand(b);
            return (
              <li
                key={b.id}
                data-zustand={zustand}
                className="flex flex-wrap items-start justify-between gap-2 rounded border border-edge p-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-content">
                    {b.name}{' '}
                    <span className="ml-1 rounded bg-surface-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-content-subtle">
                      {t(`betreuer.zustand.${zustand}`)}
                    </span>
                  </p>
                  {b.kontakt && <p className="text-content-subtle">{b.kontakt}</p>}
                  <p className="text-content-subtle" data-testid="betreuer-rechte">
                    {b.scopes.map((s) => t(`betreuer.recht.${s.replace(':', '_')}`)).join(' · ')}
                  </p>
                  <p className="text-content-faint">
                    {t('betreuer.abrufe', { anzahl: b.abrufe, zuletzt: zeit(b.lastUsedAt) })}
                    {' · '}
                    {t('betreuer.angelegt', { von: b.angelegtVon, am: zeit(b.createdAt) })}
                    {b.expiresAt ? ` · ${t('betreuer.bis', { am: zeit(b.expiresAt) })}` : ''}
                  </p>
                  {zustand === 'aktiv' && <PushEinrichtung b={b} zeit={zeit} />}
                  {zustand === 'aktiv' && <WartungBereich b={b} zeit={zeit} />}
                </div>
                {zustand !== 'widerrufen' && (
                  <button
                    onClick={() =>
                      void confirm({
                        text: t('betreuer.widerrufenFrage', { name: b.name }),
                        confirmLabel: t('betreuer.widerrufen'),
                      }).then((ja) => ja && widerrufen.mutate(b.id))
                    }
                    className="rounded px-2 py-1 font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    {t('betreuer.widerrufen')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-content-faint">{t('betreuer.keine')}</p>
      )}

      <div className="space-y-1 border-t border-edge pt-3 text-xs">
        <p className="font-medium text-content">{t('betreuer.skripte')}</p>
        <p className="text-content-subtle">{t('betreuer.skripteText')}</p>
        <div className="flex flex-wrap gap-3">
          <a
            href="/betreuung/check_morfira.sh"
            download
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            check_morfira.sh (Linux, macOS)
          </a>
          <a
            href="/betreuung/check_morfira.ps1"
            download
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            check_morfira.ps1 (Windows)
          </a>
        </div>
        <pre className="overflow-auto rounded bg-surface-muted p-2 font-mono text-[11px] text-content">
          {`MORFIRA_URL=${adresse} MORFIRA_TOKEN=mfb_… ./check_morfira.sh\n$env:MORFIRA_URL='${adresse}'; $env:MORFIRA_TOKEN='mfb_…'; .\\check_morfira.ps1`}
        </pre>
      </div>
    </section>
  );
}
