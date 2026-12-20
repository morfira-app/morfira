import { Router } from 'express';
import {
  validateBody,
  AppError,
  pool,
  createRetentionPolicySchema,
  updateRetentionPolicySchema,
  refineRetentionPolicy,
  assertFeatureEnabled,
  audit,
  parseId,
  executePolicy,
  previewPolicy,
  getPolicyById,
  getSystemTarget,
  listRetentionActions,
  SYSTEM_RETENTION_TARGETS,
} from './shared.js';
import type { CreateRetentionPolicyInput, UpdateRetentionPolicyInput } from './shared.js';
import { columnIdent, resolveCollectionTable } from '../../services/records/collection-table.js';

/**
 * Admin API of the deletion concept (ADR 0045): maintain retention rules (retention_policy), test run
 * (read-only preview count), manual execution, run log (proof of deletion) and the record
 * archive (view/restore). Instance-wide, admin-only (adminRouter gate); mutating routes are
 * additionally gated by the feature flag `retention` (ADR 0034) — reading and cleaning up remain
 * possible even when the module is switched off.
 */
export const retentionRouter = Router();

// GET /api/admin/retention/targets — catalog for the policy form (system targets + actions)
retentionRouter.get('/retention/targets', async (_req, res) => {
  res.json({
    data: {
      systemTargets: SYSTEM_RETENTION_TARGETS.map((t) => t.key),
      actions: listRetentionActions(),
    },
  });
});

// GET /api/admin/retention/policies — all policies incl. app name and last run
retentionRouter.get('/retention/policies', async (_req, res) => {
  const result = await pool.query(
    `SELECT p.id, p.target_kind, p.app_id, a.name AS app_name, p.collection, p.system_table,
            p.date_field, p.retention_days, p.action, p.action_config, p.note, p.is_active,
            p.updated_at,
            (SELECT row_to_json(r) FROM (
               SELECT started_at, finished_at, status, affected, error
               FROM app.retention_run WHERE policy_id = p.id
               ORDER BY started_at DESC LIMIT 1) r) AS last_run
     FROM app.retention_policy p
     LEFT JOIN app.application a ON a.id = p.app_id
     ORDER BY p.id`
  );
  res.json({ data: result.rows });
});

