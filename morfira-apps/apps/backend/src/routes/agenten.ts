import { Router, type Request } from 'express';
import type { AppRole } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { audit } from '../services/audit-service.js';
import {
  beaufsichtigt,
  coreAgenten,
  darfAgentBearbeiten,
  holeAgent,
  listeAgenten,
  regelnVerwaltenVerboten,
  starteAgent,
  werkzeugDesAgenten,
  type CoreAgentSummary,
  type Person,
} from '../services/ai/core-agenten.js';
import { pruefeRechte, type AgentOrt } from '../services/ai/agenten-rechte.js';
import { darfPausieren, rollenJeApp } from '../services/ai/agenten-sicht.js';
import { AGENTEN_REZEPTE } from '../services/ai/agenten-rezepte.js';
import { streamWeiterreichen } from '../services/ai/agenten-strom.js';
import { getInstanceSetting, setInstanceSetting } from '../services/instance-settings.js';
import { createMcpClient, listMcpClients, revokeMcpClient } from '../services/mcp-clients.js';
import { config } from '../config.js';

/**
 * **Agent workspace** (Apps ADR 0510).
 *
 * Build, test and observe via the agent bridge of Core (`services/ai/core-agenten.ts`) —
 * with **Morfira's** permissions, tiered according to decision E2:
 *
 * - **Instance admin:** every agent.
 * - **App manager** (role `admin` of an app): the agents of **their** app (`app_slug`) — create,
 *   edit, test. They cannot create an agent without an app and none in a foreign app.
 *   Permissions (tools, Knowledge, MCP servers, model …) are given to them by the instance admin; they may
 *   keep or remove them (ADR 0588, `services/ai/agenten-rechte.ts`).
 * - **Any person**, if the operator allows it (`agenten.persoenlich`, off by default): a
 *   **personal** agent from a template — only what the template releases, at most 90 days.
 *
 * Tools exist only from the catalog of Core; their category (approval yes/no) is decided by
 * Core, not this page.
 */
export const agentenRouter = Router();

