import { Router } from 'express';
import {
  AppError,
  assertFeatureEnabled,
  getBackupStatus,
  listBackupRuns,
  isBackupConfigured,
  isBackupRunning,
  runBackup,
} from './shared.js';

/**
 * Admin API of the backup scheduler (ADR 0046): status (configuration, last success = basis of the
 * backup-age monitoring), run log and manual immediate run. The run starts
 * fire-and-forget (202) — a pg_dump of several GB must not block a request; outcome
 * and errors are in the `backup_run` log, the UI polls the status.
 */
export const backupsRouter = Router();

// GET /api/admin/backups — status + latest runs
backupsRouter.get('/backups', async (_req, res) => {
  const [status, runs] = await Promise.all([getBackupStatus(), listBackupRuns()]);
  res.json({ data: { status, runs } });
});

// POST /api/admin/backups/run — immediate backup (asynchronous; outcome in the log)
backupsRouter.post('/backups/run', async (req, res) => {
  await assertFeatureEnabled('backups');
  if (!isBackupConfigured()) {
    throw new AppError(400, 'BAD_REQUEST', 'Backup is not configured (BACKUP_DIR is missing)');
  }
  if (isBackupRunning()) {
    throw new AppError(409, 'CONFLICT', 'A backup is already running');
  }
  const startedBy = `user:${req.auth!.username}`;
  // The service takes care of audit + log; errors end up in backup_run (and in the log).
  void runBackup(startedBy).catch((err) => console.error('Manual backup failed:', err));
  res.status(202).json({ data: { started: true } });
});
