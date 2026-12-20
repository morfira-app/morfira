import express, { Router } from 'express';
import { z } from 'zod';
import { connectorOperationSchema, type ConnectorOperation } from '@morfira/zod-schemas';
import {
  validateBody,
  AppError,
  pool,
  createConnectorSchema,
  updateConnectorSchema,
  createHttpConnectorSchema,
  updateHttpConnectorSchema,
  scaffoldHttpConnectorSchema,
  createSecretSchema,
  testConnector,
  testHttpConnector,
  descriptorFromOpenApi,
  setSecret,
  listSecrets,
  deleteSecret,
  audit,
  parseId,
  parseScope,
  isUniqueViolation,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import type {
  CreateConnectorInput,
  UpdateConnectorInput,
  CreateHttpConnectorInput,
  UpdateHttpConnectorInput,
  ScaffoldHttpConnectorInput,
  CreateSecretInput,
} from './shared.js';

import { findeConnectorVerwendungen } from '../../services/http-connectors/verwendung.js';
import {
  nachConnectorAenderung,
  vorConnectorLoeschen,
} from '../../services/http-connectors/oauth2-user-verbinden.js';
import { alleOperationsFundstellen } from '../../services/http-connectors/fundstellen.js';
import { probeOperation } from '../../services/connector-call.js';
import { connectorUebersicht } from '../../services/http-connectors/aufruf-sicht.js';
import {
  MAX_BESCHREIBUNG_BYTES,
  abgelehnt,
  holeBeschreibung,
  indexAnlegen,
  quellAnzeige,
  dateiAnzeige,
  sucheIn,
  vorschlagFuer,
} from '../../services/http-connectors/openapi-katalog.js';

/** Test run of an operation: the operation from the editor and the values of its parameters. */
const operationProbeSchema = z.object({
  operation: connectorOperationSchema,
  params: z.record(z.string().max(4000)).optional(),
  /** A reading `POST` is sent by the test run only with explicit confirmation (ADR 0440). */
  confirmSend: z.boolean().optional(),
});

export const connectorsRouter = Router();

/**
 * Every connection list exists twice: app-scoped under `/apps/:appId/…` and cross-app under
 * `/global/…` (migration 107). Both paths run through the **same** handler — `parseScope` returns the
 * app ID or `null`. A second set of routes would be the sure way for the app and global levels
 * to drift apart over time.
 */
const SCOPED = (suffix: string): string[] => [`/apps/:appId/${suffix}`, `/global/${suffix}`];

/**
 * What an app may see: its **own** connections and the global ones that are **released** for it
 * (ADR 0222) — so all selection lists offer only what the app can also use. The global scope sees
 * only the global ones, each with the apps they are released for
 * (`granted_apps`). `is_global` carries the distinction into the UI — inherited entries are shown there
 * read-only and can be changed only at the global level; releasing is done in the
 * app administration under “Datenzugriff” (data access).
 */
function scopeFilter(
  appId: number | null,
  grantColumn: 'db_connector_id' | 'http_connector_id'
): string {
  return appId === null
    ? 'app_id IS NULL'
    : `(app_id = $1 OR (app_id IS NULL AND EXISTS (SELECT 1 FROM app.application_connector_grant g
         WHERE g.app_id = $1 AND g.${grantColumn} = c.id)))`;
}

/** For the global scope: the apps a global connector is released for. */
function grantedAppsColumn(
  appId: number | null,
  grantColumn: 'db_connector_id' | 'http_connector_id'
): string {
  return appId === null
    ? `, coalesce((SELECT array_agg(a.name ORDER BY a.name) FROM app.application_connector_grant g
         JOIN app.application a ON a.id = g.app_id WHERE g.${grantColumn} = c.id), '{}') AS granted_apps`
    : '';
}

// GET /api/admin/apps/:appId/connectors | /api/admin/global/connectors
connectorsRouter.get(SCOPED('connectors'), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  const result = await pool.query(
    `SELECT id, name, type, config, secret_ref, is_active, updated_at, (app_id IS NULL) AS is_global
            ${grantedAppsColumn(appId, 'db_connector_id')}
     FROM app.application_connector c WHERE ${scopeFilter(appId, 'db_connector_id')}
     ORDER BY (app_id IS NULL), name`,
    appId === null ? [] : [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/connectors | /api/admin/global/connectors — create a connector
connectorsRouter.post(
  SCOPED('connectors'),
  validateBody(createConnectorSchema),
  async (req, res) => {
    const appId = parseScope(req.params['appId']);
    const { name, type, config, secretRef } = req.body as CreateConnectorInput;

    try {
      const result = await pool.query(
        `INSERT INTO app.application_connector (app_id, name, type, config, secret_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, type, config, secret_ref, is_active`,
        [appId, name, type, JSON.stringify(config), secretRef ?? null, req.auth!.username]
      );
      const created = result.rows[0] as Record<string, unknown>;
      await audit({
        appId,
        username: req.auth!.username,
        action: 'create',
        objectType: 'application_connector',
        objectId: created['id'] as number,
        after: { name, type, global: appId === null },
      });
      res.status(201).json({ data: created });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw nameVergeben(
          appId === null
            ? `A global connector named "${name}" already exists`
            : `A connector named "${name}" already exists in this app`,
          name
        );
      }
      throw err;
    }
  }
);

// GET /api/admin/connectors/:id — single connector
connectorsRouter.get('/connectors/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    'SELECT id, app_id, name, type, config, secret_ref, is_active FROM app.application_connector WHERE id = $1',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Connector not found');
  res.json({ data: result.rows[0] });
});

// PUT /api/admin/connectors/:id — update
connectorsRouter.put('/connectors/:id', validateBody(updateConnectorSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { name, type, config, secretRef, isActive } = req.body as UpdateConnectorInput;

  const sets: string[] = [];
  const values: unknown[] = [];
  if (name !== undefined) {
    sets.push(`name = $${sets.length + 1}`);
    values.push(name);
  }
  if (type !== undefined) {
    sets.push(`type = $${sets.length + 1}`);
    values.push(type);
  }
  if (config !== undefined) {
    sets.push(`config = $${sets.length + 1}`);
    values.push(JSON.stringify(config));
  }
  if (secretRef !== undefined) {
    sets.push(`secret_ref = $${sets.length + 1}`);
    values.push(secretRef);
  }
  if (isActive !== undefined) {
    sets.push(`is_active = $${sets.length + 1}`);
    values.push(isActive);
  }
  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');

  sets.push('updated_at = NOW()');
  values.push(id);
  const result = await pool.query(
    `UPDATE app.application_connector SET ${sets.join(', ')} WHERE id = $${values.length}
     RETURNING id, name, type, config, secret_ref, is_active`,
    values
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Connector not found');
  res.json({ data: result.rows[0] });
});

// DELETE /api/admin/connectors/:id — soft delete (deactivate)
connectorsRouter.delete('/connectors/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ id: number; app_id: number | null }>(
    'UPDATE app.application_connector SET is_active = false WHERE id = $1 RETURNING id, app_id',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Connector not found');
  await audit({
    appId: result.rows[0]!.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_connector',
    objectId: id,
  });
  res.json({ data: { id } });
});

// POST /api/admin/connectors/:id/test — verify the connection (runs SELECT 1)
connectorsRouter.post('/connectors/:id/test', async (req, res) => {
  const id = parseId(req.params['id']);
  const appRow = await pool.query<{ app_id: number | null }>(
    'SELECT app_id FROM app.application_connector WHERE id = $1',
    [id]
  );
  if (appRow.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Connector not found');
  const appId = appRow.rows[0]!.app_id;

  try {
    const rows = await testConnector(appId, id);
    res.json({ data: { ok: true, rows } });
  } catch (err) {
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'Connection failed'
    );
  }
});

// ── HTTP connectors (declarative REST descriptor, N1 / ADR 0039) ───────────────
// Reusable, admin-curated REST API description (base URL + auth declaration + test),
// referenced by the `api` data source via `httpConnectorId`. Separate from the SQL `application_connector`
// (the seam stays SQL-only + read-only). Auth secrets travel as `${secret:…}` refs — no plain text.

// GET /api/admin/apps/:appId/http-connectors | /api/admin/global/http-connectors
connectorsRouter.get(SCOPED('http-connectors'), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  const result = await pool.query(
    `SELECT id, name, config, secret_ref, is_active, updated_at, (app_id IS NULL) AS is_global,
            -- Woraus er entstand (ADR 0449) und, bei einem Skill, wie es dem Skill heute geht.
            herkunft,
            -- id: dieselbe Installation? (K2) · vorlageDa: trägt die heutige Fassung die Vorlage noch? (K4)
            (SELECT jsonb_build_object('id', s.id, 'status', s.status, 'version', s.version,
                      'name', s.name, 'source', s.source,
                      'vorlageDa', s.manifest->'provides' @> jsonb_build_array(jsonb_build_object(
                        'seam', 'http-connector',
                        'content', jsonb_build_object('key', c.herkunft->>'vorlage'))))
               FROM app.skill s
              WHERE c.herkunft->>'art' = 'skill' AND s.key = c.herkunft->'skill'->>'key') AS herkunft_skill
            ${grantedAppsColumn(appId, 'http_connector_id')}
     FROM app.application_http_connector c WHERE ${scopeFilter(appId, 'http_connector_id')}
     ORDER BY (app_id IS NULL), name`,
    appId === null ? [] : [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/http-connectors | /api/admin/global/http-connectors
connectorsRouter.post(
  SCOPED('http-connectors'),
  validateBody(createHttpConnectorSchema),
  async (req, res) => {
    const appId = parseScope(req.params['appId']);
    const { name, config, secretRef } = req.body as CreateHttpConnectorInput;
    try {
      const result = await pool.query(
        `INSERT INTO app.application_http_connector (app_id, name, config, secret_ref, created_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, name, config, secret_ref, is_active`,
        [appId, name, JSON.stringify(config), secretRef ?? null, req.auth!.username]
      );
      const created = result.rows[0] as Record<string, unknown>;
      await audit({
        appId,
        username: req.auth!.username,
        action: 'create',
        objectType: 'application_http_connector',
        objectId: created['id'] as number,
        after: { name, global: appId === null },
      });
      res.status(201).json({ data: created });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw nameVergeben(
          appId === null
            ? `A global HTTP connector named "${name}" already exists`
            : `An HTTP connector named "${name}" already exists in this app`,
          name
        );
      }
      throw err;
    }
  }
);

// POST /api/admin/apps/:appId/http-connectors/scaffold — derive a descriptor draft from a JSON OpenAPI
// spec (preview only, creates nothing; the modal pre-fills its fields from the result). Secrets are
// emitted as ${secret:db:…} placeholders — never real values.
connectorsRouter.post(
  SCOPED('http-connectors/scaffold'),
  validateBody(scaffoldHttpConnectorSchema),
  async (req, res) => {
    parseScope(req.params['appId']);
    const { openapi } = req.body as ScaffoldHttpConnectorInput;
    let spec: unknown;
    try {
      spec = JSON.parse(openapi);
    } catch {
      throw new AppError(400, 'BAD_REQUEST', 'openapi must be a valid JSON string');
    }
    res.json({ data: descriptorFromOpenApi(spec) });
  }
);

// ── Index of large API descriptions (ADR 0444) ────────────────────────────────────────────────
// The description never travels through the browser: the server fetches it (or takes the uploaded
// file), parses it in a worker thread with limits and keeps a slim index for 15 minutes.
// Search runs in the index; only the chosen item is resolved. Nothing is created — the suggestion goes
// into the operations editor, it is saved with the connector.

const openapiIndexSchema = z.object({
  url: z.string().min(1).max(2000),
  /** The host grant of this connector also applies to fetching its description (internal network). */
  connectorId: z.number().int().positive().optional(),
});
const openapiSucheSchema = z.object({
  q: z.string().max(200).default(''),
  prefix: z.string().max(500).optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
  includeDeprecated: z.boolean().optional(),
  limit: z.number().int().min(1).max(20).optional(),
});
const openapiVorschlagSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().min(1).max(2000),
  /** Base address of the connector (also unsaved) — the path is appended to it (A-M5). */
  baseUrl: z.string().max(2000).optional(),
});

/** The host grant of a connector — for fetching a description from the internal network. */
async function freigabeVon(connectorId: number | undefined): Promise<string[] | undefined> {
  if (connectorId === undefined) return undefined;
  const r = await pool.query<{ config: { allowPrivateHosts?: unknown } | null }>(
    'SELECT config FROM app.application_http_connector WHERE id = $1',
    [connectorId]
  );
  const hosts = r.rows[0]?.config?.allowPrivateHosts;
  return Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string') : undefined;
}

// POST /api/admin/openapi-index — fetch the description via its address and create the index.
connectorsRouter.post('/openapi-index', validateBody(openapiIndexSchema), async (req, res) => {
  const { url, connectorId } = req.body as z.infer<typeof openapiIndexSchema>;
  // If the admin closes the request (cancel), the fetch ends — otherwise it would run until the time limit.
  const abbruch = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) abbruch.abort();
  });
  const bytes = await holeBeschreibung(url, {
    allowHosts: await freigabeVon(connectorId),
    abbruch: abbruch.signal,
  });
  const index = await indexAnlegen(bytes, {
    username: req.auth!.username,
    quelle: quellAnzeige(url),
    abbruch: abbruch.signal,
  });
  res.json({ data: index });
});

