import { pool } from '../../db/pool.js';
import { aktuellerNachweis } from '../ai/cost-bearer.js';
import {
  subscribeWorkflowEvents,
  matchesEventPattern,
  inEventChain,
  MAX_EVENT_CHAIN,
  type WorkflowEvent,
} from './event-bus.js';
import { logger } from '../../logger.js';
import { ausserhalbDesDatenlaufs } from '../records/daten-lauf.js';
import { startWorkflow } from './engine.js';
import { cronMatches } from './cron-match.js';
import { initAbfrageTrigger, stopAbfrageTrigger } from './abfrage/poller.js';

/**
 * Wires up the runtime workflow triggers. Called once from the server entry point (`index.ts`),
 * **not** from `createApp()` — so tests (which import `createApp`) never start timers or auto-run
 * workflows. Event subscriptions stay inert until this runs (the bus simply has no subscribers).
 */
let schedulerTimers: ReturnType<typeof setInterval>[] = [];
let cronTicker: ReturnType<typeof setInterval> | null = null;
let lastTickMinute = '';

export function initWorkflowTriggers(): void {
  subscribeWorkflowEvents((event) => void handleEvent(event));
  void startCronScheduler();
  // Poll trigger (ADR 0445): its own ticker, which reads due polls from the database.
  initAbfrageTrigger();
}

export function stopWorkflowTriggers(): void {
  for (const t of schedulerTimers) clearInterval(t);
  schedulerTimers = [];
  if (cronTicker) {
    clearInterval(cronTicker);
    cronTicker = null;
  }
  lastTickMinute = '';
  stopAbfrageTrigger();
}

interface SubscriptionRow {
  workflow_id: number;
  event_pattern: string;
  filter_config: Record<string, unknown>;
}

async function handleEvent(event: WorkflowEvent): Promise<void> {
  // Read before the first `await`: who is behind the event (ADR 0420, E8 c). They are not
  // responsible for the run, but are recorded as the trigger.
  const ausgeloestDurch = aktuellerNachweis().verantwortlich;
  try {
    const res = await pool.query<SubscriptionRow>(
      `SELECT s.workflow_id, s.event_pattern, s.filter_config
       FROM app.workflow_subscription s
       JOIN app.workflow w ON w.id = s.workflow_id
       WHERE s.is_active = true AND w.is_active = true`
    );
    const depth = (event.chain ?? 0) + 1;
    for (const row of res.rows) {
      if (!matchesEventPattern(row.event_pattern, event.name)) continue;
      if (!matchesFilter(row.filter_config, event.payload)) continue;
      // A chain of event-triggered runs ends here — typically a workflow that listens to an event
      // it emits itself. Not started, but said: operations sees it in the log.
      if (depth > MAX_EVENT_CHAIN) {
        logger.error(
          { workflowId: row.workflow_id, event: event.name, depth },
          'workflow event chain too long — run not started (does the workflow trigger itself?)'
        );
        continue;
      }
      // Outside the data run: the workflow takes responsibility for its writes itself, not the
      // AI run whose action triggered the event (review MCP S-25).
      void inEventChain(depth, () =>
        ausserhalbDesDatenlaufs(() =>
          startWorkflow(row.workflow_id, {
            startedBy: `system:event:${event.name}`,
            // Owned by the workflow's responsible person, not by the human whose action
            // triggered the event (ADR 0420, E8): the dunning run an admin attaches to "bezahlt" (paid)
            // is not the responsibility of whoever clicks "bezahlt". The trigger is recorded next to it.
            verantwortlichAusWorkflow: true,
            ausgeloestDurch,
            // The action behind the event — for the origin in Oversight (ADR 0448).
            ausloesendeAktion:
              /^(action:(completed|failed)|webhook:received)$/.test(event.name) &&
              typeof event.payload['actionId'] === 'number'
                ? event.payload['actionId']
                : null,
            initialVars: event.payload,
          })
        )
      );
    }
  } catch (err) {
    console.error('Workflow event handling failed:', err);
  }
}

/** Every key in the filter must strictly equal the corresponding event-payload value. */
function matchesFilter(filter: Record<string, unknown>, payload: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (payload[k] !== v) return false;
  }
  return true;
}

interface CronRow {
  id: number;
  trigger_config: { intervalSeconds?: number; cronExpression?: string };
}

/**
 * Starts the scheduler triggers. Two variants of `trigger_type = 'cron'`:
 *  - **intervalSeconds** (every N seconds): as before a `setInterval` per workflow, **fixed at
 *    start** (a change requires a restart) — unchanged for backward compatibility.
 *  - **cronExpression** (calendar-based, e.g. "Mon 8:00"): served by **one** shared
 *    minute ticker (`startCronTicker`), which reads the due workflows fresh on every tick —
 *    newly created/changed cron workflows thus take effect **without** a server restart.
 */
async function startCronScheduler(): Promise<void> {
  try {
    const res = await pool.query<CronRow>(
      "SELECT id, trigger_config FROM app.workflow WHERE trigger_type = 'cron' AND is_active = true"
    );
    for (const row of res.rows) {
      const cfg = row.trigger_config ?? {};
      if (cfg.cronExpression) continue; // calendar-based workflows → minute ticker (dynamic)
      const secs = cfg.intervalSeconds;
      if (!secs || secs < 1) continue;
      const timer = setInterval(() => {
        void startWorkflow(row.id, { startedBy: 'system:cron', verantwortlichAusWorkflow: true });
      }, secs * 1000);
      timer.unref?.();
      schedulerTimers.push(timer);
    }
  } catch (err) {
    console.error('Workflow scheduler init failed:', err);
  }
  // The minute ticker runs independently — even if no cronExpression workflow exists at start,
  // one created later takes effect (the tick reads the DB fresh every time).
  startCronTicker();
}

/**
 * A single ticker for **all** calendar-based cron workflows. Ticks every 30 s, but processes
 * each wall-clock minute exactly once (protection via `lastTickMinute` against drift/double firing) — so
 * no full minute is skipped, even if a tick fires slightly delayed.
 */
function startCronTicker(): void {
  if (cronTicker) return;
  cronTicker = setInterval(() => void cronTick(), 30_000);
  cronTicker.unref?.();
}

async function cronTick(): Promise<void> {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
  if (stamp === lastTickMinute) return; // this minute has already been processed
  lastTickMinute = stamp;
  try {
    const res = await pool.query<CronRow>(
      "SELECT id, trigger_config FROM app.workflow WHERE trigger_type = 'cron' AND is_active = true"
    );
    for (const row of res.rows) {
      const expr = row.trigger_config?.cronExpression;
      if (expr && cronMatches(expr, now)) {
        void startWorkflow(row.id, { startedBy: 'system:cron', verantwortlichAusWorkflow: true });
      }
    }
  } catch (err) {
    console.error('Workflow cron tick failed:', err);
  }
}
