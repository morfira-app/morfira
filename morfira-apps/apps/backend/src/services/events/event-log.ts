/**
 * Persistent event log (P3.8r): durably writes every event emitted through the server event bus
 * to `application_event`. Implemented as a **subscriber** — the event bus (`workflows/event-bus.ts`)
 * stays pure (no DB dependency). Persistence errors are logged, never thrown (emitting has to stay
 * safe). That way events survive a restart and can be audited and observed (basis for replay /
 * external subscriptions).
 */

import { pool } from '../../db/pool.js';
import { currentRequestId } from '../request-context.js';
import { logger } from '../../logger.js';
import { subscribeWorkflowEvents, type WorkflowEvent } from '../workflows/event-bus.js';

export interface EventRow {
  name: string;
  appId: number | null;
  payload: Record<string, unknown>;
}

/** Placeholder for a value the event carried but the log does not store (ADR 0441). */
export const NICHT_PROTOKOLLIERT = { $ausgelassen: 'nicht protokolliert' } as const;

/**
 * Pure: derives the row to persist from an event (app_id comes from the payload). What the event
 * marks as `unprotokolliert` (unlogged) appears only as a placeholder — the key stays visible so
 * nobody takes it for missing.
 */
export function buildEventRow(event: WorkflowEvent): EventRow {
  const raw = event.payload['appId'];
  let payload = event.payload;
  if (event.unprotokolliert && event.unprotokolliert.length > 0) {
    payload = { ...event.payload };
    for (const k of event.unprotokolliert) {
      if (Object.hasOwn(payload, k)) payload[k] = NICHT_PROTOKOLLIERT;
    }
  }
  return {
    name: event.name,
    appId: typeof raw === 'number' ? raw : null,
    payload,
  };
}

export async function persistEvent(event: WorkflowEvent): Promise<void> {
  const row = buildEventRow(event);
  await pool.query(
    'INSERT INTO app.application_event (name, app_id, payload, request_id) VALUES ($1, $2, $3, $4)',
    [row.name, row.appId, JSON.stringify(row.payload), currentRequestId() ?? null]
  );
}

export async function listEvents(appId: number | null, limit: number): Promise<unknown[]> {
  const capped = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500);
  const res =
    appId !== null
      ? await pool.query(
          `SELECT id, name, app_id, payload, created_at FROM app.application_event
           WHERE app_id = $1 ORDER BY created_at DESC LIMIT $2`,
          [appId, capped]
        )
      : await pool.query(
          `SELECT id, name, app_id, payload, created_at FROM app.application_event
           ORDER BY created_at DESC LIMIT $1`,
          [capped]
        );
  return res.rows;
}

/** Attaches the persisting subscriber to the event bus. Call once at startup from `index.ts`. */
export function initEventLog(): () => void {
  return subscribeWorkflowEvents((event) => {
    void persistEvent(event).catch((err) => logger.error({ err }, 'event log persist failed'));
  });
}
