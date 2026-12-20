import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { kundenApps } from '../shared/anwender-apps.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AgentTestlauf from './AgentTestlauf.js';
import { agentenApi, cronInWorten, type AgentVoll, type AgentenRezept } from './agenten-api.js';

const SCHRITTE = ['ziel', 'werkzeuge', 'zeitplan', 'probe'] as const;
type Schritt = (typeof SCHRITTE)[number];

const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
const etikett = 'block text-xs text-content-muted mb-0.5';
const weiterKnopf =
  'rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50';
const nebenKnopf =
  'rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted disabled:opacity-50';

interface AgentEinrichtenProps {
  /** Set when the workspace stands on a page of an app: the agent then belongs to it. */
  appSlug: string | undefined;
  isAdmin: boolean;
  /** Names already taken, as far as the person can see them — the proposed name avoids them. */
  vergeben?: readonly string[];
  /** The agent that now exists — the workspace opens it. `null`: nothing was created. */
  onFertig: (name: string | null) => void;
}

/** The name of the recipe, or the first free `<name>-2`, `<name>-3` … */
export function freierName(basis: string, vergeben: readonly string[]): string {
  const belegt = new Set(vergeben);
  if (!belegt.has(basis)) return basis;
  for (let n = 2; ; n += 1) if (!belegt.has(`${basis}-${n}`)) return `${basis}-${n}`;
}

/**
 * **Guided setup of an agent in four steps** (ADR 0595): choose a
 * goal from a recipe, connect the tools of the app, pick a schedule, and watch a **dry run** — only
 * then is the schedule switched on, by the person and after she has seen what the agent would do.
 *
 * The setup adds no way of its own to create or change an agent: every step uses the route the
 * workspace uses, with its permission checks. What comes out is an ordinary agent; the ten tabs
 * edit it afterwards.
 *
 * The agent is created at the end of step 1, so that the later steps have something to work on.
 * Leaving early therefore leaves an agent behind — a harmless one: its schedule is off, and it has
 * no tools before step 2.
 */
