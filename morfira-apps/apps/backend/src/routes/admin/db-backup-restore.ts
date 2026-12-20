import { Router } from 'express';
import type { BackupLoadInput, RestoreRowsInput } from '@morfira/zod-schemas';
import { backupLoadSchema, restoreRowsSchema } from '@morfira/zod-schemas';

import {
  compareSnapshot,
  listBackups,
  loadFromBackup,
  restoreRows,
} from '../../services/records/backup-restore.js';
import { parseId, validateBody } from './shared.js';

/**
 * Partial restore (ADR 0240): bring a table from a
 * backup into the recycle bin, compare it with today, write selected rows back.
 * Admin-only via the `adminRouter`; only the table of **this** app is read.
 */
export const dbBackupRestoreRouter = Router();

// GET /api/admin/apps/:appId/db/backups — backups with a database dump, newest first.
dbBackupRestoreRouter.get('/apps/:appId/db/backups', async (req, res) => {
  parseId(req.params['appId']);
  res.json({ data: await listBackups() });
});

// POST /api/admin/apps/:appId/db/backups/:name/load — fetch a table as a snapshot.
dbBackupRestoreRouter.post(
  '/apps/:appId/db/backups/:name/load',
  validateBody(backupLoadSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const { collection } = req.body as BackupLoadInput;
    const result = await loadFromBackup(
      appId,
      String(req.params['name']),
      collection,
      req.auth!.username
    );
    res.json({ data: result });
  }
);

// GET /api/admin/apps/:appId/snapshots/:id/compare — differences from the current state.
dbBackupRestoreRouter.get('/apps/:appId/snapshots/:id/compare', async (req, res) => {
  res.json({
    data: await compareSnapshot(parseId(req.params['appId']), parseId(req.params['id'])),
  });
});

// POST /api/admin/apps/:appId/snapshots/:id/restore-rows — write selected rows back.
dbBackupRestoreRouter.post(
  '/apps/:appId/snapshots/:id/restore-rows',
  validateBody(restoreRowsSchema),
  async (req, res) => {
    const { recordKeys } = req.body as RestoreRowsInput;
    const result = await restoreRows(
      parseId(req.params['appId']),
      parseId(req.params['id']),
      recordKeys,
      req.auth!.username
    );
    res.json({ data: result });
  }
);