// POST /api/admin/retention/policies — create a rule (starts inactive unless explicitly active)
retentionRouter.post(
  '/retention/policies',
  validateBody(createRetentionPolicySchema),
  async (req, res) => {
    await assertFeatureEnabled('retention');
    const input = req.body as CreateRetentionPolicyInput;
    if (input.targetKind === 'system' && !getSystemTarget(input.systemTable ?? '')) {
      throw new AppError(400, 'BAD_REQUEST', `Unknown system target: ${input.systemTable}`);
    }
    const result = await pool.query<{ id: number }>(
      `INSERT INTO app.retention_policy
         (target_kind, app_id, collection, system_table, date_field, retention_days,
          action, action_config, note, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        input.targetKind,
        input.appId ?? null,
        input.collection ?? null,
        input.systemTable ?? null,
        input.dateField,
        input.retentionDays,
        input.action,
        JSON.stringify(input.actionConfig),
        input.note ?? null,
        input.isActive,
        req.auth!.username,
      ]
    );
    const id = result.rows[0]!.id;
    await audit({
      appId: input.appId ?? null,
      username: req.auth!.username,
      action: 'create',
      objectType: 'retention_policy',
      objectId: id,
      after: input,
    });
    res.status(201).json({ data: { id } });
  }
);

// PUT /api/admin/retention/policies/:id — change deadline/anchor/action/active (target is immutable)
retentionRouter.put(
  '/retention/policies/:id',
  validateBody(updateRetentionPolicySchema),
  async (req, res) => {
    await assertFeatureEnabled('retention');
    const id = parseId(req.params['id']);
    const input = req.body as UpdateRetentionPolicyInput;
    const existing = await getPolicyById(id);
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Retention policy not found');

    // Merge the patch onto the existing policy and check the resulting shape (target stays fixed).
    const mergedError = refineRetentionPolicy({
      targetKind: existing.target_kind,
      action: input.action ?? (existing.action as UpdateRetentionPolicyInput['action'])!,
      actionConfig: input.actionConfig ?? existing.action_config,
    });
    if (mergedError) throw new AppError(400, 'VALIDATION_ERROR', mergedError);

    const sets: string[] = [];
    const values: unknown[] = [];
    const push = (col: string, val: unknown): void => {
      sets.push(`${col} = $${sets.length + 1}`);
      values.push(val);
    };
    if (input.dateField !== undefined) push('date_field', input.dateField);
    if (input.retentionDays !== undefined) push('retention_days', input.retentionDays);
    if (input.action !== undefined) push('action', input.action);
    if (input.actionConfig !== undefined) push('action_config', JSON.stringify(input.actionConfig));
    if (input.note !== undefined) push('note', input.note);
    if (input.isActive !== undefined) push('is_active', input.isActive);
    if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');

    sets.push('updated_at = NOW()');
    values.push(id);
    await pool.query(
      `UPDATE app.retention_policy SET ${sets.join(', ')} WHERE id = $${values.length}`,
      values
    );
    await audit({
      appId: existing.app_id,
      username: req.auth!.username,
      action: 'update',
      objectType: 'retention_policy',
      objectId: id,
      after: input,
    });
    res.json({ data: { id } });
  }
);

// DELETE /api/admin/retention/policies/:id — Regel entfernen (Protokoll kaskadiert)
retentionRouter.delete('/retention/policies/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ app_id: number | null }>(
    'DELETE FROM app.retention_policy WHERE id = $1 RETURNING app_id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Retention policy not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'retention_policy',
    objectId: id,
  });
  res.json({ data: { id } });
});

// GET /api/admin/retention/policies/:id/preview — test run: number of currently due rows
retentionRouter.get('/retention/policies/:id/preview', async (req, res) => {
  const id = parseId(req.params['id']);
  const policy = await getPolicyById(id);
  if (!policy) throw new AppError(404, 'NOT_FOUND', 'Retention policy not found');
  res.json({ data: { count: await previewPolicy(policy) } });
});

// POST /api/admin/retention/policies/:id/run — execute immediately (including inactive ones: test before activation)
retentionRouter.post('/retention/policies/:id/run', async (req, res) => {
  await assertFeatureEnabled('retention');
  const id = parseId(req.params['id']);
  const policy = await getPolicyById(id);
  if (!policy) throw new AppError(404, 'NOT_FOUND', 'Retention policy not found');
  const affected = await executePolicy(policy, `user:${req.auth!.username}`);
  res.json({ data: { affected } });
});

// GET /api/admin/retention/runs?policyId= — run log (proof of deletion), newest first
retentionRouter.get('/retention/runs', async (req, res) => {
  const policyIdRaw = req.query['policyId'];
  const policyId = typeof policyIdRaw === 'string' ? parseInt(policyIdRaw, 10) : NaN;
  const result = Number.isInteger(policyId)
    ? await pool.query(
        `SELECT id, policy_id, started_at, finished_at, status, affected, started_by, error
         FROM app.retention_run WHERE policy_id = $1 ORDER BY started_at DESC LIMIT 50`,
        [policyId]
      )
    : await pool.query(
        `SELECT id, policy_id, started_at, finished_at, status, affected, started_by, error
         FROM app.retention_run ORDER BY started_at DESC LIMIT 50`
      );
  res.json({ data: result.rows });
});

// GET /api/admin/retention/archive?appId=&collection= — archivierte Records einsehen
retentionRouter.get('/retention/archive', async (req, res) => {
  const appIdRaw = req.query['appId'];
  const appId = typeof appIdRaw === 'string' ? parseInt(appIdRaw, 10) : NaN;
  if (!Number.isInteger(appId)) throw new AppError(400, 'BAD_REQUEST', 'appId is required');
  const collection = typeof req.query['collection'] === 'string' ? req.query['collection'] : null;
  const result = collection
    ? await pool.query(
        `SELECT id, collection, record_key, data, archived_at, policy_id
         FROM app.application_record_archive WHERE app_id = $1 AND collection = $2
         ORDER BY archived_at DESC LIMIT 100`,
        [appId, collection]
      )
    : await pool.query(
        `SELECT id, collection, record_key, data, archived_at, policy_id
         FROM app.application_record_archive WHERE app_id = $1
         ORDER BY archived_at DESC LIMIT 100`,
        [appId]
      );
  res.json({ data: result.rows });
});

// POST /api/admin/retention/archive/:id/restore — archive entry back into the record store
retentionRouter.post('/retention/archive/:id/restore', async (req, res) => {
  await assertFeatureEnabled('retention');
  const id = parseId(req.params['id']);
  const client = await pool.connect();
  let row: { app_id: number; collection: string; record_key: string };
  try {
    await client.query('BEGIN');
    // Back into the collection table (ADR 0211): `jsonb_populate_record` converts the
    // archived values into the column types; fields the schema no longer knows are dropped.
    const entry = await client.query<{
      app_id: number;
      collection: string;
      record_key: string;
      data: Record<string, unknown> | null;
      created_at: Date;
    }>(
      `SELECT app_id, collection, record_key, data, created_at
         FROM app.application_record_archive WHERE id = $1 FOR UPDATE`,
      [id]
    );
    const found = entry.rows[0];
    if (!found) throw new AppError(404, 'NOT_FOUND', 'Archive entry not found');
    const table = await resolveCollectionTable(client, found.app_id, found.collection);
    if (!table) {
      throw new AppError(409, 'CONFLICT', `The collection '${found.collection}' no longer exists`);
    }
    const fields = new Set(table.schema.fields.map((f) => f.name));
    const data = Object.fromEntries(
      Object.entries(found.data ?? {}).filter(([k]) => fields.has(k))
    );
    const cols = Object.keys(data).map((c) => columnIdent(c));
    const archived = await client.query<{ record_key: string }>(
      `INSERT INTO ${table.ident} (record_key, _erstellt${cols.map((c) => `, ${c}`).join('')})
       SELECT $1, $2${cols.map((c) => `, x.${c}`).join('')}
         FROM jsonb_populate_record(NULL::${table.ident}, $3::jsonb) x,
              (SELECT set_config('morfira.user', $4, true)) AS _autor
       ON CONFLICT (record_key) DO NOTHING
       RETURNING record_key`,
      [found.record_key, found.created_at, JSON.stringify(data), req.auth!.username]
    );
    if (archived.rows.length === 0) {
      throw new AppError(409, 'CONFLICT', 'A record with this key exists again in the collection');
    }
    await client.query('DELETE FROM app.application_record_archive WHERE id = $1', [id]);
    await client.query('COMMIT');
    row = { app_id: found.app_id, collection: found.collection, record_key: found.record_key };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  await audit({
    appId: row.app_id,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application_record',
    objectId: row.record_key,
    after: { restoredFromArchive: id, collection: row.collection },
  });
  res.json({ data: { id, recordKey: row.record_key } });
});
