import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import type { TFunction } from 'i18next';
import { ALARM_EMPFAENGER_MAX } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import {
  mailFehlerSatz,
  tokenFehlerSatz,
  type MailFehler,
  type TokenFehler,
} from './token-fehler.js';
import { useFormatLocale } from '../../lib/format-locale.js';

/**
 * **Benachrichtigungen › Empfänger & Alarme** (notifications › recipients and alarms) (ADR 0465): the recipient list of the operations alarms — until
 * now **one** address under “Betrieb › Selbstüberwachung” (operations › self-monitoring) (ADR 0047) —, the test mail to all or to
 * one address, the operator (who also gets the core's messages in the bell) and the thresholds.
 *
 * Green in the operations check only when **every** address has received a test mail (ADR 0377): Whoever adds a
 * new address sees that exactly it is not yet proven.
 */

interface AlarmEinstellungen {
  alertEmails: string[];
  betreiber: string | null;
  diskAlertPercent: number;
  backupAlertHours: number;
  smtpConfigured: boolean;
  alertTests: Array<{ email: string; at: string }>;
}

type TestErgebnis =
  | { email: string; ok: true; at: string }
  | (MailFehler & { email: string; ok: false; error: string; token?: TokenFehler });

interface TestAntwort {
  ok: boolean;
  error?: string;
  results?: TestErgebnis[];
}

/** The sentence for a failed test mail — with the level (ADR 0438). */
function fehlerSatz(r: Extract<TestErgebnis, { ok: false }>, t: TFunction): string {
  if (r.stage === 'token') {
    return t('ops.testMailTokenFailed', {
      message: r.token ? tokenFehlerSatz(r.token, t) : r.error,
    });
  }
  if (r.stage === 'login') {
    return t('ops.testMailLoginRejected', { error: mailFehlerSatz(r, t) || r.error });
  }
  if (r.stage === 'protocol') return t('ops.testMailProtocol', { error: mailFehlerSatz(r, t) });
  if (r.stage === 'connection') return t('ops.testMailConnection', { error: mailFehlerSatz(r, t) });
  return t('ops.testMailFailed', { error: r.error });
}

const EINGABE =
  'block mt-1 px-2 py-1.5 border border-edge rounded text-sm bg-surface text-content min-w-0';
const KNOPF =
  'rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted disabled:opacity-50';

