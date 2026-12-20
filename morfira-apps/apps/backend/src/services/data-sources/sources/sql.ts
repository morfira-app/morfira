import { resolveSqlTokens, wartetAufEingabe } from '@morfira/token-resolver';
import { pool, queryReadOnly } from '../../../db/pool.js';
import { queryConnector } from '../../connectors/index.js';
import { assertReadOnly } from '../../connectors/guards.js';
import { registerDataSourceType } from '../registry.js';
import { classifyDataSourceError } from '../error-report.js';
import type { DataSourceHandler } from '../types.js';
import { wrapSqlInRange } from '../visible-range.js';

// `sql` data source: a `connectionId` routes to the external connector (phase 9), otherwise the
// query runs against the local pool. Both paths go through `resolveSqlTokens` (bound `$n` parameters)
// — never string concatenation of client values.
const sqlHandler: DataSourceHandler = async (
  dataSource,
  { context, isAdmin, collectDebug, enforceReadOnly, visibleRange }
) => {
  const rawQuery = (dataSource['query'] ?? dataSource['connectionQuery']) as string | undefined;
  if (!rawQuery) return { rows: null };

  const aufgeloest = resolveSqlTokens(rawQuery, context, isAdmin);
  // An unresolved token stood as text in the SQL until ADR 0498: a detail table with
  // `${page.elements.liste.value.record_key}` failed without a selection with `syntax error at or near
  // "$"` — as an error band on the element, although only the selection was missing. If only an input of the
  // page is missing, the source does not ask and reports "waiting" (like the `api` source, ADR 0443); an open
  // token of another kind remains a visible error.
  if (wartetAufEingabe(aufgeloest)) {
    return {
      rows: null,
      wartet: true,
      ...(collectDebug
        ? { debug: { text: aufgeloest.text, values: aufgeloest.values, durationMs: 0 } }
        : {}),
    };
  }
  if (enforceReadOnly) assertReadOnly(aufgeloest.text);
  const connectionId = dataSource['connectionId'] as number | undefined;
  // Calendar with `loadVisibleRange` (ADR 0307): only on the local pool. A connector may
  // speak another dialect (MySQL does not know `"spalte"`) — there the calendar loads everything.
  const { text, values } =
    visibleRange && !connectionId
      ? wrapSqlInRange(aufgeloest.text, aufgeloest.values, visibleRange)
      : aufgeloest;
  const started = Date.now();

  try {
    // enforceReadOnly runs the local query in a READ ONLY transaction so data-modifying CTEs
    // (which pass the leading-keyword assertReadOnly check) are rejected by Postgres itself.
    // Without an app (context of the DB console with a global connector) `null` instead of `0` — as with the
    // local pool below: "no app" needs no grant, "app 0" would never get one (ADR 0222).
    const rows = connectionId
      ? await queryConnector(Number(context.app.APP_ID) || null, connectionId, text, values)
      : enforceReadOnly
        ? // As the app's role (ADR 0216): only its schema (plus grants), unqualified names there.
          (
            await queryReadOnly(text, values, undefined, {
              appId: Number(context.app.APP_ID) || null,
            })
          ).rows
        : (await pool.query(text, values)).rows;
    if (!collectDebug) return { rows };
    return {
      rows,
      debug: { text, values, durationMs: Date.now() - started, rowCount: rows.length },
    };
  } catch (err) {
    if (!collectDebug) throw err;
    // The kind travels along: the caller uses it to restore the error banner on the element that
    // the debug path previously swallowed (B1).
    const message = err instanceof Error ? err.message : String(err);
    return {
      rows: null,
      debug: {
        text,
        values,
        durationMs: Date.now() - started,
        error: message,
        errorKind: classifyDataSourceError(err),
      },
    };
  }
};

registerDataSourceType('sql', sqlHandler);
// `external` is the historical alias of the same SQL source (as mariadb shares the mysql driver).
registerDataSourceType('external', sqlHandler);
