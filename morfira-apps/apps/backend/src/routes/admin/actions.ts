import { Router } from 'express';
import {
  actionWebhookSchema,
  gleicheWebhookDeklaration,
  ohneLeereWebhookDeklaration,
} from '@morfira/zod-schemas';
import { aktuellerNachweis } from '../../services/ai/cost-bearer.js';
import { eingeschaltet } from '../../services/workflows/automatik-herkunft.js';
import {
  validateBody,
  AppError,
  pool,
  checkActionSqlSchema,
  createActionSchema,
  updateActionSchema,
  normalizeActionConfig,
  audit,
  writeVersionSnapshot,
  parseId,
  descriptionOrNull,
  isUniqueViolation,
  configSnapshot,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import type { CheckActionSqlInput, CreateActionInput, UpdateActionInput } from './shared.js';
import {
  suggestAiStepReplacements,
  stepsFromGraphConfig,
} from '../../services/ai/replacement-advisor.js';
import { assertNotStale } from '../../services/collab/concurrency.js';
import { hashWebhookToken, newWebhookToken } from '../../services/actions/webhook-token.js';
import {
  assertConnectorCallsResolvable,
  assertKeineNeuenMethodenUeberschreiber,
  hasConnectorCall,
} from '../../services/http-connectors/operation-refs.js';
import { letzteZustellungen } from '../../services/actions/webhook-eingang.js';
import { actionStatementProblems } from '../../services/actions/statement-check.js';

export const actionsRouter = Router();

// GET /api/admin/apps/:appId/actions — list actions of an app (no step config)
actionsRouter.get('/apps/:appId/actions', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT id, name, description, is_active, updated_at
     FROM app.application_action WHERE app_id = $1 ORDER BY name`,
    [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/actions — create an action
actionsRouter.post('/apps/:appId/actions', validateBody(createActionSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { name, description, config } = req.body as CreateActionInput;
  // A `connector_call` to a missing operation is not saved (ADR 0440).
  await assertConnectorCallsResolvable(config, () => appId);
  assertKeineNeuenMethodenUeberschreiber(config);

  try {
    const result = await pool.query(
      `INSERT INTO app.application_action (app_id, name, description, config, created_by, verantwortlich)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING id, name, description, config, is_active`,
      [appId, name, descriptionOrNull(description), JSON.stringify(config), req.auth!.username]
    );
    const created = result.rows[0] as Record<string, unknown>;
    await audit({
      appId,
      username: req.auth!.username,
      action: 'create',
      objectType: 'application_action',
      objectId: created['id'] as number,
      after: { name },
    });
    res.status(201).json({ data: created });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw nameVergeben(`An action named "${name}" already exists in this app`, name);
    }
    throw err;
  }
});

// POST /api/admin/apps/:appId/actions/check-sql — what the database says about the SQL of a draft
// (ADR 0641), for the editor's problems panel. Runs nothing and stores nothing.
actionsRouter.post(
  '/apps/:appId/actions/check-sql',
  validateBody(checkActionSqlSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const { nodes } = req.body as CheckActionSqlInput;
    const problems = await actionStatementProblems(appId, [['draft', { nodes }]]);
    res.json({ data: problems.get('draft') ?? [] });
  }
);

// GET /api/admin/actions/:id — full action incl. step config. Of the webhook only **whether** one is set
// (`has_webhook`): only the hash is stored, the token itself goes out exactly once on
// creation (ADR 0179).
actionsRouter.get('/actions/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    `SELECT id, app_id, name, description, config, is_active,
            webhook_token_hash IS NOT NULL AS has_webhook, updated_at
     FROM app.application_action WHERE id = $1`,
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
  const action = result.rows[0] as Record<string, unknown>;
  // Lift legacy `{ steps }` configs to the graph form so the flow editor always gets `{ nodes, edges }`.
  res.json({ data: { ...action, config: normalizeActionConfig(action['config']) } });
});

// GET /api/admin/actions/:id/ai-suggestions — AI replacement assistant (idea 4): suggests which
// manual steps of this action could be replaced by an existing ai_* step.
// Read-only, purely heuristic (no LLM calls) — the human makes the decision.
actionsRouter.get('/actions/:id/ai-suggestions', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query('SELECT config FROM app.application_action WHERE id = $1', [id]);
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
  // Raw config (no strict normalization) — the advisor reads only step types, nodes OR steps.
  const config = (result.rows[0] as Record<string, unknown>)['config'];
  const suggestions = suggestAiStepReplacements(stepsFromGraphConfig(config));
  res.json({ data: suggestions });
});

// PUT /api/admin/actions/:id — update name/description/config/active
actionsRouter.put('/actions/:id', validateBody(updateActionSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { name, description, isActive, baseUpdatedAt } = req.body as UpdateActionInput;
  // `webhook: null` means “no declaration” and is not saved (ADR 0441, final round).
  const roh = (req.body as UpdateActionInput).config;
  const config = roh === undefined ? undefined : ohneLeereWebhookDeklaration(roh);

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
    sets.push(`config = $${sets.length + 1}`);
    values.push(JSON.stringify(config));
  }
  if (isActive !== undefined) {
    sets.push(`is_active = $${sets.length + 1}`);
    values.push(isActive);
  }
  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');

  // Whoever saves answers for the workflow or action (ADR 0420, E8) — `COALESCE`: without a
  // human in the context (a system path) the previous one stays.
  sets.push(`verantwortlich = COALESCE($${sets.length + 1}, verantwortlich)`);
  values.push(aktuellerNachweis().verantwortlich);
  sets.push('updated_at = NOW()');
  // Whoever finds it switched off and switches it on appears as “switched on by” (ADR 0448) — `is_active`
  // is still the old value in SET.
  if (isActive === true) {
    values.push(JSON.stringify(eingeschaltet(req.auth!.username, 'mensch')));
    sets.push(
      `eingeschaltet = CASE WHEN is_active THEN eingeschaltet ELSE $${values.length}::jsonb END`
    );
  }
  values.push(id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Conflict protection (option 1): lock the row + check against the state loaded by the editor.
    const cur = await client.query(
      'SELECT updated_at FROM app.application_action WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (cur.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
    assertNotStale(cur.rows[0]['updated_at'] as Date, baseUpdatedAt);
    // A `connector_call` to something missing is not saved (ADR 0440) — and not switched on:
    // otherwise switching off and on again without a new configuration would bypass the check (review M4).
    if (config !== undefined ? hasConnectorCall(config) : isActive === true) {
      const app = await client.query<{ app_id: number; config: unknown }>(
        'SELECT app_id, config FROM app.application_action WHERE id = $1',
        [id]
      );
      const pruefen = config ?? app.rows[0]?.config;
      if (hasConnectorCall(pruefen)) {
        const appId = app.rows[0]?.app_id ?? null;
        await assertConnectorCallsResolvable(pruefen, () => appId, { db: client });
      }
    }
    if (config !== undefined) {
      const bisher = await client.query<{ config: unknown }>(
        'SELECT config FROM app.application_action WHERE id = $1',
        [id]
      );
      assertKeineNeuenMethodenUeberschreiber(config, bisher.rows[0]?.config);
    }
    if (config?.webhook !== undefined) {
      // The row is locked; its stored declaration decides whether anything changed.
      const gespeichert = await client.query<{ config: Record<string, unknown> | null }>(
        'SELECT config FROM app.application_action WHERE id = $1',
        [id]
      );
      pruefeGeaenderteWebhookDeklaration(config.webhook, gespeichert.rows[0]?.config?.['webhook']);
    }
    const result = await client.query(
      `UPDATE app.application_action SET ${sets.join(', ')} WHERE id = $${values.length}
       RETURNING id, name, description, config, is_active, updated_at`,
      values
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
    const row = result.rows[0] as Record<string, unknown>;
    // G4: every save writes a version snapshot in the same transaction.
    const version = await writeVersionSnapshot(
      client,
      'action',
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

/**
 * A **changed** webhook declaration must be valid; an unchanged one stays, even if
 * it is invalid (ADR 0441, addendum M1): whoever changes the description should neither fail on an old
 * declaration nor lose it in the process — the webhook entry point rejects until it is corrected.
 */
function pruefeGeaenderteWebhookDeklaration(neu: unknown, gespeichert: unknown): void {
  if (neu === undefined || gleicheWebhookDeklaration(neu, gespeichert)) return;
  const geprueft = actionWebhookSchema.safeParse(neu);
  if (geprueft.success) return;
  const issue = geprueft.error.issues[0];
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `config.webhook${issue?.path.length ? `.${issue.path.join('.')}` : ''}: ${issue?.message ?? 'invalid'}`
  );
}

// DELETE /api/admin/actions/:id — soft delete (deactivate)
actionsRouter.delete('/actions/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ id: number; app_id: number }>(
    'UPDATE app.application_action SET is_active = false WHERE id = $1 RETURNING id, app_id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_action',
    objectId: id,
  });
  res.json({ data: { id } });
});

// POST /api/admin/actions/:id/webhook — (re)generate the inbound-webhook token (Phase 17).
// The response carries the plain text **exactly once**; only its hash is stored (ADR 0179).
// No `updated_at = NOW()`: the hash is not part of what the editor saves, and the
// conflict token of the open editor would otherwise be left behind — “generate token, set signature,
// save" (ADR 0441) would end with a 409 although nobody else had changed anything.
actionsRouter.post('/actions/:id/webhook', async (req, res) => {
  const id = parseId(req.params['id']);
  const token = newWebhookToken();
  // With the token the action runs without a human — only a human generates it, and so they appear as
  // “switched on by” of the automation (ADR 0448, correction round A).
  const result = await pool.query<{ id: number; app_id: number }>(
    // Both (ADR 0441 addendum, ADR 0448): no updated_at — and “switched on by” the human.
    'UPDATE app.application_action SET webhook_token_hash = $1, eingeschaltet = $3 WHERE id = $2 RETURNING id, app_id',
    [hashWebhookToken(token), id, JSON.stringify(eingeschaltet(req.auth!.username, 'mensch'))]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application_action',
    objectId: id,
    after: { webhook: 'generated' },
  });
  res.json({ data: { webhookToken: token } });
});

// GET /api/admin/actions/:id/webhook/deliveries — the latest deliveries to the action's webhook
// (accepted, rejected with reason, handshake) from the event log (ADR 0441). The reason for a
// rejection is for the admin; the sender received only “Webhook rejected".
actionsRouter.get('/actions/:id/webhook/deliveries', async (req, res) => {
  const id = parseId(req.params['id']);
  const found = await pool.query<{ app_id: number }>(
    'SELECT app_id FROM app.application_action WHERE id = $1',
    [id]
  );
  const row = found.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Action not found');
  res.json({ data: await letzteZustellungen(row.app_id, id) });
});

// DELETE /api/admin/actions/:id/webhook — revoke the inbound-webhook token (Phase 17). As with
// generating, without `updated_at`: the conflict token applies to the fields the editor saves.
actionsRouter.delete('/actions/:id/webhook', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ id: number; app_id: number }>(
    'UPDATE app.application_action SET webhook_token_hash = NULL WHERE id = $1 RETURNING id, app_id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Action not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application_action',
    objectId: id,
    after: { webhook: 'revoked' },
  });
  res.json({ data: { id } });
});

// ── Reports (PDF report editor) ────────────────────────────────────────────────
