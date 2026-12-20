import { Router, type Request } from 'express';
import { laufRuecknehmen } from '../../services/records/lauf-ruecknahme.js';
import { aktuellerNachweis } from '../../services/ai/cost-bearer.js';
import {
  validateBody,
  AppError,
  pool,
  createWorkflowSchema,
  updateWorkflowSchema,
  createSubscriptionSchema,
  runWorkflowInputSchema,
  normalizeWorkflowConfig,
  startWorkflow,
  resumeWorkflowRun,
  audit,
  writeVersionSnapshot,
  getVersion,
  parseId,
  descriptionOrNull,
  isUniqueViolation,
  workflowSnapshot,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import { wartendeLaeufeSichern } from '../../services/workflows/wartepunkte.js';
import {
  assertConnectorCallsResolvable,
  assertKeineNeuenMethodenUeberschreiber,
} from '../../services/http-connectors/operation-refs.js';
import { fehlerFuer } from '../../services/schritt-fehler.js';
import { startetEingeschaltet, workflowPollTriggerSchema } from '@morfira/zod-schemas';
import { eingeschaltet } from '../../services/workflows/automatik-herkunft.js';
import { assertPollTriggerResolvable } from '../../services/workflows/abfrage/verweise.js';
import { deklarationsAbdruck } from '../../services/workflows/abfrage/kern.js';
import {
  abfragePause,
  abfrageZustand,
  abgebrochenErneutZustellen,
  abgebrochenVerwerfen,
  angelegteVerwerfen,
  standVerwerfen,
  standZuruecksetzen,
} from '../../services/workflows/abfrage/speicher.js';
import { abfrageVonHand, angelegteLaeufeStarten } from '../../services/workflows/abfrage/poller.js';
import type { PoolClient } from 'pg';

/**
 * Does the new declaration invalidate the stored state of a query trigger (ADR 0445, M2)? Only
 * if there is a state and its fingerprint does not match — cadence, overlap, limits, delivery and
 * “first fetch” are not part of the fingerprint. Then never silently: without `bestaetigt` 409, with it back to
 * “from now on” (never “everything” — a change never re-delivers existing items).
 */
async function abfrageStandBeimSpeichern(
  client: Pick<PoolClient, 'query'>,
  workflowId: number,
  typ: string | undefined,
  konfig: unknown,
  bestaetigt: boolean
): Promise<boolean> {
  if (typ !== 'poll') return false;
  const neu = workflowPollTriggerSchema.safeParse(konfig);
  if (!neu.success) return false;
  const stand = await client.query<{ abdruck: string | null }>(
    'SELECT abdruck FROM app.workflow_abfrage_stand WHERE workflow_id = $1',
    [workflowId]
  );
  const abdruck = deklarationsAbdruck(neu.data);
  if (stand.rows.length === 0 || stand.rows[0]!.abdruck === abdruck) return false;
  if (!bestaetigt) {
    throw new AppError(
      409,
      'POLL_STATE_RESET_REQUIRED',
      'The change resets the state of the poll trigger — it would start again from now',
      { grund: 'stand_zuruecksetzen' }
    );
  }
  if (!(await standZuruecksetzen(client, workflowId, abdruck, 'ab_jetzt'))) {
    throw new AppError(409, 'CONFLICT', 'A poll of this workflow is running right now', {
      grund: 'abfrage_laeuft',
    });
  }
  return true;
}

/** The app whose connectors a workflow step sees: its target app, otherwise only instance-wide ones. */
const zielApp = (node: Record<string, unknown>): number | null =>
  typeof node['targetAppId'] === 'number' ? node['targetAppId'] : null;
import type {
  CreateWorkflowInput,
  UpdateWorkflowInput,
  CreateSubscriptionInput,
  RunWorkflowInput,
} from './shared.js';

export const workflowsRouter = Router();

// GET /api/admin/workflows — list workflows
workflowsRouter.get('/workflows', async (_req, res) => {
  const result = await pool.query(
    `SELECT id, name, description, trigger_type, is_active, updated_at
     FROM app.workflow ORDER BY name`
  );
  res.json({ data: result.rows });
});

// POST /api/admin/workflows — create a workflow
workflowsRouter.post('/workflows', validateBody(createWorkflowSchema), async (req, res) => {
  const { name, description, triggerType, triggerConfig, config, isActive } =
    req.body as CreateWorkflowInput;
  // A `connector_call` to a missing operation is not saved (ADR 0440) — and neither is a
  // query trigger that points into the void or does not read (ADR 0445).
  await assertConnectorCallsResolvable(config, zielApp);
  assertKeineNeuenMethodenUeberschreiber(config);
  await assertPollTriggerResolvable(triggerType, triggerConfig);
  // A trigger that fires without a human (event, schedule, polling on a cadence) is created on the server
  // switched off if `isActive` does not explicitly come along (ADR 0448) — the default does not depend on the
  // caller. A human can explicitly switch it on; the editor always sends that along.
  const aktiv = startetEingeschaltet(triggerType, isActive);
  try {
    const result = await pool.query(
      `INSERT INTO app.workflow (name, description, trigger_type, trigger_config, config, created_by, verantwortlich, is_active, eingeschaltet)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8) RETURNING id, name, description, trigger_type, trigger_config, config, is_active`,
      [
        name,
        descriptionOrNull(description),
        triggerType,
        JSON.stringify(triggerConfig ?? {}),
        JSON.stringify(config),
        req.auth!.username,
        aktiv,
        aktiv ? JSON.stringify(eingeschaltet(req.auth!.username, 'mensch')) : null,
      ]
    );
    const created = result.rows[0] as Record<string, unknown>;
    await audit({
      appId: null,
      username: req.auth!.username,
      action: 'create',
      objectType: 'workflow',
      objectId: created['id'] as number,
      after: { name },
    });
    // Switched off because `isActive` was missing (ADR 0448): the response says so clearly — a script that
    // relied on the old “switched on” should not first notice it from the empty log.
    const vorgabeAus = isActive === undefined && !aktiv;
    res.status(201).json({
      data: created,
      ...(vorgabeAus
        ? {
            hinweis: `Ausgeschaltet angelegt: Ein Workflow mit Auslöser „${triggerType}“ läuft ohne Klick eines Menschen und entsteht ohne „isActive: true“ ausgeschaltet. Einschalten im Editor oder mit PUT { isActive: true }.`,
          }
        : {}),
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw nameVergeben(`A workflow named "${name}" already exists`, name);
    }
    throw err;
  }
});

// GET /api/admin/workflows/:id — full workflow incl. steps + subscriptions
workflowsRouter.get('/workflows/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const [wf, subs] = await Promise.all([
    pool.query(
      'SELECT id, name, description, trigger_type, trigger_config, config, is_active FROM app.workflow WHERE id = $1',
      [id]
    ),
    pool.query(
      'SELECT id, event_pattern, filter_config, is_active FROM app.workflow_subscription WHERE workflow_id = $1 ORDER BY id',
      [id]
    ),
  ]);
  if (wf.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
  const wfRow = wf.rows[0] as Record<string, unknown>;
  res.json({
    data: {
      ...wfRow,
      config: normalizeWorkflowConfig(wfRow['config']),
      subscriptions: subs.rows,
    },
  });
});

