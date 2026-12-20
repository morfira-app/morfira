import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import { useWarnBeforeUnload } from '../../lib/use-warn-before-unload.js';

import { useConfirm } from '../shared/ConfirmProvider.js';
import AgentLaeufe from './AgentLaeufe.js';
import AgentRegeln from './AgentRegeln.js';
import AgentTestlauf from './AgentTestlauf.js';
import {
  agentenApi,
  cronInWorten,
  felderAusSchema,
  schemaAusFeldern,
  type AgentKurz,
  type AgentPrompt,
  type AgentVoll,
  type AgentWerkzeug,
  type ParamRegel,
  type SchemaFeld,
} from './agenten-api.js';

const REITER = [
  'steckbrief',
  'anweisung',
  'werkzeuge',
  'wissen',
  'zeitplan',
  'ausgabe',
  'parameter',
  'regeln',
  'test',
  'laeufe',
] as const;
type Reiter = (typeof REITER)[number];

const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
const etikett = 'block text-xs text-content-muted mb-0.5';

const KATEGORIE_FARBE: Record<string, string> = {
  read: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  internal_write: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  external_write: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
};

/**
 * Detail of an agent in the workspace (ADR 0510): forms instead of JSON, tools
 * with a visible approval requirement, output as a field editor, grant of the parameters (phase 5), test run
 * and runs. Anyone who may not edit sees everything read-only.
 *
 * A **personal** agent (ADR 0545) shows the tabs read-only for everyone — they are the template —
 * and above them what belongs to the person: own instruction, released details, pause. Only that is
 * saved, too.
 */
