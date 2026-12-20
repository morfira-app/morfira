import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { ohneSteuerzeichen } from '@morfira/zod-schemas';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AiMarkdown from '../shared/AiMarkdown.js';
import AdminPageShell from './AdminPageShell.js';
import GegenstueckVerweis from '../verwaltung/GegenstueckVerweis.js';

interface SkillProvide {
  seam: string;
  /** `typeKey` for element/macro, `key` for a connector template (seam `http-connector`). */
  content: { typeKey?: string; label?: string; key?: string };
}

/** A connector template of a skill, as the server checks it (ADR 0449). */
interface SkillKonnektorVorlage {
  index: number;
  key: string | null;
  title: string | null;
  gueltig: boolean;
  befunde: Array<{ path: Array<string | number>; code: string; message: string }>;
  stand?: string;
  rechner?: Array<{ feld: string; host: string; frei: boolean }>;
  operationen?: { read: number; write: number; delete: number };
}

const liefertVorlagen = (s: { manifest: SkillManifest }) =>
  s.manifest.provides.some((p) => p.seam === 'http-connector');

const vorlagenVon = (id: number) =>
  api
    .get<{ data: SkillKonnektorVorlage[] }>(`/api/admin/skills/${id}/connector-templates`)
    .then((r) => r.data);

/** One row per template: title, hosts, effect — or why it is not offered. */
function vorlagenZeilen(vorlagen: SkillKonnektorVorlage[], t: TFunction): string[] {
  return vorlagen.map((v) =>
    v.gueltig
      ? t('skills.connectorTemplateLine', {
          titel: v.title ?? v.key ?? '?',
          rechner: (v.rechner ?? [])
            .map((r) => (r.frei ? t('skills.hostFree', { host: r.host }) : r.host))
            .join(', '),
          lesen: v.operationen?.read ?? 0,
          schreiben: (v.operationen?.write ?? 0) + (v.operationen?.delete ?? 0),
        })
      : t('skills.connectorTemplateInvalid', {
          titel: v.title ?? v.key ?? '?',
          gruende: v.befunde
            .slice(0, 3)
            .map((b) => `${b.path.join('.') || '—'}: ${b.message}`)
            .join('; '),
        })
  );
}

/** What the server returns for comparing connector templates before update/rollback (M2). */
interface VorlagenAenderung {
  key: string;
  titel: string;
  art: 'neu' | 'entfallen' | 'geaendert' | 'gleich';
  ungueltig: boolean;
  rechnerVorher: string[];
  rechnerNachher: string[];
  rechnerNeu: string[];
  rechnerEntfallen: string[];
  wirkungVorher: { read: number; write: number; delete: number } | null;
  wirkungNachher: { read: number; write: number; delete: number } | null;
  verbindung: Array<{ feld: string; vorher: string; nachher: string; wichtig: boolean }>;
}

const wirkungText = (w: VorlagenAenderung['wirkungVorher'], t: TFunction) =>
  w ? t('skills.wirkung', { lesen: w.read, schreiben: w.write, loeschen: w.delete }) : '—';

/**
 * The rows of the confirmation prompt before update/rollback (M2): per template, whether it is new, removed or changed;
 * **new hosts first and prominently** (“NEU”), then effect before → after and changed
 * connection addresses. It lists unchanged templates with their hosts, so that nothing is missing.
 */
