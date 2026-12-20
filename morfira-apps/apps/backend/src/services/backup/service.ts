import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, writeFile, stat, readdir, rm, access, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { redact } from '@morfira/builder-shared';
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { audit } from '../audit-service.js';
import { getInstanceSetting } from '../instance-settings.js';
import { emitWorkflowEvent } from '../workflows/event-bus.js';
import { resourcesRoot } from '../storage/providers/local.js';
import { betriebsSprache, text } from '../texte/index.js';

/**
 * Backup scheduler in the software (ADR 0046): backs up the whole
 * instance — DB of both schemas (`pg_dump -Fc` over the network connection) + on-disk resources —
 * into a timestamp folder under `BACKUP_DIR`, **layout-compatible with `scripts/backup.sh`**
 * (db.dump / apps_resources.tgz / MANIFEST.txt), so that `scripts/restore.sh` restores both kinds.
 * Deliberately NOT included: the `.env` (it is not in the container; back it up
 * separately once — MANIFEST and runbook `docs/BACKUP-UPGRADE.md` point this out). Every run is logged as a
 * `backup_run` (migration 079) — the log carries the backup-age monitoring.
 */
const execFileAsync = promisify(execFile);

export const DEFAULT_BACKUP_KEEP = 14;
const PG_DUMP_TIMEOUT_MS = 30 * 60_000;
const BACKUP_DIR_RE = /^morfira-\d{8}-\d{6}$/;

/** Folder name of a run — identical format to scripts/backup.sh (`morfira-YYYYMMDD-HHMMSS`). */
export function backupDirName(now = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `morfira-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  );
}

/**
 * Rotation: which folder names are deleted. Pure — considers ONLY names in the
 * `morfira-<timestamp>` format (touch nothing foreign in the target directory) and keeps the
 * `keep` most recent (the timestamp in the name sorts lexicographically chronologically).
 */
export function selectBackupsToPrune(entries: string[], keep: number): string[] {
  const backups = entries.filter((e) => BACKUP_DIR_RE.test(e)).sort();
  if (keep < 1) return [];
  return backups.slice(0, Math.max(0, backups.length - keep));
}

/** The manifest is read by the operator — texts from the catalog in `sprache` (default: the instance language). */
export function buildManifest(
  input: {
    createdAt: Date;
    dbSizeBytes: number;
    resourcesSizeBytes: number | null;
  },
  sprache: string = betriebsSprache()
): string {
  return [
    'Morfira Backup',
    text(sprache, 'betrieb.manifestErstellt', { wann: input.createdAt.toISOString() }),
    text(sprache, 'betrieb.manifestQuelle'),
    text(sprache, 'betrieb.manifestDb'),
    text(sprache, 'betrieb.manifestPgDump', { bytes: input.dbSizeBytes }),
    input.resourcesSizeBytes === null
      ? text(sprache, 'betrieb.manifestRessourcenKeine')
      : text(sprache, 'betrieb.manifestRessourcen', { bytes: input.resourcesSizeBytes }),
    '',
    text(sprache, 'betrieb.manifestHinweis'),
    '',
  ].join('\n');
}

export interface BackupRunRow {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: string;
  directory: string | null;
  size_bytes: string | number | null;
  started_by: string | null;
  error: string | null;
}

export interface BackupStatus {
  configured: boolean;
  dir: string | null;
  running: boolean;
  keep: number;
  lastSuccessAt: string | null;
  lastRun: BackupRunRow | null;
}

/**
 * Connection for `pg_dump` **without a password in the arguments** (ADR 0174).
 *
 * The whole `DATABASE_URL` stood as `--dbname` on the command line. That way every process on
 * the host saw the password in `ps` for as long as the run lasted — and if `pg_dump` failed, Node
 * quoted the command including the address in `err.message`. From there it went into `backup_run.error`, into the event
 * `backup:failed` (permanently in `application_event`) and into the alarm mail to the operator.
 *
 * Here the address is taken apart: it loses its password (also a `?password=`), and the run
 * passes it via a password file (`passfile=`, mode 0600, deleted after the run). Deliberately
 * not via `PGPASSWORD`: that would mean copying `process.env` into the child process, and the
 * backend reads the environment exclusively via the env seam (rule 15e). An address that cannot
 * be read as a URL (key=value form) stays unchanged — the error message still
 * goes through the redaction.
 */
export function pgDumpConnection(databaseUrl: string): {
  url: URL | null;
  password: string | null;
} {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { url: null, password: null };
  }
  const fromQuery = url.searchParams.get('password');
  const password = url.password ? decodeURIComponent(url.password) : fromQuery;
  url.password = '';
  url.searchParams.delete('password');
  return { url, password: password || null };
}

/** A `.pgpass` line that applies to every target; `:` and `\` in the password are escaped. */
export function pgpassLine(password: string): string {
  return `*:*:*:*:${password.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`;
}

/**
 * Error message of a run before it reaches the log, the event and the alarm mail: the
 * password itself (raw and URL-encoded) and every credential in an address are scrubbed.
 * Two layers, because the second (the shared redaction) looks for a pattern and the first knows
 * the value — a password that is in no address would not be found by the pattern.
 */
export function redactBackupError(message: string, password: string | null): string {
  let out = message;
  if (password) {
    for (const form of new Set([password, encodeURIComponent(password)])) {
      out = out.split(form).join('[redacted]');
    }
  }
  return redact(out);
}

/**
 * The error that the caller (route, scheduler log) sees: the same instance with a scrubbed
 * message and scrubbed `cmd` (which Node attaches to failed child processes) — stack and kind
 * stay, the credentials do not.
 */
function sanitizedError(err: unknown, message: string): Error {
  if (!(err instanceof Error)) return new Error(message);
  err.message = message;
  const withCmd = err as Error & { cmd?: unknown };
  if (typeof withCmd.cmd === 'string') withCmd.cmd = redact(withCmd.cmd);
  return err;
}

/** Backup files contain the whole database — readable only by the service itself. */
const BACKUP_FILE_MODE = 0o600;
const BACKUP_DIR_MODE = 0o700;

export function isBackupConfigured(): boolean {
  return Boolean(config.backupDir);
}

// One process per instance (G8) ⇒ the in-process mutex is authoritative: never two runs in parallel.
let runningBackup = false;

export function isBackupRunning(): boolean {
  return runningBackup;
}

async function backupKeep(): Promise<number> {
  const raw = await getInstanceSetting('backup.keep');
  const parsed = raw === null ? NaN : parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 365 ? parsed : DEFAULT_BACKUP_KEEP;
}

export async function listBackupRuns(limit = 50): Promise<BackupRunRow[]> {
  const res = await pool.query<BackupRunRow>(
    `SELECT id, started_at, finished_at, status, directory, size_bytes, started_by, error
     FROM app.backup_run ORDER BY started_at DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 200)]
  );
  return res.rows;
}

