import express, { Router } from 'express';
import {
  validateBody,
  AppError,
  pool,
  setAppVariablesSchema,
  importRecordsSchema,
  previewImportSchema,
  importRecordsFromFile,
  listFileFormats,
  previewFile,
  FileParseError,
  ImportKeyFieldRequiredError,
  RecordRowError,
  RecordValidationError,
  listCollectionSchemas,
  listForeignCollectionSchemas,
  isAllowedMime,
  resourceUrl,
  safeStoredName,
  writeResource,
  resourceSha256,
  deleteResource,
  MAX_RESOURCE_BYTES,
  audit,
  writeVersionSnapshot,
  listVersions,
  getVersion,
  parseId,
} from './shared.js';
import type {
  ImportRecordsInput,
  PreviewImportInput,
  SetAppVariablesInput,
  ImportOutcome,
} from './shared.js';
import { findUsages, USAGE_KINDS, type UsageKind } from '../../services/usage-search.js';
import { loadCollectionSchema, writeRecord } from '../../services/records/record-store.js';
import { buildSampleRecords, SAMPLE_KEY_PREFIX } from '../../services/records/sample-data.js';
import {
  entferneDemoDaten,
  instanzHeute,
  verschiebeDemoDaten,
  verschiebeTage,
  zaehleDemo,
} from '../../services/records/demo-daten.js';
import { deriveColumns } from '../../services/records/column-derive.js';
import { schemaAusKoerper } from '../../services/records/collection-meta.js';
import { inferSchemaForApp } from '../../services/records/schema-infer-sources.js';
import { generateCrudPage, proposeCrudPage } from '../../services/crud-generator-persist.js';
import {
  inferSchemaRequestSchema,
  collectionSchemaIssues,
  diffCollectionSchema,
  protectionWeakened,
  saveCollectionSchemaBodySchema,
  bedeutungsVorschlagAnfrageSchema,
  schemaImpactRequestSchema,
  saveSavedQueryBodySchema,
  dependentQueriesModeSchema,
  savedQueryNameSchema,
  restoreSnapshotSchema,
  duplicateCollectionSchema,
  renameCollectionSchema,
  crudPageRequestSchema,
  type RenameCollectionInput,
} from '@morfira/zod-schemas';
import type {
  InferSchemaRequest,
  BedeutungsVorschlagAnfrage,
  SaveCollectionSchemaBody,
  SchemaImpactRequest,
  SaveSavedQueryBody,
  RestoreSnapshotInput,
  DuplicateCollectionInput,
} from '@morfira/zod-schemas';
import {
  deleteSavedQuery,
  listSavedQueries,
  saveSavedQuery,
} from '../../services/records/saved-queries.js';
import { measureSchemaImpact } from '../../services/records/schema-impact.js';
import { schlageBedeutungVor } from '../../services/records/bedeutung-vorschlag.js';
import { resolveLocale } from '../../middleware/auth.js';
import { deleteSnapshot, listSnapshots } from '../../services/records/snapshots.js';
import {
  applyCollectionSchema,
  dropCollection,
  restoreSnapshot,
  truncateCollection,
  duplicateCollection,
  renameCollection,
  SchemaLossError,
  schemaLossConflict,
  protectedRows,
} from '../../services/records/ddl.js';
import {
  countRecordsByCollection,
  recordSource,
  resolveCollectionTable,
} from '../../services/records/collection-table.js';

/** Rows of the schema editor preview — deliberately small: it is about recognizing, not about browsing. */
const SAMPLE_LIMIT = 5;

/** Upper limit of the data preview. Beyond it, it is no longer a look into the table but an export. */
const MAX_SAMPLE_LIMIT = 50;

/** Upper limit of generated sample records — they should bring a table to life, not fill it. */
const MAX_SAMPLES = 20;

/** `:collection` from the route parameters (Express 5 returns `string | string[]`, rule 21). */
function collectionParam(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  if (!value) throw new AppError(400, 'BAD_REQUEST', 'collection is required');
  return value;
}

export const dataRouter = Router();

