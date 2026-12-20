import { Router } from 'express';
import {
  validateBody,
  AppError,
  pool,
  createIntakeSchema,
  updateIntakeSchema,
  setSecret,
  testIntake,
  assertFeatureEnabled,
  audit,
  parseId,
  isUniqueViolation,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import type { CreateIntakeInput, UpdateIntakeInput } from './shared.js';

/**
 * Admin CRUD for the document intake (intake provider seam, ADR 0038 + ADR 0040), analogous to the
 * connectors. Any source password (email/WebDAV) is a **write-only** field: if
 * `password` is sent along, the route stores it as an encrypted secret (db provider, G1) under the
 * stable key `intake_<id>` and saves only the `secret_ref` — never plain text in a row/response.
 */
export const intakeRouter = Router();

const secretKeyFor = (id: number): string => `intake_${id}`;

// GET /api/admin/apps/:appId/intakes — intake channels of an app
intakeRouter.get('/apps/:appId/intakes', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT id, name, intake_type, config, secret_ref, sync_state, is_active, updated_at
     FROM app.application_intake WHERE app_id = $1 ORDER BY name`,
    [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/intakes — Eingangskanal anlegen
intakeRouter.post('/apps/:appId/intakes', validateBody(createIntakeSchema), async (req, res) => {
  await assertFeatureEnabled('intake');
  const appId = parseId(req.params['appId']);
  const { name, type, config, password, secretRef } = req.body as CreateIntakeInput;

  try {
    const inserted = await pool.query<{ id: number }>(
      `INSERT INTO app.application_intake (app_id, name, intake_type, config, secret_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [appId, name, type, JSON.stringify(config), secretRef ?? null, req.auth!.username]
    );
    const id = inserted.rows[0]!.id;

    // Write-only password → encrypted secret, the row holds only the ref.
    let effectiveSecretRef = secretRef ?? null;
    if (password) {
      const key = secretKeyFor(id);
      await setSecret(appId, key, password, req.auth!.username);
      effectiveSecretRef = `db:${key}`;
      await pool.query('UPDATE app.application_intake SET secret_ref = $1 WHERE id = $2', [
        effectiveSecretRef,
        id,
      ]);
    }

    await audit({
      appId,
      username: req.auth!.username,
      action: 'create',
      objectType: 'application_intake',
      objectId: id,
      after: { name, type },
    });
    res
      .status(201)
      .json({
        data: {
          id,
          name,
          intake_type: type,
          config,
          secret_ref: effectiveSecretRef,
          is_active: true,
        },
      });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw nameVergeben(`An intake named "${name}" already exists in this app`, name);
    }
    throw err;
  }
});

// GET /api/admin/intakes/:id — einzelner Kanal
intakeRouter.get('/intakes/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    `SELECT id, app_id, name, intake_type, config, secret_ref, sync_state, is_active
     FROM app.application_intake WHERE id = $1`,
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Intake not found');
  res.json({ data: result.rows[0] });
});

// PUT /api/admin/intakes/:id — aktualisieren
intakeRouter.put('/intakes/:id', validateBody(updateIntakeSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { name, type, config, password, secretRef, isActive } = req.body as UpdateIntakeInput;

  const existing = await pool.query<{ app_id: number }>(
    'SELECT app_id FROM app.application_intake WHERE id = $1',
    [id]
  );
  if (existing.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Intake not found');
  const appId = existing.rows[0]!.app_id;

  // Store the write-only password first as a secret → secret_ref is set below.
  let secretRefUpdate = secretRef;
  if (password) {
    const key = secretKeyFor(id);
    await setSecret(appId, key, password, req.auth!.username);
    secretRefUpdate = `db:${key}`;
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  const push = (col: string, val: unknown): void => {
    sets.push(`${col} = $${sets.length + 1}`);
    values.push(val);
  };
  if (name !== undefined) push('name', name);
  if (type !== undefined) push('intake_type', type);
  if (config !== undefined) push('config', JSON.stringify(config));
  if (secretRefUpdate !== undefined) push('secret_ref', secretRefUpdate);
  if (isActive !== undefined) push('is_active', isActive);
  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');

  sets.push('updated_at = NOW()');
  values.push(id);
  const result = await pool.query(
    `UPDATE app.application_intake SET ${sets.join(', ')} WHERE id = $${values.length}
     RETURNING id, name, intake_type, config, secret_ref, is_active`,
    values
  );
  await audit({
    appId,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application_intake',
    objectId: id,
  });
  res.json({ data: result.rows[0] });
});

// DELETE /api/admin/intakes/:id — deactivate (soft delete, like connectors)
intakeRouter.delete('/intakes/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ id: number; app_id: number }>(
    'UPDATE app.application_intake SET is_active = false WHERE id = $1 RETURNING id, app_id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Intake not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_intake',
    objectId: id,
  });
  res.json({ data: { id } });
});

// POST /api/admin/intakes/:id/test — check the connection (open the source without loading documents).
// A failed token fetch and a rejected login are a response with a stage
// (`ok: false`, `stage: 'token' | 'login'`, ADR 0438) — the person should know where to look.
intakeRouter.post('/intakes/:id/test', async (req, res) => {
  await assertFeatureEnabled('intake');
  const id = parseId(req.params['id']);
  try {
    res.json({ data: await testIntake(id) });
  } catch (err) {
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'Connection failed'
    );
  }
});
