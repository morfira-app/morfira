import { randomBytes } from 'node:crypto';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { hashToken } from '../mcp/client.js';
import { AppError } from '../middleware/error-handler.js';
import { getUserAppRole } from '../middleware/rbac.js';
import { coreAgenten, holeAgent, type CoreAgentSummary } from './ai/core-agenten.js';
import {
  assistentRuht,
  assistentZeile,
  type AssistentRuht,
  type AssistentZeile,
} from './assistent-zugang.js';
import { assistentErlaubt } from './instance-settings.js';

/**
 * **The personal assistant in Morfira** (ADR 0546, Core ADR-094). An assistant is a personal agent
 * of Core from the template {@link VORLAGE} — Core is the engine —, and Morfira keeps track of what
 * Core cannot know: who has one, whether it rests, and with which permissions it reads.
 *
 * It reads through **one** access on behalf of ({@link anschliessen}): Core names the
 * person per call, Morfira computes their permissions (`mcp/client.ts`, `mcp/person.ts`). No token per person.
 */

/** The template in Core from which every assistant is derived (shipped, Core ADR-094). */
export const VORLAGE = 'assistent';
/** The MCP server in Core behind which Morfira's access on behalf of stands. */
export const SERVER = 'morfira';
/** The access on behalf of in `mcp_client` — there is at most one valid one. */
export const ZUGANG = 'core-im-auftrag';
/** How often Morfira renews the agent's 90-day term in Core, as long as the person is alive. */
const VERLAENGERN_NACH_TAGEN = 30;

/** The name of a person's assistant in Core — it carries the person. */
export function agentName(person: string): string {
  const kurz = person
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${kurz || 'person'}-assistent`.slice(0, 100);
}

export interface AssistentStand {
  /** Has the operator enabled the assistant? */
  erlaubt: boolean;
  eingerichtet: boolean;
  agent: string | null;
  pausiert: boolean;
  /** Why it is currently not working — `null` if it may work or is not set up. */
  ruht: AssistentRuht | 'nicht-erlaubt' | 'ohne-modell' | 'ohne-vorlage' | null;
  /** The apps it knows: the person has a role there, and the app releases its tools. */
  apps: Array<{ slug: string; name: string }>;
  /** The person's own instruction to their assistant (empty if none or Core is missing). */
  anweisung: string;
}

/** The apps in which this person's assistant can read (spike V1, F5 — show, not change). */
export async function bekannteApps(person: string): Promise<AssistentStand['apps']> {
  const { rows } = await pool.query<{ id: number; slug: string; name: string }>(
    `SELECT a.id, a.slug, a.name FROM app.application a
       JOIN app.application_variable v
         ON v.app_id = a.id AND v.key = 'AGENT_TOOLS_ENABLED' AND v.value = 'true'
      WHERE a.is_active = true ORDER BY a.name`
  );
  const apps: AssistentStand['apps'] = [];
  for (const r of rows) {
    if ((await getUserAppRole(r.id, person)) !== null) apps.push({ slug: r.slug, name: r.name });
  }
  return apps;
}

async function agentImCore(name: string): Promise<CoreAgentSummary | null> {
  const { agents } = await coreAgenten<{ agents: CoreAgentSummary[] }>('/agents');
  return agents.find((a) => a.name === name) ?? null;
}

export async function stand(person: string): Promise<AssistentStand> {
  const erlaubt = await assistentErlaubt();
  const zeile = await assistentZeile(person);
  if (!zeile) {
    return {
      erlaubt,
      eingerichtet: false,
      agent: null,
      pausiert: false,
      ruht: null,
      apps: [],
      anweisung: '',
    };
  }
  let ruht: AssistentStand['ruht'] = erlaubt ? await assistentRuht(person) : 'nicht-erlaubt';
  let anweisung = '';
  // What only Core knows: if the template has a model, it still exists — and the own instruction.
  // Without Core it stays with what Morfira knows: the state should not fail on one query.
  try {
    const a = (await holeAgent(zeile.agent)) as {
      model?: string | null;
      template_missing?: boolean;
      personal_instructions?: string | null;
    };
    anweisung = a.personal_instructions ?? '';
    if (ruht === null) {
      if (a.template_missing) ruht = 'ohne-vorlage';
      else if (!a.model) ruht = 'ohne-modell';
    }
  } catch {
    /* unknown is not “rests” */
  }
  return {
    erlaubt,
    eingerichtet: true,
    agent: zeile.agent,
    pausiert: zeile.pausiert,
    ruht,
    apps: await bekannteApps(person),
    anweisung,
  };
}

/**
 * Sets up a person's assistant: derives the personal agent from the template in Core
 * and remembers it. Calling it twice changes nothing. The person decides that themselves — no
 * assistant comes into being without them (Core may only name who is listed here).
 */
export async function einrichten(person: string): Promise<AssistentZeile> {
  if (!(await assistentErlaubt())) {
    throw new AppError(
      403,
      'FEATURE_DISABLED',
      'The personal assistant is not enabled on this instance'
    ).withMessageKey('serverErrors.servicesAssistent.disabled');
  }
  const vorhanden = await assistentZeile(person);
  if (vorhanden) return vorhanden;
  const name = agentName(person);
  try {
    await coreAgenten(`/agents/${encodeURIComponent(VORLAGE)}/personal`, {
      method: 'POST',
      body: { name, owner: person },
      person,
    });
  } catch (err) {
    // It already exists (set up earlier, the row here is missing): the same agent, if it belongs to the
    // person — otherwise the name is taken, and that is an error.
    const code = (err as { details?: { coreCode?: string } }).details?.coreCode;
    if (code !== 'AGENT_EXISTS') throw err;
    const a = await agentImCore(name);
    if (!a || a.owner !== person) throw err;
  }
  await pool.query(
    `INSERT INTO app.assistent (person, agent) VALUES ($1, $2) ON CONFLICT (person) DO NOTHING`,
    [person, name]
  );
  return (await assistentZeile(person))!;
}

export async function pausieren(person: string, pausiert: boolean): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE app.assistent SET pausiert = $2 WHERE person = $1`,
    [person, pausiert]
  );
  if ((rowCount ?? 0) === 0) {
    throw new AppError(404, 'NOT_FOUND', 'No assistant set up').withMessageKey(
      'serverErrors.servicesAssistent.notSetUp'
    );
  }
}

