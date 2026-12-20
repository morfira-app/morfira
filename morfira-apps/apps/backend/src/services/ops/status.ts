import { statfs, readdir } from 'node:fs/promises';
import path from 'node:path';

import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { auditWriteFailures } from '../audit-service.js';
import { nachweisLuecken } from '../ai/cost-bearer.js';
import { getBackupStatus, type BackupStatus } from '../backup/service.js';
import { resourcesRoot } from '../storage/providers/local.js';
import { leseHostMeldung, SICHERUNG_EXTERN_JOB, type HostMeldung } from './host-meldungen.js';
import { ANGELEGT_FRIST_TAGE, istStoerung } from '../workflows/abfrage/kern.js';

/**
 * Operations status of the instance (ADR 0047): the values that actually let an
 * unattended on-prem installation die — disk fill level, backup age,
 * migration state, error rate of the runs, intake backlog. A purely reading aggregate over existing sources
 * (statfs, `backup_run`, `schema_migrations`, run tables, `application_intake`); consumed by the
 * admin panel “Betrieb” (Operations) and by the alert ticker (`services/ops/alerts.ts`).
 */

export interface DiskUsage {
  /** Display key (i18n in the frontend): 'backups' | 'resources'. */
  key: string;
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface OpsRunStats {
  total: number;
  errors: number;
}

export interface OpsIntakeChannel {
  id: number;
  appId: number;
  name: string;
  intakeType: string;
  lastPolledAt: string | null;
  lastError: string | null;
}

/** A switched-on query trigger that is disturbed or has paused (ADR 0445). */
export interface OpsAbfrageStoerung {
  workflowId: number;
  name: string;
  /** Kind of the error (`workflows.poll.fail.<art>`) — never the remote end's text. */
  art: string;
  fehlerInFolge: number;
  letzterErfolg: string | null;
}

/** An active deletion policy whose **last** run failed (ADR 0174). */
export interface OpsRetentionFailure {
  policyId: number;
  target: string;
  error: string | null;
  finishedAt: string | null;
}

export interface OpsStatus {
  disks: DiskUsage[];
  dbSizeBytes: number;
  backup: BackupStatus;
  migrations: { appliedCount: number; latestApplied: string | null; pendingCount: number | null };
  runs24h: { actions: OpsRunStats; workflows: OpsRunStats };
  intake: { activeCount: number; stalled: OpsIntakeChannel[] };
  /** Deletion policies whose last run failed — a duty to delete that fails silently is
   *  a violation that nobody notices (ADR 0174). */
  retention: { failing: OpsRetentionFailure[] };
  /** Failed audit writes since startup (audit S-14). >0 means: the log
   *  has gaps — an audit log that records nothing any more otherwise looks like quiet. */
  auditWriteFailures: number;
  /** Writes of the evidence (audit, history) without a responsible person since startup
   *  (ADR 0420). >0 means: an entry point sets no human who vouches — otherwise the
   *  field would just stay silently empty. Statements are counted, not records. */
  nachweisLuecken: number;
  /** Report of the host job that copies the backup off-site (ADR 0377) — `fehlt` (missing) if there is
   *  none or it never reported. */
  offsite: HostMeldung;
  /** Query triggers that are disturbed or have paused (ADR 0445). Optional, so that older
   *  shapes of the status (tests, panel) stay valid; `getOpsStatus` always fills it. */
  abfragen?: { gestoert: OpsAbfrageStoerung[] };
}

/**
 * Backlog selection (pure, tested): an active channel counts as backed up if its last poll
 * failed OR it was not polled for `stallMinutes` despite uptime (lastPolledAt is
 * always set after the first poller pass, migration 080; null means “never reached”).
 */
export function selectStalledIntakes(
  channels: OpsIntakeChannel[],
  stallMinutes: number,
  now = new Date()
): OpsIntakeChannel[] {
  const cutoff = now.getTime() - stallMinutes * 60_000;
  return channels.filter(
    (c) =>
      c.lastError !== null || c.lastPolledAt === null || new Date(c.lastPolledAt).getTime() < cutoff
  );
}

async function diskUsage(key: string, p: string): Promise<DiskUsage | null> {
  try {
    const s = await statfs(p);
    const totalBytes = s.bsize * s.blocks;
    const freeBytes = s.bsize * s.bavail;
    if (totalBytes <= 0) return null;
    return {
      key,
      path: p,
      totalBytes,
      freeBytes,
      usedPercent: Math.round((1 - s.bavail / s.blocks) * 1000) / 10,
    };
  } catch {
    return null; // Path does not exist (e.g. dev without BACKUP_DIR) — no metric, no error
  }
}

/**
 * Applied vs. existing migrations. The migrations directory exists only in the repo/migrate
 * container — if it is missing (runtime image), `pendingCount` is honestly `null` instead of 0.
 */
async function migrationsStatus(): Promise<OpsStatus['migrations']> {
  const applied = await pool.query<{ filename: string }>(
    'SELECT filename FROM app.schema_migrations ORDER BY filename'
  );
  const appliedNames = applied.rows.map((r) => r.filename);
  let pendingCount: number | null = null;
  try {
    const dir = path.resolve(import.meta.dirname, '../../../../../db/migrations');
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql'));
    pendingCount = files.filter((f) => !appliedNames.includes(f)).length;
  } catch {
    // Directory does not exist (container runtime) — display “–” in the panel.
  }
  return {
    appliedCount: appliedNames.length,
    latestApplied: appliedNames[appliedNames.length - 1] ?? null,
    pendingCount,
  };
}

async function runStats(table: string, extraWhere = ''): Promise<OpsRunStats> {
  const res = await pool.query<{ total: string; errors: string }>(
    `SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE status = 'error') AS errors
     FROM ${table} WHERE started_at > NOW() - INTERVAL '24 hours' ${extraWhere}`
  );
  const row = res.rows[0];
  return { total: Number(row?.total ?? 0), errors: Number(row?.errors ?? 0) };
}

export const DEFAULT_INTAKE_STALL_MINUTES = 60;

/**
 * Active deletion policies whose most recent run ended with `error`. Only the **last** run counts:
 * a successful follow-up run means the error is fixed, and the alarm should recover.
 */
async function failingRetentionPolicies(): Promise<OpsRetentionFailure[]> {
  const res = await pool.query<{
    policy_id: number;
    status: string;
    error: string | null;
    finished_at: string | null;
    target_kind: string;
    app_id: number | null;
    collection: string | null;
    system_table: string | null;
  }>(
    `SELECT DISTINCT ON (r.policy_id) r.policy_id, r.status, r.error, r.finished_at,
            p.target_kind, p.app_id, p.collection, p.system_table
       FROM app.retention_run r
       JOIN app.retention_policy p ON p.id = r.policy_id
      WHERE p.is_active = true
      ORDER BY r.policy_id, r.started_at DESC, r.id DESC`
  );
  return res.rows
    .filter((r) => r.status === 'error')
    .map((r) => ({
      policyId: r.policy_id,
      target:
        r.target_kind === 'system'
          ? (r.system_table ?? 'system')
          : `App ${r.app_id ?? '?'} / ${r.collection ?? '?'}`,
      error: r.error,
      finishedAt: r.finished_at,
    }));
}

/**
 * Switched-on polling workflows with a disturbance: paused (connector/operation), rejected sign-in
 * or `STOERUNG_AB_FEHLERN` failures in a row (`istStoerung`, ADR 0445).
 */
export async function gestoerteAbfragen(): Promise<OpsAbfrageStoerung[]> {
  const [stand, abgebrochen, rueckstau] = await Promise.all([
    pool.query<{
      workflow_id: number;
      name: string;
      fehler_art: string | null;
      fehler_in_folge: number;
      letzter_erfolg: string | null;
    }>(
      `SELECT s.workflow_id, w.name, s.fehler_art, s.fehler_in_folge, s.letzter_erfolg
         FROM app.workflow_abfrage_stand s JOIN app.workflow w ON w.id = s.workflow_id
        WHERE w.is_active = true AND w.trigger_type = 'poll' AND s.fehler_art IS NOT NULL
        ORDER BY w.name`
    ),
    // A run whose process died twice is not created again (M4) — the element
    // waits for the admin's decision (redeliver or discard, N5). A disturbance as long as
    // it waits; a deleted workflow reports nothing any more (K-d).
    pool.query<{ workflow_id: number; name: string; n: string }>(
      `SELECT r.workflow_id, w.name, COUNT(*) AS n
         FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
         JOIN app.workflow_run_start s ON s.run_id = r.id
        WHERE r.status = 'error' AND r.error_info->>'art' = 'lauf_abgebrochen'
          AND w.geloescht_am IS NULL
        GROUP BY r.workflow_id, w.name ORDER BY w.name`
    ),
    // A switched-on workflow whose created runs are older than the expiry period (N4): they do not
    // expire silently (only those of a switched-off one do), they are reported.
    pool.query<{ workflow_id: number; name: string; n: string }>(
      `SELECT r.workflow_id, w.name, COUNT(*) AS n
         FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
        WHERE r.status = 'pending' AND r.started_by = 'system:poll' AND w.is_active = true
          AND r.started_at < now() - make_interval(days => $1::int)
        GROUP BY r.workflow_id, w.name ORDER BY w.name`,
      [ANGELEGT_FRIST_TAGE]
    ),
  ]);
  return [
    ...(stand.rows ?? [])
      .filter((r) => istStoerung(r.fehler_art, r.fehler_in_folge))
      .map((r) => ({
        workflowId: r.workflow_id,
        name: r.name,
        art: r.fehler_art ?? '',
        fehlerInFolge: r.fehler_in_folge,
        letzterErfolg: r.letzter_erfolg,
      })),
    ...(abgebrochen.rows ?? []).map((r) => ({
      workflowId: r.workflow_id,
      name: r.name,
      art: 'lauf_abgebrochen',
      fehlerInFolge: Number(r.n),
      letzterErfolg: null,
    })),
    ...(rueckstau.rows ?? []).map((r) => ({
      workflowId: r.workflow_id,
      name: r.name,
      art: 'rueckstau_alt',
      fehlerInFolge: Number(r.n),
      letzterErfolg: null,
    })),
  ];
}

export async function getOpsStatus(): Promise<OpsStatus> {
  const [
    backup,
    migrations,
    actions,
    workflows,
    intakeRes,
    dbSize,
    retentionFailing,
    offsite,
    abfragenGestoert,
  ] = await Promise.all([
    getBackupStatus(),
    migrationsStatus(),
    // Test runs do not count toward the error rate (migration 231, demo finding L4).
    runStats('app.application_action_run', 'AND NOT dry_run'),
    runStats('app.workflow_run'),
    pool.query<{
      id: number;
      app_id: number;
      name: string;
      intake_type: string;
      last_polled_at: string | null;
      last_error: string | null;
    }>(
      `SELECT id, app_id, name, intake_type, last_polled_at, last_error
       FROM app.application_intake WHERE is_active = true ORDER BY app_id, name`
    ),
    pool.query<{ size: string }>('SELECT pg_database_size(current_database()) AS size'),
    failingRetentionPolicies(),
    leseHostMeldung(SICHERUNG_EXTERN_JOB),
    gestoerteAbfragen(),
  ]);

  const channels: OpsIntakeChannel[] = intakeRes.rows.map((r) => ({
    id: r.id,
    appId: r.app_id,
    name: r.name,
    intakeType: r.intake_type,
    lastPolledAt: r.last_polled_at,
    lastError: r.last_error,
  }));

  const diskCandidates: Array<[string, string | undefined]> = [
    ['backups', config.backupDir],
    ['resources', resourcesRoot()],
  ];
  const disks = (
    await Promise.all(diskCandidates.map(([key, p]) => (p ? diskUsage(key, p) : null)))
  ).filter((d): d is DiskUsage => d !== null);
  // Report identical mounts (backup + resources on the same volume) only once.
  const uniqueDisks = disks.filter(
    (d, i) =>
      disks.findIndex((o) => o.totalBytes === d.totalBytes && o.freeBytes === d.freeBytes) === i
  );

  return {
    disks: uniqueDisks,
    dbSizeBytes: Number(dbSize.rows[0]?.size ?? 0),
    backup,
    migrations,
    runs24h: { actions, workflows },
    intake: {
      activeCount: channels.length,
      stalled: selectStalledIntakes(channels, DEFAULT_INTAKE_STALL_MINUTES),
    },
    retention: { failing: retentionFailing },
    auditWriteFailures: auditWriteFailures(),
    nachweisLuecken: nachweisLuecken(),
    offsite,
    abfragen: { gestoert: abfragenGestoert },
  };
}
