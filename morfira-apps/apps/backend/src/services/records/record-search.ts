import pg from 'pg';
import { pool } from '../../db/pool.js';
import { listCollectionTables, recordSource } from './collection-table.js';

/**
 * Global record search (B1): substring search app-wide across all (or selected) collections.
 *
 * Since ADR 0211 via the **search table** `<db_schema>._suche` (one row per record, only the
 * values, trigram index), which the trigger of every collection table maintains (migration 170, O6). Before, it
 * ran over `data::text` — and found the **field names** too: “titel” (title) hit every film (spike V7).
 * The hits are reloaded from their tables so that `data` carries the row as before.
 * Search term parameterized and ILIKE-escaped (no wildcard injection, coding rule 22).
 */

const { escapeIdentifier } = pg;
export interface SearchHit {
  collection: string;
  recordKey: string;
  data: Record<string, unknown>;
}

/** Escape of the ILIKE metacharacters `\ % _`, so that user input does not smuggle in wildcards. */
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function searchRecords(
  appId: number,
  query: string,
  opts: { collections?: string[]; limit?: number } = {}
): Promise<SearchHit[]> {
  const q = query.trim();
  if (!q) return [];

  const tables = (await listCollectionTables(pool, appId)).filter(
    (t) => !opts.collections || opts.collections.length === 0 || opts.collections.includes(t.collection)
  );
  if (tables.length === 0) return [];
  const dbSchema = tables[0]!.dbSchema;
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 200);

  const hits = await pool.query<{ collection: string; record_key: string }>(
    `SELECT collection, record_key FROM ${escapeIdentifier(dbSchema)}._suche
      WHERE text ILIKE $1 AND collection = ANY($2::text[])
      LIMIT $3`,
    [`%${escapeLike(q)}%`, tables.map((t) => t.collection), limit]
  );
  if (hits.rows.length === 0) return [];

  // Reload the rows per collection in one go, newest first.
  const out: Array<SearchHit & { updatedAt: string }> = [];
  for (const t of tables) {
    const keys = hits.rows.filter((h) => h.collection === t.collection).map((h) => h.record_key);
    if (keys.length === 0) continue;
    const rows = await pool.query<{ record_key: string; data: Record<string, unknown> | null; updated_at: Date }>(
      `SELECT record_key, data, updated_at FROM ${recordSource(t)} r WHERE record_key = ANY($1::text[])`,
      [keys]
    );
    for (const r of rows.rows) {
      out.push({
        collection: t.collection,
        recordKey: r.record_key,
        data: r.data ?? {},
        updatedAt: new Date(r.updated_at).toISOString(),
      });
    }
  }
  out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return out.slice(0, limit).map(({ updatedAt: _u, ...hit }) => hit);
}
