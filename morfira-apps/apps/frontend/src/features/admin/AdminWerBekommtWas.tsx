import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { TFunction } from 'i18next';
import type { CoreEreignisBehandlung } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';

/**
 * **Benachrichtigungen › Wer bekommt was?** (who gets what; ADR 0465) — a
 * read-only overview across both worlds: which event reaches which person via which route.
 * Sources (all from `GET /api/admin/operations/notifications`): the alarms of the apps, the events of
 * Core according to the one list (`CORE_EREIGNIS_BEHANDLUNG`), the channels and rules in Core and the
 * workflows on `ops:alert`. Every source is shown, even when empty — “keine” (none) is information.
 */

type Stand =
  | { kind: 'no-core' }
  | { kind: 'unreachable'; connection: string; reason: string; at: string }
  | { kind: 'outdated'; connection: string; at: string }
  | { kind: 'ok'; connection: string; at: string; imported: number; zugestellt: number };

interface Uebersicht {
  empfaenger: {
    adressen: string[];
    tests: Array<{ email: string; at: string }>;
    smtpConfigured: boolean;
  };
  instanzAdmins: string[];
  appsAlarme: string[];
  coreEreignisse: Array<{
    event: string;
    behandlung: CoreEreignisBehandlung | null;
    nurBeiFehler: boolean;
    anzahl30: number;
    zuletzt: string | null;
  }>;
  ohneZuordnung: string[];
  core: {
    kind: 'no-core' | 'unreachable' | 'outdated' | 'ok';
    connection?: string;
    reason?: string;
    channels: Array<{ name: string; plugin: string; events: string[]; active: boolean }>;
    rules: Array<{ event: string; action: string; active: boolean }>;
  };
  workflows: Array<{ id: number; name: string; pattern: string; active: boolean }>;
  abholung: Stand | null;
}

/** i18n key without a dot — `run.failed` → `run_failed` (in i18next the dot separates the levels). */
const schluessel = (event: string) => event.replace(/\./g, '_');

function empfaengerText(
  behandlung: CoreEreignisBehandlung | null,
  u: Uebersicht,
  t: TFunction
): string {
  if (behandlung === 'alarm') {
    return u.empfaenger.adressen.length
      ? u.empfaenger.adressen.join(', ')
      : t('benachrichtigungen.wer.keineAdresse');
  }
  if (behandlung === 'meldung') {
    return u.instanzAdmins.length
      ? t('benachrichtigungen.wer.glocke', { namen: u.instanzAdmins.join(', ') })
      : t('benachrichtigungen.wer.glockeNiemand');
  }
  if (behandlung === 'protokoll') return t('benachrichtigungen.wer.niemand');
  return t('benachrichtigungen.wer.ohneZuordnungEmpfaenger');
}

function Abschnitt({
  titel,
  hinweis,
  children,
  testid,
}: {
  titel: string;
  hinweis?: string;
  children: React.ReactNode;
  testid: string;
}) {
  return (
    <section
      className="space-y-2 rounded-lg border border-edge bg-surface p-4"
      data-testid={testid}
    >
      <h2 className="text-sm font-semibold text-content">{titel}</h2>
      {hinweis && <p className="text-xs text-content-faint">{hinweis}</p>}
      {children}
    </section>
  );
}

/** One row: narrow, stacked; from `md` in three columns. */
function Zeile({
  was,
  weg,
  wer,
  testid,
}: {
  was: React.ReactNode;
  weg: React.ReactNode;
  wer: React.ReactNode;
  testid?: string;
}) {
  return (
    <li
      className="grid gap-1 py-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,2fr)] md:gap-3"
      data-testid={testid}
    >
      <div className="min-w-0 text-sm text-content">{was}</div>
      <div className="min-w-0 text-sm text-content-muted">{weg}</div>
      <div className="min-w-0 break-words text-sm text-content-muted">{wer}</div>
    </li>
  );
}

function Kopf({ t }: { t: TFunction }) {
  return (
    <div className="hidden gap-3 border-b border-edge pb-1 text-xs font-medium uppercase tracking-wide text-content-faint md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,2fr)]">
      <span>{t('benachrichtigungen.wer.spalteWas')}</span>
      <span>{t('benachrichtigungen.wer.spalteWeg')}</span>
      <span>{t('benachrichtigungen.wer.spalteWer')}</span>
    </div>
  );
}

