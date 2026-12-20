import { Router } from 'express';
import {
  validateBody,
  AppError,
  pool,
  createReportSchema,
  updateReportSchema,
  audit,
  writeVersionSnapshot,
  parseId,
  descriptionOrNull,
  isUniqueViolation,
  configSnapshot,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import {
  assertOperationSourcesResolvable,
  quellenDerElemente,
} from '../../services/http-connectors/operation-refs.js';
import type {
  CreateReportInput,
  UpdateReportInput,
} from './shared.js';

export const reportsRouter = Router();

// GET /api/admin/apps/:appId/reports — list reports of an app (no block config)
reportsRouter.get('/apps/:appId/reports', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT id, name, description, is_active, updated_at
     FROM app.application_report WHERE app_id = $1 ORDER BY name`,
    [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/reports — create a report template
reportsRouter.post('/apps/:appId/reports', validateBody(createReportSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { name, description, config } = req.body as CreateReportInput;
  // An operation as the source of a report block: read-only (ADR 0443, acceptance K1).
  await assertOperationSourcesResolvable(quellenDerElemente([{ ref_name: name, config }]), appId);
  try {
    const result = await pool.query(
      `INSERT INTO app.application_report (app_id, name, description, config, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, name, description, config, is_active`,
      [appId, name, descriptionOrNull(description), JSON.stringify(config), req.auth!.username]
    );
    const created = result.rows[0] as Record<string, unknown>;
    await audit({
      appId,
      username: req.auth!.username,
      action: 'create',
      objectType: 'application_report',
      objectId: created['id'] as number,
      after: { name },
    });
    res.status(201).json({ data: created });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw nameVergeben(`A report named "${name}" already exists in this app`, name);
    }
    throw err;
  }
});

// GET /api/admin/reports/:id — full report incl. block config
reportsRouter.get('/reports/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    'SELECT id, app_id, name, description, config, is_active FROM app.application_report WHERE id = $1',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Report not found');
  res.json({ data: result.rows[0] });
});

// PUT /api/admin/reports/:id — update name/description/config/active
reportsRouter.put('/reports/:id', validateBody(updateReportSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { name, description, config, isActive } = req.body as UpdateReportInput;

  const sets: string[] = [];
  const values: unknown[] = [];
  if (name !== undefined) {
    sets.push(`name = $${sets.length + 1}`);
    values.push(name);
  }
  if (description !== undefined) {
    sets.push(`description = $${sets.length + 1}`);
    values.push(descriptionOrNull(description));
  }
  if (config !== undefined) {
    const bestand = await pool.query<{ app_id: number; name: string }>(
      'SELECT app_id, name FROM app.application_report WHERE id = $1',
      [id]
    );
    const bericht = bestand.rows[0];
    if (!bericht) throw new AppError(404, 'NOT_FOUND', 'Report not found');
    await assertOperationSourcesResolvable(
      quellenDerElemente([{ ref_name: name ?? bericht.name, config }]),
      bericht.app_id
    );
    sets.push(`config = $${sets.length + 1}`);
    values.push(JSON.stringify(config));
  }
  if (isActive !== undefined) {
    sets.push(`is_active = $${sets.length + 1}`);
    values.push(isActive);
  }
  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');

  sets.push('updated_at = NOW()');
  values.push(id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE app.application_report SET ${sets.join(', ')} WHERE id = $${values.length}
       RETURNING id, name, description, config, is_active`,
      values
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Report not found');
    const row = result.rows[0] as Record<string, unknown>;
    // G4: every save writes a version snapshot in the same transaction.
    const version = await writeVersionSnapshot(
      client,
      'report',
      id,
      configSnapshot(row),
      req.auth!.username
    );
    await client.query('COMMIT');
    res.json({ data: { ...row, version } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// DELETE /api/admin/reports/:id — soft delete (deactivate)
reportsRouter.delete('/reports/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ id: number; app_id: number }>(
    'UPDATE app.application_report SET is_active = false WHERE id = $1 RETURNING id, app_id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Report not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_report',
    objectId: id,
  });
  res.json({ data: { id } });
});

// ── Connectors (phase 9) ──────────────────────────────────────────────────────
// Connection metadata of external data sources. Secrets never live in the DB — only the
// `secretRef` (secrets provider seam, G1: `env:KEY` | `db:KEY`, no prefix = env) is stored.