export async function getBackupStatus(): Promise<BackupStatus> {
  const [lastSuccess, lastRun, keep] = await Promise.all([
    pool.query<{ finished_at: string }>(
      `SELECT finished_at FROM app.backup_run WHERE status = 'success'
       ORDER BY finished_at DESC LIMIT 1`
    ),
    pool.query<BackupRunRow>(
      `SELECT id, started_at, finished_at, status, directory, size_bytes, started_by, error
       FROM app.backup_run ORDER BY started_at DESC LIMIT 1`
    ),
    backupKeep(),
  ]);
  return {
    configured: isBackupConfigured(),
    dir: config.backupDir ?? null,
    running: runningBackup,
    keep,
    lastSuccessAt: lastSuccess.rows[0]?.finished_at ?? null,
    lastRun: lastRun.rows[0] ?? null,
  };
}

async function dirExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** Runs a complete backup run; rethrows on error (the caller decides). */
export async function runBackup(
  startedBy: string
): Promise<{ directory: string; sizeBytes: number }> {
  const baseDir = config.backupDir;
  if (!baseDir) throw new Error('Backup is not configured (BACKUP_DIR is missing)');
  if (runningBackup) throw new Error('A backup is already running');
  runningBackup = true;

  const runRes = await pool.query<{ id: number }>(
    'INSERT INTO app.backup_run (started_by) VALUES ($1) RETURNING id',
    [startedBy]
  );
  const runId = runRes.rows[0]!.id;
  const dirName = backupDirName();
  const outDir = path.join(baseDir, dirName);

  // The backup's own login (ADR 0207): `morfira_backup` reads both schemas
  // (`pg_read_all_data`), the runtime role does not see `core`. Without separation the same connection.
  const dumpUrl = config.backupDatabaseUrl ?? config.databaseUrl;
  const conn = pgDumpConnection(dumpUrl);
  let passDir: string | null = null;

  try {
    // Folder 0700, files 0600 (ADR 0174): a dump is the whole database including ciphertexts and
    // user data. `mode` applies on creation (minus umask); the `chmod` afterwards sets it for sure.
    await mkdir(outDir, { recursive: true, mode: BACKUP_DIR_MODE });
    await chmod(outDir, BACKUP_DIR_MODE);

    // 1) Database (both schemas, compressed custom format) — over the network connection.
    const dumpFile = path.join(outDir, 'db.dump');
    let dbname = dumpUrl;
    if (conn.url) {
      if (conn.password) {
        passDir = await mkdtemp(path.join(tmpdir(), 'morfira-pgpass-'));
        const passFile = path.join(passDir, 'pgpass');
        await writeFile(passFile, pgpassLine(conn.password), { mode: 0o600 });
        conn.url.searchParams.set('passfile', passFile);
      }
      dbname = conn.url.toString();
    }
    try {
      await execFileAsync('pg_dump', ['--dbname', dbname, '-Fc', '-Z6', '-f', dumpFile], {
        timeout: PG_DUMP_TIMEOUT_MS,
      });
      await chmod(dumpFile, BACKUP_FILE_MODE);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(
          'pg_dump not found — install postgresql16-client in the image/on the host',
          {
            cause: err,
          }
        );
      }
      throw err;
    }
    const dbSizeBytes = (await stat(dumpFile)).size;

    // 2) On-disk resources (uploads) — as tgz like backup.sh; skipped without a directory.
    let resourcesSizeBytes: number | null = null;
    const resourcesDir = resourcesRoot();
    if (await dirExists(resourcesDir)) {
      const tgzFile = path.join(outDir, 'apps_resources.tgz');
      await execFileAsync('tar', ['czf', tgzFile, '-C', resourcesDir, '.'], {
        timeout: PG_DUMP_TIMEOUT_MS,
      });
      await chmod(tgzFile, BACKUP_FILE_MODE);
      resourcesSizeBytes = (await stat(tgzFile)).size;
    }

    // 3) Manifest (including the .env note) + log.
    const sizeBytes = dbSizeBytes + (resourcesSizeBytes ?? 0);
    await writeFile(
      path.join(outDir, 'MANIFEST.txt'),
      buildManifest({ createdAt: new Date(), dbSizeBytes, resourcesSizeBytes }),
      { mode: BACKUP_FILE_MODE }
    );

    // 4) Rotation: keep the `keep` most recent — only AFTER the successful new backup.
    const keep = await backupKeep();
    for (const stale of selectBackupsToPrune(await readdir(baseDir), keep)) {
      await rm(path.join(baseDir, stale), { recursive: true, force: true });
    }

    await pool.query(
      `UPDATE app.backup_run SET status = 'success', directory = $1, size_bytes = $2,
       finished_at = NOW() WHERE id = $3`,
      [dirName, sizeBytes, runId]
    );
    await audit({
      username: startedBy,
      action: 'backup',
      objectType: 'backup_run',
      objectId: runId,
      after: { directory: dirName, sizeBytes },
    });
    emitWorkflowEvent('backup:completed', { runId, directory: dirName, sizeBytes });
    return { directory: dirName, sizeBytes };
  } catch (err) {
    // The message goes to three places that outlive the run — never with credentials.
    const message = redactBackupError(
      err instanceof Error ? err.message : String(err),
      conn.password
    );
    await pool.query(
      `UPDATE app.backup_run SET status = 'error', error = $1, finished_at = NOW() WHERE id = $2`,
      [message, runId]
    );
    // Failed backups should stand out: event for alert workflows.
    emitWorkflowEvent('backup:failed', { runId, error: message });
    // The caller (route, scheduler log) also gets only the scrubbed message.
    throw sanitizedError(err, message);
  } finally {
    runningBackup = false;
    if (passDir) await rm(passDir, { recursive: true, force: true });
  }
}