function strParam(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

/** May people derive personal agents from templates (E17)? Off by default. */
export const PERSOENLICHE_AGENTEN_KEY = 'agenten.persoenlich';

async function persoenlicheAgentenErlaubt(): Promise<boolean> {
  try {
    return (await getInstanceSetting(PERSOENLICHE_AGENTEN_KEY)) === 'true';
  } catch {
    return false;
  }
}

/** The agents by name — where they belong (for checking the parent agent). */
async function agentenOrte(): Promise<Map<string, AgentOrt>> {
  const { agents } = await listeAgenten();
  return new Map(
    agents.map((a) => [
      a.name,
      { app_slug: a.app_slug, owner: a.owner, is_template: a.is_template },
    ])
  );
}

function person(req: Request): Person {
  return { username: req.auth!.username, isAdmin: req.auth!.isAdmin };
}

/** Does this person see the agent in the workspace? (may edit ⊂ may see) */
async function siehtAgent(
  a: CoreAgentSummary,
  p: Person,
  rolle: (s: string) => Promise<AppRole | null>
): Promise<boolean> {
  if (p.isAdmin) return true;
  if (a.owner) return a.owner === p.username;
  if (a.is_template) return persoenlicheAgentenErlaubt();
  if (a.responsible === p.username) return true;
  if (a.app_slug) return (await rolle(a.app_slug)) === 'admin';
  return false;
}

async function zusammenfassung(name: string): Promise<CoreAgentSummary> {
  const { agents } = await listeAgenten();
  const a = agents.find((x) => x.name === name);
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Agent not found');
  return a;
}

async function bearbeitbar(req: Request, name: string): Promise<CoreAgentSummary> {
  const a = await zusammenfassung(name);
  const p = person(req);
  if (!(await darfAgentBearbeiten(a, p, rollenJeApp(p.username)))) {
    // For whoever cannot see it, it does not exist — no oracle about names.
    if (!(await siehtAgent(a, p, rollenJeApp(p.username)))) {
      throw new AppError(404, 'NOT_FOUND', 'Agent not found');
    }
    throw new AppError(403, 'FORBIDDEN', 'You may not edit this agent').withMessageKey(
      'serverErrors.agenten.editNotAllowed'
    );
  }
  return a;
}

/**
 * Whoever may repeat a run (Core ADR-116, ADR 0596): who may edit the agent — and who oversees
 * **this** run (its responsible person, its starter, an admin; ADR 0510). Repeating is stepping in,
 * not rebuilding: the responsible person who may not edit the agent may still restate its task.
 * The run must belong to the agent; otherwise it does not exist for this route.
 */
async function wiederholbar(req: Request, name: string, runId: string): Promise<CoreAgentSummary> {
  const a = await zusammenfassung(name);
  const p = person(req);
  const lauf = await coreAgenten<{
    agent?: string;
    responsible?: string | null;
    started_by?: string | null;
  }>(`/agent-runs/${encodeURIComponent(runId)}`, { person: p.username }).catch(() => null);
  if (!lauf || lauf.agent !== name) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  if (await darfAgentBearbeiten(a, p, rollenJeApp(p.username))) return a;
  if (beaufsichtigt(lauf, p)) return a;
  throw new AppError(404, 'NOT_FOUND', 'Run not found');
}

/**
 * What on a **personal** agent belongs to the person (Core ADR-093, Apps ADR 0545) — own
 * instruction, released variables, schedule, pause. Everything else comes from the template. Core keeps the same
 * list (`bridge.PERSONAL_FIELDS`); guard: `agenten-persoenlich.test.ts` reads it
 * from its source text.
 */
export const PERSOENLICHE_FELDER = [
  'personal_instructions',
  'variables',
  'heartbeat_cron',
  'paused',
] as const;

/**
 * What this person may set on this agent — never the fields that draw limits.
 *
 * For a personal agent it is a **positive list, for everyone** — also for the admin: “never
 * more than the template” is a property of the agent, not a role. Until ADR 0545 only `app_slug`/`is_template`
 * dropped out for non-admins, and the owner could give themselves tools,
 * MCP servers and a different model. Core rejects the same (403); here it already drops out
 * beforehand, so that the limit does not hang on a single place.
 *
 * For the app manager only `app_slug`/`is_template` drop out here; that they do not
 * **add** permissions is checked afterwards by `pruefeRechte` against the whole agent (ADR 0588).
 */
export function nurErlaubteFelder(
  body: Record<string, unknown>,
  p: Person,
  agent: Pick<CoreAgentSummary, 'owner'>
): Record<string, unknown> {
  if (agent.owner) {
    return Object.fromEntries(
      PERSOENLICHE_FELDER.filter((f) => f in body).map((f) => [f, body[f]])
    );
  }
  if (p.isAdmin) return body;
  const { app_slug: _app, is_template: _vorlage, ...rest } = body;
  void _app;
  void _vorlage;
  return rest;
}

// ── Overview and catalog ────────────────────────────────────────────────────────────────────

// GET /api/agenten — the agents this person sees, with “may edit”.
agentenRouter.get('/', requireAuth, async (req, res) => {
  const p = person(req);
  const rolle = rollenJeApp(p.username);
  const { agents, agents_enabled, heartbeat_timezone } = await listeAgenten();
  const sichtbar: Array<CoreAgentSummary & { darfBearbeiten: boolean }> = [];
  for (const a of agents) {
    if (!(await siehtAgent(a, p, rolle))) continue;
    sichtbar.push({ ...a, darfBearbeiten: await darfAgentBearbeiten(a, p, rolle) });
  }
  res.json({
    data: {
      agentsEnabled: agents_enabled,
      // In this time zone Core reads the schedules (Core ADR-093) — a Core before that: UTC.
      zeitzone: heartbeat_timezone ?? 'UTC',
      persoenlichErlaubt: await persoenlicheAgentenErlaubt(),
      agents: sichtbar,
    },
  });
});

// GET /api/agenten/katalog — tools (with category) and MCP servers for the selection.
agentenRouter.get('/katalog', requireAuth, async (req, res) => {
  const p = person(req);
  if (!p.isAdmin) {
    const { rows } = await pool.query(
      `SELECT 1 FROM app.application_user_role WHERE username = $1 AND role = 'admin' LIMIT 1`,
      [p.username]
    );
    if (rows.length === 0) {
      throw new AppError(403, 'FORBIDDEN', 'Admins and app managers only').withMessageKey(
        'serverErrors.agenten.adminsAndManagersOnly'
      );
    }
    // ADR 0588: what an app manager may not grant is not offered to them either — and
    // they do not see the names of the MCP servers, collections and tools of foreign apps.
    res.json({
      data: {
        tools: [],
        mcp_servers: [],
        models: [],
        skills: [],
        collections: [],
        nurAdminVergibt: true,
      },
    });
    return;
  }
  res.json({ data: await coreAgenten('/agent-catalog', { person: p.username }) });
});

// GET|PUT /api/agenten/einstellungen — allow personal agents (admins only).
// GET /api/agenten/rezepte — starting points for the guided setup (ADR 0595). The recipes are the
// same for everyone; what a person may create with them is checked when the agent is created.
agentenRouter.get('/rezepte', requireAuth, (_req, res) => {
  res.json({ data: AGENTEN_REZEPTE });
});

agentenRouter.get('/einstellungen', requireAuth, async (_req, res) => {
  res.json({ data: { persoenlich: await persoenlicheAgentenErlaubt() } });
});

agentenRouter.put('/einstellungen', requireAuth, requireAdmin, async (req, res) => {
  const an = (req.body as { persoenlich?: unknown } | undefined)?.persoenlich === true;
  await setInstanceSetting(PERSOENLICHE_AGENTEN_KEY, an ? 'true' : 'false', req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    objectId: PERSOENLICHE_AGENTEN_KEY,
    after: { value: an },
  });
  res.json({ data: { persoenlich: an } });
});