// POST /api/admin/openapi-index/upload — uploaded file (raw bytes, `application/octet-stream`;
// a JSON file as `application/json` would be caught by the global 1 MB parser).
connectorsRouter.post(
  '/openapi-index/upload',
  express.raw({ type: () => true, limit: MAX_BESCHREIBUNG_BYTES }),
  async (req, res) => {
    const bytes = req.body as unknown;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      // With a reason — the UI says “empty” instead of a bare BAD_REQUEST (acceptance).
      throw abgelehnt('empty', 'The file or text is empty');
    }
    // If the admin closes the request, queue slot and thread are cleared (reviewer N6).
    const abbruch = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abbruch.abort();
    });
    const index = await indexAnlegen(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), {
      username: req.auth!.username,
      quelle: dateiAnzeige(req.query['filename']),
      abbruch: abbruch.signal,
    });
    res.json({ data: index });
  }
);

// POST /api/admin/openapi-index/:id/search — search in the index (at most 20 hits).
connectorsRouter.post(
  '/openapi-index/:id/search',
  validateBody(openapiSucheSchema),
  async (req, res) => {
    const raw = req.params['id'];
    const id = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
    const b = req.body as z.infer<typeof openapiSucheSchema>;
    res.json({
      data: sucheIn(id, req.auth!.username, b.q, {
        ...(b.prefix ? { prefix: b.prefix } : {}),
        ...(b.method ? { method: b.method } : {}),
        ...(b.includeDeprecated ? { mitVeralteten: true } : {}),
        ...(b.limit ? { limit: b.limit } : {}),
      }),
    });
  }
);