// GET /api/admin/apps/:appId/variables — list variables of an app
dataRouter.get('/apps/:appId/variables', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT key, value, description, sort_order
     FROM app.application_variable WHERE app_id = $1 ORDER BY sort_order, key`,
    [appId]
  );
  res.json({ data: result.rows });
});

// GET /api/admin/apps/:appId/token-catalog — dynamic token sources of an app for the
// context inspector + the token autocomplete of the builders (ADR 0054): app variables (with value —
// admin-visible as in AdminVariables), secret references (only the keys, never values) and
// record collections with their schema fields. Read-only, no new storage.
dataRouter.get('/apps/:appId/token-catalog', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const [variables, secrets, collections, schemas] = await Promise.all([
    pool.query<{ key: string; value: string }>(
      'SELECT key, value FROM app.application_variable WHERE app_id = $1 ORDER BY key',
      [appId]
    ),
    pool.query<{ key: string }>(
      'SELECT key FROM app.application_secret WHERE app_id = $1 ORDER BY key',
      [appId]
    ),
    // Since ADR 0211 collections exist only with a schema (O1) — the schema rows are the list.
    Promise.resolve({ rows: [] as Array<{ collection: string }> }),
    listCollectionSchemas(appId),
  ]);
  // Schema fields per collection; collections without a schema appear with an empty field list. Until
  // ADR 0204 this place read `s.schema?.fields` — but the function returns `fields` directly, so
  // the catalog never got a field (the token autocomplete suggested `${row.…}` into the void).
  const fieldsByCollection = new Map<string, string[]>();
  for (const s of schemas) {
    fieldsByCollection.set(
      s.collection,
      s.fields.map((f) => f.name).filter((n): n is string => typeof n === 'string')
    );
  }
  const names = new Set<string>([
    ...collections.rows.map((r) => r.collection),
    ...fieldsByCollection.keys(),
  ]);
  res.json({
    data: {
      variables: variables.rows,
      secretKeys: secrets.rows.map((r) => r.key),
      collections: [...names]
        .sort()
        .map((collection) => ({ collection, fields: fieldsByCollection.get(collection) ?? [] })),
    },
  });
});

// GET /api/admin/apps/:appId/usages?kind=variable|secret|collection|action&key=… — usage
// search / impact analysis (ADR 0056): where is the object referenced? Check before deleting.
dataRouter.get('/apps/:appId/usages', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const kindRaw = String(req.query['kind'] ?? '');
  const key = String(req.query['key'] ?? '').trim();
  if (!USAGE_KINDS.includes(kindRaw as UsageKind)) {
    throw new AppError(400, 'BAD_REQUEST', `kind must be one of ${USAGE_KINDS.join(', ')}`);
  }
  if (!key) throw new AppError(400, 'BAD_REQUEST', 'key must not be empty');
  res.json({ data: await findUsages(appId, kindRaw as UsageKind, key) });
});

// PUT /api/admin/apps/:appId/variables — full replace of an app's variable set
dataRouter.put('/apps/:appId/variables', validateBody(setAppVariablesSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { variables } = req.body as SetAppVariablesInput;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM app.application_variable WHERE app_id = $1', [appId]);
    for (let i = 0; i < variables.length; i++) {
      const v = variables[i]!;
      await client.query(
        `INSERT INTO app.application_variable (app_id, key, value, description, sort_order, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [appId, v.key, v.value, v.description ?? null, i, req.auth!.username]
      );
    }
    // G4: snapshot of the entire variable set in the same transaction (parent = app_id)
    await writeVersionSnapshot(client, 'variables', appId, { variables }, req.auth!.username);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await audit({
    appId,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application_variable',
    after: { count: variables.length, keys: variables.map((v) => v.key) },
  });
  res.json({ data: variables });
});

// GET /api/admin/apps/:appId/variables/versions — snapshot history of the variable set (G4)
dataRouter.get('/apps/:appId/variables/versions', async (req, res) => {
  res.json({ data: await listVersions('variables', parseId(req.params['appId'])) });
});

// GET /api/admin/apps/:appId/variables/versions/:v — complete snapshot
dataRouter.get('/apps/:appId/variables/versions/:v', async (req, res) => {
  const row = await getVersion('variables', parseId(req.params['appId']), parseId(req.params['v']));
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  res.json({ data: row });
});