function standSatz(stand: Stand | null, t: TFunction, sprache: string): string {
  if (!stand) return t('benachrichtigungen.wer.abholungNochNicht');
  if (stand.kind === 'no-core') return t('benachrichtigungen.wer.abholungOhneCore');
  const at = new Date(stand.at).toLocaleString(sprache);
  if (stand.kind === 'outdated') return t('benachrichtigungen.wer.abholungZuAlt', { at });
  if (stand.kind === 'unreachable') {
    return t('benachrichtigungen.wer.abholungFehler', { at, grund: stand.reason });
  }
  return t('benachrichtigungen.wer.abholungOk', {
    at,
    imported: stand.imported,
    zugestellt: stand.zugestellt,
  });
}

export default function AdminWerBekommtWas() {
  const { t } = useTranslation();
  // Locale for dates (interface language + region of the instance), not for texts.
  const { locale: sprache } = useFormatLocale();
  const qc = useQueryClient();
  const { data: u, isLoading } = useQuery({
    queryKey: ['benachrichtigungen'],
    queryFn: () => api.get<{ data: Uebersicht }>('/api/admin/operations/notifications'),
    select: (r) => r.data,
  });
  const abholen = useMutation({
    mutationFn: () => api.post('/api/admin/operations/core-events/import', {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['benachrichtigungen'] }),
  });

  if (isLoading || !u) return <p className="text-sm text-content-faint">{t('common.loading')}</p>;

  const mailWeg = t('benachrichtigungen.wer.wegAlarm');
  const alarmEmpfaenger = empfaengerText('alarm', u, t);

  return (
    <AdminPageShell scope="instance" intro={t('benachrichtigungen.wer.intro')} width="wide">
      <Abschnitt titel={t('benachrichtigungen.wer.empfaengerTitel')} testid="wer-empfaenger">
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-content-muted">{t('benachrichtigungen.wer.perMail')}</dt>
          <dd className="break-words text-content">
            {alarmEmpfaenger}
            {!u.empfaenger.smtpConfigured && (
              <span className="ml-1 text-amber-700 dark:text-amber-400">
                ({t('benachrichtigungen.wer.ohneVersand')})
              </span>
            )}
          </dd>
          <dt className="text-content-muted">{t('benachrichtigungen.wer.inDerGlocke')}</dt>
          <dd className="break-words text-content">
            {u.instanzAdmins.length
              ? u.instanzAdmins.join(', ')
              : t('benachrichtigungen.wer.niemand')}
          </dd>
        </dl>
      </Abschnitt>

      <Abschnitt
        titel={t('benachrichtigungen.wer.appsTitel')}
        hinweis={t('benachrichtigungen.wer.appsHinweis')}
        testid="wer-apps"
      >
        <Kopf t={t} />
        <ul className="divide-y divide-edge">
          {u.appsAlarme.map((art) => (
            <Zeile
              key={art}
              testid="wer-apps-zeile"
              was={t(`benachrichtigungen.alarmArt.${art}`)}
              weg={mailWeg}
              wer={alarmEmpfaenger}
            />
          ))}
        </ul>
      </Abschnitt>

      <Abschnitt
        titel={t('benachrichtigungen.wer.coreTitel')}
        hinweis={t('benachrichtigungen.wer.coreHinweis')}
        testid="wer-core"
      >
        <Kopf t={t} />
        <ul className="divide-y divide-edge">
          {u.coreEreignisse.map((e) => (
            <Zeile
              key={e.event}
              testid="wer-core-zeile"
              was={
                <>
                  <span className="block">
                    {e.behandlung === null
                      ? t('benachrichtigungen.wer.ohneZuordnung')
                      : t(`benachrichtigungen.coreEreignis.${schluessel(e.event)}`)}
                  </span>
                  <span className="block text-xs text-content-faint">
                    <code>{e.event}</code>
                    {' · '}
                    {e.anzahl30 > 0
                      ? t('benachrichtigungen.wer.anzahl', {
                          count: e.anzahl30,
                          zuletzt: new Date(e.zuletzt ?? '').toLocaleString(sprache),
                        })
                      : t('benachrichtigungen.wer.keinmal')}
                  </span>
                </>
              }
              weg={
                e.behandlung === null
                  ? t('benachrichtigungen.wer.wegOhneZuordnung')
                  : `${t(`benachrichtigungen.weg.${e.behandlung}`)}${
                      e.nurBeiFehler ? ` (${t('benachrichtigungen.wer.nurBeiFehler')})` : ''
                    }`
              }
              wer={empfaengerText(e.behandlung, u, t)}
            />
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <p className="text-xs text-content-muted" data-testid="wer-abholung">
            {standSatz(u.abholung, t, sprache)}
          </p>
          {u.core.kind !== 'no-core' && (
            <button
              type="button"
              onClick={() => abholen.mutate()}
              disabled={abholen.isPending}
              className="rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted disabled:opacity-50"
            >
              {t('benachrichtigungen.wer.jetztAbholen')}
            </button>
          )}
        </div>
      </Abschnitt>

      <Abschnitt
        titel={t('benachrichtigungen.wer.kanaeleTitel')}
        hinweis={t('benachrichtigungen.wer.kanaeleHinweis')}
        testid="wer-kanaele"
      >
        {u.core.kind === 'no-core' ? (
          <p className="text-sm text-content-muted">{t('benachrichtigungen.wer.ohneCore')}</p>
        ) : u.core.kind !== 'ok' ? (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {u.core.kind === 'outdated'
              ? t('benachrichtigungen.wer.coreZuAlt')
              : t('benachrichtigungen.wer.coreNichtErreichbar', { grund: u.core.reason ?? '' })}
          </p>
        ) : u.core.channels.length === 0 && u.core.rules.length === 0 ? (
          <p className="text-sm text-content-muted">{t('benachrichtigungen.wer.keineKanaele')}</p>
        ) : (
          <ul className="divide-y divide-edge">
            {u.core.channels.map((c) => (
              <Zeile
                key={`k-${c.name}`}
                testid="wer-kanal-zeile"
                was={
                  c.events.includes('*')
                    ? t('benachrichtigungen.wer.alleEreignisse')
                    : c.events.join(', ')
                }
                weg={
                  <>
                    {t('benachrichtigungen.wer.kanal', { name: c.name, plugin: c.plugin })}
                    {c.plugin === 'smtp' && (
                      <span className="ml-1 text-amber-700 dark:text-amber-400">
                        ({t('benachrichtigungen.wer.abgekuendigt')})
                      </span>
                    )}
                    {!c.active && ` (${t('benachrichtigungen.wer.inaktiv')})`}
                  </>
                }
                wer={t('benachrichtigungen.wer.kanalEmpfaenger')}
              />
            ))}
            {u.core.rules.map((r, i) => (
              <Zeile
                key={`r-${i}`}
                testid="wer-regel-zeile"
                was={<code>{r.event}</code>}
                weg={`${t('benachrichtigungen.wer.regel', { action: r.action })}${
                  r.active ? '' : ` (${t('benachrichtigungen.wer.inaktiv')})`
                }`}
                wer={t('benachrichtigungen.wer.regelEmpfaenger')}
              />
            ))}
          </ul>
        )}
      </Abschnitt>

      <Abschnitt
        titel={t('benachrichtigungen.wer.workflowsTitel')}
        hinweis={t('benachrichtigungen.wer.workflowsHinweis')}
        testid="wer-workflows"
      >
        {u.workflows.length === 0 ? (
          <p className="text-sm text-content-muted">{t('benachrichtigungen.wer.keineWorkflows')}</p>
        ) : (
          <ul className="divide-y divide-edge">
            {u.workflows.map((w) => (
              <Zeile
                key={`${w.id}-${w.pattern}`}
                testid="wer-workflow-zeile"
                was={<code>{w.pattern}</code>}
                weg={
                  <Link
                    to="/admin-global/workflows/$workflowId"
                    params={{ workflowId: String(w.id) }}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {w.name}
                  </Link>
                }
                wer={
                  w.active
                    ? t('benachrichtigungen.wer.workflowAktiv')
                    : t('benachrichtigungen.wer.inaktiv')
                }
              />
            ))}
          </ul>
        )}
      </Abschnitt>
    </AdminPageShell>
  );
}
