import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import { coreAgenten } from './ai/core-agenten.js';
import { entfernen } from './assistent.js';
import { loescheDatenDerPerson } from './assistent-auskunft.js';
import { widerrufeZugaengeVon } from './mcp-clients.js';

/**
 * **What remains of a person when their account goes** (ADR 0551, decision E17): nothing of the
 * personal assistant. Until now deleting the account deleted only the account — assistant,
 * memory and conversations stayed behind without an owner (finding B9).
 *
 * Deleted are: the assistant (row and agent in Core), the person's memory **and** what
 * specialist agents have noted about them, their conversations with the assistant, their state of the page
 * “Heute” (Today) together with what was reported to them, and their reminders (ADR 0571).
 *
 * Plus (ADR 0570, finding B12): their **other personal agents** in Core (specialist agents derived
 * from a template) and their **personal MCP accesses** (`mcp_client.besitzer`). The
 * accesses are revoked, not deleted: the revocation overwrites the hash, and a new account
 * with the same name — it inherits the roles — can thus never revive them. The row stays as
 * evidence of who acted with which access and when.
 *
 * Deleting the account does not fail on Core: if it is unreachable, the result states what was
 * left behind — the caller records it in the log so that someone catches up.
 */

export interface Aufgeraeumt {
  assistent: boolean;
  /** `geloescht` · `ohne-core` (there is none) · `nicht-geloescht` (Core not reachable). */
  gedaechtnis: 'geloescht' | 'ohne-core' | 'nicht-geloescht';
  gespraeche: number;
  /** Templates of their assistant whose wording was deleted (ADR 0568) — pending ones lapse. */
  vorlagen: number;
  /** Further personal agents in Core (ADR 0570) — `nicht-geloescht` if Core was missing. */
  agenten: number | 'nicht-geloescht';
  /** Revoked personal MCP accesses (ADR 0570). */
  zugaenge: number;
}

export async function raeumePersonAuf(person: string): Promise<Aufgeraeumt> {
  let assistent = false;
  try {
    assistent = await entfernen(person, { gedaechtnisLoeschen: true });
  } catch (err) {
    logger.warn({ err, person }, 'Kontolöschung: Assistent nicht entfernt');
  }
  // Before the memory: what the agents themselves still hold goes with them (Core ADR-096).
  const agenten = await persoenlicheAgentenEntfernen(person);
  const zugaenge = await widerrufeZugaengeVon(person);
  // What belongs to the person at the assistant — the same list as information and “delete everything”
  // (ADR 0578), in one place.
  const geloescht = await loescheDatenDerPerson(person);
  return {
    assistent,
    gedaechtnis: geloescht.gedaechtnis,
    gespraeche: geloescht.gespraeche,
    vorlagen: geloescht.vorlagen,
    agenten,
    zugaenge,
  };
}

/**
 * Removes what in Core still belongs to the person (`owner`). The assistant is already gone then; if
 * that failed, it is in this list and goes now. Without Core there are none — `0`.
 */
async function persoenlicheAgentenEntfernen(person: string): Promise<Aufgeraeumt['agenten']> {
  let entfernt = 0;
  try {
    const { agents } = await coreAgenten<{ agents: Array<{ name: string; owner: string | null }> }>(
      `/agents?owner=${encodeURIComponent(person)}`
    );
    for (const a of agents.filter((x) => x.owner === person)) {
      await coreAgenten(`/agents/${encodeURIComponent(a.name)}`, { method: 'DELETE', person });
      entfernt++;
    }
    return entfernt;
  } catch (err) {
    if (err instanceof AppError && err.code === 'CORE_NOT_CONNECTED') return entfernt;
    logger.warn({ err, person }, 'Kontolöschung: persönliche Agenten im Core nicht entfernt');
    return 'nicht-geloescht';
  }
}
