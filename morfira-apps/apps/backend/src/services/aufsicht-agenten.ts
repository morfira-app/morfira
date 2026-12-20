import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import {
  beaufsichtigt,
  coreAgenten,
  type CoreActiveRun,
  type CoreApproval,
  type CoreQuestion,
  type Person,
} from './ai/core-agenten.js';

/**
 * **Core's agents in oversight** (Apps ADR 0510).
 *
 * What a Core agent wants to do outward waits as an approval in Core; what is currently running is in
 * its run register. Until now only the instance admin saw both, in the administration. Now it is seen by
 * **whoever is responsible for the agent** (`responsible`, ADR-085) and **whoever started the run**
 * (`started_by`, ADR-086) — the admin sees everything. The responsible person or an admin may **decide**
 * (E11 by analogy: whoever vouches for the agent); the starter sees that something is waiting.
 *
 * Without Core there is nothing to oversee — the view is then empty, never an error.
 */

export interface AgentenFreigabe extends CoreApproval {
  /** May this person decide? (Responsible person or admin) */
  darfEntscheiden: boolean;
}

/** A question of an agent (Core ADR-117), as Oversight shows it. */
export interface AgentenRueckfrage extends CoreQuestion {
  /** May this person answer? (The responsible person or an admin — like deciding.) */
  darfAntworten: boolean;
}

export interface AgentenAufsicht {
  /** `false`: no Core connected or not reachable — the page then does not show the part. */
  verfuegbar: boolean;
  /** Not-Aus-Stand (`agents_enabled`). */
  agentsEnabled: boolean;
  freigaben: AgentenFreigabe[];
  /**
   * Approvals whose execution was interrupted (Core ADR-106, ADR 0569): whoever granted them
   * checks and notes whether it happened.
   */
  ungewiss: CoreApproval[];
  /** Questions of agents waiting for an answer (Core ADR-117, ADR 0596). */
  rueckfragen: AgentenRueckfrage[];
  laufen: CoreActiveRun[];
}

const LEER: AgentenAufsicht = {
  verfuegbar: false,
  agentsEnabled: true,
  freigaben: [],
  ungewiss: [],
  rueckfragen: [],
  laufen: [],
};

/** How Core records a person's decision from Morfira (`morfira:<name>`). */
const vonMir = (a: CoreApproval, person: Person) => a.decided_by === `morfira:${person.username}`;

function payloadText(p: Record<string, unknown>, key: string): string | null {
  const v = p[key];
  return typeof v === 'string' && v ? v : null;
}

export function darfEntscheiden(a: CoreApproval, person: Person): boolean {
  return person.isAdmin || payloadText(a.payload, 'responsible') === person.username;
}

export function sichtbareFreigabe(a: CoreApproval, person: Person): boolean {
  return beaufsichtigt(
    {
      responsible: payloadText(a.payload, 'responsible'),
      started_by: payloadText(a.payload, 'started_by'),
    },
    person
  );
}

/** Who sees a question: like an approval — the responsible person, the starter, an admin. */
export function sichtbareRueckfrage(q: CoreQuestion, person: Person): boolean {
  return beaufsichtigt({ responsible: q.responsible, started_by: q.started_by }, person);
}

export function darfAntworten(q: CoreQuestion, person: Person): boolean {
  return person.isAdmin || q.responsible === person.username;
}

/** Open questions — a Core before ADR-117 has none (its 404 is not an outage of Oversight). */
async function offeneRueckfragen(person: Person): Promise<CoreQuestion[]> {
  try {
    return await coreAgenten<CoreQuestion[]>('/agent-questions?status=open', {
      person: person.username,
    });
  } catch (err) {
    if (err instanceof AppError && err.code === 'CORE_OUTDATED') return [];
    throw err;
  }
}

export async function agentenAufsicht(person: Person): Promise<AgentenAufsicht> {
  try {
    const [freigaben, ungewiss, laeufe, fragen] = await Promise.all([
      coreAgenten<CoreApproval[]>('/approvals?status=pending', { person: person.username }),
      coreAgenten<CoreApproval[]>('/approvals?status=uncertain', { person: person.username }),
      coreAgenten<{ agents_enabled: boolean; runs: CoreActiveRun[] }>('/agent-runs', {
        person: person.username,
      }),
      offeneRueckfragen(person),
    ]);
    return {
      verfuegbar: true,
      agentsEnabled: laeufe.agents_enabled,
      freigaben: freigaben
        .filter((a) => sichtbareFreigabe(a, person))
        .map((a) => ({ ...a, darfEntscheiden: darfEntscheiden(a, person) })),
      ungewiss: ungewiss.filter((a) => vonMir(a, person)),
      rueckfragen: fragen
        .filter((q) => sichtbareRueckfrage(q, person))
        .map((q) => ({ ...q, darfAntworten: darfAntworten(q, person) })),
      laufen: laeufe.runs.filter((r) => beaufsichtigt(r, person)),
    };
  } catch (err) {
    if (err instanceof AppError && err.code === 'CORE_NOT_CONNECTED') return LEER;
    logger.warn({ err }, 'aufsicht: Agenten des Core nicht abrufbar');
    return LEER;
  }
}

