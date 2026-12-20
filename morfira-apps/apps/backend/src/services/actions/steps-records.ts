import { resolveTokens } from '@morfira/token-resolver';
import {
  assertUnique,
  deleteRecordWithHistory,
  loadCollectionSchema,
  queryRecords,
  upsertRecordWithHistory,
  type QueryRecordsOptions,
} from '../records/record-store.js';
import { validateAndCoerce } from '../records/record-schema.js';
import { resolveJsonTextTokens } from '../json-tokens.js';
import { registerStep } from './registry.js';
import type { DeleteRecordStep, QueryRecordsStep, UpsertRecordStep } from './step-types.js';
import type { StepContext } from './types.js';

/**
 * Record store step handlers (app record store, migration 034) — the writing path into app-owned
 * data, analogous to the step registry (coding rule 15a; no engine special case). Both steps run on
 * the run transaction client (`ctx.client`): writing commits only if the action commits.
 * Dry run (R4) only describes the effect, does not write.
 */

/** Resolve action vars into the token tree before a step so `${vars.*}` is current. */
function syncVars(ctx: StepContext): void {
  ctx.context.vars = ctx.vars;
}

registerStep<UpsertRecordStep>('upsert_record', async (step, ctx) => {
  syncVars(ctx);
  const collection = resolveTokens(step.collection, ctx.context, ctx.isAdmin);
  const recordKey = step.recordKey
    ? resolveTokens(step.recordKey, ctx.context, ctx.isAdmin)
    : undefined;

  // Source: `dataJson` (token-resolved JSON string, generic writer) OR the `data` object.
  let data: Record<string, unknown>;
  if (step.dataJson !== undefined) {
    // Substitute JSON-safe, then parse (ADR 0173): a value can no longer leave its string
    // and so cannot set fields that the mask does not provide.
    const parsed = JSON.parse(
      resolveJsonTextTokens(step.dataJson, ctx.context, ctx.isAdmin)
    ) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('upsert_record: dataJson must be a JSON object');
    }
    // No second resolution pass: the values ARE already substituted. A value that itself
    // contains `${…}` is foreign text — resolving it once more would read foreign context values
    // (app variables, run variables) into the record.
    data = parsed as Record<string, unknown>;
  } else {
    // Only string values are token templates; number/boolean/null travel unchanged into the JSONB.
    data = {};
    for (const [key, value] of Object.entries(step.data ?? {})) {
      // A missing leaf of an existing variable writes empty, not `${…}` into the record.
      data[key] =
        typeof value === 'string'
          ? resolveTokens(value, ctx.context, ctx.isAdmin, { fehlendesBlattLeer: true })
          : value;
    }
  }

  // If a schema is stored for the collection, validate/coerce + check unique (otherwise free).
  const appId = ctx.context.app.APP_ID;
  const schema = await loadCollectionSchema(ctx.client, appId, collection);
  const toWrite = schema ? validateAndCoerce(schema, data, { isInsert: !recordKey }) : data;

  if (ctx.dryRun && !ctx.vorschau)
    return { output: { would: 'upsert_record', collection, recordKey, data: toWrite } };

  if (schema) await assertUnique(ctx.client, appId, collection, schema, toWrite, recordKey);
  const result = await upsertRecordWithHistory(
    ctx.client,
    appId,
    collection,
    recordKey,
    toWrite,
    ctx.context.user?.USERNAME ?? null
  );
  return { output: result, value: result.recordKey };
});

registerStep<DeleteRecordStep>('delete_record', async (step, ctx) => {
  syncVars(ctx);
  const collection = resolveTokens(step.collection, ctx.context, ctx.isAdmin);
  const recordKey = resolveTokens(step.recordKey, ctx.context, ctx.isAdmin);

  if (ctx.dryRun && !ctx.vorschau)
    return { output: { would: 'delete_record', collection, recordKey } };

  const count = await deleteRecordWithHistory(
    ctx.client,
    ctx.context.app.APP_ID,
    collection,
    recordKey,
    ctx.context.user?.USERNAME ?? null
  );
  return { output: count };
});

// query_records: reads the app record store (read-only) into the run. The reading counterpart to
// upsert_record — actions/workflows and the skill-fed runtime agent read records without a detour
// via a page data source. App-scoped via ctx.app.APP_ID; the rows land under ${vars.resultKey}.
registerStep<QueryRecordsStep>('query_records', async (step, ctx) => {
  syncVars(ctx);
  const collection = resolveTokens(step.collection, ctx.context, ctx.isAdmin);
  const opts: QueryRecordsOptions = { limit: step.limit ?? 50 };
  if (step.whereField && step.whereValue) {
    opts.filters = {
      [resolveTokens(step.whereField, ctx.context, ctx.isAdmin)]: resolveTokens(
        step.whereValue,
        ctx.context,
        ctx.isAdmin
      ),
    };
  }
  if (ctx.dryRun) return { output: { would: 'query_records', collection, limit: opts.limit } };
  const rows = await queryRecords(ctx.context.app.APP_ID, collection, opts);
  return { output: rows };
});
