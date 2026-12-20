import { pool } from '../db/pool.js';
import { getConnectionStats } from './sse-manager.js';

/**
 * Operational metrics for Prometheus (ROADMAP block 3 — operations). Deliberately CHEAP: a few indexed
 * COUNT(*) gauges + DB liveness + the free in-process SSE numbers — nothing windowed (the monitoring
 * aggregate `getMonitoringOverview` covers that for humans). A scrape hits it every
 * 15–60 s, so keep it light. DB errors degrade to `databaseUp=false` instead of throwing.
 *
 * The names are deliberately identical to the core half (`morfira_up`/`morfira_database_up`) — a
 * Prometheus scrape tells the bundle halves apart by the job/instance label, not by the metric name.
 */
export interface Metric {
  name: string;
  value: number;
  help: string;
  labels?: Record<string, string>;
}

export async function collectMetrics(): Promise<{ metrics: Metric[]; databaseUp: boolean }> {
  const { users, connections } = getConnectionStats();
  let databaseUp = true;
  const counts: Metric[] = [];
  try {
    const [apps, pending] = await Promise.all([
      pool.query<{ c: number }>(
        'SELECT count(*)::int AS c FROM app.application WHERE is_active = true'
      ),
      pool.query<{ c: number }>(
        "SELECT count(*)::int AS c FROM app.application_access_request WHERE status = 'pending'"
      ),
    ]);
    counts.push({
      name: 'morfira_applications',
      value: apps.rows[0]?.c ?? 0,
      help: 'Aktive Apps.',
    });
    counts.push({
      name: 'morfira_access_requests_pending',
      value: pending.rows[0]?.c ?? 0,
      help: 'Offene RBAC-Zugriffsanfragen (Backlog).',
    });
  } catch {
    databaseUp = false;
  }

  const metrics: Metric[] = [
    { name: 'morfira_database_up', value: databaseUp ? 1 : 0, help: 'Datenbank erreichbar (1/0).' },
    ...counts,
    { name: 'morfira_sse_connections', value: connections, help: 'Aktive SSE-Verbindungen.' },
    { name: 'morfira_sse_users', value: users, help: 'Nutzer mit aktiver SSE-Verbindung.' },
  ];
  return { metrics, databaseUp };
}