// ── One agent ───────────────────────────────────────────────────────────────────────────────

agentenRouter.get('/:name', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const p = person(req);
  const a = await zusammenfassung(name);
  if (!(await siehtAgent(a, p, rollenJeApp(p.username)))) {
    throw new AppError(404, 'NOT_FOUND', 'Agent not found');
  }
  res.json({
    data: {
      ...(await holeAgent(name)),
      darfBearbeiten: await darfAgentBearbeiten(a, p, rollenJeApp(p.username)),
    },
  });
});

agentenRouter.post('/', requireAuth, async (req, res) => {
  const p = person(req);
  const body = { ...((req.body ?? {}) as Record<string, unknown>) };
  if (!p.isAdmin) {
    // An app manager creates agents only in **their** app (E2 b).
    const slug = typeof body['app_slug'] === 'string' ? body['app_slug'] : '';
    if (!slug || (await rollenJeApp(p.username)(slug)) !== 'admin') {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only admins and the app managers may create agents'
      ).withMessageKey('serverErrors.agenten.createNotAllowed');
    }
    body['is_template'] = false;
    // ADR 0588: a new agent of the manager starts without permissions — the instance admin grants them.
    pruefeRechte(body, { app_slug: slug }, await agentenOrte());
  }
  const angelegt = await coreAgenten<Record<string, unknown>>('/agents', {
    method: 'POST',
    body,
    person: p.username,
    instanzAdmin: p.isAdmin,
  });
  await audit({
    username: p.username,
    action: 'create',
    objectType: 'core_agent',
    objectId: String(body['name'] ?? ''),
    after: { app: body['app_slug'] ?? null },
  });
  res.status(201).json({ data: angelegt });
});

agentenRouter.put('/:name', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const a = await bearbeitbar(req, name);
  const p = person(req);
  const body = nurErlaubteFelder((req.body ?? {}) as Record<string, unknown>, p, a);
  if (!p.isAdmin && !a.owner) {
    // ADR 0588: keeping or removing yes, adding no — compared against the whole agent.
    pruefeRechte(body, await holeAgent(name), await agentenOrte());
  }
  const geaendert = await coreAgenten<Record<string, unknown>>(
    `/agents/${encodeURIComponent(name)}`,
    {
      method: 'PUT',
      body,
      person: p.username,
      instanzAdmin: p.isAdmin,
    }
  );
  await audit({ username: p.username, action: 'update', objectType: 'core_agent', objectId: name });
  res.json({ data: geaendert });
});