// POST /api/admin/openapi-index/:id/proposal — suggestion for a chosen operation.
connectorsRouter.post(
  '/openapi-index/:id/proposal',
  validateBody(openapiVorschlagSchema),
  async (req, res) => {
    const raw = req.params['id'];
    const id = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
    const { method, path, baseUrl } = req.body as z.infer<typeof openapiVorschlagSchema>;
    const v = await vorschlagFuer(id, req.auth!.username, method, path, { basisUrl: baseUrl });
    res.json({
      data: { operation: v.operation, valid: v.gueltig, issues: v.befunde, gaps: v.luecken },
    });
  }
);

// GET /api/admin/http-connectors/:id — single HTTP connector
connectorsRouter.get('/http-connectors/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    'SELECT id, app_id, name, config, secret_ref, is_active FROM app.application_http_connector WHERE id = $1',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  res.json({ data: result.rows[0] });
});

// GET /api/admin/http-connectors/:id/aufrufe?tage=7 — compact overview of the calls (ADR 0446):
// count, errors, of which by agents, the last ten — in step with the fetch. Only names and numbers.
connectorsRouter.get('/http-connectors/:id/aufrufe', async (req, res) => {
  const id = parseId(req.params['id']);
  const tage = Number(req.query['tage']);
  res.json({
    data: await connectorUebersicht(id, Number.isFinite(tage) && tage > 0 ? { tage } : {}),
  });
});

