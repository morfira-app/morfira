import {
  diffCollectionSchema,
  type CollectionSchemaInput,
  type SchemaChange,
} from '@morfira/zod-schemas';
import type { DependentQueriesMode } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import {
  applyCollectionSchema,
  applyCollectionSchemas,
  dropCollection,
  renameCollection,
  type DdlActor,
} from './ddl.js';
import {
  DdlRejected,
  schemaToDdl,
  translateDdl,
  type DdlNote,
  type DdlOp,
} from './ddl-translate.js';
import { listCollectionSchemas, loadCollectionSchema } from './record-store.js';
import { deleteSavedQuery, saveSavedQuery } from './saved-queries.js';
import { measureSchemaImpact, type SchemaImpact } from './schema-impact.js';

/**
 * A DDL script as a plan and as an execution (ADR 0237). The translator (`ddl-translate.ts`) turns
 * the text into schema changes; this service shows them with the same impact preview as the
 * form and executes them via the DDL service — snapshot before loss, log, queries.
 */

export interface DdlPlanEntry {
  op: DdlOp;
  /** For schema changes: the differences from the stored state … */
  changes?: SchemaChange[];
  /** … and what they cost the existing records (like the form's preview). */
  impact?: SchemaImpact;
}

export interface DdlPlan {
  entries: DdlPlanEntry[];
  notes: DdlNote[];
}

async function translate(appId: number, sql: string): Promise<{ ops: DdlOp[]; notes: DdlNote[] }> {
  const app = await pool.query<{ db_schema: string | null }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const dbSchema = app.rows[0]?.db_schema;
  if (!dbSchema) throw new AppError(404, 'NOT_FOUND', 'App not found');
  const schemas = new Map(
    (await listCollectionSchemas(appId)).map((s) => [
      s.collection,
      {
        fields: s.fields,
        ...(s.keyField ? { keyField: s.keyField } : {}),
        // Unique combinations (ADR 0302): if they were missing here, every ALTER TABLE would remove them.
        ...(s.uniqueGroups && s.uniqueGroups.length > 0 ? { uniqueGroups: s.uniqueGroups } : {}),
      } as CollectionSchemaInput,
    ])
  );
  const views = new Set(
    (
      await pool.query<{ name: string }>(
        'SELECT name FROM app.application_saved_query WHERE app_id = $1',
        [appId]
      )
    ).rows.map((r) => r.name)
  );
  try {
    return translateDdl(sql, {
      dbSchema,
      schemaOf: (c) => schemas.get(c) ?? null,
      isView: (n) => views.has(n),
    });
  } catch (err) {
    if (err instanceof DdlRejected) {
      throw new AppError(
        400,
        'DDL_REJECTED',
        err.statement > 0 ? `Statement ${err.statement}: ${err.message}` : err.message,
        { statement: err.statement, text: err.text, reason: err.message }
      );
    }
    throw err;
  }
}

/** The plan: operations, differences, impact — nothing changed. */
export async function planDdl(appId: number, sql: string): Promise<DdlPlan> {
  const { ops, notes } = await translate(appId, sql);
  const entries: DdlPlanEntry[] = [];
  for (const op of ops) {
    if (op.kind !== 'schema' || op.created) {
      entries.push({ op });
      continue;
    }
    const before = await loadCollectionSchema(pool, appId, op.collection);
    const changes = diffCollectionSchema(before, op.schema, op.renames);
    const impact = await measureSchemaImpact(appId, op.collection, changes);
    entries.push({ op, changes, impact });
  }
  return { entries, notes };
}

/**
 * Executes the script. Losses need `confirmLoss` (409 with the calculation, as with the form),
 * dependent queries `dependentQueries` (409 with the list). Several tables in one script run
 * in **one** transaction (`applyCollectionSchemas`).
 */
export async function runDdl(
  appId: number,
  sql: string,
  opts: { confirmLoss?: boolean; dependentQueries?: DependentQueriesMode; actor: DdlActor }
): Promise<DdlPlan> {
  const plan = await planDdl(appId, sql);
  const ops = plan.entries.map((e) => e.op);
  const schemaOps = ops.filter((o): o is Extract<DdlOp, { kind: 'schema' }> => o.kind === 'schema');
  const dq = opts.dependentQueries ? { dependentQueries: opts.dependentQueries } : {};

  if (schemaOps.length === 1) {
    const op = schemaOps[0]!;
    await applyCollectionSchema(appId, op.collection, op.schema, {
      renames: op.renames,
      confirmLoss: opts.confirmLoss === true,
      ...dq,
      actor: opts.actor,
    });
  } else if (schemaOps.length > 1) {
    await applyCollectionSchemas(
      appId,
      schemaOps.map((o) => ({ collection: o.collection, schema: o.schema })),
      { confirmLoss: opts.confirmLoss === true, actor: opts.actor }
    );
  }
  for (const op of ops) {
    switch (op.kind) {
      case 'drop_table': {
        const done = await dropCollection(appId, op.collection, { ...dq, actor: opts.actor });
        if (!done && !op.ifExists) {
          throw new AppError(404, 'NOT_FOUND', `Table '${op.collection}' does not exist`);
        }
        break;
      }
      case 'rename_table':
        await renameCollection(appId, op.collection, op.to, { actor: opts.actor });
        break;
      case 'create_view': {
        const exists = await pool.query(
          'SELECT 1 FROM app.application_saved_query WHERE app_id = $1 AND name = $2',
          [appId, op.name]
        );
        if ((exists.rowCount ?? 0) > 0 && !op.replace) {
          throw new AppError(
            409,
            'CONFLICT',
            `Saved query '${op.name}' exists — use CREATE OR REPLACE VIEW`
          );
        }
        await saveSavedQuery(appId, op.name, { sql: op.sql }, opts.actor.username, dq);
        break;
      }
      case 'drop_view': {
        const removed = await deleteSavedQuery(appId, op.name, dq);
        if (!removed && !op.ifExists) {
          throw new AppError(404, 'NOT_FOUND', `Saved query '${op.name}' does not exist`);
        }
        break;
      }
      default:
        break;
    }
  }
  // The text itself into the log — the services log the individual changes.
  await audit({
    appId,
    username: opts.actor.username,
    runId: opts.actor.runId ?? null,
    action: 'ddl',
    objectType: 'ddl_script',
    objectId: ops.map((o) => ('collection' in o ? o.collection : o.name)).join(', ') || '-',
    after: { sql, ops: ops.map((o) => o.kind), notes: plan.notes },
  });
  return plan;
}

/** Reverse direction for the “SQL” tab: the definition of a table as DDL. */
export async function tableDdl(appId: number, collection: string): Promise<string> {
  const schema = await loadCollectionSchema(pool, appId, collection);
  if (!schema || collection.includes('.')) {
    throw new AppError(404, 'NOT_FOUND', `Table '${collection}' does not exist`);
  }
  return schemaToDdl(collection, {
    fields: schema.fields,
    ...(schema.keyField ? { keyField: schema.keyField } : {}),
    ...(schema.uniqueGroups && schema.uniqueGroups.length > 0
      ? { uniqueGroups: schema.uniqueGroups }
      : {}),
  });
}
