import { pool } from '../../db/pool.js';

/**
 * **Was this record last written by an AI?** (ADR 0618, README limitation “what an AI writes into
 * records … is not marked as AI text”, decision D10.)
 *
 * The history has known who executed a write since ADR 0420 (`ausfuehrend`) and which AI run it
 * belonged to since ADR 0251 (`run_id`). This module turns that into one mark per record: the
 * **latest** entry decides. A human who edits the record afterwards takes the mark away again —
 * what stands there now is then their text.
 *
 * What it cannot know: an AI step inside an action a human clicked, or inside a workflow, writes as
 * `mensch` or `workflow` — the history does not record that a model produced the value. The mark
 * means "an assistant or a foreign agent wrote this record", not "no AI was involved".
 */

/** Executors that are an AI acting on someone's behalf (`services/ai/cost-bearer.ts`). */
export const KI_AUSFUEHRENDE: readonly string[] = ['bau-assistent', 'anwender-assistent', 'mcp'];

/** Is this history entry an AI's write? The same rule as the mark per record, for one entry. */
export function istKiEintrag(e: { run_id?: unknown; ausfuehrend?: string | null }): boolean {
  return (
    (e.run_id !== null && e.run_id !== undefined) || KI_AUSFUEHRENDE.includes(e.ausfuehrend ?? '')
  );
}

/** The keys among `keys` whose latest history entry is an AI's write. One query for a whole page. */
export async function kiZuletzt(
  appId: number,
  collection: string,
  keys: string[]
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const res = await pool.query<{ record_key: string }>(
    `SELECT z.record_key
       FROM (SELECT DISTINCT ON (h.record_key) h.record_key, h.run_id, h.ausfuehrend
               FROM app.application_record_history h
              WHERE h.app_id = $1 AND h.collection = $2 AND h.record_key = ANY($3)
              ORDER BY h.record_key, h.changed_at DESC, h.id DESC) z
      WHERE z.run_id IS NOT NULL OR z.ausfuehrend = ANY($4)`,
    [appId, collection, keys, KI_AUSFUEHRENDE]
  );
  return new Set((res?.rows ?? []).map((r) => r.record_key));
}

/**
 * Sets `_ki: true` on the rows of a page that an AI wrote last — only there; a row without the mark
 * carries no field at all. Never fails a read: the mark is an addition, the data is the point.
 */
export async function markiereKiHerkunft(
  appId: number,
  collection: string,
  rows: unknown[]
): Promise<void> {
  const zeilen = rows.filter(
    (r): r is Record<string, unknown> =>
      typeof r === 'object' &&
      r !== null &&
      typeof (r as { record_key?: unknown }).record_key === 'string'
  );
  if (zeilen.length === 0) return;
  let ki: Set<string>;
  try {
    ki = await kiZuletzt(
      appId,
      collection,
      zeilen.map((z) => z['record_key'] as string)
    );
  } catch {
    return;
  }
  for (const z of zeilen) if (ki.has(z['record_key'] as string)) z['_ki'] = true;
}
