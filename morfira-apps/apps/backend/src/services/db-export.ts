import { once } from 'node:events';
import type { Writable } from 'node:stream';
import ExcelJS from 'exceljs';
import pg from 'pg';
import type { DbExportFormat, DbExportSource } from '@morfira/zod-schemas';

import { connectReader, pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { columnIdent, resolveCollectionTable } from './records/collection-table.js';
import { csvCell } from './csv.js';
import { xlsxCellValue } from './xlsx-export.js';

/**
 * Export of a database object as a file: own
 * table, view or granted table, or a reading query — as CSV, XLSX or JSON.
 *
 * **Without a row limit and without a detour via the browser.** The server reads itself, in batches via
 * a cursor (`DECLARE … CURSOR` / `FETCH`) in the same read transaction, and writes each
 * batch into the response immediately — with backpressure (`drain`), so that a slow recipient does not
 * fill up memory. This needs no new dependency: the cursor is SQL.
 *
 * **Reading happens as the app's role** (`connectReader`, ADR 0216): what the app may not read,
 * it does not export either. The read transaction forbids any writing, as in the console.
 */

/** Rows per `FETCH` — large enough for few round trips, small enough for flat memory. */
export const EXPORT_BATCH = 2000;

/**
 * Upper limit for XLSX — deliberately below that of an Excel sheet (1,048,575 data rows). Measured
 * (spike V1, 2026-10-06): CSV and JSON run with flat memory (500,000 rows at 96 MB heap,
 * ~150 MB process); ExcelJS in streaming mode holds ~0.4 KB per row **outside** the heap (500,000
 * rows: +200 MB), waiting for `drain` changes nothing about that. A million rows would cost ~0.5 GB —
 * on a small installation enough to endanger the backend. Above that: CSV or JSON.
 */
export const XLSX_MAX_ROWS = 200_000;

/** How long an export query may run — a large export reads for minutes, not seconds. */
const EXPORT_TIMEOUT_MS = 10 * 60_000;

const { escapeIdentifier } = pg;

export interface ExportPlan {
  /** The read query (already token-resolved for `query`). */
  sql: string;
  values: unknown[];
  /** Base name of the file (without extension). */
  baseName: string;
}

/**
 * Builds the read query for a source. Identifiers arise only via `escapeIdentifier` or
 * `columnIdent` (checked against the field rule, ADR 0211); a query must be reading
 * (the caller checks `assertReadOnly` after token resolution).
 */
export async function planExport(
  appId: number,
  source: DbExportSource,
  resolvedQuery?: { text: string; values: unknown[] }
): Promise<ExportPlan> {
  if (source.kind === 'table') {
    const table = await resolveCollectionTable(pool, appId, source.name);
    if (!table) throw new AppError(404, 'NOT_FOUND', `Table '${source.name}' does not exist`);
    // The data model's fields in its order, the key before them — the same shape the
    // import accepts again. The administrative columns (`_erstellt` …) stay out.
    const cols = ['record_key', ...table.schema.fields.map((f) => f.name)];
    return {
      sql: `SELECT ${cols.map(columnIdent).join(', ')} FROM ${table.ident} ORDER BY record_key`,
      values: [],
      baseName: source.name,
    };
  }
  if (source.kind === 'relation') {
    const qualified = source.schema
      ? `${escapeIdentifier(source.schema)}.${escapeIdentifier(source.name)}`
      : escapeIdentifier(source.name);
    return { sql: `SELECT * FROM ${qualified}`, values: [], baseName: source.name };
  }
  if (!resolvedQuery) throw new AppError(400, 'BAD_REQUEST', 'query not resolved');
  return { sql: resolvedQuery.text, values: resolvedQuery.values, baseName: 'abfrage' };
}

/** A file name from base name and timestamp, of safe characters only. */
export function exportFileName(baseName: string, format: DbExportFormat, now = new Date()): string {
  const safe = baseName.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'export';
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  return `${safe}-${stamp}.${format}`;
}

export const EXPORT_CONTENT_TYPE: Record<DbExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Postgres types that `pg` returns as text because they can be larger than a JS number. */
const BIG_NUMERIC_TYPES = new Set([20 /* int8 */, 1700 /* numeric */]);

/**
 * `numeric`/`int8` as a number when that works without loss (at most 15 significant digits) — otherwise
 * the text stays. For JSON and XLSX: there `"2"` is something different from `2`, and Excel marks a
 * text number as an error. CSV is text anyway.
 */
export function exportNumber(value: unknown): unknown {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return value;
  const digits = value.replace(/^-?0*/, '').replace('.', '').replace(/0+$/, '');
  if (digits.length > 15) return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
}

/** One writer per format: header, batch, end. It only writes — reading happens elsewhere. */
export interface ExportWriter {
  begin(columns: string[]): Promise<void>;
  rows(rows: Record<string, unknown>[]): Promise<void>;
  end(): Promise<void>;
}

/** Writes with backpressure: if the buffer is full, it waits for `drain`. */
async function write(out: Writable, chunk: string): Promise<void> {
  if (!out.write(chunk)) await once(out, 'drain');
}

export function createWriter(format: DbExportFormat, out: Writable): ExportWriter {
  let columns: string[] = [];
  if (format === 'csv') {
    return {
      async begin(cols) {
        columns = cols;
        await write(out, `${cols.map(csvCell).join(',')}\r\n`);
      },
      async rows(rows) {
        if (rows.length === 0) return;
        const text = rows.map((r) => columns.map((c) => csvCell(r[c])).join(',')).join('\r\n');
        await write(out, `${text}\r\n`);
      },
      async end() {
        out.end();
      },
    };
  }
  if (format === 'json') {
    let first = true;
    return {
      async begin() {
        await write(out, '[');
      },
      async rows(rows) {
        if (rows.length === 0) return;
        const text = rows.map((r) => JSON.stringify(r)).join(',\n');
        await write(out, `${first ? '\n' : ',\n'}${text}`);
        first = false;
      },
      async end() {
        out.end(first ? ']' : '\n]\n');
      },
    };
  }
  // XLSX: ExcelJS in streaming mode — each row is written on `commit`, the sheet is never held entirely
  // in memory. Without shared strings and styles, otherwise it collects again after all.
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: out,
    useStyles: false,
    useSharedStrings: false,
  });
  const sheet = workbook.addWorksheet('Export');
  return {
    async begin(cols) {
      columns = cols;
      sheet.columns = cols.map((c) => ({ header: c, key: c }));
    },
    async rows(rows) {
      for (const r of rows) {
        const cells: Record<string, unknown> = {};
        for (const c of columns) cells[c] = xlsxCellValue(r[c]);
        sheet.addRow(cells).commit();
      }
    },
    async end() {
      sheet.commit();
      await workbook.commit();
    },
  };
}

