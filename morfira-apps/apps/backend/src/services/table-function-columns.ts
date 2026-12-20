import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';
import { runJsTransform } from './skills/sandbox/js-runner.js';

/**
 * Computed columns via a **stored** computation rule (ADR 0073, extension of ADR 0068).
 *
 * The declarative computation kinds of the table (`add`, `percent`, `concat` …) cover everyday needs; for
 * "this one column needs a special calculation" the only option so far was to rebuild the SQL query or
 * to do without the column. The open way — a free JS expression in the config, as other
 * builders offer it — is exactly the one that audit finding S-01 lists as the most critical class: whoever can
 * poison the content otherwise writes along on the executed code.
 *
 * Hence the same design as for the `js_transform` step: the code is an **artifact in the
 * database** (`application_js_function`, with hash, test run and approval), the column names only
 * its name. It is executed in the QuickJS sandbox in the worker thread — without network, file system,
 * clock and randomness.
 *
 * **One run per column, not per cell.** `transform(rows)` gets the whole row set and returns
 * an array of equal length. A call per cell would be 25 worker starts for 25 rows — the
 * cost lies in the worker, not in the computing.
 *
 * **Server side, not in the browser.** Bringing QuickJS into the frontend would mean: 0.48 MB of WASM in the bundle,
 * a sandbox per cell and a second security model for the same guarantee. Here the
 * value is created once on load and travels along as an ordinary field — the display is then taken over
 * by the existing formatter set.
 */

/** Beyond this row count nothing is computed: the row set travels as JSON into the sandbox. */
export const MAX_FUNCTION_COLUMN_ROWS = 5000;

/** Upper bound per page/element, so that a configuration does not start arbitrarily many workers. */
export const MAX_FUNCTION_COLUMNS = 5;

interface FunctionColumn {
  field: string;
  fn: string;
}

/** The columns of an element config that get their value from a stored function. */
export function collectFunctionColumns(config: unknown): FunctionColumn[] {
  const columns = (config as { columns?: unknown } | null | undefined)?.columns;
  if (!Array.isArray(columns)) return [];
  const out: FunctionColumn[] = [];
  for (const raw of columns) {
    const col = raw as { field?: unknown; computed?: { op?: unknown; fn?: unknown } } | null;
    if (!col || typeof col.field !== 'string' || col.field === '') continue;
    if (col.computed?.op !== 'function' || typeof col.computed.fn !== 'string') continue;
    if (col.computed.fn === '') continue;
    out.push({ field: col.field, fn: col.computed.fn });
    if (out.length >= MAX_FUNCTION_COLUMNS) break;
  }
  return out;
}

/**
 * Computes the function columns of an element and writes their values **into the rows**. After that
 * the column is an ordinary field for everything else — formatter, sorting, export and
 * filter work without a special case.
 *
 * Failures are silent and local: a missing function, an error in the guest or a result
 * of the wrong length leaves the column empty instead of losing the page. A computation rule that
 * does not run through today must not take down the list it hangs on.
 */
export async function applyFunctionColumns(
  config: unknown,
  rows: unknown[],
  appId: number,
  client?: PoolClient
): Promise<void> {
  const columns = collectFunctionColumns(config);
  if (columns.length === 0 || rows.length === 0) return;
  if (rows.length > MAX_FUNCTION_COLUMN_ROWS) {
    console.warn(
      `Funktions-Spalten übersprungen: ${rows.length} Zeilen über der Grenze von ${MAX_FUNCTION_COLUMN_ROWS}`
    );
    return;
  }

  const db = client ?? pool;
  const names = [...new Set(columns.map((c) => c.fn))];
  const res = await db.query<{ name: string; code: string; timeout_ms: number }>(
    `SELECT name, code, timeout_ms
       FROM app.application_js_function
      WHERE app_id = $1 AND name = ANY($2) AND is_active = true`,
    [appId, names]
  );
  const byName = new Map(res.rows.map((r) => [r.name, r]));

  await Promise.all(
    columns.map(async (col) => {
      const fn = byName.get(col.fn);
      if (!fn) {
        console.warn(`Funktions-Spalte '${col.field}': '${col.fn}' fehlt oder ist deaktiviert`);
        return;
      }
      const result = await runJsTransform(fn.code, rows, { timeoutMs: fn.timeout_ms });
      if (!result.ok) {
        console.warn(`Funktions-Spalte '${col.field}' (${col.fn}) fehlgeschlagen: ${result.error}`);
        return;
      }
      // The guarantee is "one value per row": an array of a different length would assign values to wrong rows
      // — silent corruption, worse than an empty column.
      if (!Array.isArray(result.value) || result.value.length !== rows.length) {
        console.warn(
          `Funktions-Spalte '${col.field}' (${col.fn}): transform() muss ein Array mit ${rows.length} Einträgen liefern`
        );
        return;
      }
      result.value.forEach((value, i) => {
        const row = rows[i];
        if (row && typeof row === 'object') (row as Record<string, unknown>)[col.field] = value;
      });
    })
  );
}