export default function AdminAlarmEmpfaenger() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const [adressen, setAdressen] = useState<string[]>([]);
  const [neu, setNeu] = useState('');
  const [betreiber, setBetreiber] = useState('');
  const [diskPercent, setDiskPercent] = useState(85);
  const [backupHours, setBackupHours] = useState(50);
  const [fehler, setFehler] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-operations'],
    queryFn: () => api.get<{ data: { alerts: AlarmEinstellungen } }>('/api/admin/operations'),
    select: (r) => r.data.alerts,
  });

  useEffect(() => {
    if (!data) return;
    setAdressen(data.alertEmails);
    setBetreiber(data.betreiber ?? '');
    setDiskPercent(data.diskAlertPercent);
    setBackupHours(data.backupAlertHours);
  }, [data]);

  const neuLaden = () => {
    void qc.invalidateQueries({ queryKey: ['admin-operations'] });
    void qc.invalidateQueries({ queryKey: ['betriebs-check'] });
    void qc.invalidateQueries({ queryKey: ['setup-status'] });
    void qc.invalidateQueries({ queryKey: ['admin-nav-status'] });
    void qc.invalidateQueries({ queryKey: ['benachrichtigungen'] });
  };

  const speichern = useMutation({
    mutationFn: () =>
      api.put('/api/admin/operations/alert-settings', {
        alertEmails: adressen,
        betreiber: betreiber.trim() || null,
        diskAlertPercent: diskPercent,
        backupAlertHours: backupHours,
      }),
    onSuccess: () => {
      setFehler(null);
      neuLaden();
    },
    onError: (e) => setFehler(apiErrorLine(e, t)),
  });

  const testen = useMutation({
    mutationFn: (email: string | null) =>
      api
        .post<{ data: TestAntwort }>('/api/admin/operations/test-mail', email ? { email } : {})
        .then((r) => r.data),
    onSettled: neuLaden,
  });

  if (isLoading || !data) {
    return <p className="text-sm text-content-faint">{t('common.loading')}</p>;
  }

  const gespeichert = data.alertEmails;
  const geaendert = JSON.stringify(gespeichert) !== JSON.stringify(adressen);
  const testVon = (email: string) =>
    data.alertTests.find((x) => x.email.toLowerCase() === email.toLowerCase()) ?? null;
  const hinzufuegen = () => {
    const a = neu.trim();
    if (!a) return;
    if (!adressen.some((x) => x.toLowerCase() === a.toLowerCase())) setAdressen([...adressen, a]);
    setNeu('');
  };
  const ergebnisse = testen.data?.results ?? [];

  return (
    <AdminPageShell scope="instance" intro={t('benachrichtigungen.empfaenger.intro')} width="wide">
      <section
        className="max-w-3xl space-y-3 rounded-lg border border-edge bg-surface p-4"
        data-testid="alarm-empfaenger"
      >
        <h2 className="text-sm font-semibold text-content-muted">
          {t('benachrichtigungen.empfaenger.listeTitel')}
        </h2>
        <p className="text-xs text-content-faint">
          {t('benachrichtigungen.empfaenger.listeHinweis')}
        </p>
        {!data.smtpConfigured && (
          <p className="text-sm text-amber-700 dark:text-amber-400">{t('ops.testMailNoSmtp')}</p>
        )}
        {adressen.length === 0 ? (
          <p className="text-sm text-content-muted" data-testid="alarm-empfaenger-leer">
            {t('benachrichtigungen.empfaenger.leer')}
          </p>
        ) : (
          <ul className="divide-y divide-edge rounded border border-edge">
            {adressen.map((email) => {
              const test = testVon(email);
              const istGespeichert = gespeichert.some(
                (g) => g.toLowerCase() === email.toLowerCase()
              );
              return (
                <li
                  key={email}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
                  data-testid="alarm-empfaenger-zeile"
                >
                  <span className="min-w-0 flex-1 break-all text-sm font-medium text-content">
                    {email}
                  </span>
                  <span
                    className={`text-xs ${
                      test
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {!istGespeichert
                      ? t('benachrichtigungen.empfaenger.nichtGespeichert')
                      : test
                        ? t('benachrichtigungen.empfaenger.getestet', {
                            at: new Date(test.at).toLocaleString(locale),
                          })
                        : t('benachrichtigungen.empfaenger.ungetestet')}
                  </span>
                  <button
                    type="button"
                    onClick={() => testen.mutate(email)}
                    disabled={
                      testen.isPending || !data.smtpConfigured || !istGespeichert || geaendert
                    }
                    className="text-xs text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                  >
                    {t('benachrichtigungen.empfaenger.testEine')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdressen(adressen.filter((a) => a !== email))}
                    aria-label={t('benachrichtigungen.empfaenger.entfernen', { email })}
                    className="text-xs text-red-600 hover:underline dark:text-red-400"
                  >
                    {t('benachrichtigungen.empfaenger.entfernenKurz')}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-xs text-content-muted">
            {t('benachrichtigungen.empfaenger.neu')}
            <input
              type="email"
              value={neu}
              onChange={(e) => setNeu(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  hinzufuegen();
                }
              }}
              placeholder={t('benachrichtigungen.empfaenger.neuBeispiel')}
              data-testid="alarm-empfaenger-neu"
              className={`${EINGABE} w-full`}
            />
          </label>
          <button
            type="button"
            onClick={hinzufuegen}
            disabled={!neu.trim() || adressen.length >= ALARM_EMPFAENGER_MAX}
            className={KNOPF}
          >
            {t('benachrichtigungen.empfaenger.hinzufuegen')}
          </button>
        </div>
      </section>

      <section className="max-w-3xl space-y-3 rounded-lg border border-edge bg-surface p-4">
        <h2 className="text-sm font-semibold text-content-muted">
          {t('benachrichtigungen.empfaenger.weitereTitel')}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-content-muted" title={t('ops.betreiberHint')}>
            {t('ops.betreiber')}
            <input
              type="text"
              value={betreiber}
              onChange={(e) => setBetreiber(e.target.value)}
              placeholder={t('ops.betreiberPlaceholder')}
              data-testid="ops-betreiber"
              className={`${EINGABE} w-48`}
            />
          </label>
          <label className="text-xs text-content-muted">
            {t('ops.alertDiskPercent')}
            <input
              type="number"
              min={50}
              max={99}
              value={diskPercent}
              onChange={(e) => setDiskPercent(Number(e.target.value))}
              className={`${EINGABE} w-24`}
            />
          </label>
          <label className="text-xs text-content-muted">
            {t('ops.alertBackupHours')}
            <input
              type="number"
              min={1}
              max={720}
              value={backupHours}
              onChange={(e) => setBackupHours(Number(e.target.value))}
              className={`${EINGABE} w-24`}
            />
          </label>
        </div>
        <p className="text-xs text-content-faint">
          {t('benachrichtigungen.empfaenger.betreiberHinweis')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => speichern.mutate()}
            disabled={speichern.isPending}
            data-testid="alarm-empfaenger-speichern"
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {t('common.save')}
          </button>
          {geaendert && (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              {t('benachrichtigungen.empfaenger.ungespeichert')}
            </span>
          )}
        </div>
        {fehler && <p className="text-sm text-red-600 dark:text-red-400">{fehler}</p>}
      </section>

      <section
        className="max-w-3xl space-y-2 rounded-lg border border-edge bg-surface p-4"
        data-testid="alarm-test"
      >
        <h2 className="text-sm font-semibold text-content-muted">
          {t('benachrichtigungen.empfaenger.testTitel')}
        </h2>
        <p className="text-xs text-content-muted">
          {!data.smtpConfigured
            ? t('ops.testMailNoSmtp')
            : gespeichert.length === 0
              ? t('ops.testMailNoAddress')
              : t('benachrichtigungen.empfaenger.testHinweis')}
        </p>
        <button
          type="button"
          onClick={() => testen.mutate(null)}
          disabled={
            testen.isPending || !data.smtpConfigured || gespeichert.length === 0 || geaendert
          }
          data-testid="alarm-test-alle"
          className={KNOPF}
        >
          {t('benachrichtigungen.empfaenger.testAlle', { count: gespeichert.length })}
        </button>
        {testen.data && !testen.data.results && testen.data.error && (
          <p className="text-sm text-red-600 dark:text-red-400">{testen.data.error}</p>
        )}
        {ergebnisse.length > 0 && (
          <ul className="space-y-1" data-testid="alarm-test-ergebnisse">
            {ergebnisse.map((r) =>
              r.ok ? (
                <li key={r.email} className="text-sm text-emerald-700 dark:text-emerald-400">
                  {t('ops.testMailOk', { email: r.email })}
                </li>
              ) : (
                <li key={r.email} className="text-sm text-red-600 dark:text-red-400">
                  {r.email}: {fehlerSatz(r, t)}
                </li>
              )
            )}
          </ul>
        )}
        {testen.error && (
          <p className="text-sm text-red-600 dark:text-red-400">{apiErrorLine(testen.error, t)}</p>
        )}
      </section>
    </AdminPageShell>
  );
}