// PUT /api/admin/http-connectors/:id — update (also used to activate an agent-scaffolded draft)
connectorsRouter.put(
  '/http-connectors/:id',
  validateBody(updateHttpConnectorSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const { name, config, secretRef, isActive } = req.body as UpdateHttpConnectorInput;
    const sets: string[] = [];
    const values: unknown[] = [];
    /** The version before — for the connected account (ADR 0442): audit and end of the connection. */
    let vorherConfig: unknown;
    if (name !== undefined) {
      sets.push(`name = $${sets.length + 1}`);
      values.push(name);
    }
    if (config !== undefined) {
      // A change to the operations that would break a step is not saved silently
      // (ADR 0440): operation or parameter removed or renamed, new required parameter without
      // default, parameter now fixed — across all actions and workflows, including switched-off ones.
      const cur = await pool.query<{ app_id: number | null; name: string; config: unknown }>(
        'SELECT app_id, name, config FROM app.application_http_connector WHERE id = $1',
        [id]
      );
      const alt = cur.rows[0];
      vorherConfig = alt?.config;
      if (alt) {
        // Plus the data sources (ADR 0443) and the query triggers of the workflows (ADR 0445) — also
        // an operation that no longer only reads.
        const funde = await alleOperationsFundstellen({ id, ...alt }, config.operations ?? []);
        if (funde.length > 0) {
          const namen = [...new Set(funde.map((f) => `"${f.operation}"`))].join(', ');
          throw new AppError(
            409,
            'OPERATION_IN_USE',
            `The change to operation(s) ${namen} breaks ${funde.length} usage(s) (steps, data sources or poll triggers)`,
            { operationUsages: funde }
          );
        }
      }
      sets.push(`config = $${sets.length + 1}`);
      values.push(JSON.stringify(config));
    }
    if (secretRef !== undefined) {
      sets.push(`secret_ref = $${sets.length + 1}`);
      values.push(secretRef);
    }
    if (isActive !== undefined) {
      sets.push(`is_active = $${sets.length + 1}`);
      values.push(isActive);
    }
    if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');
    sets.push('updated_at = NOW()');
    values.push(id);
    const result = await pool.query(
      `UPDATE app.application_http_connector SET ${sets.join(', ')} WHERE id = $${values.length}
       RETURNING id, name, config, secret_ref, is_active`,
      values
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
    // Only after the saved state: a rejected change (OPERATION_IN_USE, validation,
    // name conflict) revokes nothing and logs no binding (ADR 0442).
    const ende =
      vorherConfig !== undefined
        ? await nachConnectorAenderung(id, vorherConfig, req.auth!.username)
        : undefined;
    // If a connected account ended in the process, the response says so — including the result of the revocation (N3).
    res.json({
      data: { ...result.rows[0], ...(ende ? { oauthDisconnected: ende.ended } : {}) },
    });
  }
);

// DELETE /api/admin/http-connectors/:id — really deletes (ADR 0354). Until then it only set
// `is_active = false`: the same as “Deactivate”, and on an already inactive entry nothing
// visible happened. As long as something names the identifier, it is not deleted but the
// places of use are named — otherwise each of these places would point into the void. Switching off remains the way for that.
connectorsRouter.delete('/http-connectors/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const cur = await pool.query<{ app_id: number | null; name: string; config: unknown }>(
    'SELECT app_id, name, config FROM app.application_http_connector WHERE id = $1',
    [id]
  );
  const row = cur.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  const verwendungen = await findeConnectorVerwendungen(id);
  if (verwendungen.length > 0) {
    throw new AppError(
      409,
      'CONFLICT',
      `HTTP connector "${row.name}" is still used in ${verwendungen.length} place(s)`,
      { usages: verwendungen }
    );
  }
  // A connected account ends with a revocation instead of silently vanishing by cascade (ADR 0442).
  await vorConnectorLoeschen(id, req.auth!.username);
  // Grants for apps (application_connector_grant) go along via ON DELETE CASCADE.
  await pool.query('DELETE FROM app.application_http_connector WHERE id = $1', [id]);
  await audit({
    appId: row.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_http_connector',
    objectId: id,
    before: { name: row.name, config: row.config },
  });
  res.json({ data: { id } });
});

