import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import { coreAgenten, type CoreAgentSummary } from './ai/core-agenten.js';

/**
 * **The checklist on departure** (ADR 0573). What hangs on a person, the admin saw nowhere until
 * now — workflows they are responsible for, accesses, agents, waiting templates, routines.
 *
 * It shows **things, not contents**: names of workflows and accesses, counts for templates,
 * routines and reminders — never the wording of a routine or reminder, never memory or
 * notes (E5). It does not bind: blocking and deleting remain possible, with a warning (E31 a) — an
 * admin must be able to block in a hurry.
 *
 * What account deletion takes along anyway (ADR 0551/0570/0571/0572: assistant, personal agents
 * and accesses, routines, reminders) is listed here regardless: whoever **blocks** instead of deleting
 * keeps it — and should see it.
 */

export type PrueflistenArt =
  | 'workflows'
  | 'verantwortete-zugaenge'
  | 'app-agenten'
  | 'persoenliche-zugaenge'
  | 'persoenliche-agenten'
  | 'assistent'
  | 'vorlagen'
  | 'routinen'
  | 'erinnerungen';

export interface PrueflistenPunkt {
  art: PrueflistenArt;
  /** What an admin has to do before it is orphaned: reassign (workflow, access, agent) — otherwise only a note. */
  umhaengen: boolean;
  anzahl: number;
  eintraege: Array<{ id: string; name: string; zusatz: string | null }>;
}

export interface Pruefliste {
  login: string;
  punkte: PrueflistenPunkt[];
  /** How many things should be reassigned — the warning before blocking and deleting. */
  offen: number;
  /** The core could not be asked: agents are missing from the list. */
  ohneCore: boolean;
}

/** What hangs on `login` — for the admin, without contents. */
export async function pruefliste(login: string): Promise<Pruefliste> {
  const punkte: PrueflistenPunkt[] = [];
  const punkt = (
    art: PrueflistenArt,
    umhaengen: boolean,
    eintraege: PrueflistenPunkt['eintraege'],
    anzahl = eintraege.length
  ) => {
    if (anzahl > 0) punkte.push({ art, umhaengen, anzahl, eintraege });
  };

  // Workflows are instance-wide (no app): name, trigger, on/off.
  const workflows = await pool.query<{
    id: number;
    name: string;
    trigger_type: string;
    is_active: boolean;
  }>(
    `SELECT id, name, trigger_type, is_active FROM app.workflow
      WHERE lower(verantwortlich) = lower($1) ORDER BY name`,
    [login]
  );
  punkt(
    'workflows',
    true,
    workflows.rows.map((w) => ({
      id: String(w.id),
      name: w.name,
      zusatz: `${w.trigger_type}${w.is_active ? '' : ' · aus'}`,
    }))
  );

  const zugaenge = await pool.query<{ id: number; name: string; besitzer: string | null }>(
    `SELECT id, name, besitzer FROM app.mcp_client
      WHERE revoked_at IS NULL AND NOT coalesce(im_auftrag, false)
        AND (lower(verantwortlich) = lower($1) OR lower(besitzer) = lower($1))
      ORDER BY name`,
    [login]
  );
  punkt(
    'verantwortete-zugaenge',
    true,
    zugaenge.rows
      .filter((z) => !z.besitzer)
      .map((z) => ({ id: String(z.id), name: z.name, zusatz: null }))
  );
  punkt(
    'persoenliche-zugaenge',
    false,
    zugaenge.rows
      .filter((z) => z.besitzer)
      .map((z) => ({ id: String(z.id), name: z.name, zusatz: null }))
  );

  let ohneCore = false;
  try {
    const { agents } = await coreAgenten<{ agents: CoreAgentSummary[] }>('/agents');
    punkt(
      'app-agenten',
      true,
      agents
        .filter((a) => !a.owner && a.responsible?.toLowerCase() === login.toLowerCase())
        .map((a) => ({ id: a.name, name: a.name, zusatz: a.app_slug }))
    );
    const assistent = (
      await pool.query<{ agent: string }>('SELECT agent FROM app.assistent WHERE person = $1', [
        login,
      ])
    ).rows[0]?.agent;
    punkt(
      'persoenliche-agenten',
      false,
      agents
        .filter((a) => a.owner?.toLowerCase() === login.toLowerCase() && a.name !== assistent)
        .map((a) => ({ id: a.name, name: a.name, zusatz: null }))
    );
  } catch (err) {
    if (!(err instanceof AppError && err.code === 'CORE_NOT_CONNECTED')) {
      ohneCore = true;
      logger.warn({ err }, 'Prüfliste: Core nicht erreichbar');
    }
  }

  const zahlen = (
    await pool.query<{
      assistent: number;
      vorlagen: number;
      routinen: number;
      erinnerungen: number;
    }>(
      `SELECT (SELECT count(*) FROM app.assistent WHERE person = $1)::int AS assistent,
              (SELECT count(*) FROM app.aktion_vorlage WHERE fuer_person = $1 AND stand = 'wartet')::int AS vorlagen,
              (SELECT count(*) FROM app.routine WHERE person = $1 AND stand IN ('an', 'pausiert'))::int AS routinen,
              (SELECT count(*) FROM app.erinnerung WHERE person = $1 AND erledigt_am IS NULL)::int AS erinnerungen`,
      [login]
    )
  ).rows[0]!;
  punkt('assistent', false, [], zahlen.assistent);
  punkt('vorlagen', false, [], zahlen.vorlagen);
  punkt('routinen', false, [], zahlen.routinen);
  punkt('erinnerungen', false, [], zahlen.erinnerungen);

  const offen = punkte.filter((p) => p.umhaengen).reduce((n, p) => n + p.anzahl, 0);
  return { login, punkte, offen, ohneCore };
}