// PUT /api/admin/workflows/:id — update
workflowsRouter.put('/workflows/:id', validateBody(updateWorkflowSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const {
    name,
    description,
    triggerType,
    triggerConfig,
    config,
    isActive,
    abortWaitingRuns,
    resetPollState,
  } = req.body as UpdateWorkflowInput;

  const sets: string[] = [];
  const values: unknown[] = [];
  const set = (col: string, val: unknown) => {
    sets.push(`${col} = $${sets.length + 1}`);
    values.push(val);
  };
  if (name !== undefined) set('name', name);
  if (description !== undefined) set('description', descriptionOrNull(description));
  if (triggerType !== undefined) set('trigger_type', triggerType);
  if (triggerConfig !== undefined) set('trigger_config', JSON.stringify(triggerConfig));
  if (config !== undefined) set('config', JSON.stringify(config));
  if (isActive !== undefined) set('is_active', isActive);
  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');

  // Whoever saves answers for the workflow or action (ADR 0420, E8) — `COALESCE`: without a
  // human in the context (a system path) the previous one stays.
  sets.push(`verantwortlich = COALESCE($${sets.length + 1}, verantwortlich)`);
  values.push(aktuellerNachweis().verantwortlich);
  sets.push('updated_at = NOW()');
  // Whoever switches a deleted workflow back on brings it back (ADR 0445, N3) — without a
  // parameter, hence after the numbered fields.
  if (isActive === true) sets.push('geloescht_am = NULL');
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
    // The query trigger (ADR 0445): saving and switching on check the declaration that applies
    // afterwards — from the body or, where it is silent, the stored one.
    const vorTrigger = await client.query<{
      trigger_type: string;
      trigger_config: unknown;
      is_active: boolean;
    }>(
      'SELECT trigger_type, trigger_config, is_active FROM app.workflow WHERE id = $1 FOR UPDATE',
      [id]
    );
    const altTrigger = vorTrigger.rows[0];
    const neuerTyp = triggerType ?? altTrigger?.trigger_type;
    const neueKonfig = triggerConfig ?? altTrigger?.trigger_config;
    if (triggerType !== undefined || triggerConfig !== undefined || isActive === true) {
      await assertPollTriggerResolvable(neuerTyp, neueKonfig, { db: client });
    }
    // ADR 0309: if the new version hits the wait point of waiting runs, saving asks
    // (409) — or aborts exactly these runs if the admin has confirmed.
    let abgebrochen: number[] = [];
    if (config !== undefined) {
      const cur = await client.query<{ config: unknown }>(
        'SELECT config FROM app.workflow WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (cur.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
      await assertConnectorCallsResolvable(config, zielApp, { db: client });
      assertKeineNeuenMethodenUeberschreiber(config, cur.rows[0]!.config);
      abgebrochen = await wartendeLaeufeSichern(
        client,
        id,
        cur.rows[0]!.config,
        config,
        abortWaitingRuns === true
      );
    } else if (isActive === true) {
      // Switching on checks the references of the stored version (review M4).
      const cur = await client.query<{ config: unknown }>(
        'SELECT config FROM app.workflow WHERE id = $1',
        [id]
      );
      await assertConnectorCallsResolvable(cur.rows[0]?.config, zielApp, { db: client });
    }
    const result = await client.query(
      `UPDATE app.workflow SET ${sets.join(', ')} WHERE id = $${values.length}
       RETURNING id, name, description, trigger_type, trigger_config, config, is_active`,
      values
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
    const row = result.rows[0] as Record<string, unknown>;
    // If what the state of a query trigger refers to changes, only with an explicit statement
    // — and then “from now on” (M2).
    const zurueckgesetzt = await abfrageStandBeimSpeichern(
      client,
      id,
      neuerTyp,
      neueKonfig,
      resetPollState === true
    );
    // G4: every save writes a version snapshot in the same transaction.
    const version = await writeVersionSnapshot(
      client,
      'workflow',
      id,
      workflowSnapshot(row),
      req.auth!.username
    );
    await client.query('COMMIT');
    if (abgebrochen.length > 0) await auditAbbruch(req.auth!.username, id, abgebrochen);
    if (zurueckgesetzt) await auditStand(req.auth!.username, id, 'save');
    res.json({ data: { ...row, version, abortedRuns: abgebrochen } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// DELETE /api/admin/workflows/:id — soft delete (deactivate)
workflowsRouter.delete('/workflows/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    // `geloescht_am` (ADR 0445, N3): an orphaned run of a deleted workflow is not created
    // anew — unlike one of a merely switched-off workflow.
    'UPDATE app.workflow SET is_active = false, geloescht_am = now() WHERE id = $1 RETURNING id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
  // Query trigger (ADR 0445, M5): deleting discards created runs (with their items) and the
  // state immediately — not only after the deadline for switched-off workflows.
  await angelegteVerwerfen(pool, id, 'workflow_geloescht');
  await standVerwerfen(pool, id);
  await audit({
    appId: null,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'workflow',
    objectId: id,
  });
  res.json({ data: { id } });
});

// POST /api/admin/workflows/:id/run — manual trigger
workflowsRouter.post(
  '/workflows/:id/run',
  validateBody(runWorkflowInputSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const body = req.body as RunWorkflowInput;
    const result = await startWorkflow(id, {
      startedBy: req.auth!.username,
      ...(body.vars ? { initialVars: body.vars } : {}),
    });
    // Administration, i.e. admin: the neutral text plus the remote end's message (ADR 0440 § 3).
    res.json({
      data: {
        ...result,
        ...(result.error ? fehlerFuer(result.error, result.errorInfo ?? null, true) : {}),
      },
    });
  }
);

/**
 * Undo the data changes of a workflow run (ADR 0615) — the counterpart of
 * `/ai-runs/:id/data-rollback` (ADR 0251). GET is the preview (per record: delete, restore,
 * conflict …), POST executes. A run that is still working or waiting is refused: it could write
 * again right after, and the undo would then stand between its steps.
 */
async function beendeterWorkflowLauf(req: Request): Promise<number> {
  const runId = parseId(req.params['runId']);
  const { rows } = await pool.query<{ status: string }>(
    'SELECT status FROM app.workflow_run WHERE id = $1',
    [runId]
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  if (rows[0].status === 'running' || rows[0].status === 'waiting') {
    throw new AppError(409, 'CONFLICT', 'The run has not finished yet');
  }
  return runId;
}

workflowsRouter.get('/workflow-runs/:runId/data-rollback', async (req, res) => {
  const runId = await beendeterWorkflowLauf(req);
  res.json({
    data: await laufRuecknehmen(runId, {
      ausfuehren: false,
      username: req.auth!.username,
      art: 'workflow',
    }),
  });
});

workflowsRouter.post('/workflow-runs/:runId/data-rollback', async (req, res) => {
  const runId = await beendeterWorkflowLauf(req);
  const posten = await laufRuecknehmen(runId, {
    ausfuehren: true,
    username: req.auth!.username,
    art: 'workflow',
  });
  await audit({
    username: req.auth!.username,
    action: 'restore',
    objectType: 'workflow_run_data',
    objectId: runId,
    after: {
      zurueckgenommen: posten.filter(
        (p) => p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen'
      ).length,
      offen: posten.filter((p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis))
        .length,
    },
  });
  res.json({ data: posten });
});

// POST /api/admin/workflow-runs/:runId/resume — approve/reject a waiting run (R12)
workflowsRouter.post('/workflow-runs/:runId/resume', async (req, res) => {
  const runId = parseId(req.params['runId']);
  const body = (req.body ?? {}) as { decision?: string; comment?: unknown };
  const decision = body.decision;
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new AppError(400, 'BAD_REQUEST', "decision must be 'approved' or 'rejected'");
  }
  // Justification as on the page's route (ADR 0416); the admin path does not enforce it.
  const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';
  const result = await resumeWorkflowRun(
    runId,
    decision,
    req.auth!.username,
    undefined,
    comment || undefined
  );
  await audit({
    username: req.auth!.username,
    action: 'resume_workflow',
    objectType: 'workflow_run',
    objectId: runId,
    after: { decision, status: result.status },
  });
  res.json({ data: result });
});

// ── Config versioning (G4) ────────────────────────────────────────────────────
// Snapshot convention extended from pages to actions/reports/workflows: every PUT
// writes a <parent>_version snapshot in the same transaction (see the PUTs above);
// here the version lists + restore endpoints (audit-logged, analogous to pages).

// POST /api/admin/workflows/:id/versions/:v/restore (subscriptions are deliberately not part
// of the snapshot — they are maintained via their own endpoints and not touched by the PUT)
workflowsRouter.post('/workflows/:id/versions/:v/restore', async (req, res) => {
  const id = parseId(req.params['id']);
  const v = parseId(req.params['v']);
  const ver = await getVersion('workflow', id, v);
  if (!ver) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  const snap = ver.snapshot;
  const abortWaitingRuns = (req.body as { abortWaitingRuns?: unknown } | undefined)
    ?.abortWaitingRuns;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Restoring an old version is a save like any other (ADR 0309).
    const cur = await client.query<{ config: unknown }>(
      'SELECT config FROM app.workflow WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (cur.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
    const abgebrochen = await wartendeLaeufeSichern(
      client,
      id,
      cur.rows[0]!.config,
      snap['config'],
      abortWaitingRuns === true
    );
    // A restore never changes “switched on” (K2): switching on remains a separate, checked
    // step — otherwise restoring a deleted query workflow would bring it back together with its runs.
    const result = await client.query(
      `UPDATE app.workflow SET name = $1, description = $2, trigger_type = $3, trigger_config = $4, config = $5,
              verantwortlich = COALESCE($7, verantwortlich), updated_at = NOW()
       WHERE id = $6 RETURNING id`,
      [
        snap['name'],
        snap['description'] ?? null,
        snap['triggerType'] ?? 'manual',
        JSON.stringify(snap['triggerConfig'] ?? {}),
        JSON.stringify(snap['config']),
        id,
        // Whoever restores a version answers for it (ADR 0420, E8).
        aktuellerNachweis().verantwortlich,
      ]
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
    // A restored version with a different query trigger: as when saving, only with a statement and
    // then “from now on” — the state does not travel with the version (ADR 0445, M2).
    const zurueckgesetzt = await abfrageStandBeimSpeichern(
      client,
      id,
      typeof snap['triggerType'] === 'string' ? snap['triggerType'] : undefined,
      snap['triggerConfig'],
      (req.body as { resetPollState?: unknown } | undefined)?.resetPollState === true
    );
    const newVersion = await writeVersionSnapshot(
      client,
      'workflow',
      id,
      snap,
      req.auth!.username,
      `Restore from v${v}`
    );
    await client.query('COMMIT');
    await audit({
      username: req.auth!.username,
      action: 'restore',
      objectType: 'workflow',
      objectId: id,
      after: { restoredFrom: v, newVersion },
    });
    if (abgebrochen.length > 0) await auditAbbruch(req.auth!.username, id, abgebrochen);
    if (zurueckgesetzt) await auditStand(req.auth!.username, id, 'restore');
    res.json({ data: { restoredFrom: v, newVersion, abortedRuns: abgebrochen } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── Query trigger (ADR 0445) ─────────────────────────────────────────────────────────────────
// State, “fetch now”, “reset state”. Administration, i.e. admin: the text of the remote end
// is part of the state (`fehlerGegenstelle`), as in the test run (ADR 0440).

async function abfrageWorkflow(id: number) {
  const res = await pool.query<{
    trigger_type: string;
    trigger_config: unknown;
    is_active: boolean;
  }>('SELECT trigger_type, trigger_config, is_active FROM app.workflow WHERE id = $1', [id]);
  const w = res.rows[0];
  if (!w) throw new AppError(404, 'NOT_FOUND', 'Workflow not found');
  if (w.trigger_type !== 'poll') {
    throw new AppError(400, 'BAD_REQUEST', 'This workflow has no poll trigger');
  }
  return w;
}

// GET /api/admin/workflows/:id/abfrage — state, latest fetches, created runs. The watch list only
// as a number and examples; in full with `?gesehen=alle` (K6 — otherwise up to 5,000 entries every 15 s).
workflowsRouter.get('/workflows/:id/abfrage', async (req, res) => {
  const id = parseId(req.params['id']);
  await abfrageWorkflow(id);
  res.json({
    data: await abfrageZustand(id, { alleGesehen: req.query['gesehen'] === 'alle' }),
  });
});

// POST /api/admin/workflows/:id/abfrage/jetzt — a fetch immediately (only when switched on)
workflowsRouter.post('/workflows/:id/abfrage/jetzt', async (req, res) => {
  const id = parseId(req.params['id']);
  const w = await abfrageWorkflow(id);
  // The UI translates via `details.grund` (K4) — the sentence is for tools and logs.
  if (!w.is_active) {
    throw new AppError(409, 'CONFLICT', 'The workflow is switched off — switch it on to poll', {
      grund: 'workflow_aus',
    });
  }
  // If the remote end has asked for a pause, the UI asks explicitly (K-a) — and
  // even a fetch despite the pause does not lift it.
  const trotzPause = (req.body as { trotzPause?: unknown } | undefined)?.trotzPause === true;
  const pause = await abfragePause(id);
  if (pause !== null && !trotzPause) {
    throw new AppError(
      409,
      'CONFLICT',
      `The remote asked to pause until ${pause.toISOString()} — confirm to poll anyway`,
      { grund: 'pause', pauseBis: pause.toISOString() }
    );
  }
  const ausgang = await abfrageVonHand(id, w.trigger_config);
  if (ausgang.ergebnis === 'gesperrt') {
    throw new AppError(409, 'CONFLICT', 'A poll of this workflow is running right now', {
      grund: 'abfrage_laeuft',
    });
  }
  await audit({
    username: req.auth!.username,
    action: 'poll_now',
    objectType: 'workflow',
    objectId: id,
    after: {
      ergebnis: ausgang.ergebnis,
      neu: ausgang.neu,
      laeufe: ausgang.laeufe.length,
      ...(pause !== null ? { trotzPause: pause.toISOString() } : {}),
    },
  });
  res.json({ data: ausgang });
});

// POST /api/admin/workflows/:id/abfrage/zuruecksetzen — state gone, the next fetch is the first
workflowsRouter.post('/workflows/:id/abfrage/zuruecksetzen', async (req, res) => {
  const id = parseId(req.params['id']);
  const w = await abfrageWorkflow(id);
  const ersterAbruf = (req.body as { firstRun?: unknown } | undefined)?.firstRun;
  if (ersterAbruf !== 'from_now' && ersterAbruf !== 'all') {
    throw new AppError(400, 'BAD_REQUEST', "firstRun must be 'from_now' or 'all'");
  }
  const t = workflowPollTriggerSchema.safeParse(w.trigger_config);
  if (!t.success) throw new AppError(400, 'VALIDATION_ERROR', 'The poll declaration is not valid');
  const ok = await standZuruecksetzen(
    pool,
    id,
    deklarationsAbdruck(t.data),
    ersterAbruf === 'all' ? 'alles' : 'ab_jetzt'
  );
  if (!ok) {
    throw new AppError(409, 'CONFLICT', 'A poll of this workflow is running right now', {
      grund: 'abfrage_laeuft',
    });
  }
  await audit({
    username: req.auth!.username,
    action: 'poll_reset',
    objectType: 'workflow',
    objectId: id,
    after: { firstRun: ersterAbruf },
  });
  res.json({ data: { reset: true, firstRun: ersterAbruf } });
});

// POST /api/admin/workflows/:id/abfrage/verwerfen — discard created, not-yet-started runs (M5)
workflowsRouter.post('/workflows/:id/abfrage/verwerfen', async (req, res) => {
  const id = parseId(req.params['id']);
  await abfrageWorkflow(id);
  const verworfen = await angelegteVerwerfen(pool, id, 'verworfen');
  await audit({
    username: req.auth!.username,
    action: 'poll_discard',
    objectType: 'workflow',
    objectId: id,
    after: { verworfen },
  });
  res.json({ data: { verworfen } });
});

// POST /api/admin/workflows/:id/abfrage/laeufe/:runId/erneut — a run aborted twice (the
// process ended twice during its item) is delivered again by hand (N5)
workflowsRouter.post('/workflows/:id/abfrage/laeufe/:runId/erneut', async (req, res) => {
  const id = parseId(req.params['id']);
  const runId = parseId(req.params['runId']);
  await abfrageWorkflow(id);
  const neu = await abgebrochenErneutZustellen(id, runId);
  if (neu === null) {
    throw new AppError(409, 'CONFLICT', 'This run has no element left to deliver again', {
      grund: 'kein_element',
    });
  }
  await audit({
    username: req.auth!.username,
    action: 'poll_redeliver',
    objectType: 'workflow',
    objectId: id,
    after: { runId, neu },
  });
  res.json({ data: { runId: neu } });
  void angelegteLaeufeStarten(id);
});

// POST /api/admin/workflows/:id/abfrage/laeufe/:runId/verwerfen — discard the item of a run
// aborted twice (N5)
workflowsRouter.post('/workflows/:id/abfrage/laeufe/:runId/verwerfen', async (req, res) => {
  const id = parseId(req.params['id']);
  const runId = parseId(req.params['runId']);
  await abfrageWorkflow(id);
  const ok = await abgebrochenVerwerfen(pool, id, runId);
  if (!ok) {
    throw new AppError(409, 'CONFLICT', 'This run has no element left to discard', {
      grund: 'kein_element',
    });
  }
  await audit({
    username: req.auth!.username,
    action: 'poll_discard',
    objectType: 'workflow',
    objectId: id,
    after: { runId },
  });
  res.json({ data: { verworfen: 1 } });
});

/** A save or restore has reset the state of a query trigger (M2). */
async function auditStand(username: string, workflowId: number, wie: 'save' | 'restore') {
  await audit({
    username,
    action: 'poll_reset',
    objectType: 'workflow',
    objectId: workflowId,
    after: { firstRun: 'from_now', via: wie },
  });
}

// POST /api/admin/workflows/:id/subscriptions — add an event subscription
workflowsRouter.post(
  '/workflows/:id/subscriptions',
  validateBody(createSubscriptionSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const { eventPattern, filterConfig } = req.body as CreateSubscriptionInput;
    const result = await pool.query(
      `INSERT INTO app.workflow_subscription (workflow_id, event_pattern, filter_config)
     VALUES ($1, $2, $3) RETURNING id, event_pattern, filter_config, is_active`,
      [id, eventPattern, JSON.stringify(filterConfig ?? {})]
    );
    res.status(201).json({ data: result.rows[0] });
  }
);

// DELETE /api/admin/workflow-subscriptions/:id — remove a subscription
workflowsRouter.delete('/workflow-subscriptions/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    'DELETE FROM app.workflow_subscription WHERE id = $1 RETURNING id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Subscription not found');
  res.json({ data: { id } });
});

// ── Roles (RBAC, Phase 14) ────────────────────────────────────────────────────
// App-scoped role assignments (viewer/editor/admin). Admin-only to manage.

/** A save has aborted waiting runs (ADR 0309) — that belongs in the audit log. */
async function auditAbbruch(username: string, workflowId: number, runIds: number[]): Promise<void> {
  await audit({
    username,
    action: 'abort_workflow_runs',
    objectType: 'workflow',
    objectId: workflowId,
    after: { runIds, reason: 'wait_point_changed' },
  });
}
