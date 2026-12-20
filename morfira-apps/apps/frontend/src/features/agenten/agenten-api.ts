import type { TFunction } from 'i18next';

import { api } from '../../lib/api-client.js';

/** An agent in the overview (`GET /api/agenten`, ADR 0510). */
export interface AgentKurz {
  name: string;
  parent: string | null;
  model: string | null;
  profile: string;
  active: boolean;
  paused: boolean;
  responsible: string | null;
  app_slug: string | null;
  is_template: boolean;
  template_of: string | null;
  owner: string | null;
  expires_at: string | null;
  heartbeat_enabled: boolean;
  heartbeat_cron: string | null;
  has_output_schema: boolean;
  tools: string[];
  mcp_servers: string[];
  playbook_suggestion: boolean;
  darfBearbeiten: boolean;
}

export interface AgentenListe {
  agentsEnabled: boolean;
  /** Time zone in which the core reads the schedules (Core ADR-093). */
  zeitzone?: string;
  persoenlichErlaubt: boolean;
  agents: AgentKurz[];
}

export interface AgentWerkzeug {
  tool: string;
  config_override: Record<string, unknown>;
  require_approval: boolean;
}

export interface AgentPrompt {
  type: 'system' | 'context' | 'example' | 'constraint';
  content: string;
  order_index: number;
}

export type ParamRegel = { mode: 'fixed' | 'choice' | 'free'; choices?: unknown[] };

/** The whole configuration (`GET /api/agenten/:name`). */
export interface AgentVoll {
  id: string;
  name: string;
  parent: string | null;
  model: string | null;
  profile_md: string;
  playbook_md: string | null;
  playbook_suggestion: string | null;
  variables: Record<string, unknown>;
  temperature: number | null;
  max_iterations: number;
  max_tokens_per_day: number | null;
  output_schema: Record<string, unknown>;
  routing_keywords: string[];
  pre_search: boolean;
  heartbeat_cron: string | null;
  heartbeat_enabled: boolean;
  reflection_enabled: boolean;
  active: boolean;
  paused: boolean;
  responsible: string | null;
  app_slug: string | null;
  param_policy: Record<string, ParamRegel>;
  is_template: boolean;
  template_of: string | null;
  owner: string | null;
  expires_at: string | null;
  /** Core ADR-119: how far it acts on its own — derived from tools and rules, never set. */
  autonomy?: { level: string; outward_tools: string[]; rules: number } | null;
  /** The owner's own instruction — only on a personal agent (Core ADR-093). */
  personal_instructions?: string | null;
  prompts: AgentPrompt[];
  tools: AgentWerkzeug[];
  skills: string[];
  collections: string[];
  mcp_servers: string[];
  parameters?: Array<{
    name: string;
    mode: 'choice' | 'free';
    default: unknown;
    choices?: unknown[];
  }>;
  darfBearbeiten: boolean;
}

/** Approval rule of the core (ADR-087): one tool, conditions on the arguments, capped per day. */
export interface FreigabeRegel {
  id: string;
  name: string;
  agent: string;
  tool: string;
  conditions: Record<string, Record<string, unknown>>;
  max_per_day: number;
  active: boolean;
  created_by: string | null;
  created_at: string | null;
}

export interface Katalog {
  tools: Array<{
    name: string;
    description: string;
    kind: string;
    category: string | null;
    requires_approval: boolean;
    active: boolean;
  }>;
  mcp_servers: Array<{ name: string; active: boolean }>;
  models: string[];
  skills: string[];
  collections: string[];
  /** ADR 0588: For an app manager the catalog is empty — permissions are granted by the instance admin. */
  nurAdminVergibt?: boolean;
}

export interface Lauf {
  id: string;
  agent: string;
  trigger: string;
  question: string;
  answer: string | null;
  agent_path: string[];
  tokens_in: number;
  tokens_out: number;
  duration_ms: number;
  status: string;
  error: string | null;
  started_by: string | null;
  responsible: string | null;
  created_at: string | null;
  /** A dry run (Core ADR-114): what it would have changed is in the chain with status `dry`. */
  dry_run?: boolean;
  /** How the run ended (ADR-113) — `question`: it asked its responsible person (ADR-117). */
  finish_reason?: string | null;
  /** The run this one repeats or continues after an answer (Core ADR-116). */
  previous_run_id?: string | null;
  /** Core ADR-119: feedback of the person who started it — never who (E5). */
  rating?: number | null;
  tools?: Array<{
    tool_name: string;
    status: string;
    duration_ms: number;
    created_at: string | null;
  }>;
}

/** A starting point for the guided setup (`GET /api/agenten/rezepte`, ADR 0595). */
export interface AgentenRezept {
  key: string;
  name: string;
  profile_md: string;
  playbook_md: string;
  output_schema: Record<string, unknown>;
  cron: string;
  brauchtApp: boolean;
}

/** An action a dry run recorded instead of executing (Core ADR-114). */
export interface ProbeAktion {
  agent: string;
  tool: string;
  arguments: unknown;
  category: string;
  /** In a real run this call would wait for a human. */
  needs_approval: boolean;
}

const pfad = (name: string) => `/api/agenten/${encodeURIComponent(name)}`;