export default function AgentDetail({
  name,
  alle,
  isAdmin,
  zeitzone = 'UTC',
  onGeloescht,
  startReiter,
  regelWerkzeug,
  onDirtyChange,
}: {
  name: string;
  alle: AgentKurz[];
  isAdmin: boolean;
  /** Time zone in which the core reads the schedules (Core ADR-093). */
  zeitzone?: string;
  onGeloescht: () => void;
  /** The tab to open with — the jump from a rule suggestion of the overview (ADR 0598). */
  startReiter?: string | undefined;
  /** The tool a rule is suggested for (Core ADR-119). */
  regelWerkzeug?: string | undefined;
  /** Reports whether the draft differs from the saved agent — the workspace asks before switching. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [reiter, setReiter] = useState<Reiter>(
    (REITER as readonly string[]).includes(startReiter ?? '')
      ? (startReiter as Reiter)
      : 'steckbrief'
  );
  const { data: agent, error } = useQuery({
    queryKey: ['agenten', 'detail', name],
    queryFn: () => agentenApi.holen(name),
  });
  const darf = agent?.darfBearbeiten ?? false;
  const { data: katalog } = useQuery({
    queryKey: ['agenten', 'katalog'],
    queryFn: () => agentenApi.katalog(),
    enabled: darf,
    retry: false,
  });

  const [entwurf, setEntwurf] = useState<AgentVoll | null>(null);
  const [schemaFelder, setSchemaFelder] = useState<SchemaFeld[] | null>(null);
  const [schemaJson, setSchemaJson] = useState('');
  const [variablenText, setVariablenText] = useState('');
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  useEffect(() => {
    if (!agent) return;
    setEntwurf(agent);
    setSchemaFelder(felderAusSchema(agent.output_schema));
    setSchemaJson(JSON.stringify(agent.output_schema ?? {}, null, 2));
    setVariablenText(JSON.stringify(agent.variables ?? {}, null, 2));
    setMeldung(null);
    setFehler(null);
  }, [agent]);

  const kinder = useMemo(
    () => alle.filter((a) => a.parent === name).map((a) => a.name),
    [alle, name]
  );

  // Unsaved draft: switching the agent or closing the tab asks first (README limitation, fixed
  // 2026-12 — the draft lived only here and was dropped without a word).
  const dirty = useMemo(
    () =>
      !!agent &&
      !!entwurf &&
      (JSON.stringify(entwurf) !== JSON.stringify(agent) ||
        schemaJson !== JSON.stringify(agent.output_schema ?? {}, null, 2) ||
        variablenText !== JSON.stringify(agent.variables ?? {}, null, 2) ||
        JSON.stringify(schemaFelder) !== JSON.stringify(felderAusSchema(agent.output_schema))),
    [agent, entwurf, schemaJson, variablenText, schemaFelder]
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useWarnBeforeUnload(dirty);

  if (error) return <p className="text-sm text-red-600">{apiErrorLine(error, t)}</p>;
  if (!agent || !entwurf) return <p className="text-sm text-content-muted">{t('agenten.laedt')}</p>;

  const setze = (patch: Partial<AgentVoll>) => setEntwurf((e) => (e ? { ...e, ...patch } : e));

  const speichern = async () => {
    setSpeichert(true);
    setFehler(null);
    setMeldung(null);
    try {
      if (entwurf.owner) {
        // Only what belongs to the person — the server rejects everything else anyway (ADR 0545).
        await agentenApi.aendern(name, {
          personal_instructions: entwurf.personal_instructions ?? '',
          variables: entwurf.variables,
          paused: entwurf.paused,
        });
        setMeldung(t('agenten.gespeichert'));
        await qc.invalidateQueries({ queryKey: ['agenten'] });
        return;
      }
      let variables: Record<string, unknown>;
      try {
        variables = variablenText.trim()
          ? (JSON.parse(variablenText) as Record<string, unknown>)
          : {};
      } catch {
        throw new Error(t('agenten.fehler.variablenJson'));
      }
      let output_schema: Record<string, unknown>;
      if (schemaFelder !== null) output_schema = schemaAusFeldern(schemaFelder);
      else {
        try {
          output_schema = schemaJson.trim()
            ? (JSON.parse(schemaJson) as Record<string, unknown>)
            : {};
        } catch {
          throw new Error(t('agenten.fehler.schemaJson'));
        }
      }
      const body: Record<string, unknown> = {
        parent: entwurf.parent || null,
        model: entwurf.model || null,
        profile_md: entwurf.profile_md,
        playbook_md: entwurf.playbook_md,
        variables,
        temperature: entwurf.temperature,
        max_iterations: entwurf.max_iterations,
        max_tokens_per_day: entwurf.max_tokens_per_day,
        output_schema,
        routing_keywords: entwurf.routing_keywords,
        pre_search: entwurf.pre_search,
        heartbeat_cron: entwurf.heartbeat_cron || null,
        heartbeat_enabled: entwurf.heartbeat_enabled,
        reflection_enabled: entwurf.reflection_enabled,
        prompts: entwurf.prompts.map((p, i) => ({ ...p, order_index: i })),
        tools: entwurf.tools,
        skills: entwurf.skills,
        collections: entwurf.collections,
        mcp_servers: entwurf.mcp_servers,
        active: entwurf.active,
        paused: entwurf.paused,
        responsible: entwurf.responsible ?? '',
        param_policy: entwurf.param_policy,
        ...(isAdmin ? { app_slug: entwurf.app_slug ?? '', is_template: entwurf.is_template } : {}),
      };
      await agentenApi.aendern(name, body);
      setMeldung(t('agenten.gespeichert'));
      await qc.invalidateQueries({ queryKey: ['agenten'] });
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setSpeichert(false);
    }
  };

  const loeschen = async () => {
    const ok = await confirm({
      title: t('agenten.loeschenTitel'),
      text: t('agenten.loeschenText', { name }),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await agentenApi.loeschen(name);
      await qc.invalidateQueries({ queryKey: ['agenten'] });
      onGeloescht();
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };

  const vorschlagUebernehmen = async () => {
    try {
      await agentenApi.vorschlagUebernehmen(name);
      await qc.invalidateQueries({ queryKey: ['agenten'] });
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };

  const werkzeugkasten = async (freigeben = false): Promise<void> => {
    setFehler(null);
    setMeldung(null);
    try {
      const r = await agentenApi.werkzeugkasten(name, freigeben);
      setMeldung(
        t('agenten.kasten.fertig', { anzahl: r.data.werkzeuge.length, server: r.data.server })
      );
      await qc.invalidateQueries({ queryKey: ['agenten'] });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'FEATURE_DISABLED' && !freigeben) {
        const ok = await confirm({
          title: t('agenten.kasten.freigebenTitel'),
          text: t('agenten.kasten.freigebenText', { app: agent?.app_slug ?? '' }),
        });
        if (ok) await werkzeugkasten(true);
        return;
      }
      setFehler(apiErrorLine(e, t));
    }
  };

  const werkzeugAn = (tool: string): AgentWerkzeug | undefined =>
    entwurf.tools.find((w) => w.tool === tool);
  const schalteWerkzeug = (tool: string, an: boolean) =>
    setze({
      tools: an
        ? [
            ...entwurf.tools,
            // Checked again: as it was — an app manager may only keep it (ADR 0588).
            agent.tools.find((w) => w.tool === tool) ?? {
              tool,
              config_override: {},
              require_approval: false,
            },
          ]
        : entwurf.tools.filter((w) => w.tool !== tool),
    });
  // ADR 0588: Permissions (tools, knowledge, MCP servers, model) are granted by the instance admin. An
  // app manager only sees what the agent already has, and can take it away.
  const vergibt = isAdmin;
  const alsWerkzeug = (w: AgentWerkzeug) => ({
    name: w.tool,
    description: '',
    kind: '',
    category: null,
    requires_approval: false,
    active: true,
  });
  const werkzeugListe = vergibt
    ? (katalog?.tools ?? entwurf.tools.map(alsWerkzeug))
    : agent.tools.map(alsWerkzeug);
  const mcpListe = vergibt
    ? (katalog?.mcp_servers.map((s) => s.name) ?? entwurf.mcp_servers)
    : agent.mcp_servers;
  const wissenListe = vergibt ? (katalog?.collections ?? entwurf.collections) : agent.collections;
  const skillListe = vergibt ? (katalog?.skills ?? entwurf.skills) : agent.skills;
  const modellListe = vergibt
    ? (katalog?.models ?? (entwurf.model ? [entwurf.model] : []))
    : agent.model
      ? [agent.model]
      : [];
  const toggle = (liste: string[], wert: string, an: boolean) =>
    an ? [...new Set([...liste, wert])] : liste.filter((x) => x !== wert);

  const variablenNamen = (() => {
    try {
      return Object.keys(JSON.parse(variablenText || '{}') as object);
    } catch {
      return Object.keys(entwurf.variables ?? {});
    }
  })();

  const persoenlich = !!agent.owner;
  // The tabs of a personal agent are the template — read-only for everyone.
  const nurLesen = !darf || persoenlich;
  const cronWorte = entwurf.heartbeat_cron ? cronInWorten(entwurf.heartbeat_cron, t) : null;
  const cronText = cronWorte ? `${cronWorte} (${zeitzone})` : null;

  return (
    <div className="space-y-4" data-testid="agent-detail">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-content">{agent.name}</h2>
          <p className="text-xs text-content-muted">
            {[
              agent.app_slug ? t('agenten.gehoertApp', { app: agent.app_slug }) : null,
              agent.owner ? t('agenten.persoenlichVon', { wer: agent.owner }) : null,
              agent.is_template ? t('agenten.vorlage') : null,
              agent.template_of ? t('agenten.ausVorlage', { vorlage: agent.template_of }) : null,
              agent.expires_at
                ? t('agenten.laeuftAb', {
                    datum: new Date(agent.expires_at).toLocaleDateString(locale),
                  })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {darf && (
          <div className="flex gap-2">
            {agent.owner && (
              <button
                type="button"
                onClick={() =>
                  void agentenApi
                    .verlaengern(name)
                    .then(() => qc.invalidateQueries({ queryKey: ['agenten'] }))
                }
                className="rounded border border-edge px-3 py-1.5 text-sm text-content"
              >
                {t('agenten.verlaengern')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void loeschen()}
              className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
            >
              {t('agenten.loeschen')}
            </button>
            <button
              type="button"
              onClick={() => void speichern()}
              disabled={speichert}
              className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
            >
              {t('agenten.speichern')}
            </button>
          </div>
        )}
      </div>

      {agent.playbook_suggestion && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950">
          <p className="font-medium text-amber-900 dark:text-amber-100">
            {t('agenten.vorschlag.titel')}
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 text-xs text-content">
              {agent.playbook_md || '—'}
            </pre>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 text-xs text-content">
              {agent.playbook_suggestion}
            </pre>
          </div>
          {darf && (
            <button
              type="button"
              onClick={() => void vorschlagUebernehmen()}
              className="mt-2 rounded bg-accent px-3 py-1 text-sm text-accent-contrast"
            >
              {t('agenten.vorschlag.uebernehmen')}
            </button>
          )}
        </div>
      )}

      {persoenlich && (
        <fieldset
          disabled={!darf}
          className="space-y-3 rounded border border-edge p-3"
          data-testid="agent-eigen"
        >
          <legend className="px-1 text-sm font-medium text-content">
            {t('agenten.eigen.titel')}
          </legend>
          <p className="text-xs text-content-muted">
            {t('agenten.eigen.hinweis', { vorlage: agent.template_of ?? '—' })}
          </p>
          <label className="block">
            <span className={etikett}>{t('agenten.eigen.anweisung')}</span>
            <textarea
              value={entwurf.personal_instructions ?? ''}
              onChange={(e) => setze({ personal_instructions: e.target.value })}
              rows={3}
              maxLength={4000}
              className={feld}
            />
            <span className="text-xs text-content-muted">{t('agenten.eigen.anweisungHilfe')}</span>
          </label>
          {(agent.parameters ?? []).map((p) => (
            <label key={p.name} className="block">
              <span className={etikett}>{p.name}</span>
              {p.mode === 'choice' ? (
                <select
                  value={String(entwurf.variables[p.name] ?? '')}
                  onChange={(e) =>
                    setze({ variables: { ...entwurf.variables, [p.name]: e.target.value } })
                  }
                  className={feld}
                >
                  {(p.choices ?? []).map((c) => (
                    <option key={String(c)} value={String(c)}>
                      {String(c)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={String(entwurf.variables[p.name] ?? '')}
                  onChange={(e) =>
                    setze({ variables: { ...entwurf.variables, [p.name]: e.target.value } })
                  }
                  maxLength={2000}
                  className={feld}
                />
              )}
            </label>
          ))}
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={entwurf.paused}
              onChange={(e) => setze({ paused: e.target.checked })}
            />
            {t('agenten.feld.pausiert')}
          </label>
          <p className="text-xs text-content-muted">{t('agenten.eigen.start')}</p>
        </fieldset>
      )}

      <nav className="flex flex-wrap gap-1 border-b border-edge" role="tablist">
        {REITER.map((r) => (
          <button
            key={r}
            type="button"
            role="tab"
            aria-selected={reiter === r}
            onClick={() => setReiter(r)}
            className={`px-3 py-1.5 text-sm ${reiter === r ? 'border-b-2 border-accent font-medium text-content' : 'text-content-muted'}`}
          >
            {t(`agenten.reiter.${r}`)}
          </button>
        ))}
      </nav>

      {meldung && (
        <p role="status" className="text-sm text-green-700 dark:text-green-300">
          {meldung}
        </p>
      )}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}

      <fieldset disabled={nurLesen} className="space-y-3">
        {reiter === 'steckbrief' && agent.autonomy && (
          <p
            className="mb-3 rounded border border-edge p-2 text-sm text-content"
            data-testid="agent-autonomie"
          >
            <span className="font-medium">
              {t(`agentOverview.stufe.${agent.autonomy.level}.name`, {
                defaultValue: agent.autonomy.level,
              })}
            </span>
            <span className="block text-xs text-content-muted">
              {t(`agentOverview.stufe.${agent.autonomy.level}.hilfe`, { defaultValue: '' })}
              {agent.autonomy.outward_tools.length > 0 &&
                ` ${t('agenten.autonomie.nachAussen', { werkzeuge: agent.autonomy.outward_tools.join(', ') })}`}
            </span>
          </p>
        )}
        {reiter === 'steckbrief' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={etikett}>{t('agenten.feld.profil')}</span>
              <textarea
                value={entwurf.profile_md}
                onChange={(e) => setze({ profile_md: e.target.value })}
                rows={3}
                className={feld}
              />
            </label>
            <label>
              <span className={etikett}>{t('agenten.feld.verantwortlich')}</span>
              <input
                value={entwurf.responsible ?? ''}
                onChange={(e) => setze({ responsible: e.target.value })}
                className={feld}
              />
            </label>
            <label>
              <span className={etikett}>{t('agenten.feld.modell')}</span>
              <select
                value={entwurf.model ?? ''}
                onChange={(e) => setze({ model: e.target.value || null })}
                disabled={!vergibt}
                title={vergibt ? undefined : t('agenten.nurAdminVergibt')}
                className={feld}
              >
                <option value="">—</option>
                {modellListe.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={etikett}>{t('agenten.feld.untersteht')}</span>
              <select
                value={entwurf.parent ?? ''}
                onChange={(e) => setze({ parent: e.target.value || null })}
                className={feld}
              >
                <option value="">{t('agenten.oberste')}</option>
                {alle
                  .filter((a) => a.name !== name && !a.owner)
                  // ADR 0588: An app manager only files agents under agents of their app.
                  .filter(
                    (a) =>
                      vergibt ||
                      a.name === agent.parent ||
                      (!a.is_template && !!a.app_slug && a.app_slug === entwurf.app_slug)
                  )
                  .map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
            {isAdmin && (
              <label>
                <span className={etikett}>{t('agenten.feld.app')}</span>
                <input
                  value={entwurf.app_slug ?? ''}
                  onChange={(e) => setze({ app_slug: e.target.value })}
                  className={feld}
                />
              </label>
            )}
            <div className="flex flex-wrap gap-4 sm:col-span-2 text-sm text-content">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entwurf.active}
                  onChange={(e) => setze({ active: e.target.checked })}
                />
                {t('agenten.feld.aktiv')}
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entwurf.paused}
                  onChange={(e) => setze({ paused: e.target.checked })}
                />
                {t('agenten.feld.pausiert')}
              </label>
              {isAdmin && !entwurf.owner && (
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={entwurf.is_template}
                    onChange={(e) => setze({ is_template: e.target.checked })}
                  />
                  {t('agenten.feld.vorlage')}
                </label>
              )}
            </div>
          </div>
        )}

        {reiter === 'anweisung' && (
          <div className="space-y-3">
            <label className="block">
              <span className={etikett}>{t('agenten.feld.playbook')}</span>
              <textarea
                value={entwurf.playbook_md ?? ''}
                onChange={(e) => setze({ playbook_md: e.target.value })}
                rows={8}
                className={feld}
              />
            </label>
            <div>
              <span className={etikett}>{t('agenten.feld.prompts')}</span>
              <ul className="space-y-2">
                {entwurf.prompts.map((p, i) => (
                  <li key={i} className="flex gap-2">
                    <select
                      value={p.type}
                      onChange={(e) =>
                        setze({
                          prompts: entwurf.prompts.map((x, j) =>
                            j === i ? { ...x, type: e.target.value as AgentPrompt['type'] } : x
                          ),
                        })
                      }
                      className="rounded border border-edge bg-surface px-2 text-sm"
                    >
                      {(['system', 'context', 'example', 'constraint'] as const).map((typ) => (
                        <option key={typ} value={typ}>
                          {t(`agenten.prompt.${typ}`)}
                        </option>
                      ))}
                    </select>
                    <textarea
                      value={p.content}
                      onChange={(e) =>
                        setze({
                          prompts: entwurf.prompts.map((x, j) =>
                            j === i ? { ...x, content: e.target.value } : x
                          ),
                        })
                      }
                      rows={2}
                      className={feld}
                    />
                    <button
                      type="button"
                      onClick={() => setze({ prompts: entwurf.prompts.filter((_, j) => j !== i) })}
                      className="text-sm text-red-600"
                      aria-label={t('agenten.entfernen')}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() =>
                  setze({
                    prompts: [
                      ...entwurf.prompts,
                      { type: 'constraint', content: '', order_index: entwurf.prompts.length },
                    ],
                  })
                }
                className="mt-2 text-sm text-accent"
              >
                + {t('agenten.promptHinzu')}
              </button>
            </div>
            <label className="block">
              <span className={etikett}>{t('agenten.feld.variablen')}</span>
              <textarea
                value={variablenText}
                onChange={(e) => setVariablenText(e.target.value)}
                rows={4}
                className={`${feld} font-mono`}
              />
            </label>
          </div>
        )}

        {reiter === 'werkzeuge' && (
          <div className="space-y-3">
            <p className="text-sm text-content-muted">{t('agenten.werkzeugeIntro')}</p>
            {darf && !vergibt && !persoenlich && (
              <p className="text-sm text-content-muted" data-testid="nur-admin-vergibt">
                {t('agenten.nurAdminVergibt')}
              </p>
            )}
            {darf && agent.app_slug && !persoenlich && (
              <div className="rounded border border-edge p-3 text-sm">
                <p className="text-content">{t('agenten.kasten.intro', { app: agent.app_slug })}</p>
                <button
                  type="button"
                  onClick={() => void werkzeugkasten()}
                  className="mt-2 rounded border border-edge px-3 py-1 text-sm text-content hover:bg-surface-muted"
                >
                  {t('agenten.kasten.anschliessen')}
                </button>
              </div>
            )}
            {!katalog && darf && <p className="text-sm text-content-muted">{t('agenten.laedt')}</p>}
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-content-muted">
                  <th className="py-1">{t('agenten.werkzeug.nutzen')}</th>
                  <th>{t('agenten.werkzeug.name')}</th>
                  <th>{t('agenten.werkzeug.kategorie')}</th>
                  <th>{t('agenten.werkzeug.zusaetzlich')}</th>
                </tr>
              </thead>
              <tbody>
                {werkzeugListe
                  .filter((w) => w.active || werkzeugAn(w.name))
                  .map((w) => {
                    const an = werkzeugAn(w.name);
                    return (
                      <tr key={w.name} className="border-t border-edge align-top">
                        <td className="py-1">
                          <input
                            type="checkbox"
                            checked={!!an}
                            onChange={(e) => schalteWerkzeug(w.name, e.target.checked)}
                          />
                        </td>
                        <td>
                          <span className="font-mono text-xs">{w.name}</span>
                          {w.description && (
                            <p className="text-xs text-content-muted">{w.description}</p>
                          )}
                        </td>
                        <td>
                          {w.category && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-xs ${KATEGORIE_FARBE[w.category] ?? ''}`}
                            >
                              {t(`agenten.kategorie.${w.category}`)}
                            </span>
                          )}
                        </td>
                        <td>
                          {an && !w.requires_approval && (
                            <input
                              type="checkbox"
                              checked={an.require_approval}
                              // A grant the admin requires can only be taken back by the admin (ADR 0588).
                              disabled={
                                !vergibt &&
                                !!agent.tools.find((x) => x.tool === w.name)?.require_approval
                              }
                              onChange={(e) =>
                                setze({
                                  tools: entwurf.tools.map((x) =>
                                    x.tool === w.name
                                      ? { ...x, require_approval: e.target.checked }
                                      : x
                                  ),
                                })
                              }
                              aria-label={t('agenten.werkzeug.zusaetzlich')}
                            />
                          )}
                          {w.requires_approval && (
                            <span className="text-xs text-content-muted">
                              {t('agenten.werkzeug.immer')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            <div>
              <span className={etikett}>{t('agenten.feld.mcpServer')}</span>
              <div className="flex flex-wrap gap-3 text-sm">
                {mcpListe.map((s) => (
                  <label key={s} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={entwurf.mcp_servers.includes(s)}
                      onChange={(e) =>
                        setze({ mcp_servers: toggle(entwurf.mcp_servers, s, e.target.checked) })
                      }
                    />
                    {s}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {reiter === 'wissen' && (
          <div className="space-y-3 text-sm">
            <div>
              <span className={etikett}>{t('agenten.feld.wissen')}</span>
              <div className="flex flex-wrap gap-3">
                {wissenListe.map((c) => (
                  <label key={c} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={entwurf.collections.includes(c)}
                      onChange={(e) =>
                        setze({ collections: toggle(entwurf.collections, c, e.target.checked) })
                      }
                    />
                    {c}
                  </label>
                ))}
              </div>
              <label className="mt-2 flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entwurf.pre_search}
                  onChange={(e) => setze({ pre_search: e.target.checked })}
                />
                {t('agenten.feld.vorabSuche')}
              </label>
            </div>
            <div>
              <span className={etikett}>{t('agenten.feld.skills')}</span>
              <div className="flex flex-wrap gap-3">
                {skillListe.map((s) => (
                  <label key={s} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={entwurf.skills.includes(s)}
                      onChange={(e) =>
                        setze({ skills: toggle(entwurf.skills, s, e.target.checked) })
                      }
                    />
                    {s}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <span className={etikett}>{t('agenten.feld.team')}</span>
              <p className="text-content">
                {kinder.length ? kinder.join(', ') : t('agenten.keineKinder')}
              </p>
              <label className="mt-2 block">
                <span className={etikett}>{t('agenten.feld.stichwoerter')}</span>
                <input
                  value={entwurf.routing_keywords.join(', ')}
                  onChange={(e) =>
                    setze({
                      routing_keywords: e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean),
                    })
                  }
                  className={feld}
                />
              </label>
            </div>
          </div>
        )}

        {reiter === 'zeitplan' && (
          <div className="grid gap-3 sm:grid-cols-2 text-sm">
            <label>
              <span className={etikett}>{t('agenten.feld.cron')}</span>
              <input
                value={entwurf.heartbeat_cron ?? ''}
                onChange={(e) => setze({ heartbeat_cron: e.target.value })}
                placeholder="0 7 * * 1-5"
                className={`${feld} font-mono`}
              />
              <span className="text-xs text-content-muted">
                {cronText ?? t('agenten.cron.unbekannt')}
              </span>
            </label>
            <div className="space-y-2 pt-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entwurf.heartbeat_enabled}
                  onChange={(e) => setze({ heartbeat_enabled: e.target.checked })}
                />
                {t('agenten.feld.herzschlag')}
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entwurf.reflection_enabled}
                  onChange={(e) => setze({ reflection_enabled: e.target.checked })}
                />
                {t('agenten.feld.reflexion')}
              </label>
            </div>
            <label>
              <span className={etikett}>{t('agenten.feld.iterationen')}</span>
              <input
                type="number"
                min={1}
                max={50}
                value={entwurf.max_iterations}
                onChange={(e) => setze({ max_iterations: Number(e.target.value) || 1 })}
                className={feld}
              />
            </label>
            <label>
              <span className={etikett}>{t('agenten.feld.tokenTag')}</span>
              <input
                type="number"
                min={0}
                value={entwurf.max_tokens_per_day ?? ''}
                onChange={(e) =>
                  setze({ max_tokens_per_day: e.target.value ? Number(e.target.value) : null })
                }
                className={feld}
              />
            </label>
            <label>
              <span className={etikett}>{t('agenten.feld.temperatur')}</span>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={entwurf.temperature ?? ''}
                onChange={(e) =>
                  setze({ temperature: e.target.value ? Number(e.target.value) : null })
                }
                className={feld}
              />
            </label>
            <p className="text-xs text-content-muted sm:col-span-2">
              {t('agenten.zeitplanHinweis')}
            </p>
          </div>
        )}

        {reiter === 'ausgabe' && (
          <div className="space-y-3 text-sm">
            <p className="text-content-muted">{t('agenten.ausgabeIntro')}</p>
            {schemaFelder !== null ? (
              <>
                <ul className="space-y-2">
                  {schemaFelder.map((f, i) => (
                    <li key={i} className="flex gap-2">
                      <input
                        value={f.name}
                        onChange={(e) =>
                          setSchemaFelder(
                            schemaFelder.map((x, j) =>
                              j === i ? { ...x, name: e.target.value } : x
                            )
                          )
                        }
                        placeholder={t('agenten.ausgabe.name')}
                        className={feld}
                      />
                      <select
                        value={f.typ}
                        onChange={(e) =>
                          setSchemaFelder(
                            schemaFelder.map((x, j) =>
                              j === i ? { ...x, typ: e.target.value as SchemaFeld['typ'] } : x
                            )
                          )
                        }
                        className="rounded border border-edge bg-surface px-2"
                      >
                        {(['string', 'number', 'boolean', 'array', 'object'] as const).map(
                          (typ) => (
                            <option key={typ} value={typ}>
                              {t(`agenten.ausgabe.typ_${typ}`)}
                            </option>
                          )
                        )}
                      </select>
                      <label className="flex items-center gap-1 whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={f.pflicht}
                          onChange={(e) =>
                            setSchemaFelder(
                              schemaFelder.map((x, j) =>
                                j === i ? { ...x, pflicht: e.target.checked } : x
                              )
                            )
                          }
                        />
                        {t('agenten.ausgabe.pflicht')}
                      </label>
                      <button
                        type="button"
                        onClick={() => setSchemaFelder(schemaFelder.filter((_, j) => j !== i))}
                        className="text-red-600"
                        aria-label={t('agenten.entfernen')}
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() =>
                    setSchemaFelder([...schemaFelder, { name: '', typ: 'string', pflicht: true }])
                  }
                  className="text-accent"
                >
                  + {t('agenten.ausgabe.feldHinzu')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSchemaJson(JSON.stringify(schemaAusFeldern(schemaFelder), null, 2));
                    setSchemaFelder(null);
                  }}
                  className="ml-4 text-xs text-content-muted underline"
                >
                  {t('agenten.ausgabe.alsJson')}
                </button>
              </>
            ) : (
              <label className="block">
                <span className={etikett}>{t('agenten.ausgabe.json')}</span>
                <textarea
                  value={schemaJson}
                  onChange={(e) => setSchemaJson(e.target.value)}
                  rows={8}
                  className={`${feld} font-mono`}
                />
              </label>
            )}
          </div>
        )}

        {reiter === 'parameter' && (
          <div className="space-y-2 text-sm">
            <p className="text-content-muted">{t('agenten.parameterIntro')}</p>
            {variablenNamen.length === 0 && (
              <p className="text-content-muted">{t('agenten.keineVariablen')}</p>
            )}
            {variablenNamen.map((v) => {
              const regel: ParamRegel = entwurf.param_policy[v] ?? { mode: 'fixed' };
              const setzeRegel = (r: ParamRegel) =>
                setze({ param_policy: { ...entwurf.param_policy, [v]: r } });
              return (
                <div key={v} className="flex flex-wrap items-center gap-2">
                  <code className="w-40 truncate">{v}</code>
                  <select
                    value={regel.mode}
                    onChange={(e) =>
                      setzeRegel({ ...regel, mode: e.target.value as ParamRegel['mode'] })
                    }
                    className="rounded border border-edge bg-surface px-2 py-1"
                  >
                    <option value="fixed">{t('agenten.param.fixed')}</option>
                    <option value="choice">{t('agenten.param.choice')}</option>
                    <option value="free">{t('agenten.param.free')}</option>
                  </select>
                  {regel.mode === 'choice' && (
                    <input
                      value={(regel.choices ?? []).map(String).join(', ')}
                      onChange={(e) =>
                        setzeRegel({
                          ...regel,
                          choices: e.target.value
                            .split(',')
                            .map((x) => x.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder={t('agenten.param.werte')}
                      className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </fieldset>

      {reiter === 'test' &&
        (darf ? (
          <AgentTestlauf agent={agent} />
        ) : (
          <p className="text-sm text-content-muted">{t('agenten.testNurBearbeiter')}</p>
        ))}
      {reiter === 'regeln' && <AgentRegeln agent={agent} vorschlag={regelWerkzeug} />}
      {reiter === 'laeufe' && <AgentLaeufe name={name} agent={agent} />}
    </div>
  );
}
