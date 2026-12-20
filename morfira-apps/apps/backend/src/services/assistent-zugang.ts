import { ASSISTENT_LEBENSZEICHEN_TAGE } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { isUserSessionRevoked } from './auth/revoked-tokens.js';

/**
 * **Does this person's assistant currently apply?** (ADR 0546) — the question that the token answered for
 * the personal access (ADR 0423). The assistant has none: Core names the person, and here
 * it is stated whether they have an assistant that may work. It is asked on **every** call.
 *
 * It rests or lapses with its person:
 *
 * - **not set up** — Core cannot name anyone who wants no assistant;
 * - **paused** — by the person themselves;
 * - **account locked** (local accounts, ADR 0280);
 * - **“Sitzungen beenden” (end sessions) after setup** (ADR 0171) — as with the personal access;
 * - **no sign of life** for {@link ASSISTENT_LEBENSZEICHEN_TAGE} days (decision E8). With OIDC
 *   and LDAP there is no account that could be locked (human and agent P4); whoever leaves the company
 *   no longer signs in, and their assistant rests by itself.
 *
 * Whether the person still has a role in an app is decided by each call itself (`mcp/opt-in.ts`).
 * A separate file so that `mcp/client.ts` can load it without the rest of the assistant service.
 */
export type AssistentRuht =
  | 'nicht-eingerichtet'
  | 'pausiert'
  | 'gesperrt'
  | 'sitzungen-beendet'
  | 'kein-lebenszeichen';

export interface AssistentZeile {
  person: string;
  agent: string;
  eingerichtet_am: Date;
  pausiert: boolean;
  zuletzt_gesehen: Date;
}

export async function assistentZeile(person: string): Promise<AssistentZeile | null> {
  const { rows } = await pool.query<AssistentZeile>(
    `SELECT person, agent, eingerichtet_am, pausiert, zuletzt_gesehen
       FROM app.assistent WHERE person = $1`,
    [person]
  );
  return rows[0] ?? null;
}

/** Pure: why the assistant rests — `null` if it may work. Checkable on its own. */
export function ruhtWeil(
  zeile: AssistentZeile | null,
  lage: { gesperrt: boolean; sitzungenBeendet: boolean; jetzt: Date }
): AssistentRuht | null {
  if (!zeile) return 'nicht-eingerichtet';
  if (zeile.pausiert) return 'pausiert';
  if (lage.gesperrt) return 'gesperrt';
  if (lage.sitzungenBeendet) return 'sitzungen-beendet';
  const still = lage.jetzt.getTime() - new Date(zeile.zuletzt_gesehen).getTime();
  if (still > ASSISTENT_LEBENSZEICHEN_TAGE * 86_400_000) return 'kein-lebenszeichen';
  return null;
}

/** Why the person's assistant rests — `null` if it may work. */
export async function assistentRuht(person: string): Promise<AssistentRuht | null> {
  const zeile = await assistentZeile(person);
  if (!zeile) return 'nicht-eingerichtet';
  const konto = (
    await pool.query<{ locked: boolean }>(
      'SELECT locked FROM app.user_account WHERE lower(login) = lower($1)',
      [person]
    )
  ).rows[0];
  return ruhtWeil(zeile, {
    gesperrt: konto?.locked === true,
    sitzungenBeendet: isUserSessionRevoked(
      person,
      undefined,
      new Date(zeile.eingerichtet_am).getTime()
    ),
    jetzt: new Date(),
  });
}

/**
 * The sign of life: the person has talked to their assistant or looked at it. Written at most
 * once per hour (as a pure WHERE condition, no state in the process). If it fails,
 * the call does not fall over.
 */
export function lebenszeichen(person: string): void {
  void pool
    .query(
      `UPDATE app.assistent SET zuletzt_gesehen = now()
        WHERE person = $1 AND zuletzt_gesehen < now() - interval '1 hour'`,
      [person]
    )
    .catch((err: unknown) => {
      logger.warn({ err }, 'Assistent: Lebenszeichen konnte nicht geschrieben werden');
    });
}
