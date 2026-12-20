import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, CircleAlert, HelpCircle } from 'lucide-react';
import type { PluginStatus, Statusbericht, StatusberichtKiPosten } from '@morfira/zod-schemas';
import { useFormatLocale } from '../../lib/format-locale.js';

/** The same tones as the traffic light of the operations check — the status is its translation (ADR 0513). */
export const STATUS_TONES: Record<PluginStatus, string> = {
  OK: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200',
  WARNING:
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200',
  CRITICAL:
    'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200',
  UNKNOWN: 'border-edge bg-surface-muted text-content',
};

const BEFUND_ICONS = { ok: Check, warn: AlertTriangle, todo: CircleAlert, unbekannt: HelpCircle };
const BEFUND_TONES = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  todo: 'text-red-600 dark:text-red-400',
  unbekannt: 'text-content-faint',
};

function Abschnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-content-muted">{titel}</h2>
      {children}
    </section>
  );
}

function Zeilen({ zeilen }: { zeilen: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(10rem,auto)_1fr] gap-x-4 gap-y-1 rounded-lg border border-edge p-3 text-xs">
      {zeilen.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-content-subtle">{k}</dt>
          <dd className="font-mono text-content">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function werteText(werte: Record<string, number | boolean> | undefined): string {
  if (!werte) return '';
  return Object.entries(werte)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(' · ');
}

/**
 * A status report (ADR 0513), prepared readably — shared by “Was sieht mein Betreuer?” (the own
 * report) and the Leitstand (the report of a cared-for instance, ADR 0517). It shows only what is in the
 * report: numbers, timestamps, keys.
 */
export default function StatusberichtAnsicht({ bericht }: { bericht: Statusbericht }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const zahl = (n: number) => n.toLocaleString(locale);
  const zeit = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale) : t('statusbericht.keineAngabe');
  const bytes = (n: number) =>
    `${(n / 1024 ** 3).toLocaleString(locale, { maximumFractionDigits: 1 })} GB`;
  const ki = (p: StatusberichtKiPosten, waehrung: string) =>
    t('statusbericht.ki.posten', {
      aufrufe: zahl(p.aufrufe),
      tokens: zahl(p.eingabeTokens + p.ausgabeTokens),
      kosten:
        p.kosten === null
          ? t('statusbericht.ki.kostenUnbekannt')
          : p.kosten.toLocaleString(locale, { style: 'currency', currency: waehrung }),
    });

  return (
    <div className="space-y-6">
      <div
        data-testid="statusbericht-status"
        data-status={bericht.status}
        className={`rounded-lg border p-4 ${STATUS_TONES[bericht.status]}`}
      >
        <p className="text-sm font-semibold">
          {t(`statusbericht.status.${bericht.status}`)}{' '}
          <span className="font-mono text-xs opacity-70">
            {bericht.status} ({bericht.statusCode})
          </span>
        </p>
        <p className="mt-0.5 text-xs opacity-80">
          {t('statusbericht.erzeugtAm', { zeit: zeit(bericht.erzeugtAm) })}
        </p>
      </div>

      <Abschnitt titel={t('statusbericht.abschnitt.kennung')}>
        <Zeilen
          zeilen={[
            [t('statusbericht.feld.instanz'), bericht.instanz],
            [t('statusbericht.feld.software'), bericht.version.software],
            [t('statusbericht.feld.migration'), bericht.version.migration ?? '—'],
          ]}
        />
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.pruefungen')}>
        <ul className="space-y-1" data-testid="statusbericht-pruefungen">
          {bericht.pruefungen.map((p) => {
            const Icon = BEFUND_ICONS[p.status];
            return (
              <li key={p.key} className="flex items-start gap-2 text-xs">
                <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${BEFUND_TONES[p.status]}`} />
                <span className="text-content">{t(`betriebsCheck.check.${p.key}.title`)}</span>
                <span className="font-mono text-content-faint">
                  {[p.key, p.status, p.grund, werteText(p.werte)].filter(Boolean).join(' · ')}
                </span>
              </li>
            );
          })}
        </ul>
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.ressourcen')}>
        <Zeilen
          zeilen={[
            ...bericht.ressourcen.platten.map((p): [string, ReactNode] => [
              t('statusbericht.feld.platte', { key: p.key }),
              t('statusbericht.platteWert', {
                prozent: p.belegtProzent,
                frei: bytes(p.freiBytes),
              }),
            ]),
            [t('statusbericht.feld.datenbank'), bytes(bericht.ressourcen.datenbankBytes)],
            [
              t('statusbericht.feld.sicherungLokal'),
              bericht.ressourcen.sicherungLokal.eingerichtet
                ? zeit(bericht.ressourcen.sicherungLokal.letzteAm)
                : t('statusbericht.nichtEingerichtet'),
            ],
            [
              t('statusbericht.feld.sicherungExtern'),
              bericht.ressourcen.sicherungExtern.gemeldet
                ? `${zeit(bericht.ressourcen.sicherungExtern.letzteAm)} · ${
                    bericht.ressourcen.sicherungExtern.ok
                      ? t('statusbericht.gelungen')
                      : t('statusbericht.gescheitert')
                  }`
                : t('statusbericht.keineMeldung'),
            ],
          ]}
        />
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.laeufe')}>
        <Zeilen
          zeilen={[
            [
              t('statusbericht.feld.aktionen'),
              t('statusbericht.laufWert', bericht.laeufe24h.aktionen),
            ],
            [
              t('statusbericht.feld.workflows'),
              t('statusbericht.laufWert', bericht.laeufe24h.workflows),
            ],
            [t('statusbericht.feld.eingangGestaut'), bericht.laeufe24h.eingangskanaeleGestaut],
            [t('statusbericht.feld.abfragenGestoert'), bericht.laeufe24h.abfragenGestoert],
            [t('statusbericht.feld.loeschregeln'), bericht.laeufe24h.loeschregelnGescheitert],
          ]}
        />
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.fehler')}>
        {bericht.fehler24h.length === 0 ? (
          <p className="text-xs text-content-faint">{t('statusbericht.keineFehler')}</p>
        ) : (
          <Zeilen
            zeilen={bericht.fehler24h.map((f): [string, ReactNode] => [
              `${f.quelle} · ${f.bereich}`,
              `${f.art} × ${zahl(f.anzahl)}`,
            ])}
          />
        )}
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.alarme')}>
        <p className="font-mono text-xs text-content">
          {bericht.alarme.length === 0
            ? t('statusbericht.keineAlarme')
            : bericht.alarme.join(' · ')}
        </p>
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.nutzung')}>
        <Zeilen
          zeilen={[
            [t('statusbericht.feld.apps'), bericht.nutzung.apps],
            [t('statusbericht.feld.konten'), bericht.nutzung.konten],
            [t('statusbericht.feld.sitzungen'), bericht.nutzung.sitzungen],
          ]}
        />
      </Abschnitt>

      <Abschnitt titel={t('statusbericht.abschnitt.ki', { tage: bericht.ki.zeitraumTage })}>
        <Zeilen
          zeilen={[
            [t('statusbericht.feld.kiGesamt'), ki(bericht.ki.gesamt, bericht.ki.waehrung)],
            [t('statusbericht.feld.kiHeute'), ki(bericht.ki.heute, bericht.ki.waehrung)],
            ...(bericht.ki.jeModell ?? []).map((m): [string, ReactNode] => [
              m.modell,
              ki(m, bericht.ki.waehrung),
            ]),
          ]}
        />
        {bericht.ki.jeModell === null && (
          <p data-testid="statusbericht-vergroebert" className="text-xs text-content-faint">
            {t('statusbericht.ki.vergroebert')}
          </p>
        )}
      </Abschnitt>
    </div>
  );
}
