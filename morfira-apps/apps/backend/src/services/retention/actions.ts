import { createHmac } from 'node:crypto';

import { requireMasterKey } from '../secrets/crypto.js';
import type { PoolClient } from 'pg';
import type { AnonymizeStrategy, RetentionActionConfig } from '@morfira/zod-schemas';
import { columnIdent, recordSource, type CollectionTable } from '../records/collection-table.js';

/**
 * Action registry of the deletion concept (ADR 0045). The runner dispatches exclusively via
 * `getRetentionAction` — a new action is a registry entry, not a runner change
 * (guard: retention.test.ts, analogous to engine-dispatch.test.ts). Each handler gets the due
 * record batch on a transaction client and must remove it from the due set
 * (delete/move/mark) — otherwise the batch loop terminates only via its loop limit.
 */
export interface RetentionPolicyRow {
  id: number;
  target_kind: 'records' | 'system';
  app_id: number | null;
  collection: string | null;
  system_table: string | null;
  date_field: string;
  retention_days: number;
  action: string;
  action_config: RetentionActionConfig;
  is_active: boolean;
}

export interface RetentionActionContext {
  /** Transaction client of the batch — handlers never commit/roll back themselves. */
  client: PoolClient;
  policy: RetentionPolicyRow;
  appId: number;
  collection: string;
  /** The collection table (ADR 0211). */
  table: CollectionTable;
  /** Due records of this batch. */
  batch: { recordKeys: string[] };
}

export type RetentionActionHandler = (ctx: RetentionActionContext) => Promise<void>;

export interface RetentionActionDefinition {
  handler: RetentionActionHandler;
  /**
   * Additional due condition of the action on the collection projection (SQL fragment, code —
   * not user input). This keeps the runner action-agnostic: anonymize defines itself
   * “due = not yet handled”, instead of the runner branching on the action name.
   */
  dueWhere?: string;
  /**
   * What the action does with a row — by this the runner measures the protection (ADR 0320): `loeschen`
   * (delete, archive) allows locked records once the period has expired, `aendern` (anonymize) never.
   * A protected row is not due, instead of letting the run fail on the trigger every night.
   */
  guard?: 'loeschen' | 'aendern';
}

const registry = new Map<string, RetentionActionDefinition>();

export function registerRetentionAction(
  action: string,
  handler: RetentionActionHandler,
  opts: Omit<RetentionActionDefinition, 'handler'> = {}
): void {
  registry.set(action, { handler, ...opts });
}

export function getRetentionAction(action: string): RetentionActionDefinition | undefined {
  return registry.get(action);
}

export function listRetentionActions(): string[] {
  return [...registry.keys()];
}

/**
 * The key with which `hash` pseudonymizes (audit S-19).
 *
 * Before, it was an **unsalted** SHA-256: for values from a small value range — email, name,
 * customer number — a candidate list suffices to compute back to the origin. That was not
 * “anonymized”, and the function is named that.
 *
 * The key comes from the **environment** (`SECRETS_KEY`), not from the database: if it lay there,
 * anyone with a database dump would have both — pseudonym and key — and trying candidates
 * would continue. A separate context string separates the derivation from the encryption purpose
 * of the same key.
 *
 * If `SECRETS_KEY` is missing, it does **not** silently fall back to the weak hash: the rule
 * fails visibly (the runner logs it per policy), instead of writing weak pseudonyms
 * that nobody can tell apart from strong ones anymore.
 */
function pseudonymKey(): string {
  // Via the existing seam, not via direct `process.env` (coding rule 15e, enforced by lint):
  // `requireMasterKey` is the one place that reads the bootstrap value, and throws
  // with a clear message if it is missing.
  return `retention-pseudonym:${requireMasterKey()}`;
}

/** Overwrites a field value according to strategy; missing/empty values stay untouched. */
export function anonymizeValue(value: unknown, strategy: AnonymizeStrategy): unknown {
  if (value === undefined || value === null || value === '') return value;
  switch (strategy) {
    case 'null':
      return null;
    case 'hash':
      // **Pseudonymization, not anonymization:** the token stays stable per original value
      // (groupings keep working) — whoever has the key can reconstruct the mapping.
      // For real deletion choose 'null' or 'redact'.
      return createHmac('sha256', pseudonymKey()).update(String(value)).digest('hex').slice(0, 16);
    case 'redact':
      return '[redacted]';
  }
}

