import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { coreAgenten } from './ai/core-agenten.js';

/**
 * **A person's memory** (ADR 0551; Core ADR-097).
 *
 * The memory lives in Core and belongs to the person, not to their assistant. Morfira passes on every
 * request **as the signed-in person** — there is no parameter with which another's
 * memory could be read, not even for admins. What Morfira contributes is the
 * **origin in words**: Core knows for an entry only the run it comes from; which
 * conversation the run belongs to is in the person's threads.
 *
 * Two stocks (E14): the own memory (change, delete) and what specialist agents have
 * noted about the person (read, delete).
 */

export type Herkunft = 'run' | 'person' | 'migrated';

export interface GedaechtnisEintrag {
  id: string;
  content: string;
  kind: string;
  /** `proposed`: a suggestion of the assistant — it applies only once the person confirms it. */
  status: 'confirmed' | 'proposed';
  herkunft: Herkunft;
  /** For `migrated`: the agent from which the entry was taken over; for `run`: the assistant. */
  quelle: string | null;
  /** The conversation the entry comes from — `null` if the thread no longer exists. */
  faden: { id: number; titel: string } | null;
  /** The person's words from which the entry arose. */
  beleg: string | null;
  /** For a consolidation suggestion: the entries it replaces once the person accepts it. */
  ersetzt: string[];
  erstelltAm: string | null;
  geaendertAm: string | null;
}

export interface AgentenEintrag {
  id: string;
  agent: string;
  /** The agent no longer exists — the entry just lies there. */
  agentEntfernt: boolean;
  kind: string;
  content: string;
  erstelltAm: string | null;
}

export interface Gedaechtnis {
  /** `false`: no Core connected — then there is no memory, and the page says so. */
  verfuegbar: boolean;
  eigene: GedaechtnisEintrag[];
  agenten: AgentenEintrag[];
  /** How many entries the memory holds — `null` if Core does not state it. */
  grenze: number | null;
}

interface CoreEintrag {
  id: string;
  content: string;
  kind: string;
  status?: string;
  source_kind: Herkunft;
  source_ref: string | null;
  source_label: string | null;
  evidence: string | null;
  replaces?: string[] | null;
  created_at: string | null;
  updated_at: string | null;
}

interface CoreAgentenEintrag {
  id: string;
  agent: string;
  agent_removed: boolean;
  kind: string;
  content: string;
  created_at: string | null;
}

const PFAD = '/memory';
const ART = 'persoenlich';

/** Without Core there is no memory — that is a state, not an error. */
function ohneCore(err: unknown): boolean {
  return err instanceof AppError && err.code === 'CORE_NOT_CONNECTED';
}

/** Which run belongs to which thread of the person (from the evidence of their conversations). */
async function laeufeDerFaeden(
  person: string
): Promise<Map<string, { id: number; titel: string }>> {
  const { rows } = await pool.query<{ id: number; title: string; run_id: string }>(
    `SELECT c.id, c.title, m->'lauf'->>'runId' AS run_id
       FROM app.ai_conversation c, jsonb_array_elements(c.messages) m
      WHERE c.username = $1 AND c.kind = $2 AND m->'lauf'->>'runId' IS NOT NULL`,
    [person, ART]
  );
  return new Map(rows.map((r) => [r.run_id, { id: r.id, titel: r.title }]));
}

function eintrag(e: CoreEintrag, faeden: Map<string, { id: number; titel: string }>) {
  return {
    id: e.id,
    content: e.content,
    kind: e.kind,
    status: e.status === 'proposed' ? 'proposed' : 'confirmed',
    herkunft: e.source_kind,
    quelle: e.source_label,
    faden: e.source_ref ? (faeden.get(e.source_ref) ?? null) : null,
    beleg: e.evidence,
    ersetzt: Array.isArray(e.replaces) ? e.replaces.filter((x) => typeof x === 'string') : [],
    erstelltAm: e.created_at,
    geaendertAm: e.updated_at,
  } satisfies GedaechtnisEintrag;
}

export async function gedaechtnis(person: string): Promise<Gedaechtnis> {
  let core: { own: CoreEintrag[]; agents: CoreAgentenEintrag[]; limit?: number };
  try {
    core = await coreAgenten(PFAD, { person });
  } catch (err) {
    if (ohneCore(err)) return { verfuegbar: false, eigene: [], agenten: [], grenze: null };
    throw err;
  }
  const faeden = await laeufeDerFaeden(person);
  return {
    verfuegbar: true,
    grenze: typeof core.limit === 'number' ? core.limit : null,
    eigene: core.own.map((e) => eintrag(e, faeden)),
    agenten: core.agents.map((a) => ({
      id: a.id,
      agent: a.agent,
      agentEntfernt: a.agent_removed,
      kind: a.kind,
      content: a.content,
      erstelltAm: a.created_at,
    })),
  };
}