// POST /api/admin/http-connectors/:id/test — verify via the descriptor's declared test request
connectorsRouter.post('/http-connectors/:id/test', async (req, res) => {
  const id = parseId(req.params['id']);
  const appRow = await pool.query<{ app_id: number | null }>(
    'SELECT app_id FROM app.application_http_connector WHERE id = $1',
    [id]
  );
  if (appRow.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  const result = await testHttpConnector(appRow.rows[0]!.app_id, id, {
    username: req.auth!.username,
    isAdmin: req.auth!.isAdmin,
  });
  res.json({ data: result });
});

// POST /api/admin/http-connectors/:id/operation-test — test run of an operation (ADR 0440). The
// operation comes from the editor (also unsaved) and is checked (the effect is tied to the method).
// Sent without further ado is only `GET` with `effect: read`; a reading `POST` only with
// `confirmSend` — and then the send appears in the admin audit. Everything else shows only the request.
connectorsRouter.post(
  '/http-connectors/:id/operation-test',
  validateBody(operationProbeSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const { operation, params, confirmSend } = req.body as {
      operation: ConnectorOperation;
      params?: Record<string, string>;
      confirmSend?: boolean;
    };
    const row = await pool.query<{
      id: number;
      app_id: number | null;
      name: string;
      is_active: boolean;
    }>('SELECT id, app_id, name, is_active FROM app.application_http_connector WHERE id = $1', [
      id,
    ]);
    const c = row.rows[0];
    if (!c) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
    const result = await probeOperation(
      { id: c.id, appId: c.app_id, name: c.name, isActive: c.is_active },
      operation,
      params,
      { username: req.auth!.username },
      { confirmSend: confirmSend === true }
    );
    // A confirmed `POST` really went out — that belongs in the log, even if the route is otherwise
    // exempt as a test run. Without values (they can be payload data).
    if (result.sent && operation.method !== 'GET') {
      await audit({
        appId: c.app_id,
        username: req.auth!.username,
        action: 'probe_send',
        objectType: 'application_http_connector',
        objectId: c.id,
        after: { operation: operation.key, method: operation.method, effect: operation.effect },
      });
    }
    res.json({ data: result });
  }
);

// ── Secrets (DB-backed, encrypted-at-rest — secrets provider seam, G1) ─────────
// Admin-maintainable secrets per app, referenceable as `db:<key>` (e.g. in the connector secretRef).
// The plain-text value is stored encrypted and **never** returned — GET lists only keys.

// GET /api/admin/apps/:appId/secrets | /api/admin/global/secrets — list secret keys (never values)
connectorsRouter.get(SCOPED('secrets'), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  const data = await listSecrets(appId);
  res.json({ data });
});