export default function AgentEinrichten({
  appSlug,
  isAdmin,
  vergeben = [],
  onFertig,
}: AgentEinrichtenProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [schritt, setSchritt] = useState<Schritt>('ziel');
  const [rezeptKey, setRezeptKey] = useState<string | null>(null);
  const [name, setName] = useState('');
  // A name the person typed stays; a proposed one follows the recipe.
  const [nameVonHand, setNameVonHand] = useState(false);
  const [app, setApp] = useState(appSlug ?? '');
  const [verantwortlich, setVerantwortlich] = useState(
    useAuthStore.getState().user?.username ?? ''
  );
  const [modell, setModell] = useState('');
  const [agent, setAgent] = useState<AgentVoll | null>(null);
  const [werkzeuge, setWerkzeuge] = useState<number | null>(null);
  const [mitZeitplan, setMitZeitplan] = useState(false);
  const [cron, setCron] = useState('');
  const [zeitplanAn, setZeitplanAn] = useState(false);
  const [arbeitet, setArbeitet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const { data: rezepte } = useQuery({
    queryKey: ['agenten', 'rezepte'],
    queryFn: agentenApi.rezepte,
  });
  // Only an instance admin gets models to choose from (ADR 0588) — for a manager the list is empty.
  const { data: katalog } = useQuery({
    queryKey: ['agenten', 'katalog'],
    queryFn: agentenApi.katalog,
    enabled: isAdmin,
  });
  // The apps to choose from — the query the `AppShell` runs anyway (cache hit), reduced to the
  // customer's apps: a recipe reads the data of a business, and nobody builds on a built-in part
  // (ADR 0452). Whether the person may create an agent in the chosen one is decided by the server
  // when it is created.
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => kundenApps(r.data),
    enabled: !appSlug,
  });
  const rezept: AgentenRezept | undefined = rezepte?.find((r) => r.key === rezeptKey);

  const waehleRezept = (r: AgentenRezept) => {
    setRezeptKey(r.key);
    if (!nameVonHand || !name.trim()) setName(freierName(r.name, vergeben));
    setCron(r.cron);
  };

  const versuche = async (tun: () => Promise<void>) => {
    setArbeitet(true);
    setFehler(null);
    try {
      await tun();
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setArbeitet(false);
    }
  };

  const anlegen = () =>
    versuche(async () => {
      if (!rezept) return;
      await agentenApi.anlegen({
        name: name.trim(),
        profile_md: rezept.profile_md,
        playbook_md: rezept.playbook_md,
        output_schema: rezept.output_schema,
        responsible: verantwortlich.trim(),
        // The schedule travels as a suggestion and stays switched off (ADR 0448).
        heartbeat_cron: rezept.cron,
        heartbeat_enabled: false,
        ...(app.trim() ? { app_slug: app.trim() } : {}),
        ...(modell ? { model: modell } : {}),
      });
      setAgent(await agentenApi.holen(name.trim()));
      // The agent exists from here on — the list beside the setup shows it at once, also to
      // whoever leaves early.
      void qc.invalidateQueries({ queryKey: ['agenten', 'liste'] });
      setSchritt('werkzeuge');
    });

  const anschliessen = (freigeben = false): Promise<void> =>
    versuche(async () => {
      if (!agent) return;
      try {
        const r = await agentenApi.werkzeugkasten(agent.name, freigeben);
        setWerkzeuge(r.data.werkzeuge.length);
        setAgent(await agentenApi.holen(agent.name));
      } catch (e) {
        if ((e as { code?: string }).code === 'FEATURE_DISABLED' && !freigeben) {
          const ok = await confirm({
            title: t('agenten.kasten.freigebenTitel'),
            text: t('agenten.kasten.freigebenText', { app: agent.app_slug ?? '' }),
            tone: 'neutral',
          });
          if (ok) await anschliessen(true);
          return;
        }
        throw e;
      }
    });

  const zeitplanMerken = () =>
    versuche(async () => {
      if (!agent) return;
      await agentenApi.aendern(agent.name, {
        heartbeat_cron: mitZeitplan ? cron.trim() : null,
        heartbeat_enabled: false,
      });
      setAgent(await agentenApi.holen(agent.name));
      setSchritt('probe');
    });

  const einschalten = () =>
    versuche(async () => {
      if (!agent) return;
      await agentenApi.aendern(agent.name, { heartbeat_enabled: true });
      setZeitplanAn(true);
    });

  const zeitInWorten = cronInWorten(cron, t);
  const stufe = SCHRITTE.indexOf(schritt);

  return (
    <div className="max-w-2xl space-y-4" data-testid="agent-einrichten">
      <header>
        <h2 className="text-lg font-semibold text-content">{t('agenten.einrichten.titel')}</h2>
        <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {SCHRITTE.map((s, i) => (
            <li
              key={s}
              aria-current={s === schritt ? 'step' : undefined}
              className={
                s === schritt
                  ? 'font-semibold text-content'
                  : i < stufe
                    ? 'text-content'
                    : 'text-content-muted'
              }
            >
              {i + 1}. {t(`agenten.einrichten.schritt.${s}`)}
            </li>
          ))}
        </ol>
      </header>

      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}

      {schritt === 'ziel' && (
        <section className="space-y-3" data-testid="einrichten-ziel">
          <p className="text-sm text-content-muted">{t('agenten.einrichten.zielIntro')}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {(rezepte ?? []).map((r) => (
              <button
                key={r.key}
                type="button"
                aria-pressed={r.key === rezeptKey}
                data-testid={`rezept-${r.key}`}
                onClick={() => waehleRezept(r)}
                className={`rounded-lg border p-3 text-left text-sm ${r.key === rezeptKey ? 'border-accent ring-2 ring-accent' : 'border-edge hover:bg-surface-muted'}`}
              >
                <span className="block font-medium text-content">
                  {t(`agenten.rezepte.${r.key}.titel`)}
                </span>
                <span className="mt-1 block text-xs text-content-muted">
                  {t(`agenten.rezepte.${r.key}.beschreibung`)}
                </span>
              </button>
            ))}
          </div>
          <label className="block">
            <span className={etikett}>{t('agenten.feld.name')}</span>
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameVonHand(true);
              }}
              className={feld}
            />
          </label>
          <label className="block">
            <span className={etikett}>{t('agenten.einrichten.app')}</span>
            {!appSlug && apps && apps.length > 0 ? (
              <select
                value={app}
                data-testid="einrichten-app"
                onChange={(e) => setApp(e.target.value)}
                className={feld}
              >
                <option value="">{t('agenten.einrichten.appWaehlen')}</option>
                {apps.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={app}
                onChange={(e) => setApp(e.target.value)}
                disabled={!!appSlug}
                placeholder={t('agenten.appPflicht')}
                className={feld}
              />
            )}
          </label>
          <label className="block">
            <span className={etikett}>{t('agenten.feld.verantwortlich')}</span>
            <input
              value={verantwortlich}
              onChange={(e) => setVerantwortlich(e.target.value)}
              className={feld}
            />
          </label>
          {isAdmin ? (
            <label className="block">
              <span className={etikett}>{t('agenten.einrichten.modell')}</span>
              <select value={modell} onChange={(e) => setModell(e.target.value)} className={feld}>
                <option value="">{t('agenten.einrichten.modellWaehlen')}</option>
                {(katalog?.models ?? []).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-xs text-content-muted">{t('agenten.einrichten.modellVomAdmin')}</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={
                arbeitet ||
                !rezept ||
                !name.trim() ||
                !verantwortlich.trim() ||
                (rezept.brauchtApp && !app.trim())
              }
              onClick={() => void anlegen()}
              className={weiterKnopf}
            >
              {t('agenten.einrichten.anlegenWeiter')}
            </button>
            <button type="button" onClick={() => onFertig(null)} className={nebenKnopf}>
              {t('common.cancel')}
            </button>
          </div>
        </section>
      )}

      {schritt === 'werkzeuge' && agent && (
        <section className="space-y-3" data-testid="einrichten-werkzeuge">
          <p className="text-sm text-content">
            {t('agenten.einrichten.werkzeugeIntro', { app: agent.app_slug ?? '' })}
          </p>
          <p className="text-xs text-content-muted">{t('agenten.einrichten.werkzeugeGrenze')}</p>
          {werkzeuge === null ? (
            <button
              type="button"
              disabled={arbeitet || !agent.app_slug}
              onClick={() => void anschliessen()}
              className={nebenKnopf}
            >
              {t('agenten.kasten.anschliessen')}
            </button>
          ) : (
            <p role="status" className="text-sm text-content">
              {t('agenten.einrichten.werkzeugeFertig', { count: werkzeuge })}
            </p>
          )}
          <div>
            <button type="button" onClick={() => setSchritt('zeitplan')} className={weiterKnopf}>
              {t(
                werkzeuge === null ? 'agenten.einrichten.ohneWeiter' : 'agenten.einrichten.weiter'
              )}
            </button>
          </div>
        </section>
      )}

      {schritt === 'zeitplan' && agent && (
        <section className="space-y-3" data-testid="einrichten-zeitplan">
          <p className="text-sm text-content-muted">{t('agenten.einrichten.zeitplanIntro')}</p>
          <label className="flex items-start gap-2 text-sm text-content">
            <input
              type="radio"
              name="einrichten-zeitplan"
              checked={!mitZeitplan}
              onChange={() => setMitZeitplan(false)}
              className="mt-0.5"
            />
            <span>{t('agenten.einrichten.aufZuruf')}</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-content">
            <input
              type="radio"
              name="einrichten-zeitplan"
              checked={mitZeitplan}
              onChange={() => setMitZeitplan(true)}
              className="mt-0.5"
            />
            <span>
              {t('agenten.einrichten.nachZeitplan')}
              {zeitInWorten && (
                <span className="block text-xs text-content-muted">{zeitInWorten}</span>
              )}
            </span>
          </label>
          {mitZeitplan && (
            <label className="block">
              <span className={etikett}>{t('agenten.einrichten.cron')}</span>
              <input
                value={cron}
                onChange={(e) => setCron(e.target.value)}
                className={`${feld} font-mono`}
              />
            </label>
          )}
          <p className="text-xs text-content-muted">{t('agenten.einrichten.zeitplanSpaeter')}</p>
          <button
            type="button"
            disabled={arbeitet || (mitZeitplan && !cron.trim())}
            onClick={() => void zeitplanMerken()}
            className={weiterKnopf}
          >
            {t('agenten.einrichten.weiter')}
          </button>
        </section>
      )}

      {schritt === 'probe' && agent && (
        <section className="space-y-3" data-testid="einrichten-probe">
          {agent.model ? (
            <AgentTestlauf
              agent={agent}
              probe="immer"
              {...(rezept ? { vorgabe: t(`agenten.rezepte.${rezept.key}.aufgabe`) } : {})}
            />
          ) : (
            <p role="status" className="rounded border border-edge p-3 text-sm text-content">
              {t('agenten.einrichten.ohneModell')}
            </p>
          )}
          {agent.heartbeat_cron && (
            <div className="rounded border border-edge p-3 text-sm">
              {zeitplanAn ? (
                <p role="status" className="text-content">
                  {t('agenten.einrichten.zeitplanIstAn', {
                    zeit: cronInWorten(agent.heartbeat_cron, t) ?? agent.heartbeat_cron,
                  })}
                </p>
              ) : (
                <>
                  <p className="text-content">
                    {t('agenten.einrichten.zeitplanEinschaltenFrage', {
                      zeit: cronInWorten(agent.heartbeat_cron, t) ?? agent.heartbeat_cron,
                    })}
                  </p>
                  <button
                    type="button"
                    disabled={arbeitet}
                    onClick={() => void einschalten()}
                    className={`${nebenKnopf} mt-2`}
                  >
                    {t('agenten.einrichten.zeitplanEinschalten')}
                  </button>
                </>
              )}
            </div>
          )}
          <button type="button" onClick={() => onFertig(agent.name)} className={weiterKnopf}>
            {t('agenten.einrichten.fertig')}
          </button>
        </section>
      )}
    </div>
  );
}