/** How many approvals are waiting for **this person** — for the header counter (E23). */
export async function offeneAgentenFreigaben(person: Person): Promise<number> {
  const sicht = await agentenAufsicht(person);
  return (
    sicht.freigaben.filter((f) => f.darfEntscheiden).length +
    sicht.ungewiss.length +
    sicht.rueckfragen.filter((q) => q.darfAntworten).length
  );
}

/**
 * Record the outcome of an uncertain approval (Core ADR-106, ADR 0569) — only whoever granted
 * it; Core checks that against `decided_by`. Never starts an execution.
 */
export async function agentenFreigabeKlaeren(
  id: string,
  geschehen: boolean,
  person: Person
): Promise<CoreApproval> {
  return coreAgenten<CoreApproval>(`/approvals/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: { happened: geschehen },
    person: person.username,
  });
}

/**
 * Decide an approval. `argumente` (Core ADR-116, ADR 0596) approves **with a correction**: the tool
 * runs with exactly these arguments, the original stays next to them in Core.
 */
export async function agentenFreigabeEntscheiden(
  id: string,
  genehmigen: boolean,
  person: Person,
  argumente?: Record<string, unknown>
): Promise<CoreApproval> {
  const offen = await coreAgenten<CoreApproval[]>('/approvals?status=pending', {
    person: person.username,
  });
  const freigabe = offen.find((a) => a.id === id);
  // What this person does not see does not exist for them — 404 instead of 403 (no oracle).
  if (!freigabe || !sichtbareFreigabe(freigabe, person)) {
    throw new AppError(404, 'NOT_FOUND', 'Approval not found');
  }
  if (!darfEntscheiden(freigabe, person)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the person responsible for the agent, or an administrator, may decide'
    ).withMessageKey('serverErrors.aufsichtAgenten.decideNotAllowed');
  }
  return coreAgenten<CoreApproval>(`/approvals/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    body: { approve: genehmigen, ...(argumente ? { arguments: argumente } : {}) },
    person: person.username,
  });
}

/**
 * Answer a question of an agent (Core ADR-117). The responsible person or an admin; the answer
 * starts the follow-up run in Core on behalf of whoever answered.
 */
export async function agentenRueckfrageBeantworten(
  id: string,
  antwort: string,
  person: Person
): Promise<CoreQuestion> {
  const offen = await offeneRueckfragen(person);
  const frage = offen.find((q) => q.id === id);
  // What this person does not see does not exist for them — 404 instead of 403 (no oracle).
  if (!frage || !sichtbareRueckfrage(frage, person)) {
    throw new AppError(404, 'NOT_FOUND', 'Question not found');
  }
  if (!darfAntworten(frage, person)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the person responsible for the agent, or an administrator, may answer'
    ).withMessageKey('serverErrors.aufsichtAgenten.answerNotAllowed');
  }
  return coreAgenten<CoreQuestion>(`/agent-questions/${encodeURIComponent(id)}/answer`, {
    method: 'POST',
    body: { answer: antwort },
    person: person.username,
  });
}

export async function agentenLaufAbbrechen(runId: string, person: Person): Promise<void> {
  const { runs } = await coreAgenten<{ runs: CoreActiveRun[] }>('/agent-runs', {
    person: person.username,
  });
  const lauf = runs.find((r) => r.run_id === runId);
  if (!lauf || !beaufsichtigt(lauf, person)) {
    throw new AppError(404, 'NOT_FOUND', 'Run not running');
  }
  await coreAgenten(`/agent-runs/${encodeURIComponent(runId)}/cancel`, {
    method: 'POST',
    person: person.username,
  });
}

export async function agentenNotAus(
  an: boolean,
  person: Person
): Promise<{ agentsEnabled: boolean; cancelled?: number }> {
  if (!person.isAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'Administrators only').withMessageKey(
      'serverErrors.aufsichtAgenten.adminsOnly'
    );
  }
  const r = await coreAgenten<{ agents_enabled: boolean; cancelled?: number }>(
    an ? '/agents-control/resume' : '/agents-control/emergency-stop',
    { method: 'POST', person: person.username }
  );
  return {
    agentsEnabled: r.agents_enabled,
    ...(r.cancelled !== undefined ? { cancelled: r.cancelled } : {}),
  };
}
