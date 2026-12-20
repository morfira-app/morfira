import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AgentDetail from './AgentDetail.js';
import AgentEinrichten from './AgentEinrichten.js';
import { agentenApi, type AgentKurz } from './agenten-api.js';

interface Knoten {
  agent: AgentKurz;
  kinder: Knoten[];
}

function baum(agenten: AgentKurz[]): Knoten[] {
  const namen = new Set(agenten.map((a) => a.name));
  const nach = new Map<string, Knoten>(agenten.map((a) => [a.name, { agent: a, kinder: [] }]));
  const wurzeln: Knoten[] = [];
  for (const k of nach.values()) {
    const p = k.agent.parent;
    if (p && namen.has(p)) nach.get(p)!.kinder.push(k);
    else wurzeln.push(k);
  }
  const sort = (l: Knoten[]) => {
    l.sort((a, b) => a.agent.name.localeCompare(b.agent.name));
    l.forEach((k) => sort(k.kinder));
    return l;
  };
  return sort(wurzeln);
}

/**
 * **Agent workspace** (Apps ADR 0510): on the left the
 * agents as a hierarchy, on the right the selected one with tabs. Who sees and may do what is decided by the
 * server (admin everything, app manager the agents of their app, each person their personal ones) —
 * `appSlug` additionally narrows the view to one app (element in an app).
 */
export default function AgentenArbeitsplatz({ appSlug }: { appSlug?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  // `?agent=<name>` opens this agent right away — the jump from the overview element (ADR 0594).
  const [gewaehlt, setGewaehlt] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('agent')
  );
  // `&reiter=regeln&werkzeug=<tool>` — the jump from a rule suggestion of the overview (ADR 0598);
  // it applies to the agent named in the address only.
  const [sprung] = useState(() => {
    const q = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
    return { agent: q.get('agent'), reiter: q.get('reiter'), werkzeug: q.get('werkzeug') };
  });
  const [neu, setNeu] = useState(false);
  const [einrichten, setEinrichten] = useState(false);
  const [ableiten, setAbleiten] = useState<AgentKurz | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);
  const confirm = useConfirm();
  /** Runs a switch away from the open agent — after asking, if its draft is not saved. */
  const switchTo = (action: () => void) => {
    void (async () => {
      if (
        draftDirty &&
        !(await confirm({ text: t('agenten.entwurfVerwerfen'), tone: 'neutral' }))
      ) {
        return;
      }
      action();
    })();
  };
  const { data, isLoading, error } = useQuery({
    queryKey: ['agenten', 'liste'],
    queryFn: () => agentenApi.liste(),
  });

  const sichtbar = useMemo(
    () => (data?.agents ?? []).filter((a) => !appSlug || a.app_slug === appSlug),
    [data, appSlug]
  );
  const gruppen = useMemo(
    () => ({
      team: baum(sichtbar.filter((a) => !a.owner && !a.is_template)),
      vorlagen: sichtbar.filter((a) => a.is_template),
      meine: sichtbar.filter((a) => a.owner),
    }),
    [sichtbar]
  );

  if (isLoading) return <p className="text-sm text-content-muted">{t('agenten.laedt')}</p>;
  if (error) {
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {apiErrorLine(error, t)}
      </p>
    );
  }

  const zeile = (a: AgentKurz, tiefe = 0) => (
    <button
      key={a.name}
      type="button"
      onClick={() => {
        if (a.name === gewaehlt) return;
        switchTo(() => {
          setGewaehlt(a.name);
          setNeu(false);
        });
      }}
      style={{ paddingLeft: `${0.5 + tiefe * 1}rem` }}
      className={`flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-sm ${gewaehlt === a.name ? 'bg-surface-muted font-medium text-content' : 'text-content hover:bg-surface-muted'}`}
    >
      <span aria-hidden>{tiefe > 0 ? '└' : '🤖'}</span>
      <span className="truncate">{a.name}</span>
      {a.paused && <span className="text-xs text-amber-700 dark:text-amber-300">⏸</span>}
      {!a.active && <span className="text-xs text-content-muted">({t('agenten.aus')})</span>}
      {a.heartbeat_enabled && (
        <span className="text-xs" title={a.heartbeat_cron ?? ''}>
          ⏱
        </span>
      )}
      {a.playbook_suggestion && (
        <span className="text-xs" title={t('agenten.vorschlag.titel')}>
          💡
        </span>
      )}
    </button>
  );
  const zweig = (k: Knoten, tiefe: number): React.ReactNode[] => [
    zeile(k.agent, tiefe),
    ...k.kinder.flatMap((c) => zweig(c, tiefe + 1)),
  ];

  return (
    <div className="flex flex-col gap-4 md:flex-row" data-testid="agenten-arbeitsplatz">
      <aside className="w-full shrink-0 space-y-4 md:w-64">
        {!data?.agentsEnabled && (
          <p
            role="status"
            className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
          >
            {t('aufsicht.agenten.abgeschaltet')}
          </p>
        )}
        <button
          type="button"
          onClick={() =>
            switchTo(() => {
              setNeu(true);
              setEinrichten(false);
              setGewaehlt(null);
            })
          }
          className="w-full rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast"
        >
          + {t('agenten.neu')}
        </button>
        <button
          type="button"
          data-testid="agent-einrichten-start"
          onClick={() =>
            switchTo(() => {
              setEinrichten(true);
              setNeu(false);
              setGewaehlt(null);
            })
          }
          className="w-full rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted"
        >
          {t('agenten.einrichten.start')}
        </button>
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase text-content-muted">
            {t('agenten.gruppe.team')}
          </h3>
          {gruppen.team.length === 0 && (
            <p className="text-xs text-content-muted">{t('agenten.keine')}</p>
          )}
          {gruppen.team.flatMap((k) => zweig(k, 0))}
        </section>
        {gruppen.vorlagen.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase text-content-muted">
              {t('agenten.gruppe.vorlagen')}
            </h3>
            {gruppen.vorlagen.map((a) => (
              <div key={a.name} className="flex items-center gap-1">
                <div className="min-w-0 flex-1">{zeile(a)}</div>
                {data?.persoenlichErlaubt && (
                  <button
                    type="button"
                    onClick={() => setAbleiten(a)}
                    className="whitespace-nowrap text-xs text-accent"
                  >
                    {t('agenten.ableiten')}
                  </button>
                )}
              </div>
            ))}
          </section>
        )}
        {gruppen.meine.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase text-content-muted">
              {t('agenten.gruppe.persoenlich')}
            </h3>
            {gruppen.meine.map((a) => zeile(a))}
          </section>
        )}
        {isAdmin && !appSlug && <Einstellungen />}
      </aside>
      <main className="min-w-0 flex-1">
        {neu && (
          <NeuerAgent
            appSlug={appSlug}
            isAdmin={isAdmin}
            onAngelegt={(name) => {
              setNeu(false);
              setGewaehlt(name);
              void qc.invalidateQueries({ queryKey: ['agenten'] });
            }}
          />
        )}
        {einrichten && (
          <AgentEinrichten
            appSlug={appSlug}
            isAdmin={isAdmin}
            vergeben={(data?.agents ?? []).map((a) => a.name)}
            onFertig={(name) => {
              setEinrichten(false);
              if (name) setGewaehlt(name);
              void qc.invalidateQueries({ queryKey: ['agenten'] });
            }}
          />
        )}
        {!neu && !einrichten && gewaehlt && (
          <AgentDetail
            key={gewaehlt}
            name={gewaehlt}
            alle={data?.agents ?? []}
            isAdmin={isAdmin}
            zeitzone={data?.zeitzone ?? 'UTC'}
            onGeloescht={() => setGewaehlt(null)}
            onDirtyChange={setDraftDirty}
            {...(sprung.agent === gewaehlt
              ? {
                  startReiter: sprung.reiter ?? undefined,
                  regelWerkzeug: sprung.werkzeug ?? undefined,
                }
              : {})}
          />
        )}
        {!neu && !einrichten && !gewaehlt && (
          <p className="text-sm text-content-muted">{t('agenten.waehlen')}</p>
        )}
      </main>
      {ableiten && (
        <Ableiten
          vorlage={ableiten}
          onFertig={(name) => {
            setAbleiten(null);
            if (name) {
              setGewaehlt(name);
              void qc.invalidateQueries({ queryKey: ['agenten'] });
            }
          }}
        />
      )}
    </div>
  );
}

