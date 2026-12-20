import type { Pool, PoolClient } from 'pg';
import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { currentRequestContext } from './request-context.js';
import { nachweisFuerSchreiben } from './ai/cost-bearer.js';

export interface AuditEntry {
  appId?: number | null;
  username: string;
  action: string; // create | update | delete | grant_role | revoke_role | …
  objectType: string;
  objectId?: string | number | null;
  before?: unknown;
  after?: unknown;
  /**
   * The AI run that triggered this change (ADR 0120). Set only when an agent writes —
   * the action trail thus stays **in** the audit log and merely becomes attributable, instead of arising a second time
   * elsewhere.
   */
  runId?: number | null;
}

/**
 * How often writing an audit entry has failed (audit S-14).
 *
 * The write error is still **swallowed** — a log must not topple the operation
 * it logs. But until now it was only written to the console, and nobody sees it there: an audit log
 * that had recorded nothing for weeks looked like a quiet system.
 * The counter turns that into a metric that the operations panel reports.
 */
let failedWrites = 0;

export function auditWriteFailures(): number {
  return failedWrites;
}

/** For tests only: reset the counter. */
export function resetAuditWriteFailures(): void {
  failedWrites = 0;
}

/**
 * Writes an audit-log entry (Phase 14 / V6). Failures are swallowed (logged **and counted**) —
 * auditing must never break the operation it records. Accepts a transaction client or the shared
 * pool.
 *
 * Inside a caller's transaction (a client) it writes behind a SAVEPOINT (ADR 0458): a
 * failed `INSERT` would otherwise abort the whole transaction, the swallowing conceals it, and the caller's
 * `COMMIT` becomes **silently a ROLLBACK** in Postgres — the operation that the log may never
 * topple would have vanished without an error message.
 */
export async function logAudit(db: Pool | PoolClient, e: AuditEntry): Promise<void> {
  const client = typeof (db as Partial<PoolClient>).release === 'function';
  let sicherungspunkt = false;
  try {
    if (client) {
      try {
        await db.query('SAVEPOINT audit_eintrag');
        sicherungspunkt = true;
      } catch (err) {
        // 25P01: the client is in no transaction — then an error does not abort one either.
        if ((err as { code?: string }).code !== '25P01') throw err;
      }
    }
    // The device comes from the request context (ADR 0328): one place instead of 264 callers.
    const ctx = currentRequestContext();
    // Who vouches and who executes (ADR 0420) — like the device from the context, not from 264
    // callers. If the responsible person is missing, it is still written and counted.
    const nachweis = nachweisFuerSchreiben();
    await db.query(
      `INSERT INTO app.audit_log (app_id, username, action, object_type, object_id, before, after, run_id, device,
                                  verantwortlich, ausfuehrend)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        e.appId ?? null,
        e.username,
        e.action,
        e.objectType,
        e.objectId != null ? String(e.objectId) : null,
        e.before != null ? JSON.stringify(e.before) : null,
        e.after != null ? JSON.stringify(e.after) : null,
        e.runId ?? null,
        ctx?.device ?? null,
        nachweis.verantwortlich,
        nachweis.ausfuehrend,
      ]
    );
    if (sicherungspunkt) await db.query('RELEASE SAVEPOINT audit_eintrag');
    // Tell the request that it is logged — the admin audit trail then no longer adds a
    // general entry (ADR 0174). Outside a request (scheduler) there is no context.
    if (ctx) ctx.auditWritten = true;
  } catch (err) {
    if (sicherungspunkt)
      await db.query('ROLLBACK TO SAVEPOINT audit_eintrag').catch(() => undefined);
    failedWrites += 1;
    logger.error({ err }, 'audit log write failed');
  }
}

/** Convenience for callers that just want the shared pool. */
export function audit(e: AuditEntry): Promise<void> {
  return logAudit(pool, e);
}