export const agentenApi = {
  liste: () => api.get<{ data: AgentenListe }>('/api/agenten').then((r) => r.data),
  holen: (name: string) => api.get<{ data: AgentVoll }>(pfad(name)).then((r) => r.data),
  katalog: () => api.get<{ data: Katalog }>('/api/agenten/katalog').then((r) => r.data),
  rezepte: () => api.get<{ data: AgentenRezept[] }>('/api/agenten/rezepte').then((r) => r.data),
  anlegen: (body: Record<string, unknown>) => api.post<{ data: AgentVoll }>('/api/agenten', body),
  aendern: (name: string, body: Record<string, unknown>) =>
    api.put<{ data: AgentVoll }>(pfad(name), body),
  loeschen: (name: string) => api.delete(pfad(name)),
  laeufe: (name: string) => api.get<{ data: Lauf[] }>(`${pfad(name)}/laeufe`).then((r) => r.data),
  lauf: (name: string, runId: string) =>
    api
      .get<{ data: Lauf }>(`${pfad(name)}/laeufe/${encodeURIComponent(runId)}`)
      .then((r) => r.data),
  vorschlagUebernehmen: (name: string) => api.post(`${pfad(name)}/vorschlag-uebernehmen`, {}),
  ableiten: (vorlage: string, body: Record<string, unknown>) =>
    api.post<{ data: AgentVoll }>(`${pfad(vorlage)}/persoenlich`, body),
  verlaengern: (name: string) => api.post(`${pfad(name)}/verlaengern`, {}),
  werkzeugkasten: (name: string, freigeben: boolean) =>
    api.post<{ data: { zugang: string; server: string; werkzeuge: string[] } }>(
      `${pfad(name)}/werkzeugkasten`,
      { freigeben }
    ),
  // Freigabe-Regeln (Core ADR-087)
  regeln: (name: string) =>
    api.get<{ data: FreigabeRegel[] }>(`${pfad(name)}/regeln`).then((r) => r.data),
  regelAnlegen: (name: string, body: Record<string, unknown>) =>
    api.post<{ data: FreigabeRegel }>(`${pfad(name)}/regeln`, body),
  regelAendern: (name: string, id: string, body: Record<string, unknown>) =>
    api.put<{ data: FreigabeRegel }>(`${pfad(name)}/regeln/${encodeURIComponent(id)}`, body),
  regelLoeschen: (name: string, id: string) =>
    api.delete(`${pfad(name)}/regeln/${encodeURIComponent(id)}`),
  einstellungen: () =>
    api.get<{ data: { persoenlich: boolean } }>('/api/agenten/einstellungen').then((r) => r.data),
  einstellungenSetzen: (persoenlich: boolean) =>
    api.put('/api/agenten/einstellungen', { persoenlich }),
};

/** An output schema made of simple fields — and back (field editor instead of JSON). */
export interface SchemaFeld {
  name: string;
  typ: 'string' | 'number' | 'boolean' | 'array' | 'object';
  pflicht: boolean;
}

export function schemaAusFeldern(felder: SchemaFeld[]): Record<string, unknown> {
  const gueltig = felder.filter((f) => f.name.trim());
  if (gueltig.length === 0) return {};
  return {
    type: 'object',
    properties: Object.fromEntries(gueltig.map((f) => [f.name.trim(), { type: f.typ }])),
    required: gueltig.filter((f) => f.pflicht).map((f) => f.name.trim()),
  };
}

export function felderAusSchema(schema: Record<string, unknown>): SchemaFeld[] | null {
  if (!schema || Object.keys(schema).length === 0) return [];
  if (schema['type'] !== 'object') return null;
  const props = schema['properties'];
  if (!props || typeof props !== 'object') return null;
  const pflicht = new Set(
    Array.isArray(schema['required']) ? (schema['required'] as string[]) : []
  );
  const felder: SchemaFeld[] = [];
  for (const [name, def] of Object.entries(props as Record<string, unknown>)) {
    const typ = (def as { type?: unknown } | null)?.type;
    if (
      typ !== 'string' &&
      typ !== 'number' &&
      typ !== 'boolean' &&
      typ !== 'array' &&
      typ !== 'object'
    ) {
      return null; // nested or exotic — then it stays JSON
    }
    if (Object.keys(def as object).length > 1) return null;
    felder.push({ name, typ, pflicht: pflicht.has(name) });
  }
  return felder;
}

/** A cron expression in words — only the common forms, otherwise `null`. */
export function cronInWorten(cron: string, t: TFunction): string | null {
  const teile = cron.trim().split(/\s+/);
  if (teile.length !== 5) return null;
  const [min, std, tag, monat, wochentag] = teile;
  const zeit =
    /^\d+$/.test(min!) && /^\d+$/.test(std!)
      ? `${std!.padStart(2, '0')}:${min!.padStart(2, '0')}`
      : null;
  if (!zeit || monat !== '*') return null;
  const tage = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'];
  if (tag === '*' && wochentag === '*') return t('agenten.cron.taeglich', { zeit });
  if (tag === '*' && wochentag === '1-5') return t('agenten.cron.werktags', { zeit });
  if (tag === '*' && /^[0-6]$/.test(wochentag!)) {
    return t('agenten.cron.woechentlich', {
      tag: t(`agenten.cron.tag_${tage[Number(wochentag)]}`),
      zeit,
    });
  }
  if (/^\d+$/.test(tag!) && wochentag === '*') return t('agenten.cron.monatlich', { tag, zeit });
  return null;
}