// POST /api/agenten/:name/pausieren { pausiert } — pause an agent or let it continue (ADR 0594).
// Besides whoever may edit it, the **person responsible** may: she could cancel its runs but not
// stop its schedule. Only this one field travels — the route is no second way to change an agent.
agentenRouter.post('/:name/pausieren', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const pausiert = (req.body as { pausiert?: unknown } | undefined)?.pausiert;
  if (typeof pausiert !== 'boolean') {
    throw new AppError(400, 'VALIDATION_ERROR', 'pausiert (boolean) is required');
  }
  const a = await zusammenfassung(name);
  const p = person(req);
  const rolle = rollenJeApp(p.username);
  if (!(await darfPausieren(a, p, rolle))) {
    // For whoever cannot see it, it does not exist — no oracle about names.
    if (!(await siehtAgent(a, p, rolle))) throw new AppError(404, 'NOT_FOUND', 'Agent not found');
    throw new AppError(403, 'FORBIDDEN', 'You may not pause this agent').withMessageKey(
      'serverErrors.agenten.pauseNotAllowed'
    );
  }
  await coreAgenten(`/agents/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { paused: pausiert },
    person: p.username,
    instanzAdmin: p.isAdmin,
  });
  await audit({
    username: p.username,
    action: 'update',
    objectType: 'core_agent',
    objectId: name,
    after: { paused: pausiert },
  });
  res.json({ data: { name, paused: pausiert } });
});

agentenRouter.delete('/:name', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  await bearbeitbar(req, name);
  await coreAgenten(`/agents/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    person: req.auth!.username,
  });
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'core_agent',
    objectId: name,
  });
  res.status(204).end();
});

agentenRouter.get('/:name/laeufe', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const p = person(req);
  const a = await zusammenfassung(name);
  if (!(await siehtAgent(a, p, rollenJeApp(p.username)))) {
    throw new AppError(404, 'NOT_FOUND', 'Agent not found');
  }
  const laeufe = await coreAgenten<Array<Record<string, unknown>>>(
    `/agents/${encodeURIComponent(name)}/runs?limit=30`,
    { person: p.username }
  );
  res.json({ data: laeufe });
});

agentenRouter.get('/:name/laeufe/:runId', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const runId = strParam(req.params['runId'] as string | string[] | undefined) ?? '';
  const p = person(req);
  const a = await zusammenfassung(name);
  if (!(await siehtAgent(a, p, rollenJeApp(p.username)))) {
    throw new AppError(404, 'NOT_FOUND', 'Agent not found');
  }
  const lauf = await coreAgenten<Record<string, unknown>>(
    `/agent-runs/${encodeURIComponent(runId)}`,
    {
      person: p.username,
    }
  );
  if (lauf['agent'] !== name) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  res.json({ data: lauf });
});