export function vergleichZeilen(vorlagen: VorlagenAenderung[], t: TFunction): string[] {
  return vorlagen.map((v) => {
    const kopf = t('skills.vorlageKopf', {
      titel: ohneSteuerzeichen(v.titel),
      key: v.key,
      art: t(`skills.vorlageArt.${v.art}`),
    });
    const teile: string[] = [];
    for (const h of v.rechnerNeu) teile.push(`  ⚠ ${t('skills.rechnerNeu', { host: h })}`);
    for (const h of v.rechnerEntfallen)
      teile.push(`  ${t('skills.rechnerEntfallen', { host: h })}`);
    const bleibt = v.rechnerNachher.filter((h) => !v.rechnerNeu.includes(h));
    if (bleibt.length > 0)
      teile.push(`  ${t('skills.rechnerBleibt', { hosts: bleibt.join(', ') })}`);
    if (JSON.stringify(v.wirkungVorher) !== JSON.stringify(v.wirkungNachher))
      teile.push(
        `  ${t('skills.wirkungWechsel', {
          vorher: wirkungText(v.wirkungVorher, t),
          nachher: wirkungText(v.wirkungNachher, t),
        })}`
      );
    for (const x of v.verbindung.filter((y) => y.wichtig))
      teile.push(`  ⚠ ${x.feld}: ${ohneSteuerzeichen(x.vorher)} → ${ohneSteuerzeichen(x.nachher)}`);
    if (v.ungueltig) teile.push(`  ${t('skills.vorlageUngueltig')}`);
    return [kopf, ...teile].join('\n');
  });
}

/** Fetch the comparison from the server — `manifest` for an update, `version` for a rollback. */
const vergleichVon = (
  id: number,
  body: { manifest: unknown } | { version: number } | { letzteAktive: true }
) =>
  api
    .post<{
      data: { quelle: string; vorlagen: VorlagenAenderung[]; gegenVersion?: number | null };
    }>(`/api/admin/skills/${id}/connector-templates/vergleich`, body)
    .then((r) => r.data);

const traegtVorlagen = (m: unknown) =>
  Array.isArray((m as { provides?: unknown } | null)?.provides) &&
  ((m as { provides: Array<{ seam?: unknown }> }).provides ?? []).some(
    (p) => p?.seam === 'http-connector'
  );

/**
 * The connector templates of a skill in its view (ADR 0449): which hosts they would address
 * (read from the addresses), what their operations do — and an invalid one with the reason. The skill
 * does not create a connector; a human creates one from it under Verbindungen › REST-API › Aus Vorlage.
 */
function SkillKonnektorVorlagen({ skill }: { skill: Skill }) {
  const { t } = useTranslation();
  const { data = [] } = useQuery({
    queryKey: ['admin-skill-connector-templates', skill.id, skill.version],
    queryFn: () => vorlagenVon(skill.id),
  });
  if (data.length === 0) return null;
  const zeilen = vorlagenZeilen(data, t);
  return (
    <div data-testid={`skill-vorlagen-${skill.key}`}>
      <span className="text-content-faint">{t('skills.connectorTemplates')}: </span>
      <ul className="list-disc pl-5 [overflow-wrap:anywhere]">
        {data.map((v, i) => (
          <li
            key={v.index}
            className={v.gueltig ? '' : 'text-red-700 dark:text-red-300'}
            data-testid={v.gueltig ? 'skill-vorlage-gueltig' : 'skill-vorlage-ungueltig'}
          >
            {zeilen[i]}
          </li>
        ))}
      </ul>
      <p className="text-content-faint">{t('skills.connectorTemplatesHint')}</p>
    </div>
  );
}
interface SkillManifest {
  meta: { key: string; version: string; name: string; description?: string; author?: string };
  provides: SkillProvide[];
  requires: string[];
}
interface Skill {
  id: number;
  key: string;
  name: string;
  version: string;
  description: string | null;
  source: string;
  status: string;
  manifest: SkillManifest;
  verified: boolean;
  signer: string | null;
  capabilities: string[];
  approvedBy: string | null;
}
interface CatalogItem {
  key: string;
  name: string;
  version: string;
  description: string | null;
  category: string;
  provides: string[];
  requires: string[];
  verified: boolean;
  installed: boolean;
}
interface SkillVersion {
  version: number;
  created_by: string;
  created_at: string;
  comment: string | null;
  /** Origin of the version (ADR 0449, N1) — `agent`: drafted by the assistant. */
  source?: string | null;
}
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const EXAMPLE_MANIFEST = `{
  "meta": { "key": "my-skill", "version": "1.0.0", "name": "My Skill" },
  "provides": [
    {
      "seam": "action-step-macro",
      "content": {
        "typeKey": "my_step",
        "label": "My Step",
        "body": [ { "type": "set_variable", "key": "x", "value": "\${vars.id}" } ]
      }
    }
  ],
  "requires": ["seam:register:action-step-macro"]
}`;