// POST /api/admin/apps/:appId/secrets | /api/admin/global/secrets — create/rotate (write-only value)
connectorsRouter.post(SCOPED('secrets'), validateBody(createSecretSchema), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  const { key, value } = req.body as CreateSecretInput;
  await setSecret(appId, key, value, req.auth!.username);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'set',
    objectType: 'application_secret',
    after: { key, global: appId === null },
  });
  res.status(201).json({ data: { key } });
});

// DELETE /api/admin/apps/:appId/secrets/:key | /api/admin/global/secrets/:key
connectorsRouter.delete(SCOPED('secrets/:key'), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  const keyParam = req.params['key'];
  const key = Array.isArray(keyParam) ? (keyParam[0] ?? '') : (keyParam ?? '');
  if (!key) throw new AppError(400, 'BAD_REQUEST', 'Missing secret key');
  const removed = await deleteSecret(appId, key);
  if (!removed) throw new AppError(404, 'NOT_FOUND', 'Secret not found');
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_secret',
    after: { key },
  });
  res.json({ data: { key } });
});

// ── App variables (persistent `app` scope) ────────────────────────────────────
// Admin-maintainable constants per app, usable as ${app.KEY}. Save strategy like pages:
// a PUT replaces the complete set transactionally (analogous to full PUT for pages).