// POST /api/agenten/:name/test { question, variables?, stream?, probe?, wiederholt? } — test run in the
// workspace. `probe: true` makes it a **dry run** (Core ADR-114, Apps ADR 0595): the agent thinks
// and reads; what it would change is recorded and reported, not done. A Core that does not know
// dry runs gets no run at all (409 CORE_OUTDATED) — never a real one in its place.
// `wiederholt: <runId>` repeats that run with the (changed) task; Core books it as predecessor
// (Core ADR-116, ADR 0596) — and whoever oversees the run may do it, not only who may edit.
agentenRouter.post('/:name/test', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const body = (req.body ?? {}) as {
    question?: unknown;
    variables?: unknown;
    stream?: unknown;
    probe?: unknown;
    wiederholt?: unknown;
  };
  const wiederholt =
    typeof body.wiederholt === 'string' && /^[0-9a-f-]{36}$/i.test(body.wiederholt)
      ? body.wiederholt
      : null;
  const a = wiederholt ? await wiederholbar(req, name, wiederholt) : await bearbeitbar(req, name);
  const probe = body.probe === true;
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question)
    throw new AppError(400, 'BAD_REQUEST', '`question` is missing').withMessageKey(
      'serverErrors.agenten.questionMissing'
    );
  const variables =
    body.variables && typeof body.variables === 'object'
      ? (body.variables as Record<string, unknown>)
      : {};
  const appId = await appIdVon(a.app_slug);
  if (body.stream === true) {
    await streamWeiterreichen(
      req,
      res,
      name,
      {
        question,
        variables,
        ...(probe ? { probe: true } : {}),
        ...(wiederholt ? { retry_of: wiederholt } : {}),
      },
      appId
    );
    return;
  }
  res.json({
    data: await starteAgent(name, {
      question,
      variables,
      person: req.auth!.username,
      appId,
      ...(probe ? { dryRun: true } : {}),
      ...(wiederholt ? { wiederholt } : {}),
    }),
  });
});

async function appIdVon(slug: string | null): Promise<number | null> {
  if (!slug) return null;
  const { rows } = await pool.query<{ id: number }>(
    'SELECT id FROM app.application WHERE slug = $1',
    [slug]
  );
  return rows[0]?.id ?? null;
}

// ── Personal agents (E17/E18) ────────────────────────────────────────────────────────────────

agentenRouter.post('/:vorlage/persoenlich', requireAuth, async (req, res) => {
  if (!(await persoenlicheAgentenErlaubt())) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Personal agents are not enabled on this instance'
    ).withMessageKey('serverErrors.agenten.personalDisabled');
  }
  const vorlage = strParam(req.params['vorlage'] as string | string[] | undefined) ?? '';
  const body = (req.body ?? {}) as Record<string, unknown>;
  const kurz = typeof body['name'] === 'string' ? body['name'].trim() : '';
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(kurz)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Name: 2–41 characters, lowercase letters, digits, hyphen'
    ).withMessageKey('serverErrors.agenten.nameFormat');
  }
  const user = req.auth!.username;
  // The name carries the person — two people can name the same template the same.
  const name = `${user.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${kurz}`.slice(0, 100);
  const angelegt = await coreAgenten<Record<string, unknown>>(
    `/agents/${encodeURIComponent(vorlage)}/personal`,
    {
      method: 'POST',
      body: {
        name,
        owner: user,
        instructions: typeof body['instructions'] === 'string' ? body['instructions'] : '',
        variables:
          body['variables'] && typeof body['variables'] === 'object' ? body['variables'] : {},
        heartbeat_cron:
          typeof body['heartbeat_cron'] === 'string' && body['heartbeat_cron']
            ? body['heartbeat_cron']
            : null,
        // Passed through so that Core **says so**: there is no heartbeat for personal
        // agents for now (`409 PERSONAL_HEARTBEAT_DISABLED`, Core ADR-093).
        heartbeat_enabled: body['heartbeat_enabled'] === true,
      },
      person: user,
    }
  );
  await audit({
    username: user,
    action: 'create',
    objectType: 'core_agent',
    objectId: name,
    after: { vorlage, persoenlich: true },
  });
  res.status(201).json({ data: angelegt });
});

// POST /api/agenten/:name/vorschlag-uebernehmen — adopt the suggestion (reflection/ACE) as a work instruction.
agentenRouter.post('/:name/vorschlag-uebernehmen', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  await bearbeitbar(req, name);
  const r = await coreAgenten<Record<string, unknown>>(
    `/agents/${encodeURIComponent(name)}/apply-suggestion`,
    { method: 'POST', person: req.auth!.username }
  );
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'core_agent',
    objectId: name,
    after: { vorschlag: 'uebernommen' },
  });
  res.json({ data: r });
});

