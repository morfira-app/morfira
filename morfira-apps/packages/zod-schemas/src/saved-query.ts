import { z } from 'zod';

/**
 * Saved query of an app (ADR 0219): a view `<db_schema>.<name>` in the app's schema, saved in the
 * SQL editor and usable like a table afterwards. Name follows the same rule as
 * collections (O4) — hand-written SQL then needs no quotation marks.
 */
export const SAVED_QUERY_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

export const savedQueryNameSchema = z
  .string()
  .regex(
    SAVED_QUERY_NAME_PATTERN,
    'query name: lowercase letters, digits and _, starting with a letter, at most 63 characters'
  );

export const saveSavedQueryBodySchema = z.object({
  /** Only `SELECT`/`WITH`, one statement, without `${…}` tokens (a view has no parameters). */
  sql: z.string().min(1).max(100_000),
  beschreibung: z.string().max(2000).optional(),
  /** Dependent queries on change: recreate (default) — if one fails, everything aborts. */
  dependentQueries: z.enum(['recreate', 'drop']).optional(),
});
export type SaveSavedQueryBody = z.infer<typeof saveSavedQueryBodySchema>;

export const savedQuerySchema = z.object({
  name: savedQueryNameSchema,
  sql: z.string().min(1),
  beschreibung: z.string().nullable().optional(),
});
export type SavedQueryInput = z.infer<typeof savedQuerySchema>;

/**
 * What happens to saved queries that depend on a structure change (ADR 0219):
 * `recreate` recreates them after the change from their saved SQL (if one fails, the
 * whole change aborts), `drop` removes them along with their row. Without a value the server answers with 409
 * and the list — never a silent `CASCADE`.
 */
export const dependentQueriesModeSchema = z.enum(['recreate', 'drop']);
export type DependentQueriesMode = z.infer<typeof dependentQueriesModeSchema>;