/**
 * Removes the assistant: first the row (from then on nobody can name it any more), then the agent.
 *
 * **The memory stays with the person** (ADR 0551, E15): it belongs to them, not to the assistant —
 * a new one knows them again. `gedaechtnisLoeschen` takes it along at their request.
 */
export async function entfernen(
  person: string,
  opts: { gedaechtnisLoeschen?: boolean } = {}
): Promise<boolean> {
  const zeile = await assistentZeile(person);
  if (!zeile) return false;
  await pool.query(`DELETE FROM app.assistent WHERE person = $1`, [person]);
  try {
    const frage = opts.gedaechtnisLoeschen ? '?forget_memory=true' : '';
    await coreAgenten(`/agents/${encodeURIComponent(zeile.agent)}${frage}`, {
      method: 'DELETE',
      person,
    });
  } catch (err) {
    // The agent then stays in Core, but can read nothing in Morfira any more (no row) and
    // expires after 90 days. The person has their will; the admin sees the rest in the workplace.
    logger.warn({ err }, 'Assistent: Agent im Core nicht gelöscht');
  }
  return true;
}

/**
 * Renews the agent's term in Core if that last happened more than
 * {@link VERLAENGERN_NACH_TAGEN} days ago. Core lets every personal agent expire after 90
 * days (Core ADR-086); for the assistant the sign of life applies instead (E8). Whoever
 * is alive gets extended — whoever is absent for 30 days rests anyway.
 */