// POST /api/agenten/:name/werkzeugkasten { freigeben? } — the own app as a toolbox:
// an **own** MCP access per agent, only for its app, with its responsible person
// in the record; it can write only what the app's pages offer as an action (`actions:invoke`,
// never `records:write`). Connecting again revokes the old access.
agentenRouter.post('/:name/werkzeugkasten', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const a = await bearbeitbar(req, name);
  if (a.owner) {
    // ADR 0545: the toolbox access belongs to the app (`person: null`), not the person —
    // their agent would thereby see more than they do. Rejected **before** an access is created.
    throw new AppError(
      409,
      'FEATURE_DISABLED',
      'A personal agent gets no toolbox: its access belongs to the app, not to you'
    ).withMessageKey('serverErrors.agenten.personalNoToolbox');
  }
  if (!a.app_slug) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Only an agent that belongs to an app gets its toolbox'
    ).withMessageKey('serverErrors.agenten.toolboxOnlyAppAgent');
  }
  if (!a.responsible) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'The agent needs a responsible person first — they appear in the record of every change'
    ).withMessageKey('serverErrors.agenten.needsResponsible');
  }
  const appId = await appIdVon(a.app_slug);
  if (appId === null) throw new AppError(404, 'NOT_FOUND', 'App not found');
  const optIn = await pool.query<{ value: string }>(
    "SELECT value FROM app.application_variable WHERE app_id = $1 AND key = 'AGENT_TOOLS_ENABLED'",
    [appId]
  );
  if (optIn.rows[0]?.value !== 'true') {
    if ((req.body as { freigeben?: unknown } | undefined)?.freigeben !== true) {
      throw new AppError(
        409,
        'FEATURE_DISABLED',
        'The app does not release its tools to agents yet (AGENT_TOOLS_ENABLED)'
      ).withMessageKey('serverErrors.agenten.toolsNotEnabled');
    }
    await pool.query(
      `INSERT INTO app.application_variable (app_id, key, value, description, sort_order, created_by)
       VALUES ($1, 'AGENT_TOOLS_ENABLED', 'true', 'Werkzeuge der App für Agenten (MCP)', 0, $2)
       ON CONFLICT (app_id, key) DO UPDATE SET value = 'true'`,
      [appId, req.auth!.username]
    );
  }
  const zugangName = `agent-${name}`.replace(/[^A-Za-z0-9 _.-]+/g, '-').slice(0, 100);
  for (const alt of await listMcpClients()) {
    if (alt.name === zugangName && alt.id !== null) await revokeMcpClient(alt.id);
  }
  // A revoked access keeps its name (logs stay resolvable) — the new one therefore gets
  // a timestamp if the name is already taken.
  const belegt = (await listMcpClients()).some((c) => c.name === zugangName);
  const { client, token } = await createMcpClient({
    name: belegt ? `${zugangName.slice(0, 85)}-${Date.now().toString(36)}` : zugangName,
    scopes: ['sources:read', 'records:read', 'actions:invoke'],
    appIds: [appId],
    verantwortlich: a.responsible,
  });
  const server = `morfira-${a.app_slug}-${name}`.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 100);
  const r = await coreAgenten<{ server: string; tools: string[]; mcp_servers: string[] }>(
    `/agents/${encodeURIComponent(name)}/toolbox`,
    {
      method: 'POST',
      body: { server, endpoint: `${config.appsInternalUrl.replace(/\/$/, '')}/mcp`, token },
      person: req.auth!.username,
      timeoutMs: 60_000,
    }
  );
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'mcp_client',
    objectId: client.id,
    after: {
      agent: name,
      app: a.app_slug,
      verantwortlich: a.responsible,
      werkzeuge: r.tools.length,
    },
  });
  res.json({ data: { zugang: client.name, server: r.server, werkzeuge: r.tools } });
});

agentenRouter.post('/:name/verlaengern', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const a = await bearbeitbar(req, name);
  if (!a.owner) {
    throw new AppError(400, 'BAD_REQUEST', 'Only personal agents expire').withMessageKey(
      'serverErrors.agenten.onlyPersonalExpire'
    );
  }
  res.json({
    data: await coreAgenten(`/agents/${encodeURIComponent(name)}/extend`, {
      method: 'POST',
      person: req.auth!.username,
    }),
  });
});

