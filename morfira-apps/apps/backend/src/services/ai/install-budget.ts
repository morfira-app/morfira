import { readInstallBudgetEnv } from '../../config.js';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { betriebsSprache, text, zahl } from '../texte/index.js';

/**
 * The **daily token limit stated at installation** (ADR 0613, README limitation “the AI quota of the
 * instance only warns”, fixed 2026-12).
 *
 * From the factory the instance rule of the AI quota measures and warns, but never blocks
 * (migration 154, decision E5 — existing installations were to behave unchanged). A fresh instance
 * thus had no limit at all: a runaway agent met none. `scripts/install.sh` now asks for a daily limit
 * and writes it into the `.env` (`APPS_AI_DAILY_TOKEN_LIMIT`, in the container `AI_DAILY_TOKEN_LIMIT`).
 *
 * At startup the backend applies that statement to the instance rule — **only while no person has
 * edited the rule**: it still carries `updated_by = 'system'` (migration 154) or the marker of this
 * function. As soon as someone saves the rule in the administration, their login stands there, and
 * the `.env` no longer wins. A rule that was deleted is not recreated.
 *
 *  - not set / not a number → nothing happens (older installations keep their rule);
 *  - `0` → measure and warn only (`enforce = false`), the limit stays;
 *  - `> 0` → this limit, blocking.
 */

/** Marker in `updated_by`: the rule carries the installation's statement, no person has edited it. */
export const INSTALL_BUDGET_ACTOR = 'system:install';

/** Upper bound of a sensible statement — far above any day, far below `BIGINT`. */
const MAX_TOKENS = 1_000_000_000_000;

/** `null` = no statement; `0` = measure only; otherwise the limit in tokens. */
export function parseInstallBudget(raw: string | undefined): number | null {
  const s = (raw ?? '').trim();
  if (!/^[0-9]{1,15}$/.test(s)) return null;
  return Math.min(Number(s), MAX_TOKENS);
}

export type InstallBudgetOutcome = 'unset' | 'applied' | 'unchanged';

interface Db {
  query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null }>;
}

export async function applyInstallBudget(
  raw: string | undefined = readInstallBudgetEnv(),
  db: Db = pool
): Promise<InstallBudgetOutcome> {
  const limit = parseInstallBudget(raw);
  if (limit === null) return 'unset';
  const sprache = betriebsSprache();
  const note =
    limit > 0
      ? text(sprache, 'budget.vorgabeInstallation', { tokens: zahl(sprache, limit) })
      : text(sprache, 'budget.vorgabeInstallationNurMessen');
  // `IS DISTINCT FROM`: a restart with an unchanged statement writes nothing — the alert state of
  // the day would otherwise be reset at every start, and the same overrun reported again.
  const res = await db.query(
    `UPDATE app.ai_budget
        SET limit_tokens = CASE WHEN $1::bigint > 0 THEN $1::bigint ELSE limit_tokens END,
            enforce = ($1::bigint > 0), note = $2,
            last_alert_state = NULL, last_alert_day = NULL,
            updated_at = now(), updated_by = $3
      WHERE scope = 'instance' AND updated_by IN ('system', $3)
        AND (enforce IS DISTINCT FROM ($1::bigint > 0)
             OR ($1::bigint > 0 AND limit_tokens IS DISTINCT FROM $1::bigint))`,
    [limit, note, INSTALL_BUDGET_ACTOR]
  );
  if (!res.rowCount) return 'unchanged';
  logger.info({ limit, enforce: limit > 0 }, 'AI quota: daily limit of the installation applied');
  return 'applied';
}