export async function fristErneuern(person: string): Promise<void> {
  const { rows } = await pool.query<{ agent: string }>(
    `UPDATE app.assistent SET verlaengert_am = now()
      WHERE person = $1 AND verlaengert_am < now() - make_interval(days => $2)
      RETURNING agent`,
    [person, VERLAENGERN_NACH_TAGEN]
  );
  const agent = rows[0]?.agent;
  if (!agent) return;
  try {
    await coreAgenten(`/agents/${encodeURIComponent(agent)}/extend`, { method: 'POST', person });
  } catch (err) {
    // Not extended: try again next time.
    await pool
      .query(
        `UPDATE app.assistent SET verlaengert_am = now() - make_interval(days => $2)
          WHERE person = $1`,
        [person, VERLAENGERN_NACH_TAGEN + 1]
      )
      .catch(() => undefined);
    logger.warn({ err }, 'Assistent: Frist im Core nicht erneuert');
  }
}

/**
 * **Connects Morfira as a server on behalf of to Core** (Core ADR-094): creates the one access —
 * an existing one is withdrawn, so the token is renewed —, hands it to Core and attaches the server
 * to the template. Core gets the token exactly here, never again; Morfira keeps only the hash.
 *
 * Called when an admin enables the assistant. `verantwortlich` is this admin: they
 * vouch that Core in this instance may speak for people.
 */
export async function anschliessen(admin: string): Promise<{ werkzeuge: number }> {
  const token = randomBytes(32).toString('base64url');
  await pool.query(
    `UPDATE app.mcp_client
        SET revoked_at = now(), is_active = false, token_hash = 'revoked:' || id || ':' || token_hash
      WHERE im_auftrag = true AND revoked_at IS NULL`
  );
  await pool.query(
    `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, verantwortlich, im_auftrag)
     VALUES ($1, $2, '[]'::jsonb, '[]'::jsonb, $3, true)`,
    [ZUGANG, hashToken(token), admin]
  );
  const r = await coreAgenten<{ tools: string[] }>('/on-behalf-server', {
    method: 'POST',
    body: {
      server: SERVER,
      endpoint: `${config.appsInternalUrl.replace(/\/$/, '')}/mcp`,
      token,
      agents: [VORLAGE],
    },
    person: admin,
    timeoutMs: 60_000,
  });
  return { werkzeuge: r.tools.length };
}

/**
 * **Re-reads the tools of the server on behalf of** (ADR 0562, Core ADR-104) — without a new token.
 * A tool that offers a new version (`apps_propose_action`) would otherwise reach Core only the next time
 * the assistant is enabled. Only if the assistant is allowed and an access on
 * behalf of exists; otherwise there is nothing to read in. Throws on an error of Core.
 */
export async function werkzeugeNeuEinlesen(): Promise<{ werkzeuge: number } | null> {
  if (!(await assistentErlaubt())) return null;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM app.mcp_client WHERE im_auftrag = true AND revoked_at IS NULL AND is_active`
  );
  if (!rowCount) return null;
  const r = await coreAgenten<{ tools: string[] }>(
    `/on-behalf-server/${encodeURIComponent(SERVER)}/discover`,
    { method: 'POST', body: {}, timeoutMs: 60_000 }
  );
  return { werkzeuge: r.tools.length };
}

/**
 * On startup: re-read, with a few attempts — after an update Core often comes up only after Apps.
 * A failure is in the log and holds nothing up; the next enabling catches up.
 */
export function starteWerkzeugAbgleich(versuche = 5, abstandMs = 30_000): void {
  const versuch = (n: number): void => {
    werkzeugeNeuEinlesen()
      .then((r) => {
        if (r) logger.info({ werkzeuge: r.werkzeuge }, 'Assistent: Werkzeuge neu eingelesen');
      })
      .catch((err: unknown) => {
        if (n + 1 < versuche) setTimeout(() => versuch(n + 1), abstandMs).unref();
        else logger.warn({ err }, 'Assistent: Werkzeuge konnten nicht neu eingelesen werden');
      });
  };
  setTimeout(() => versuch(0), 10_000).unref();
}