export interface ExportResult {
  rowCount: number;
  aborted: boolean;
}

/**
 * Reads the plan as the app's role and writes it to `out`. `onReady` runs **before** the first
 * byte is written — with the result's columns. Until then an error (syntax, missing
 * permission, XLSX too large) is still a normal error response; afterwards it is not.
 */
export async function runExport(
  appId: number,
  plan: ExportPlan,
  format: DbExportFormat,
  out: Writable,
  opts: { onReady: (columns: string[]) => void; isAborted: () => boolean }
): Promise<ExportResult> {
  const { client, schema } = await connectReader(appId);
  let rowCount = 0;
  let aborted = false;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${EXPORT_TIMEOUT_MS}`);
    if (schema) await client.query(`SET LOCAL search_path = ${escapeIdentifier(schema)}, public`);

    if (format === 'xlsx') {
      const n = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM (${plan.sql}) AS morfira_export_count`,
        plan.values
      );
      const total = Number(n.rows[0]?.n ?? 0);
      if (total > XLSX_MAX_ROWS) {
        throw new AppError(
          400,
          'TOO_LARGE',
          `${total} rows are too many for an Excel export (max ${XLSX_MAX_ROWS}) — export as CSV or JSON`
        );
      }
    }

    await client.query(`DECLARE morfira_export NO SCROLL CURSOR FOR ${plan.sql}`, plan.values);
    let batch = await client.query(`FETCH ${EXPORT_BATCH} FROM morfira_export`);
    const columns = batch.fields.map((f) => f.name);
    const numericCols =
      format === 'csv'
        ? []
        : batch.fields.filter((f) => BIG_NUMERIC_TYPES.has(f.dataTypeID)).map((f) => f.name);
    const typed = (rows: Record<string, unknown>[]): Record<string, unknown>[] =>
      numericCols.length === 0
        ? rows
        : rows.map((r) => {
            const copy = { ...r };
            for (const c of numericCols) copy[c] = exportNumber(r[c]);
            return copy;
          });
    opts.onReady(columns);
    const writer = createWriter(format, out);
    await writer.begin(columns);
    for (;;) {
      if (opts.isAborted()) {
        aborted = true;
        break;
      }
      await writer.rows(typed(batch.rows as Record<string, unknown>[]));
      rowCount += batch.rows.length;
      if (batch.rows.length < EXPORT_BATCH) break;
      batch = await client.query(`FETCH ${EXPORT_BATCH} FROM morfira_export`);
    }
    await client.query(aborted ? 'ROLLBACK' : 'COMMIT');
    if (!aborted) await writer.end();
    return { rowCount, aborted };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
