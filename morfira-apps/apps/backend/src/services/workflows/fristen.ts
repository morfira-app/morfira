import type { ContextTree } from '@morfira/types';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { buildSystemContextTree } from '../context.js';
import { aufgabeMelden } from './aufgaben-meldung.js';
import { resumeWorkflowRun } from './engine.js';

/**
 * The deadline watcher (ADR 0417).
 *
 * A wait point with `dueHours` carries a deadline (`workflow_run.due_at`). Once it has expired, the
 * run follows the `overdue` edge — an escalation the builder models (deputy, boss,
 * automatic rejection). If there is none, the assignees are reminded **once**
 * (`reminded_at`) — a task that quietly sits there looks like a finished one.
 */

const INTERVALL_MS = 60_000;
/** A pass processes at most this many overdue runs. */
const JE_DURCHGANG = 50;
let timer: ReturnType<typeof setInterval> | null = null;

interface Faellig {
  id: number;
  workflow_id: number;
  config: { nodes?: Array<Record<string, unknown>>; edges?: Array<Record<string, unknown>> } | null;
  node_id: string | null;
  vars: Record<string, unknown> | null;
}

export async function fristenPruefen(): Promise<{ eskaliert: number; erinnert: number }> {
  const { rows } = await pool.query<Faellig>(
    `SELECT r.id, r.workflow_id, COALESCE(r.config, w.config) AS config,
            r.resume_state->>'pausedNodeId' AS node_id,
            r.resume_state->'vars' AS vars
       FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
      WHERE r.status = 'waiting' AND r.due_at IS NOT NULL AND r.due_at <= now()
        AND r.reminded_at IS NULL
      ORDER BY r.due_at
      LIMIT $1`,
    [JE_DURCHGANG]
  );
  let eskaliert = 0;
  let erinnert = 0;
  for (const r of rows) {
    const edges = Array.isArray(r.config?.edges) ? r.config.edges : [];
    const node = (r.config?.nodes ?? []).find((n) => String(n['id']) === r.node_id);
    const hatEskalation = edges.some(
      (e) => String(e['source']) === r.node_id && e['sourceHandle'] === 'overdue'
    );
    try {
      if (hatEskalation) {
        await resumeWorkflowRun(r.id, 'overdue', 'system:frist');
        eskaliert++;
        continue;
      }
      // Record first, then notify: an error while notifying must not notify again every minute.
      const vermerkt = await pool.query(
        `UPDATE app.workflow_run SET reminded_at = now()
          WHERE id = $1 AND status = 'waiting' AND reminded_at IS NULL`,
        [r.id]
      );
      if ((vermerkt.rowCount ?? 0) === 0 || !node) continue;
      const context: ContextTree = buildSystemContextTree({
        appId: 0,
        username: 'system:frist',
        isAdmin: true,
      });
      context.vars = r.vars ?? {};
      await aufgabeMelden({
        runId: r.id,
        workflowId: r.workflow_id,
        node,
        context,
        ueberfaellig: true,
      });
      erinnert++;
    } catch (err) {
      // The run may have been decided in the meantime — then there is nothing left to do.
      logger.warn(
        { err: String(err), runId: r.id },
        'Frist: Eskalation oder Erinnerung gescheitert'
      );
    }
  }
  return { eskaliert, erinnert };
}

export function initFristenWaechter(): void {
  if (timer) return;
  timer = setInterval(() => {
    void alsBetrieb('frist', fristenPruefen).catch((err: unknown) =>
      logger.warn({ err: String(err) }, 'Frist: Durchgang gescheitert')
    );
  }, INTERVALL_MS);
  // The watcher must not keep the process from exiting.
  timer.unref?.();
}

export function stopFristenWaechter(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
