import type { IntakeConfig, IntakeType } from '@morfira/zod-schemas';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { pool } from '../../db/pool.js';
import { isFeatureEnabled } from '../feature-flags.js';
import { pollIntake, type IntakeRow } from './service.js';
import type { IntakeSyncState } from './types.js';
import './providers/imap.js'; // registers the imap provider as a side effect
import './providers/filesystem.js'; // registers the filesystem provider as a side effect
import './providers/webdav.js'; // registers the webdav provider as a side effect

/**
 * Runtime poller for the document intake (ADR 0038 + ADR 0040). **One** shared ticker reads the
 * active channels fresh from the DB on every tick — newly created/changed channels thus take effect without a
 * server restart (like the workflow cron ticker). Started only from `index.ts`, **never** from
 * `createApp()`/tests, so that tests start no timers/network connections.
 */

const TICK_MS = 30_000;
const DEFAULT_INTERVAL_SECONDS = 300;

let ticker: ReturnType<typeof setInterval> | null = null;
const lastPolledMs = new Map<number, number>();
const inFlight = new Set<number>();

export function initIntake(): void {
  if (ticker) return;
  ticker = setInterval(() => void alsBetrieb('intake', tick), TICK_MS);
  ticker.unref?.();
}

export function stopIntake(): void {
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  lastPolledMs.clear();
  inFlight.clear();
}

interface DbIntakeRow {
  id: number;
  app_id: number;
  intake_type: string;
  config: IntakeConfig;
  secret_ref: string | null;
  sync_state: IntakeSyncState | null;
}

/**
 * One round of the poller. Exported so that a test can really walk the path to `last_error` (ADR
 * 0438: what lands there must be cleaned) — without a timer; in operation it is started only via `initIntake`.
 */
export async function intakeTick(): Promise<void> {
  return tick();
}

async function tick(): Promise<void> {
  try {
    if (!(await isFeatureEnabled('intake'))) return; // instance-wide module switch (ADR 0034)
    const res = await pool.query<DbIntakeRow>(
      'SELECT id, app_id, intake_type, config, secret_ref, sync_state FROM app.application_intake WHERE is_active = true'
    );
    const now = Date.now();
    for (const r of res.rows) {
      const intervalMs = (r.config.pollIntervalSeconds ?? DEFAULT_INTERVAL_SECONDS) * 1000;
      if (now - (lastPolledMs.get(r.id) ?? 0) < intervalMs) continue;
      if (inFlight.has(r.id)) continue; // a running fetch blocks the next one
      lastPolledMs.set(r.id, now);
      inFlight.add(r.id);
      const row: IntakeRow = {
        id: r.id,
        appId: r.app_id,
        intakeType: r.intake_type as IntakeType,
        config: r.config,
        secretRef: r.secret_ref,
        syncState: r.sync_state ?? {},
      };
      void pollIntake(row)
        .then(() => recordPollOutcome(r.id, null))
        .catch((err) => {
          console.error(`intake: poll failed for intake ${r.id}:`, err);
          return recordPollOutcome(r.id, err instanceof Error ? err.message : String(err));
        })
        .finally(() => inFlight.delete(r.id));
    }
  } catch (err) {
    console.error('intake tick failed:', err);
  }
}

/**
 * Record the fetch outcome per channel (migration 080) — feeds the “Intake backlog” metric of the
 * operations panel and the proactive alerts (ADR 0047). Never throws (the log must not break the
 * poller).
 */
async function recordPollOutcome(intakeId: number, error: string | null): Promise<void> {
  try {
    await pool.query(
      'UPDATE app.application_intake SET last_polled_at = NOW(), last_error = $1 WHERE id = $2',
      [error === null ? null : error.slice(0, 500), intakeId]
    );
  } catch (err) {
    console.error(`intake: failed to record poll outcome for ${intakeId}:`, err);
  }
}
