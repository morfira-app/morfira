import { z } from 'zod';
import { collectionSchemaSchema } from './record.js';

/**
 * Admin DB console (Admin – Global, ADR 0036): a standalone, read-only tool that queries a
 * connected data source ad hoc. `connectorId` absent = local pool (platform DB), otherwise
 * the app-scoped external connector (`appId` then mandatory — it carries the `secret_ref`). The
 * read-only guarantee is enforced **server-side** (`runDataSourceQuery(..., enforceReadOnly)`),
 * not here — the schema validates only the shape of the input.
 */
export const dbConsoleQuerySchema = z.object({
  /** App context (for connector secret + `${app.KEY}` resolution). 0/absent = local pool. */
  appId: z.number().int().nonnegative().optional(),
  /** External connector; absent = local pool (platform DB). */
  connectorId: z.number().int().positive().optional(),
  query: z.string().min(1),
  /** Row cap (default 200, hard maximum 1000 in the route). */
  limit: z.number().int().positive().max(1000).optional(),
});
export type DbConsoleQueryInput = z.infer<typeof dbConsoleQuerySchema>;

/**
 * Export of a database object as a file: an own
 * table (fields of the data model), a view or released table (`relation`, without schema =
 * schema of the app) or a reading query. Reading happens server-side as the app's role.
 */
export const dbExportSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('table'), name: z.string().min(1).max(100) }),
  z.object({
    kind: z.literal('relation'),
    schema: z.string().max(63).optional(),
    name: z.string().min(1).max(63),
  }),
  z.object({ kind: z.literal('query'), sql: z.string().min(1).max(100_000) }),
]);
export type DbExportSource = z.infer<typeof dbExportSourceSchema>;

export const dbExportFormatSchema = z.enum(['csv', 'xlsx', 'json']);
export type DbExportFormat = z.infer<typeof dbExportFormatSchema>;

export const dbExportSchema = z.object({
  source: dbExportSourceSchema,
  format: dbExportFormatSchema,
});
export type DbExportInput = z.infer<typeof dbExportSchema>;

/**
 * Takeover from an external database: a table/view
 * of the source or a reading query, into a new or existing table of the app.
 */
export const dbTransferSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('table'),
    schema: z.string().max(128).optional(),
    name: z.string().min(1).max(128),
  }),
  z.object({ kind: z.literal('query'), sql: z.string().min(1).max(100_000) }),
]);
export type DbTransferSource = z.infer<typeof dbTransferSourceSchema>;

export const dbTransferMappingSchema = z.object({
  /** Column of the source. */
  column: z.string().min(1).max(128),
  /** Field of the target table. */
  field: z.string().min(1).max(100),
});

export const dbTransferPreviewSchema = z.object({
  connectorId: z.number().int().positive(),
  source: dbTransferSourceSchema,
  /** Target table — if it is missing or does not exist, the preview suggests a data model. */
  collection: z.string().max(100).optional(),
  /**
   * The admin's settings (changed data model, mapping, key) — then the preview checks
   * exactly these, with the same field check as writing. Without: the suggestion.
   */
  create: collectionSchemaSchema.optional(),
  mapping: z.array(dbTransferMappingSchema).optional(),
  keyColumn: z.string().max(128).nullable().optional(),
});
export type DbTransferPreviewInput = z.infer<typeof dbTransferPreviewSchema>;

export const dbTransferSchema = z.object({
  connectorId: z.number().int().positive(),
  source: dbTransferSourceSchema,
  collection: z.string().min(1).max(100),
  /** Only for a **new** table: its data model. Without = the table must already exist. */
  create: collectionSchemaSchema.optional(),
  mapping: z.array(dbTransferMappingSchema).min(1),
  /** Column whose value becomes the key (`record_key`) — prerequisite for repeating. */
  keyColumn: z.string().max(128).optional(),
  mode: z.enum(['upsert', 'replace']).default('upsert'),
});
export type DbTransferInput = z.infer<typeof dbTransferSchema>;

/**
 * Reconcile regularly (ADR 0242): creates a workflow with a schedule whose only step is
 * `db_transfer` — no scheduler of its own, the existing one is prefilled. The table must exist.
 */
export const dbTransferScheduleSchema = dbTransferSchema.omit({ create: true }).extend({
  /** Name of the workflow (unique). */
  name: z.string().trim().min(1).max(100),
  /** 5-field cron (“daily 2:00” = `0 2 * * *`); checked in the backend. */
  cronExpression: z.string().trim().min(9).max(100),
});
export type DbTransferScheduleInput = z.infer<typeof dbTransferScheduleSchema>;