/**
 * Reassigns a workflow to another human: they vouch for its runs from now on
 * (`verantwortlich`, ADR 0420). The new one must have an account and must not be blocked.
 */
export async function workflowUmhaengen(
  login: string,
  workflowId: number,
  neu: string
): Promise<{ id: number; verantwortlich: string }> {
  const konto = (
    await pool.query<{ login: string; locked: boolean }>(
      'SELECT login, locked FROM app.user_account WHERE lower(login) = lower($1)',
      [neu]
    )
  ).rows[0];
  if (!konto || konto.locked) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'The new responsible person needs an active account'
    ).withMessageKey('serverErrors.pruefliste.needsActiveAccount');
  }
  if (konto.login.toLowerCase() === login.toLowerCase()) {
    throw new AppError(400, 'BAD_REQUEST', 'This is the same person').withMessageKey(
      'serverErrors.pruefliste.samePerson'
    );
  }
  const { rows } = await pool.query<{ id: number }>(
    `UPDATE app.workflow SET verantwortlich = $3, updated_at = now()
      WHERE id = $1 AND lower(verantwortlich) = lower($2) RETURNING id`,
    [workflowId, login, konto.login]
  );
  if (!rows[0]) {
    throw new AppError(404, 'NOT_FOUND', 'Workflow not found').withMessageKey(
      'serverErrors.pruefliste.workflowNotFound'
    );
  }
  return { id: rows[0].id, verantwortlich: konto.login };
}

/** Reassigns an access (of a foreign agent, without an owner) to another human. */
export async function zugangUmhaengen(
  login: string,
  zugangId: number,
  neu: string
): Promise<{ id: number; verantwortlich: string }> {
  const konto = (
    await pool.query<{ login: string; locked: boolean }>(
      'SELECT login, locked FROM app.user_account WHERE lower(login) = lower($1)',
      [neu]
    )
  ).rows[0];
  if (!konto || konto.locked) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'The new responsible person needs an active account'
    ).withMessageKey('serverErrors.pruefliste.needsActiveAccount');
  }
  const { rows } = await pool.query<{ id: number }>(
    `UPDATE app.mcp_client SET verantwortlich = $3
      WHERE id = $1 AND besitzer IS NULL AND lower(verantwortlich) = lower($2) AND revoked_at IS NULL
      RETURNING id`,
    [zugangId, login, konto.login]
  );
  if (!rows[0]) {
    throw new AppError(404, 'NOT_FOUND', 'Access not found').withMessageKey(
      'serverErrors.pruefliste.accessNotFound'
    );
  }
  return { id: rows[0].id, verantwortlich: konto.login };
}
