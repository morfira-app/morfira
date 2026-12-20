import { Router } from 'express';
import { aktuellerNachweis } from '../../services/ai/cost-bearer.js';
import { eingeschaltet } from '../../services/workflows/automatik-herkunft.js';
import {
  AppError,
  pool,
  audit,
  writeVersionSnapshot,
  listVersions,
  getVersion,
  parseId,
} from './shared.js';
import type { VersionedObjectType } from './shared.js';

export const versionsRouter = Router();

function mountVersionRoutes(
  base: 'actions' | 'reports' | 'workflows',
  type: VersionedObjectType
): void {
  // GET /api/admin/<base>/:id/versions — list (id, version, created_by, created_at, comment)
  versionsRouter.get(`/${base}/:id/versions`, async (req, res) => {
    res.json({ data: await listVersions(type, parseId(req.params['id'])) });
  });
  // GET /api/admin/<base>/:id/versions/:v — full snapshot
  versionsRouter.get(`/${base}/:id/versions/:v`, async (req, res) => {
    const row = await getVersion(type, parseId(req.params['id']), parseId(req.params['v']));
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Version not found');
    res.json({ data: row });
  });
}
mountVersionRoutes('actions', 'action');
mountVersionRoutes('reports', 'report');
mountVersionRoutes('workflows', 'workflow');

// POST /api/admin/actions/:id/versions/:v/restore
versionsRouter.post('/actions/:id/versions/:v/restore', async (req, res) => {
  const id = parseId(req.params['id']);
  const v = parseId(req.params['v']);
  const ver = await getVersion('action', id, v);
  if (!ver) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  const snap = ver.snapshot;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      // If the version switches it on, the human who restores it appears as “switched on by” (ADR 0448).
      `UPDATE app.application_action SET name = $1, description = $2, config = $3, is_active = $4,
              verantwortlich = COALESCE($6, verantwortlich), updated_at = NOW(),
              eingeschaltet = CASE WHEN is_active OR NOT $4::boolean THEN eingeschaltet ELSE $7::jsonb END
       WHERE id = $5 RETURNING id, app_id`,
      [
        snap['name'],
        snap['description'] ?? null,
        JSON.stringify(snap['config']),
        snap['isActive'] ?? true,
        id,
        // Whoever restores a version answers for it (ADR 0420, E8).
        aktuellerNachweis().verantwortlich,
        JSON.stringify(eingeschaltet(req.auth!.username, 'mensch')),
      ]
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
    const newVersion = await writeVersionSnapshot(
      client,
      'action',
      id,
      snap,
      req.auth!.username,
      `Restore from v${v}`
    );
    await client.query('COMMIT');
    await audit({
      appId: result.rows[0]!['app_id'] as number,
      username: req.auth!.username,
      action: 'restore',
      objectType: 'application_action',
      objectId: id,
      after: { restoredFrom: v, newVersion },
    });
    res.json({ data: { restoredFrom: v, newVersion } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// POST /api/admin/reports/:id/versions/:v/restore
versionsRouter.post('/reports/:id/versions/:v/restore', async (req, res) => {
  const id = parseId(req.params['id']);
  const v = parseId(req.params['v']);
  const ver = await getVersion('report', id, v);
  if (!ver) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  const snap = ver.snapshot;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE app.application_report SET name = $1, description = $2, config = $3, is_active = $4, updated_at = NOW()
       WHERE id = $5 RETURNING id, app_id`,
      [
        snap['name'],
        snap['description'] ?? null,
        JSON.stringify(snap['config']),
        snap['isActive'] ?? true,
        id,
      ]
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Report not found');
    const newVersion = await writeVersionSnapshot(
      client,
      'report',
      id,
      snap,
      req.auth!.username,
      `Restore from v${v}`
    );
    await client.query('COMMIT');
    await audit({
      appId: result.rows[0]!['app_id'] as number,
      username: req.auth!.username,
      action: 'restore',
      objectType: 'application_report',
      objectId: id,
      after: { restoredFrom: v, newVersion },
    });
    res.json({ data: { restoredFrom: v, newVersion } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});