export function anonymizeData(
  data: Record<string, unknown>,
  fields: string[],
  strategy: AnonymizeStrategy
): Record<string, unknown> {
  const next = { ...data };
  for (const field of fields) {
    if (field in next) next[field] = anonymizeValue(next[field], strategy);
  }
  return next;
}

/**
 * Delete the history for the batch — the snapshots there hold all old values; without this step
 * neither delete nor anonymize would actually remove anything (GDPR leak).
 */
async function purgeHistory(ctx: RetentionActionContext): Promise<void> {
  // Via the function (ADR 0320): the runtime may no longer delete the history itself, and the
  // function leaves the entries of protected rows in place.
  await ctx.client.query('SELECT app.history_purge_records($1, $2, $3)', [
    ctx.appId,
    ctx.collection,
    ctx.batch.recordKeys,
  ]);
}

// ── Built-in-Aktionen ────────────────────────────────────────────────────────

registerRetentionAction('delete', async (ctx) => {
  // Delete first (the trigger logs that), then remove the whole history of the records —
  // including the entry that was just created.
  await ctx.client.query(`DELETE FROM ${ctx.table.ident} WHERE record_key = ANY($1)`, [
    ctx.batch.recordKeys,
  ]);
  await purgeHistory(ctx);
});

registerRetentionAction('archive', async (ctx) => {
  await ctx.client.query(
    `INSERT INTO app.application_record_archive
       (app_id, collection, record_key, data, created_at, updated_at, policy_id)
     SELECT $2, $3, record_key, data, created_at, updated_at, $4
     FROM ${recordSource(ctx.table)} r WHERE record_key = ANY($1)`,
    [ctx.batch.recordKeys, ctx.appId, ctx.collection, ctx.policy.id]
  );
  await ctx.client.query(`DELETE FROM ${ctx.table.ident} WHERE record_key = ANY($1)`, [
    ctx.batch.recordKeys,
  ]);
  await purgeHistory(ctx);
});

registerRetentionAction(
  'anonymize',
  async (ctx) => {
    const fields = ctx.policy.action_config.fields ?? [];
    const strategy = ctx.policy.action_config.strategy ?? 'redact';
    if (fields.length === 0) throw new Error('anonymize requires actionConfig.fields');
    const types = new Map(ctx.table.schema.fields.map((f) => [f.name, f.type]));
    const known = fields.filter((f) => types.has(f));

    const res = await ctx.client.query<{ record_key: string; data: Record<string, unknown> }>(
      `SELECT record_key, data FROM ${recordSource(ctx.table)} r WHERE record_key = ANY($1)`,
      [ctx.batch.recordKeys]
    );
    // Write back column by column. A non-text field cannot carry `[redacted]` or a token —
    // it is emptied (real columns are typed, ADR 0211).
    for (const row of res.rows) {
      const anon = anonymizeData(row.data ?? {}, known, strategy);
      const patch: Record<string, unknown> = {};
      for (const f of known) {
        if (!(f in (row.data ?? {}))) continue;
        const type = types.get(f) ?? 'text';
        patch[f] = ['text', 'select', 'reference'].includes(type) ? anon[f] : null;
      }
      const cols = Object.keys(patch).map((c) => columnIdent(c));
      const sets = [...cols.map((c) => `${c} = x.${c}`), '_anonymisiert = NOW()'].join(', ');
      await ctx.client.query(
        `UPDATE ${ctx.table.ident} t SET ${sets}
           FROM jsonb_populate_record(NULL::${ctx.table.ident}, $1::jsonb) x
          WHERE t.record_key = $2`,
        [JSON.stringify(patch), row.record_key]
      );
    }
    await purgeHistory(ctx);
  },
  // Handle each record exactly once — the marker makes the run idempotent, without shifting updated_at.
  // delete/archive need no guard: they remove the row itself.
  { dueWhere: 'anonymized_at IS NULL', guard: 'aendern' }
);