type EditorState = { mode: 'create' | 'update'; id?: number; text: string };

const linkBtn = 'text-xs hover:underline';

/** The requested permissions as rows for the confirmation prompt — empty is named explicitly. */
function capabilityLines(capabilities: string[], none: string): string {
  return capabilities.length > 0 ? capabilities.map((c) => `• ${c}`).join('\n') : none;
}

/**
 * Version list of a skill with rollback (lazily loaded when the details are opened). The
 * rollback puts different content into effect — so it asks first and names what the target version
 * requires (ADR 0172); the permissions are in the snapshot, not in the list.
 */
function SkillVersions({
  skill,
  onChanged,
  onError,
}: {
  skill: Skill;
  onChanged: () => void;
  onError: (err: unknown) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const skillId = skill.id;
  const { data: versions = [] } = useQuery({
    queryKey: ['admin-skill-versions', skillId],
    queryFn: () => api.get<{ data: SkillVersion[] }>(`/api/admin/skills/${skillId}/versions`),
    select: (r) => r.data,
  });
  const restore = useMutation({
    mutationFn: (v: number) => api.post(`/api/admin/skills/${skillId}/versions/${v}/restore`, {}),
    onSuccess: onChanged,
    onError,
  });
  const askRestore = async (v: number) => {
    try {
      const res = await api.get<{
        data: {
          snapshot: { manifest?: Partial<SkillManifest>; version?: string; source?: string };
        };
      }>(`/api/admin/skills/${skillId}/versions/${v}`);
      const target = res.data.snapshot;
      const declared = target.manifest?.requires;
      const requires = Array.isArray(declared) ? declared : [];
      // If one of the versions carries connector templates, the confirmation prompt names what changes about them and their
      // hosts (M2) — and whether the target version came from the assistant (M3).
      const vergleich =
        traegtVorlagen(target.manifest) || traegtVorlagen(skill.manifest)
          ? await vergleichVon(skillId, { version: v })
          : null;
      const ok = await confirm({
        title: t('skills.confirmRestoreTitle'),
        text: [
          t('skills.confirmRestoreText', {
            name: skill.name,
            version: v,
            manifestVersion: target.version ?? target.manifest?.meta?.version ?? '?',
            capabilities: capabilityLines(requires, t('skills.noCapabilities')),
          }),
          ...((vergleich?.quelle ?? target.source) === 'agent'
            ? [`⚠ ${t('skills.byAgentLong')}`]
            : []),
          ...(vergleich && vergleich.vorlagen.length > 0
            ? [
                `${t('skills.confirmTemplatesChange')}\n${vergleichZeilen(vergleich.vorlagen, t).join('\n')}`,
              ]
            : []),
        ].join('\n\n'),
        confirmLabel: t('skills.confirmRestoreLabel'),
        tone: 'neutral',
      });
      if (ok) restore.mutate(v);
    } catch (err) {
      onError(err);
    }
  };
  if (versions.length <= 1) return null;
  return (
    <div className="mt-1">
      <span className="text-content-faint">{t('skills.versions')}: </span>
      {versions.map((v) => (
        <span key={v.version} className="mr-2">
          <button
            onClick={() => void askRestore(v.version)}
            className="text-blue-600 dark:text-blue-400 hover:underline"
            title={t('skills.restore')}
          >
            v{v.version}
          </button>
          {v.source === 'agent' && (
            <span
              className="ml-0.5 text-red-700 dark:text-red-300"
              data-testid={`skill-version-agent-${v.version}`}
            >
              ({t('skills.byAgent')})
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

/**
 * Admin page for skills (agentic low code, stage A+B). A skill is a versioned bundle of
 * **declarative** seam artifacts with explicitly declared capabilities. Creating produces a
 * draft; **activating** applies the artifacts (without redeploy) and is the deliberate
 * consent step for the requested capabilities. Plus: catalog (locally seedable), provenance
 * (verified/unverified), semver updates with rollback and optional two-person approval.
 */
export function AdminSkills() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();

  const { data: skills = [], isLoading } = useQuery({
    queryKey: ['admin-skills'],
    queryFn: () => api.get<{ data: Skill[] }>('/api/admin/skills'),
    select: (r) => r.data,
  });
  const { data: seams = [] } = useQuery({
    queryKey: ['admin-skill-seams'],
    queryFn: () => api.get<{ data: string[] }>('/api/admin/skill-seams'),
    select: (r) => r.data,
  });
  const { data: catalog = [] } = useQuery({
    queryKey: ['admin-skill-catalog'],
    queryFn: () => api.get<{ data: CatalogItem[] }>('/api/admin/skill-catalog'),
    select: (r) => r.data,
  });
  const { data: aiConfigured } = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => api.get<{ data: { configured: boolean } }>('/api/admin/ai-agent/status'),
    select: (r) => r.data.configured,
  });

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-skills'] });
    void qc.invalidateQueries({ queryKey: ['admin-skill-catalog'] });
  };
  const fail = (err: unknown) => setError(apiErrorLine(err, t));

  const saveMutation = useMutation({
    mutationFn: () => {
      const e = editor!;
      const manifest = JSON.parse(e.text || '{}') as unknown;
      // The server sets the origin (M3) — send nothing along here.
      return e.mode === 'create'
        ? api.post('/api/admin/skills', { manifest })
        : api.put(`/api/admin/skills/${e.id}`, { manifest });
    },
    onSuccess: () => {
      setEditor(null);
      setError(null);
      refresh();
    },
    onError: fail,
  });

  /**
   * Saving an update: if the old or new version carries connector templates, it asks first — with
   * the hosts per template and what changes (M2). As with activating: new content does not go
   * live silently.
   */
  const askSave = async () => {
    const e = editor;
    if (!e) return;
    if (e.mode === 'update' && e.id !== undefined) {
      const manifest = JSON.parse(e.text || '{}') as unknown;
      const alt = skills.find((x) => x.id === e.id);
      // Ask when templates are involved (M2) or the previous version came from the assistant (N1):
      // then the confirmation prompt says whether the new version takes over its content unchanged.
      const vomAssistenten = alt?.source === 'agent';
      if (traegtVorlagen(manifest) || (alt && traegtVorlagen(alt.manifest)) || vomAssistenten) {
        let vergleich: Awaited<ReturnType<typeof vergleichVon>>;
        try {
          vergleich = await vergleichVon(e.id, { manifest });
        } catch (err) {
          fail(err);
          return;
        }
        const teile = [
          ...(vomAssistenten
            ? [
                `⚠ ${t(
                  vergleich.quelle === 'agent'
                    ? 'skills.updateBleibtAgent'
                    : 'skills.updateNichtMehrAgent'
                )}`,
              ]
            : []),
          ...(vergleich.vorlagen.length > 0
            ? [
                `${t('skills.confirmTemplatesChange')}\n${vergleichZeilen(vergleich.vorlagen, t).join('\n')}`,
              ]
            : []),
        ];
        const ok = await confirm({
          title: t('skills.confirmUpdateTitle'),
          text: teile.join('\n\n'),
          confirmLabel: t('skills.confirmUpdateLabel'),
          tone: 'neutral',
          fokus: 'lesen',
        });
        if (!ok) return;
      }
    }
    saveMutation.mutate();
  };

  const activateMutation = useMutation({
    mutationFn: (id: number) => api.post(`/api/admin/skills/${id}/activate`, {}),
    onSuccess: refresh,
    onError: fail,
  });
  // Activating is the consent to the requested permissions — otherwise they appear only in the
  // collapsed details. The confirmation prompt names them and the origin before anything is applied (ADR 0172).
  const askActivate = async (s: Skill) => {
    // If the skill delivers connector templates, the confirmation prompt names which hosts they would address
    // (ADR 0449 § 3) — nothing is created in the process.
    let vorlagen: string[] = [];
    let seitAktiv: string[] = [];
    if (liefertVorlagen(s)) {
      try {
        vorlagen = vorlagenZeilen(await vorlagenVon(s.id), t);
        // If there already was an active version (e.g. an update under two-person approval that turned the skill
        // into a draft), the confirmation prompt names what has changed since (N4).
        const v = await vergleichVon(s.id, { letzteAktive: true });
        if (v.gegenVersion !== null && v.gegenVersion !== undefined) {
          const geaendert = v.vorlagen.filter((x) => x.art !== 'gleich');
          if (geaendert.length > 0)
            seitAktiv = [
              `${t('skills.seitAktiv', { version: v.gegenVersion })}\n${vergleichZeilen(geaendert, t).join('\n')}`,
            ];
        }
      } catch (err) {
        fail(err);
        return;
      }
    }
    const ok = await confirm({
      title: t('skills.confirmActivateTitle'),
      text: [
        t('skills.confirmActivateText', {
          name: s.name,
          version: s.version,
          capabilities: capabilityLines(s.capabilities, t('skills.noCapabilities')),
          verification: s.verified
            ? t('skills.verifiedBy', { signer: s.signer ?? '?' })
            : t('skills.unverified'),
        }),
        ...(s.source === 'agent' ? [`⚠ ${t('skills.byAgentLong')}`] : []),
        ...seitAktiv,
        ...(vorlagen.length > 0
          ? [
              `${t('skills.confirmConnectorTemplates')}\n${vorlagen.map((z) => `• ${z}`).join('\n')}`,
            ]
          : []),
      ].join('\n\n'),
      confirmLabel: t('skills.confirmActivateLabel'),
      tone: 'neutral',
    });
    if (ok) activateMutation.mutate(s.id);
  };
  const deactivateMutation = useMutation({
    mutationFn: (id: number) => api.post(`/api/admin/skills/${id}/deactivate`, {}),
    onSuccess: refresh,
    onError: fail,
  });
  const approveMutation = useMutation({
    mutationFn: (id: number) => api.post(`/api/admin/skills/${id}/approve`, {}),
    onSuccess: refresh,
    onError: fail,
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/skills/${id}`),
    onSuccess: refresh,
    onError: fail,
  });
  const installCatalog = useMutation({
    mutationFn: (key: string) => api.post(`/api/admin/skill-catalog/${key}/install`, {}),
    onSuccess: refresh,
    onError: fail,
  });

  // ── AI generator (stage A AL2) ──────────────────────────────────────────────
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const generateMutation = useMutation({
    mutationFn: (history: ChatMessage[]) =>
      api.post<{ data: { reply: string } }>('/api/admin/ai-agent/chat', { messages: history }),
    onSuccess: (res) => {
      setMessages((m) => [...m, { role: 'assistant', content: res.data.reply }]);
      refresh();
      queueMicrotask(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }));
    },
    onError: fail,
  });
  const sendPrompt = () => {
    const text = prompt.trim();
    if (!text || generateMutation.isPending) return;
    setError(null);
    const next: ChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setPrompt('');
    generateMutation.mutate(next);
  };

  const inputCls =
    'w-full px-2 py-1.5 border border-edge-strong rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
  const mono = `${inputCls} font-mono`;

  return (
    <AdminPageShell
      scope="instance"
      intro={t('skills.subtitle')}
      verweis={<GegenstueckVerweis paar="skills" von="instanz" />}
      width="wide"
      actions={
        editor === null && (
          <button
            onClick={() => {
              setError(null);
              setEditor({ mode: 'create', text: EXAMPLE_MANIFEST });
            }}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-blue-700"
          >
            {t('skills.new')}
          </button>
        )
      }
    >
      {seams.length > 0 && (
        <p className="text-xs text-content-faint">
          {t('skills.seamsHint', { seams: seams.join(', ') })}
        </p>
      )}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {/* JSON editor (create / update) */}
      {editor !== null && (
        <section className="space-y-3 border border-edge rounded p-4">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">
              {editor.mode === 'create' ? t('skills.manifestLabel') : t('skills.updateLabel')}
            </span>
            <textarea
              value={editor.text}
              onChange={(e) => setEditor({ ...editor, text: e.target.value })}
              rows={14}
              className={`${mono} resize-y`}
            />
            <span className="text-[11px] text-content-faint">{t('skills.manifestHint')}</span>
          </label>
          <div className="flex gap-2">
            <button
              onClick={() => {
                setError(null);
                try {
                  JSON.parse(editor.text || '{}');
                } catch {
                  setError(t('skills.invalidJson'));
                  return;
                }
                void askSave();
              }}
              disabled={saveMutation.isPending}
              className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {t('common.save')}
            </button>
            <button
              onClick={() => {
                setEditor(null);
                setError(null);
              }}
              className="px-3 py-1.5 text-sm border border-edge-strong rounded hover:bg-surface-muted transition-colors"
            >
              {t('common.cancel')}
            </button>
          </div>
        </section>
      )}

      {/* Skill list */}
      <section className="space-y-2">
        {isLoading ? (
          <p className="text-sm text-content-faint">{t('common.loading')}</p>
        ) : skills.length === 0 ? (
          <p className="text-sm text-content-faint">{t('skills.empty')}</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700 border border-edge rounded">
            {skills.map((s) => (
              <li key={s.id} className="px-3 py-2">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <span className="font-mono text-sm text-content">{s.key}</span>
                    <span className="text-sm text-content-subtle">
                      {' '}
                      — {s.name} · v{s.version}
                    </span>
                    <span
                      className={[
                        'ml-2 text-xs px-1.5 py-0.5 rounded',
                        s.status === 'active'
                          ? 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
                      ].join(' ')}
                    >
                      {s.status === 'active' ? t('skills.statusActive') : t('skills.statusDraft')}
                    </span>
                    {s.source === 'agent' && (
                      <span
                        className="ml-1 text-xs px-1.5 py-0.5 rounded bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                        data-testid={`skill-agent-${s.key}`}
                      >
                        {t('skills.byAgent')}
                      </span>
                    )}
                    {s.verified ? (
                      <span
                        className="ml-1 text-xs text-green-600 dark:text-green-400"
                        title={s.signer ?? ''}
                      >
                        ✓ {t('skills.verified')}
                      </span>
                    ) : (
                      <span className="ml-1 text-xs text-content-faint">
                        {t('skills.unverified')}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-3 shrink-0">
                    <button
                      onClick={() => setExpanded(expanded === s.id ? null : s.id)}
                      className={`${linkBtn} text-content-subtle`}
                    >
                      {t('skills.details')}
                    </button>
                    {s.status === 'draft' && (
                      <button
                        onClick={() => approveMutation.mutate(s.id)}
                        className={`${linkBtn} text-indigo-600 dark:text-indigo-400`}
                      >
                        {t('skills.approve')}
                      </button>
                    )}
                    {s.status === 'active' ? (
                      <button
                        onClick={() => deactivateMutation.mutate(s.id)}
                        className={`${linkBtn} text-amber-600 dark:text-amber-400`}
                      >
                        {t('skills.deactivate')}
                      </button>
                    ) : (
                      <button
                        onClick={() => void askActivate(s)}
                        className={`${linkBtn} text-green-600 dark:text-green-400`}
                      >
                        {t('skills.activate')}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setError(null);
                        setEditor({
                          mode: 'update',
                          id: s.id,
                          text: JSON.stringify(s.manifest, null, 2),
                        });
                      }}
                      className={`${linkBtn} text-blue-600 dark:text-blue-400`}
                    >
                      {t('skills.update')}
                    </button>
                    <button
                      onClick={() => deleteMutation.mutate(s.id)}
                      className={`${linkBtn} text-red-600 dark:text-red-400`}
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
                {expanded === s.id && (
                  <div className="mt-2 text-xs text-content-muted space-y-1">
                    <div>
                      <span className="text-content-faint">{t('skills.provides')}: </span>
                      {s.manifest.provides
                        .map((p) => `${p.seam}:${p.content.typeKey ?? p.content.key ?? '?'}`)
                        .join(', ')}
                    </div>
                    {liefertVorlagen(s) && <SkillKonnektorVorlagen skill={s} />}
                    <div>
                      <span className="text-content-faint">{t('skills.capabilities')}: </span>
                      {s.capabilities.length > 0 ? (
                        s.capabilities.map((c) => (
                          <code
                            key={c}
                            className="mr-1 px-1 rounded bg-surface-muted text-content-strong"
                          >
                            {c}
                          </code>
                        ))
                      ) : (
                        <span>—</span>
                      )}
                    </div>
                    <div>
                      <span className="text-content-faint">{t('skills.source')}: </span>
                      {t(`skills.sourceName.${s.source}`, { defaultValue: s.source })}
                    </div>
                    {s.approvedBy && (
                      <div>
                        <span className="text-content-faint">{t('skills.approvedBy')}: </span>
                        {s.approvedBy}
                      </div>
                    )}
                    <SkillVersions skill={s} onChanged={refresh} onError={fail} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Catalog */}
      {catalog.length > 0 && (
        <section className="border border-edge rounded p-4 space-y-2">
          <h2 className="text-sm font-semibold text-content-strong">{t('skills.catalogTitle')}</h2>
          <p className="text-xs text-content-faint">{t('skills.catalogHint')}</p>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {catalog.map((c) => (
              <li key={c.key} className="flex items-center justify-between py-1.5">
                <div className="min-w-0">
                  <span className="font-mono text-xs text-content">{c.key}</span>
                  <span className="text-xs text-content-subtle">
                    {' '}
                    — {c.name} · v{c.version}
                  </span>
                  {c.verified && (
                    <span className="ml-1 text-xs text-green-600 dark:text-green-400">
                      ✓ {t('skills.verified')}
                    </span>
                  )}
                </div>
                {c.installed ? (
                  <span className="text-xs text-content-faint">{t('skills.installed')}</span>
                ) : (
                  <button
                    onClick={() => installCatalog.mutate(c.key)}
                    className="px-2 py-0.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
                  >
                    {t('skills.install')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* AI generator */}
      <section className="border border-edge rounded p-4 space-y-2">
        <h2 className="text-sm font-semibold text-content-strong">{t('skills.generatorTitle')}</h2>
        <p className="text-xs text-content-faint">{t('skills.generatorHint')}</p>
        {aiConfigured === false && (
          <div className="px-3 py-2 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs rounded border border-amber-100">
            {t('skills.notConfigured')}
          </div>
        )}
        {messages.length > 0 && (
          <div ref={scrollRef} className="max-h-56 overflow-y-auto space-y-2 py-1">
            {messages.map((m, i) => (
              <div
                key={i}
                className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
              >
                <div
                  className={[
                    'min-w-0 max-w-[85%] px-3 py-2 rounded-lg text-sm',
                    m.role === 'user'
                      ? 'whitespace-pre-wrap bg-blue-600 text-white'
                      : 'bg-surface-muted text-content',
                  ].join(' ')}
                >
                  {m.role === 'user' ? m.content : <AiMarkdown text={m.content} />}
                </div>
              </div>
            ))}
            {generateMutation.isPending && (
              <p className="text-xs text-content-faint">{t('skills.generating')}</p>
            )}
          </div>
        )}
        <div className="flex gap-2">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendPrompt();
              }
            }}
            rows={2}
            placeholder={t('skills.generatorPlaceholder')}
            disabled={aiConfigured === false}
            className="flex-1 px-3 py-2 border border-edge-strong rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none disabled:bg-surface-sunken"
          />
          <button
            onClick={sendPrompt}
            disabled={!prompt.trim() || generateMutation.isPending || aiConfigured === false}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50 self-end"
          >
            {t('skills.generate')}
          </button>
        </div>
      </section>
    </AdminPageShell>
  );
}