// ── Freigabe-Regeln (Core ADR-087) ───────────────────────────────────────────────────────────

/**
 * A rule replaces approvals — it makes **in advance** the decision that otherwise the
 * responsible person makes in Oversight. Therefore only whoever makes this decision may do it: the
 * instance admin or the responsible person of the agent (if they may also edit it). A
 * personal agent gets no rules: it can never do more than its template.
 */
async function regelnVerwaltbar(req: Request, name: string): Promise<CoreAgentSummary> {
  const a = await bearbeitbar(req, name);
  const verboten = regelnVerwaltenVerboten(a, person(req));
  if (verboten) {
    throw new AppError(403, 'FORBIDDEN', verboten.text).withMessageKey(verboten.key);
  }
  return a;
}

async function regelDesAgenten(name: string, id: string, p: string): Promise<void> {
  const regeln = await coreAgenten<Array<{ id: string }>>(
    `/approval-rules?agent=${encodeURIComponent(name)}`,
    { person: p }
  );
  if (!regeln.some((r) => r.id === id))
    throw new AppError(404, 'NOT_FOUND', 'Rule not found').withMessageKey(
      'serverErrors.agenten.ruleNotFound'
    );
}

agentenRouter.get('/:name/regeln', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const p = person(req);
  const a = await zusammenfassung(name);
  if (!(await siehtAgent(a, p, rollenJeApp(p.username)))) {
    throw new AppError(404, 'NOT_FOUND', 'Agent not found');
  }
  res.json({
    data: await coreAgenten(`/approval-rules?agent=${encodeURIComponent(name)}`, {
      person: p.username,
    }),
  });
});

agentenRouter.post('/:name/regeln', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const a = await regelnVerwaltbar(req, name);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const tool = typeof body['tool'] === 'string' ? body['tool'] : '';
  const regel = typeof body['name'] === 'string' ? body['name'].trim() : '';
  if (!regel) {
    throw new AppError(400, 'BAD_REQUEST', '`name` is missing').withMessageKey(
      'serverErrors.agenten.nameMissing'
    );
  }
  if (!werkzeugDesAgenten(a, tool)) {
    throw new AppError(400, 'BAD_REQUEST', 'The tool does not belong to this agent').withMessageKey(
      'serverErrors.agenten.toolNotOfAgent'
    );
  }
  const angelegt = await coreAgenten<Record<string, unknown>>('/approval-rules', {
    method: 'POST',
    body: {
      name: regel,
      agent: name,
      tool,
      conditions: body['conditions'] ?? {},
      max_per_day: body['max_per_day'] ?? 10,
    },
    person: req.auth!.username,
  });
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'core_approval_rule',
    objectId: regel,
    after: { agent: name, tool },
  });
  res.status(201).json({ data: angelegt });
});

agentenRouter.put('/:name/regeln/:id', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const id = strParam(req.params['id'] as string | string[] | undefined) ?? '';
  await regelnVerwaltbar(req, name);
  await regelDesAgenten(name, id, req.auth!.username);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const aenderung: Record<string, unknown> = {};
  for (const k of ['conditions', 'max_per_day', 'active']) if (k in body) aenderung[k] = body[k];
  const geaendert = await coreAgenten(`/approval-rules/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: aenderung,
    person: req.auth!.username,
  });
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'core_approval_rule',
    objectId: id,
    after: { agent: name, ...aenderung },
  });
  res.json({ data: geaendert });
});

agentenRouter.delete('/:name/regeln/:id', requireAuth, async (req, res) => {
  const name = strParam(req.params['name'] as string | string[] | undefined) ?? '';
  const id = strParam(req.params['id'] as string | string[] | undefined) ?? '';
  await regelnVerwaltbar(req, name);
  await regelDesAgenten(name, id, req.auth!.username);
  await coreAgenten(`/approval-rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    person: req.auth!.username,
  });
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'core_approval_rule',
    objectId: id,
    before: { agent: name },
  });
  res.status(204).end();
});