// POST /api/admin/apps/:appId/variables/versions/:v/restore — restore an earlier variable set
dataRouter.post('/apps/:appId/variables/versions/:v/restore', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const v = parseId(req.params['v']);
  const ver = await getVersion('variables', appId, v);
  if (!ver) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  const restored = (ver.snapshot['variables'] as SetAppVariablesInput['variables']) ?? [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM app.application_variable WHERE app_id = $1', [appId]);
    for (let i = 0; i < restored.length; i++) {
      const item = restored[i]!;
      await client.query(
        `INSERT INTO app.application_variable (app_id, key, value, description, sort_order, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [appId, item.key, item.value, item.description ?? null, i, req.auth!.username]
      );
    }
    const newVersion = await writeVersionSnapshot(
      client,
      'variables',
      appId,
      { variables: restored },
      req.auth!.username,
      `Restore from v${v}`
    );
    await client.query('COMMIT');
    await audit({
      appId,
      username: req.auth!.username,
      action: 'restore',
      objectType: 'application_variable',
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

// Auto-CRUD (A2, ADR 0261): generate a working page from the data model of a table.
// First `GET` — the dialog shows title, free address and pages that already show the table as a list —,
// then `POST` with the chosen design. The route shares persistence with the
// agent tool `generate_crud_page` (`services/crud-generator-persist.ts`, ADR 0085).
dataRouter.get('/apps/:appId/collections/:collection/crud-page', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = collectionParam(req.params['collection']).trim();
  res.json({ data: await proposeCrudPage(appId, collection) });
});

dataRouter.post('/apps/:appId/collections/:collection/crud-page', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = collectionParam(req.params['collection']).trim();
  const parsed = crudPageRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues.map((i) => i.message).join(' ')
    );
  }

  const created = await generateCrudPage(appId, collection, parsed.data);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'create',
    objectType: 'application_page',
    objectId: created.pageId,
    after: { crudFor: collection, slug: created.slug, form: created.form },
  });
  res.status(201).json({ data: { id: created.pageId, slug: created.slug, form: created.form } });
});

// ── App-Record-Store (ADR 0030) + Datei-Import-Seam ──────────────────────────

// GET /api/admin/apps/:appId/records/formats — available file import formats (parser registry)
dataRouter.get('/apps/:appId/records/formats', (_req, res) => {
  res.json({ data: listFileFormats() });
});

/**
 * GET /api/admin/file-formats — the same list, **without app context**.
 *
 * The parser registry is instance-wide; the route above carries the `appId` only because it arose in
 * the import dialog of an app. The workflow builder has no app — its steps run
 * cross-app —, and making it choose an arbitrary app just to get an app-independent list
 * would be a dummy. Both addresses return the same registry extract.
 */
dataRouter.get('/file-formats', (_req, res) => {
  res.json({ data: listFileFormats() });
});

// GET /api/admin/apps/:appId/records/collections — the tables of the app.
//
// A table exists in two stocks: as a typed schema (`application_record_schema`)
// and as records (`application_record`). The list long counted only the second — a table just
// created in the data model editor was thus invisible in the admin until the first record lay
// in it (“collections are empty although I created a table”). The FULL OUTER JOIN
// takes both stocks: with schema and without data, with data and without schema, or both.
dataRouter.get('/apps/:appId/records/collections', async (req, res) => {
  const appId = parseId(req.params['appId']);
  // Since ADR 0211 a table is a schema row **and** a real table; the number comes from the
  // table. A collection without a schema no longer exists (O1).
  const [schemas, counts] = await Promise.all([
    listCollectionSchemas(appId),
    countRecordsByCollection(pool, appId),
  ]);
  res.json({
    data: schemas.map((s) => ({
      collection: s.collection,
      count: counts.get(s.collection) ?? 0,
      hasSchema: true,
      fieldCount: s.fields.length,
    })),
  });
});

/**
 * An import can fail in **two fundamentally different** ways, and confusing them costs the
 * user the solution.
 *
 * *The file could not be read* (`FileParseError`): wrong delimiter, open
 * quotation mark, broken JSON. Looking at the settings helps there.
 *
 * *The file was read, but a record does not fit the data model* (`RecordRowError`):
 * required field without a value, number in the text field, unknown choice value. The column mapping
 * or the schema helps there — turning the settings is pointless.
 *
 * Exactly this was mixed up until here: a list with the header row `Nr,Titel,…` against a
 * schema with `nr`, `titel`, … was read in flawlessly (838 rows) and failed only on
 * writing with “nr: required” — the message was “The file could not be read. Check
 * delimiter”. The advice led nowhere because the diagnosis was wrong.
 */
function importFailed(err: unknown): AppError {
  if (err instanceof FileParseError) {
    return new AppError(400, 'IMPORT_FAILED', err.message, {
      parse: { code: err.code, ...err.detail },
    });
  }
  if (err instanceof RecordRowError) {
    return new AppError(400, 'RECORD_INVALID', err.message, {
      record: { number: err.record, issues: err.issues },
    });
  }
  if (err instanceof RecordValidationError) {
    return new AppError(400, 'RECORD_INVALID', err.message, { record: { issues: err.issues } });
  }
  // Not a file error but a configuration error: the mode requires something that was not chosen.
  // A code of its own, so that the UI can point to the selection instead of the file.
  if (err instanceof ImportKeyFieldRequiredError) {
    return new AppError(400, 'IMPORT_KEY_FIELD_REQUIRED', err.message);
  }
  return new AppError(400, 'IMPORT_FAILED', err instanceof Error ? err.message : String(err));
}

// POST /api/admin/apps/:appId/records/import — structured file into a collection (ADR 0077).
// Default is `upsert`: add and update, leave records not contained alone.
// `replace` empties the collection as before — the number of records removed in the process is in the
// tally and is logged.
dataRouter.post(
  '/apps/:appId/records/import',
  validateBody(importRecordsSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const {
      collection,
      format,
      content,
      keyField,
      options,
      columnMapping,
      mode,
      onInvalid,
      sourceFormats,
    } = req.body as ImportRecordsInput;
    let outcome: ImportOutcome;
    try {
      outcome = await importRecordsFromFile(appId, collection, format, content, {
        ...(keyField ? { keyField } : {}),
        ...(options ? { formatOptions: options } : {}),
        ...(columnMapping ? { columnMapping } : {}),
        mode,
        onInvalid,
        ...(sourceFormats ? { sourceFormats } : {}),
        changedBy: req.auth!.username,
        // A “Replace” from the administration stores the old stock beforehand (ADR 0232).
        snapshotBy: req.auth!.username,
      });
    } catch (err) {
      throw importFailed(err);
    }
    const count = outcome.created + outcome.updated;
    await audit({
      appId,
      username: req.auth!.username,
      action: 'update',
      objectType: 'application_record',
      // The tally belongs in the log, not just the total: a `replace` that removed 4,812 records
      // is otherwise indistinguishable in retrospect from an import that added 142
      // rows. One structural operation, one entry — not 142 functional ones.
      after: {
        collection,
        format,
        count,
        mode: outcome.mode,
        created: outcome.created,
        updated: outcome.updated,
        ...(outcome.skipped > 0 ? { skipped: outcome.skipped } : {}),
        ...(outcome.removed > 0 ? { removed: outcome.removed } : {}),
        ...(outcome.snapshotId !== undefined ? { snapshotId: outcome.snapshotId } : {}),
        ...(sourceFormats ? { sourceFormats } : {}),
        ...(options ? { options } : {}),
        ...(columnMapping ? { columnMapping } : {}),
      },
    });
    res.json({ data: { collection, count, ...outcome } });
  }
);

// POST /api/admin/apps/:appId/records/import/preview — the same file, the same settings,
// **without** writing: columns of the file, row count, the first rows — and, as soon as a
// target table is named, the comparison with its data model (mapping suggestion, unmapped
// columns, required fields without a source). Read-only.
dataRouter.post(
  '/apps/:appId/records/import/preview',
  validateBody(previewImportSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const { format, content, options, collection, columnMapping, mode, keyField, sourceFormats } =
      req.body as PreviewImportInput;
    try {
      res.json({
        data: await previewFile(format, content, {
          appId,
          ...(options ? { formatOptions: options } : {}),
          ...(collection ? { collection } : {}),
          ...(columnMapping ? { columnMapping } : {}),
          ...(keyField ? { keyField } : {}),
          ...(sourceFormats ? { sourceFormats } : {}),
          mode,
        }),
      });
    } catch (err) {
      throw importFailed(err);
    }
  }
);

// GET /api/admin/apps/:appId/records/schemas — all collection schemas of the app, each schema together with
// the table columns **derived** from it (ADR 0080). The derivation deliberately lies here and
// not in the editor: it is the same rule the CRUD generator applies, and two
// implementations of the same mapping would be guaranteed drift.
dataRouter.get('/apps/:appId/records/schemas', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const schemas = await listCollectionSchemas(appId);
  // `?foreign=1`: plus the tables of other apps that a grant opens (ADR 0236) — qualified,
  // with owner and access type. For the selection in the editor; the administration pages ask without it.
  const foreign = req.query['foreign'] === '1' ? await listForeignCollectionSchemas(appId) : [];
  res.json({
    data: [...schemas, ...foreign].map((schema) => ({
      ...schema,
      columns: deriveColumns(schema.fields, { keyField: schema.keyField }),
    })),
  });
});

// GET /api/admin/apps/:appId/records/:collection/sample?limit=n — real records for the preview.
// Deliberately a dedicated, narrow endpoint instead of raw SQL from the browser: the preview needs exactly
// this and nothing more.
//
// Two callers with different needs: the schema editor checks whether the model fits the data
// — five rows suffice for that. The data page shows what is in the table; five rows would be
// no answer there. Hence `limit`, capped (`MAX_SAMPLE_LIMIT`) — a preview stays a
// preview; whoever wants to browse the whole stock builds a page on it.
dataRouter.get('/apps/:appId/records/:collection/sample', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collectionRaw = req.params['collection'];
  const collection = Array.isArray(collectionRaw)
    ? (collectionRaw[0] ?? '')
    : (collectionRaw ?? '');
  if (!collection) throw new AppError(400, 'BAD_REQUEST', 'collection is required');
  const requested = Number(req.query['limit'] ?? SAMPLE_LIMIT);
  const limit = Math.min(
    Math.max(Number.isFinite(requested) ? Math.trunc(requested) : SAMPLE_LIMIT, 1),
    MAX_SAMPLE_LIMIT
  );
  const table = await resolveCollectionTable(pool, appId, collection);
  if (!table) {
    res.json({ data: [] });
    return;
  }
  const rows = await pool.query<{ data: Record<string, unknown> | null }>(
    `SELECT data FROM ${recordSource(table)} r ORDER BY updated_at DESC LIMIT $1`,
    [limit]
  );
  res.json({ data: rows.rows.map((r) => r.data ?? {}) });
});

// POST /api/admin/apps/:appId/records/infer-schema — schema SUGGESTION from a file, a
// foreign table or the existing stock of a collection (data model assistant, phase 1).
// Read-only: the result goes to the caller, it is adopted only via the PUT below.
dataRouter.post(
  '/apps/:appId/records/infer-schema',
  validateBody(inferSchemaRequestSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    res.json({ data: await inferSchemaForApp(appId, req.body as InferSchemaRequest) });
  }
);

// POST /api/admin/apps/:appId/records/:collection/samples — generate sample records from the schema
// (data model assistant, phase 5). For viewing, not for keeping: all keys carry
// `sample-`, the DELETE below clears them away in one go. Writes via `writeRecord` — thus
// through the same validation as any other input, no special path into the store.
dataRouter.post('/apps/:appId/records/:collection/samples', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = collectionParam(req.params['collection']);
  const requested = Number((req.body as { count?: unknown })?.count ?? 5);
  const count = Math.min(Math.max(Number.isFinite(requested) ? requested : 5, 1), MAX_SAMPLES);

  const schema = await loadCollectionSchema(pool, appId, collection);
  if (!schema || schema.fields.length === 0) {
    throw new AppError(400, 'BAD_REQUEST', `Collection '${collection}' has no schema to build on`);
  }

  // Reference fields need real target keys — invented ones would point into the void.
  const referenceKeys: Record<string, string[]> = {};
  const targets = [
    ...new Set(
      schema.fields
        .filter((f) => f.type === 'reference' && f.reference?.collection)
        .map((f) => f.reference!.collection)
    ),
  ];
  for (const target of targets) {
    const targetTable = await resolveCollectionTable(pool, appId, target);
    const rows = targetTable
      ? await pool.query<{ record_key: string }>(
          `SELECT record_key FROM ${targetTable.ident} ORDER BY _geaendert DESC LIMIT 20`
        )
      : { rows: [] as Array<{ record_key: string }> };
    referenceKeys[target] = rows.rows.map((r) => r.record_key);
  }

  const samples = buildSampleRecords(schema.fields, count, { today: new Date(), referenceKeys });
  for (const sample of samples) {
    await writeRecord(appId, collection, sample.recordKey, sample.data, req.auth!.username);
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'create',
    objectType: 'application_record',
    after: { collection, samples: samples.length },
  });
  res.json({ data: { collection, created: samples.length } });
});

// DELETE /api/admin/apps/:appId/records/:collection/samples — remove the generated sample data
// again. Hits only keys with the `sample-` prefix; real records stay.
dataRouter.delete('/apps/:appId/records/:collection/samples', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = collectionParam(req.params['collection']);
  const table = await resolveCollectionTable(pool, appId, collection);
  const result = table
    ? await pool.query(
        `DELETE FROM ${table.ident} t USING (SELECT set_config('morfira.user', $2, true)) AS _autor
          WHERE t.record_key LIKE $1`,
        [`${SAMPLE_KEY_PREFIX}%`, req.auth!.username]
      )
    : { rowCount: 0 };
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_record',
    after: { collection, removedSamples: result.rowCount ?? 0 },
  });
  res.json({ data: { collection, removed: result.rowCount ?? 0 } });
});

// POST /api/admin/apps/:appId/records/schemas/:collection/impact — impact PREVIEW of a
// schema change (phase 3): what does the new state do to the existing records? Read-only
// — the answer is the basis for the decision on the PUT below.
dataRouter.post(
  '/apps/:appId/records/schemas/:collection/impact',
  validateBody(schemaImpactRequestSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const collection = collectionParam(req.params['collection']);
    const body = req.body as SchemaImpactRequest;
    const before = await loadCollectionSchema(pool, appId, collection);
    const after = schemaAusKoerper(body);
    const changes = diffCollectionSchema(before, after, body.renames ?? []);
    const impact = await measureSchemaImpact(appId, collection, changes);
    // Loosening is blocked as long as rows are protected — the preview counts them like duplicates.
    const weakened = before ? protectionWeakened(before, after, body.renames ?? []) : null;
    if (weakened && (weakened.lock || weakened.retention || weakened.appendOnly)) {
      const table = await resolveCollectionTable(pool, appId, collection);
      const guarded = table
        ? await protectedRows(pool, table.dbSchema, collection, before ?? {}, 'aendern')
        : 0;
      impact.impacts = impact.impacts.map((i) =>
        i.change.kind === 'protection_changed' ? { ...i, affected: guarded } : i
      );
    }
    // Whoever renames the field usually also wants to know who uses it — the usage search
    // (ADR 0056) answers that for elements, actions and reports. Advisory, as there.
    const usages = await findUsages(appId, 'collection', collection);
    res.json({ data: { ...impact, changes, usages } });
  }
);

// POST /api/admin/apps/:appId/records/schemas/:collection/meaning-suggestions — the AI suggests the
// meaning of table and fields (ADR 0246). The body is the draft as it stands in the editor
// (also unsaved). **Writes nothing:** the answer goes to the editor, and only saving
// there turns the suggestion into a statement (E3). The model sees no records (E8).
dataRouter.post(
  '/apps/:appId/records/schemas/:collection/meaning-suggestions',
  validateBody(bedeutungsVorschlagAnfrageSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const collection = collectionParam(req.params['collection']);
    const body = req.body as BedeutungsVorschlagAnfrage;
    res.json({ data: await schlageBedeutungVor(appId, collection, body, resolveLocale(req)) });
  }
);

// PUT /api/admin/apps/:appId/records/schemas/:collection — create/replace a collection schema.
// Optional (phase 3): `renames` + `backfill` move the records along — in the SAME transaction
// as the schema save, because a half-moved stock would be worse than none.
dataRouter.put(
  '/apps/:appId/records/schemas/:collection',
  validateBody(saveCollectionSchemaBodySchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const collection = collectionParam(req.params['collection']);
    const body = req.body as SaveCollectionSchemaBody;
    // The editor sends the whole state — meaning (ADR 0245), combinations (0302), protection
    // (0320, below `protection: 'replace'`), business rules (0405/0406/0412), parent lock (0501).
    const schema = schemaAusKoerper(body);
    // The same semantic checks as in the agent tool `define_collection` — one source
    // (`collectionSchemaIssues`), so that the human is not checked more weakly than the agent.
    //
    // The findings travel **structured** in `details`, not only as strung-together running text:
    // their `code` is the translatable form (the message beside it is the English API version), and
    // only with it can the UI show a sentence per field in the user's language — including
    // a recommended action. A glued-together sentence forces it to pass English through.
    const blocking = collectionSchemaIssues(schema).filter((i) => i.severity === 'error');
    if (blocking.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', blocking.map((i) => i.message).join(' '), {
        issues: blocking,
      });
    }

    // Saving a schema = changing structure (ADR 0212): one transaction as the owner role.
    // Renaming is RENAME COLUMN (the values move along); loss only with `confirmLoss`. The
    // log with before/after is written by the DDL service itself — the same for every entry point.
    try {
      await applyCollectionSchema(appId, collection, schema, {
        renames: body.renames ?? [],
        confirmLoss: body.confirmLoss === true,
        ...(body.dependentQueries ? { dependentQueries: body.dependentQueries } : {}),
        // The reading chosen in the impact dialog per type change (ADR 0267).
        ...(body.conversions ? { conversions: body.conversions } : {}),
        // The editor shows and maintains the meaning: what it omits is cleared (ADR 0245).
        meanings: 'replace',
        // Likewise the protection (ADR 0320) — the DDL service rejects loosening as long as something is protected.
        protection: 'replace',
        actor: { username: req.auth!.username, via: 'admin' },
      });
    } catch (err) {
      if (err instanceof SchemaLossError) throw schemaLossConflict(err);
      if (err instanceof RecordValidationError) {
        throw new AppError(400, 'VALIDATION_ERROR', err.errors.join(' '), { issues: err.issues });
      }
      throw err;
    }
    res.json({ data: { collection, ...schema } });
  }
);

// DELETE /api/admin/apps/:appId/records/schemas/:collection — has not existed since ADR 0211 as a
// step of its own: schema and table belong together (O1) — a table without a schema would be drift.
// Whoever wants to get rid of the table uses “Delete table” (the route below).
dataRouter.delete('/apps/:appId/records/schemas/:collection', async (req, _res) => {
  collectionParam(req.params['collection']);
  throw new AppError(
    409,
    'CONFLICT',
    'Schema and table belong together — delete the table (records/collections/:collection) instead'
  );
});

// DELETE /api/admin/apps/:appId/records/collections/:collection — remove the whole table:
// records **and** schema in one transaction. Until here there was only “delete schema” (the
// records stayed behind as an untyped stock) and “delete sample data” — a
// table created by mistake could not be gotten rid of at all.
//
// The change history (`application_record_history`) deliberately stays: it hangs on the app,
// not on the record, and is evidence that the data existed. It is cleaned up via
// retention rules (ADR 0045), not as a side effect of a click.
//
// References from other tables do not block — the record store enforces referential
// integrity nowhere, and a guard here of all places would be self-contradictory
// (`reference-integrity.ts`). The UI shows beforehand what disappears.
dataRouter.delete('/apps/:appId/records/collections/:collection', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = collectionParam(req.params['collection']);

  // Table, search entries and schema row in one transaction as the owner role (ADR 0212).
  // If saved queries hang on it, a 409 names them — `?dependentQueries=drop` takes them along.
  // The log (including the schema that went) is written by the DDL service itself.
  const dropped = await dropCollection(appId, collection, {
    ...dependentQueriesParam(req.query),
    actor: { username: req.auth!.username, via: 'admin' },
  });
  if (!dropped) throw new AppError(404, 'NOT_FOUND', `Collection '${collection}' does not exist`);
  res.json({
    data: {
      collection,
      deletedRecords: dropped.deletedRecords,
      schemaRemoved: true,
      ...(dropped.snapshotId !== undefined ? { snapshotId: dropped.snapshotId } : {}),
    },
  });
});

// POST /api/admin/apps/:appId/records/shift-dates — shift all date and time fields of all tables of the app
// by the same number of days (demo finding L12, ADR 0390). Body: `{ days }` or
// `{ builtOn: 'YYYY-MM-DD' }` (build day → today). Locked rows stay, one transaction.
dataRouter.post('/apps/:appId/records/shift-dates', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const body = (req.body ?? {}) as { days?: unknown; builtOn?: unknown };
  let tage: number;
  try {
    tage = verschiebeTage(body, await instanzHeute());
  } catch (err) {
    if (err instanceof RangeError) throw new AppError(400, 'BAD_REQUEST', err.message);
    throw err;
  }
  const client = await pool.connect();
  let ergebnis;
  try {
    ergebnis = await verschiebeDemoDaten(client, appId, tage, req.auth!.username);
  } finally {
    client.release();
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'shift_dates',
    objectType: 'record',
    after: { ...ergebnis },
  });
  res.json({ data: ergebnis });
});

// GET/DELETE /api/admin/apps/:appId/records/demo — demo records (ADR 0394): count per table or delete all,
// including locked sample invoices. Real rows stay; if a real row refers to
// a demo row, the deletion fails entirely (409).
dataRouter.get('/apps/:appId/records/demo', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: { tabellen: await zaehleDemo(pool, appId) } });
});

dataRouter.delete('/apps/:appId/records/demo', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const client = await pool.connect();
  let ergebnis;
  try {
    ergebnis = await entferneDemoDaten(client, appId, req.auth!.username);
  } finally {
    client.release();
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'remove_demo_data',
    objectType: 'record',
    after: { ...ergebnis },
  });
  res.json({ data: ergebnis });
});

// ── Tabellenpflege (ADR 0234) ─────────────────────────────────────────────────

// POST /api/admin/apps/:appId/records/collections/:collection/truncate — remove all records,
// structure stays; a snapshot first (ADR 0232).
dataRouter.post('/apps/:appId/records/collections/:collection/truncate', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = collectionParam(req.params['collection']);
  const result = await truncateCollection(appId, collection, {
    username: req.auth!.username,
    via: 'admin',
  });
  res.json({ data: { collection, ...result } });
});

// POST /api/admin/apps/:appId/records/collections/:collection/duplicate — structure (and data) under a
// new name, in this or another app.
dataRouter.post(
  '/apps/:appId/records/collections/:collection/duplicate',
  validateBody(duplicateCollectionSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const collection = collectionParam(req.params['collection']);
    const body = req.body as DuplicateCollectionInput;
    try {
      const result = await duplicateCollection(appId, collection, body.target, {
        ...(body.targetAppId ? { targetAppId: body.targetAppId } : {}),
        withData: body.withData,
        actor: { username: req.auth!.username, via: 'admin' },
      });
      res.json({ data: result });
    } catch (err) {
      if (err instanceof RecordValidationError) {
        throw new AppError(400, 'VALIDATION_ERROR', err.errors.join(' '), { issues: err.issues });
      }
      throw err;
    }
  }
);

// POST /api/admin/apps/:appId/records/collections/:collection/rename — rename together with everything that
// carries the name (ADR 0235); with `dryRun` only the plan. SQL that cannot be provably rewritten ⇒ 409.
dataRouter.post(
  '/apps/:appId/records/collections/:collection/rename',
  validateBody(renameCollectionSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const collection = collectionParam(req.params['collection']);
    const body = req.body as RenameCollectionInput;
    try {
      const plan = await renameCollection(appId, collection, body.to, {
        dryRun: body.dryRun,
        actor: { username: req.auth!.username, via: 'admin' },
      });
      res.json({ data: plan });
    } catch (err) {
      if (err instanceof RecordValidationError) {
        throw new AppError(400, 'VALIDATION_ERROR', err.errors.join(' '), { issues: err.issues });
      }
      throw err;
    }
  }
);

// ── Safety net: snapshots before loss (ADR 0232) ───────────────────────────────

// GET /api/admin/apps/:appId/snapshots — the app's recycle bin, newest first; expired ones
// disappear in the process.
dataRouter.get('/apps/:appId/snapshots', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: await listSnapshots(appId) });
});

// POST /api/admin/apps/:appId/snapshots/:id/restore — bring back as a table, under a free
// name (`target`); an existing table is never overwritten (409).
dataRouter.post(
  '/apps/:appId/snapshots/:id/restore',
  validateBody(restoreSnapshotSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const id = parseId(req.params['id']);
    const { target } = req.body as RestoreSnapshotInput;
    try {
      const restored = await restoreSnapshot(appId, id, target, {
        username: req.auth!.username,
        via: 'admin',
      });
      res.json({ data: restored });
    } catch (err) {
      if (err instanceof RecordValidationError) {
        throw new AppError(400, 'VALIDATION_ERROR', err.errors.join(' '), { issues: err.issues });
      }
      throw err;
    }
  }
);

// DELETE /api/admin/apps/:appId/snapshots/:id — remove permanently before expiry.
dataRouter.delete('/apps/:appId/snapshots/:id', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const id = parseId(req.params['id']);
  if (!(await deleteSnapshot(appId, id))) {
    throw new AppError(404, 'NOT_FOUND', `Snapshot ${id} not found`);
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_record_snapshot',
    objectId: id,
  });
  res.json({ data: { id, removed: true } });
});

// ── Saved queries (ADR 0219) ──────────────────────────────────────────────────
// A query is a view in the app's schema; the row in `application_saved_query` is the
// truth. Renaming deliberately does not exist — whoever uses it uses its name.

function dependentQueriesParam(query: Record<string, unknown>): {
  dependentQueries?: 'drop' | 'recreate';
} {
  const raw = query['dependentQueries'];
  if (raw === undefined) return {};
  const parsed = dependentQueriesModeSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(400, 'VALIDATION_ERROR', "dependentQueries must be 'recreate' or 'drop'");
  return { dependentQueries: parsed.data };
}

function queryNameParam(raw: string | string[] | undefined): string {
  const parsed = savedQueryNameSchema.safeParse(Array.isArray(raw) ? raw[0] : raw);
  if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid query name');
  return parsed.data;
}

// GET /api/admin/apps/:appId/saved-queries — all queries of the app, with `aktiv` (view present).
dataRouter.get('/apps/:appId/saved-queries', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: await listSavedQueries(appId) });
});

// PUT /api/admin/apps/:appId/saved-queries/:name — create or change (test run as the read role).
dataRouter.put(
  '/apps/:appId/saved-queries/:name',
  validateBody(saveSavedQueryBodySchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const name = queryNameParam(req.params['name']);
    const body = req.body as SaveSavedQueryBody;
    const { created } = await saveSavedQuery(
      appId,
      name,
      {
        sql: body.sql,
        ...(body.beschreibung !== undefined ? { beschreibung: body.beschreibung } : {}),
      },
      req.auth!.username,
      body.dependentQueries ? { dependentQueries: body.dependentQueries } : {}
    );
    await audit({
      appId,
      username: req.auth!.username,
      action: created ? 'create' : 'update',
      objectType: 'application_saved_query',
      // The name is the identifier of a query — the “Verlauf” (history) tab filters by it.
      objectId: name,
      after: { name, sql: body.sql },
    });
    res.status(created ? 201 : 200).json({ data: { name, created } });
  }
);

// DELETE /api/admin/apps/:appId/saved-queries/:name — with dependents only via `?dependentQueries=drop`.
dataRouter.delete('/apps/:appId/saved-queries/:name', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = queryNameParam(req.params['name']);
  const opts = dependentQueriesParam(req.query);
  const removed = await deleteSavedQuery(
    appId,
    name,
    opts.dependentQueries === 'drop' ? { dependentQueries: 'drop' } : {}
  );
  if (!removed) throw new AppError(404, 'NOT_FOUND', `Query '${name}' does not exist`);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_saved_query',
    objectId: name,
    before: { name },
  });
  res.json({ data: { name, removed } });
});

// ── Resources (R5): server-side image/file storage, app-scoped ────────────────

// GET /api/admin/apps/:appId/resources — list an app's stored resources (metadata only)
dataRouter.get('/apps/:appId/resources', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT id, filename, stored_name, mime_type, size_bytes, created_at
     FROM app.application_resource WHERE app_id = $1 ORDER BY created_at DESC`,
    [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/resources?filename=logo.png — upload raw bytes.
// The body is the raw file (Content-Type = its MIME); express.raw runs only on this route, so it
// bypasses the global 1mb express.json limit without changing it. Validates MIME + size.
dataRouter.post(
  '/apps/:appId/resources',
  express.raw({ type: () => true, limit: MAX_RESOURCE_BYTES }),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const mime = (req.headers['content-type'] ?? '').split(';')[0]!.trim();
    const filenameRaw = req.query['filename'];
    const filename = (Array.isArray(filenameRaw) ? filenameRaw[0] : filenameRaw) ?? 'upload';

    if (!isAllowedMime(mime)) {
      throw new AppError(400, 'BAD_MIME', `Unsupported type '${mime}' (images only)`);
    }
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new AppError(400, 'EMPTY_UPLOAD', 'Empty upload body');
    }
    if (bytes.length > MAX_RESOURCE_BYTES) {
      throw new AppError(413, 'TOO_LARGE', 'Resource exceeds the size limit');
    }

    const storedName = safeStoredName(mime);
    await writeResource(appId, storedName, bytes);
    const result = await pool.query<{ id: number }>(
      `INSERT INTO app.application_resource (app_id, filename, stored_name, mime_type, size_bytes, created_by, sha256)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        appId,
        String(filename),
        storedName,
        mime,
        bytes.length,
        req.auth!.username,
        resourceSha256(bytes),
      ]
    );
    const id = result.rows[0]!.id;
    await audit({
      appId,
      username: req.auth!.username,
      action: 'create',
      objectType: 'application_resource',
      objectId: id,
      after: { filename, mime },
    });
    res.status(201).json({ data: { id, url: resourceUrl(appId, storedName) } });
  }
);

// DELETE /api/admin/apps/:appId/resources/:id — remove the row and the file
dataRouter.delete('/apps/:appId/resources/:id', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const id = parseId(req.params['id']);
  const found = await pool.query<{ stored_name: string }>(
    'SELECT stored_name FROM app.application_resource WHERE id = $1 AND app_id = $2',
    [id, appId]
  );
  const row = found.rows[0];
  if (!row) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
  await pool.query('DELETE FROM app.application_resource WHERE id = $1 AND app_id = $2', [
    id,
    appId,
  ]);
  await deleteResource(appId, row.stored_name);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_resource',
    objectId: id,
  });
  res.status(204).end();
});

// ── Workflows (Phase 11) ──────────────────────────────────────────────────────
// Global (cross-app) orchestration over the Action-Engine. Admin-only.