function NeuerAgent({
  appSlug,
  isAdmin,
  onAngelegt,
}: {
  appSlug: string | undefined;
  isAdmin: boolean;
  onAngelegt: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [app, setApp] = useState(appSlug ?? '');
  const [profil, setProfil] = useState('');
  const [verantwortlich, setVerantwortlich] = useState(
    useAuthStore.getState().user?.username ?? ''
  );
  const [fehler, setFehler] = useState<string | null>(null);
  const anlegen = async () => {
    setFehler(null);
    try {
      await agentenApi.anlegen({
        name: name.trim(),
        profile_md: profil,
        responsible: verantwortlich.trim(),
        ...(app.trim() ? { app_slug: app.trim() } : {}),
      });
      onAngelegt(name.trim());
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };
  return (
    <div className="max-w-lg space-y-3" data-testid="agent-neu">
      <h2 className="text-lg font-semibold text-content">{t('agenten.neu')}</h2>
      <label className="block text-sm">
        <span className="text-xs text-content-muted">{t('agenten.feld.name')}</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded border border-edge bg-surface px-2 py-1"
        />
      </label>
      <label className="block text-sm">
        <span className="text-xs text-content-muted">{t('agenten.feld.profil')}</span>
        <textarea
          value={profil}
          onChange={(e) => setProfil(e.target.value)}
          rows={3}
          className="w-full rounded border border-edge bg-surface px-2 py-1"
        />
      </label>
      <label className="block text-sm">
        <span className="text-xs text-content-muted">{t('agenten.feld.verantwortlich')}</span>
        <input
          value={verantwortlich}
          onChange={(e) => setVerantwortlich(e.target.value)}
          className="w-full rounded border border-edge bg-surface px-2 py-1"
        />
      </label>
      <label className="block text-sm">
        <span className="text-xs text-content-muted">{t('agenten.feld.app')}</span>
        <input
          value={app}
          onChange={(e) => setApp(e.target.value)}
          disabled={!!appSlug}
          placeholder={isAdmin ? t('agenten.appLeerHeisstInstanz') : t('agenten.appPflicht')}
          className="w-full rounded border border-edge bg-surface px-2 py-1"
        />
      </label>
      {fehler && (
        <p role="alert" className="text-sm text-red-600">
          {fehler}
        </p>
      )}
      <button
        type="button"
        onClick={() => void anlegen()}
        disabled={!name.trim()}
        className="rounded bg-accent px-3 py-1.5 text-sm text-accent-contrast disabled:opacity-50"
      >
        {t('agenten.anlegen')}
      </button>
      <p className="text-xs text-content-muted">{t('agenten.neuHinweis')}</p>
    </div>
  );
}

function Ableiten({
  vorlage,
  onFertig,
}: {
  vorlage: AgentKurz;
  onFertig: (name: string | null) => void;
}) {
  const { t } = useTranslation();
  const [kurz, setKurz] = useState('');
  const [anweisung, setAnweisung] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const { data: detail } = useQuery({
    queryKey: ['agenten', 'detail', vorlage.name],
    queryFn: () => agentenApi.holen(vorlage.name),
  });
  const [variablen, setVariablen] = useState<Record<string, string>>({});
  const los = async () => {
    setFehler(null);
    try {
      const r = await agentenApi.ableiten(vorlage.name, {
        name: kurz.trim(),
        instructions: anweisung,
        variables: Object.fromEntries(Object.entries(variablen).filter(([, v]) => v !== '')),
      });
      onFertig(String((r.data as { name?: string }).name ?? ''));
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };
  return (
    <div
      role="dialog"
      aria-modal
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="w-full max-w-lg space-y-3 rounded-lg bg-surface p-4 shadow-lg">
        <h2 className="text-base font-semibold text-content">
          {t('agenten.ableitenTitel', { vorlage: vorlage.name })}
        </h2>
        <p className="text-xs text-content-muted">{t('agenten.ableitenIntro')}</p>
        <input
          value={kurz}
          onChange={(e) => setKurz(e.target.value.toLowerCase())}
          placeholder={t('agenten.ableitenName')}
          className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm"
        />
        <textarea
          value={anweisung}
          onChange={(e) => setAnweisung(e.target.value)}
          rows={3}
          placeholder={t('agenten.ableitenAnweisung')}
          className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm"
        />
        {(detail?.parameters ?? []).map((p) => (
          <label key={p.name} className="block text-xs text-content-muted">
            {p.name}
            {p.mode === 'choice' ? (
              <select
                value={variablen[p.name] ?? ''}
                onChange={(e) => setVariablen((v) => ({ ...v, [p.name]: e.target.value }))}
                className="mt-0.5 w-full rounded border border-edge bg-surface px-2 py-1 text-sm"
              >
                <option value="">{String(p.default ?? '')}</option>
                {(p.choices ?? []).map((c) => (
                  <option key={String(c)} value={String(c)}>
                    {String(c)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={variablen[p.name] ?? ''}
                onChange={(e) => setVariablen((v) => ({ ...v, [p.name]: e.target.value }))}
                placeholder={String(p.default ?? '')}
                className="mt-0.5 w-full rounded border border-edge bg-surface px-2 py-1 text-sm"
              />
            )}
          </label>
        ))}
        {fehler && (
          <p role="alert" className="text-sm text-red-600">
            {fehler}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onFertig(null)}
            className="rounded border border-edge px-3 py-1.5 text-sm"
          >
            {t('common.cancel', 'Abbrechen')}
          </button>
          <button
            type="button"
            onClick={() => void los()}
            disabled={!kurz.trim()}
            className="rounded bg-accent px-3 py-1.5 text-sm text-accent-contrast disabled:opacity-50"
          >
            {t('agenten.ableiten')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Einstellungen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['agenten', 'einstellungen'],
    queryFn: () => agentenApi.einstellungen(),
  });
  return (
    <section className="border-t border-edge pt-3 text-xs">
      <label className="flex items-start gap-1.5 text-content">
        <input
          type="checkbox"
          checked={data?.persoenlich ?? false}
          onChange={(e) =>
            void agentenApi
              .einstellungenSetzen(e.target.checked)
              .then(() => qc.invalidateQueries({ queryKey: ['agenten'] }))
          }
        />
        <span>
          {t('agenten.persoenlichErlauben')}
          <span className="block text-content-muted">{t('agenten.persoenlichHinweis')}</span>
        </span>
      </label>
    </section>
  );
}