export async function ergaenzen(person: string, content: string): Promise<GedaechtnisEintrag> {
  const e = await coreAgenten<CoreEintrag>(PFAD, { method: 'POST', body: { content }, person });
  return eintrag(e, new Map());
}

export async function aendern(
  person: string,
  id: string,
  content: string
): Promise<GedaechtnisEintrag> {
  const e = await coreAgenten<CoreEintrag>(`${PFAD}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { content },
    person,
  });
  return eintrag(e, await laeufeDerFaeden(person));
}

/** The person confirms a suggestion of their assistant (Core ADR-098) — from then on it applies. */
export async function bestaetigen(person: string, id: string): Promise<GedaechtnisEintrag> {
  const e = await coreAgenten<CoreEintrag>(`${PFAD}/${encodeURIComponent(id)}/confirm`, {
    method: 'POST',
    person,
  });
  return eintrag(e, await laeufeDerFaeden(person));
}

export async function loeschen(person: string, id: string): Promise<void> {
  await coreAgenten(`${PFAD}/${encodeURIComponent(id)}`, { method: 'DELETE', person });
}

export async function loescheAgentenEintrag(person: string, id: string): Promise<void> {
  await coreAgenten(`${PFAD}/agents/${encodeURIComponent(id)}`, { method: 'DELETE', person });
}

export type Umfang = 'eigene' | 'agenten' | 'alles' | 'faden';

const SCOPE: Record<Exclude<Umfang, 'faden'>, string> = {
  eigene: 'own',
  agenten: 'agents',
  alles: 'everything',
};

/**
 * Forget several at once. `faden` deletes what the assistant learned from **this conversation**
 * — the thread must belong to the person; the runs are in its evidence.
 */
export async function vergessen(
  person: string,
  umfang: Umfang,
  fadenId?: number
): Promise<{ eigene: number; agenten: number }> {
  let body: { scope: string; run_ids?: string[] };
  if (umfang === 'faden') {
    if (!Number.isInteger(fadenId)) {
      throw new AppError(400, 'BAD_REQUEST', 'fadenId is missing').withMessageKey(
        'serverErrors.servicesAssistentGedaechtnis.fadenIdMissing'
      );
    }
    const { rows } = await pool.query<{ run_id: string }>(
      `SELECT m->'lauf'->>'runId' AS run_id
         FROM app.ai_conversation c, jsonb_array_elements(c.messages) m
        WHERE c.id = $1 AND c.username = $2 AND c.kind = $3 AND m->'lauf'->>'runId' IS NOT NULL`,
      [fadenId, person, ART]
    );
    // No run, no call: with an empty list Core would delete nothing anyway.
    if (rows.length === 0) return { eigene: 0, agenten: 0 };
    body = { scope: 'runs', run_ids: rows.map((r) => r.run_id) };
  } else {
    body = { scope: SCOPE[umfang] };
  }
  const r = await coreAgenten<{ own: number; agents: number }>(`${PFAD}/forget`, {
    method: 'POST',
    body,
    person,
  });
  return { eigene: r.own, agenten: r.agents };
}

// ── For the administration: scope and deletion — never the content (E5) ───────────────────────

export interface GedaechtnisUmfang {
  person: string;
  eintraege: number;
  zeichen: number;
  zuletzt: string | null;
}

export async function umfang(): Promise<GedaechtnisUmfang[]> {
  try {
    const rows = await coreAgenten<
      Array<{ owner: string; entries: number; chars: number; latest: string | null }>
    >(`${PFAD}/sizes`);
    return rows.map((r) => ({
      person: r.owner,
      eintraege: r.entries,
      zeichen: r.chars,
      zuletzt: r.latest,
    }));
  } catch (err) {
    if (ohneCore(err)) return [];
    throw err;
  }
}

/** Delete everything of a person: their memory and what specialist agents have noted about them. */
export async function vergessenFuer(person: string): Promise<{ eigene: number; agenten: number }> {
  const r = await coreAgenten<{ own: number; agents: number }>(
    `${PFAD}/of/${encodeURIComponent(person)}/forget`,
    { method: 'POST' }
  );
  return { eigene: r.own, agenten: r.agents };
}
