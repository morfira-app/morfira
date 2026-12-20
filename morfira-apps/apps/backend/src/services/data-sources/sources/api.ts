import { performHttpRequest } from '../../http-fetch.js';
import { sendWithAuthRenewal } from '../../http-connectors/build.js';
import { fehlerFuer, schrittFehlerInfo } from '../../schritt-fehler.js';
import { registerDataSourceType } from '../registry.js';
import { classifyDataSourceError } from '../error-report.js';
import type { DataSourceRunOptions, DataSourceRunResult } from '../types.js';
import { apiQuellFehler, buildApiRequest, pickByPath, toRows } from './api-request.js';
import type { BuiltApiRequest } from './api-request.js';
import { readApiFailureParts } from './api-failure.js';
import { quellCacheSchluessel, readApiCache, writeApiCache } from './api-cache.js';
import { verbindungsStand } from '../../http-connectors/oauth2-user.js';
import {
  baueOperationsAnfrage,
  gebautFuer,
  istOperationsQuelle,
  ladeOperationsQuelle,
  quellParameter,
  sendeOperationsQuelle,
  zeilenAus,
  meldeNichtFlach,
} from './api-operation.js';

/** The debug text of an error — the debug path goes only to admins, so with the remote system. */
function debugFehler(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return fehlerFuer(message, schrittFehlerInfo(err), true).error ?? message;
}

/**
 * `api` with `operation` (ADR 0443): build like the step, send through the same path. Cache, debug,
 * error display and deferral apply unchanged; the read check runs on every fetch.
 */
async function runOperationSource(
  dataSource: Record<string, unknown>,
  { context, isAdmin, collectDebug, bypassCache, nurErsteSeite = false }: DataSourceRunOptions
): Promise<DataSourceRunResult> {
  const started = Date.now();
  let text = `operation ${String(dataSource['operation'])}`;
  try {
    const quelle = await ladeOperationsQuelle(dataSource, context.app.APP_ID);
    const { connector, op } = quelle;
    text = `${op.method} ${connector.name}/${op.key}`;
    const req = baueOperationsAnfrage(op, quellParameter(dataSource), context, isAdmin);
    if (req === null) return { rows: null, wartet: true };

    const cacheSeconds = Number(dataSource['cacheSeconds'] ?? 0);
    const nutzeCache = !bypassCache && cacheSeconds > 0;
    // The fully built request (correction H1): key and display arise from what would go
    // out — including the `X-End-User` of a connector with `forwardEndUser` —, not from the template.
    const gebaut =
      nutzeCache || collectDebug
        ? await gebautFuer(quelle, req, context, isAdmin, nurErsteSeite)
        : null;
    if (gebaut) text = `${op.method} ${gebaut.displayUrl} (${connector.name}/${op.key})`;
    const key =
      nutzeCache && gebaut
        ? quellCacheSchluessel(
            context.app.APP_ID,
            {
              ...gebaut,
              // All pages or only the first (server paging) are different responses.
              method: `${gebaut.method}${nurErsteSeite ? ' erste-seite' : ''}`,
            },
            connector.verbundenesKonto ? await verbindungsStand(connector.id) : null
          )
        : '';
    if (nutzeCache) {
      const gespeichert = readApiCache(key);
      if (gespeichert) {
        if (!collectDebug) return { rows: gespeichert };
        return {
          rows: gespeichert,
          debug: {
            text,
            values: [],
            durationMs: Date.now() - started,
            rowCount: gespeichert.length,
            cacheHit: true,
          },
        };
      }
    }

    let nichtFlach = false;
    const melde = meldeNichtFlach(connector.name, op.key);
    const rows = zeilenAus(
      await sendeOperationsQuelle(quelle, req, context, isAdmin, { ohneBlaettern: nurErsteSeite }),
      op.fields,
      (b) => {
        nichtFlach = true;
        melde(b);
      }
    );
    // Named, not silent (reviewer N2): the debug text tells admins why `a.b` columns are empty.
    if (nichtFlach) text += ' — dotted fields not flattened (too many rows × fields)';
    if (nutzeCache) writeApiCache(key, rows, cacheSeconds);
    if (!collectDebug) return { rows };
    return {
      rows,
      debug: { text, values: [], durationMs: Date.now() - started, rowCount: rows.length },
    };
  } catch (err) {
    // Like the step: the message is neutral, the remote system's text is only in the parts
    // (ADR 0440 § 3) — `describeDataSourceError` appends it only for admins.
    if (!collectDebug) throw err;
    return {
      rows: null,
      debug: {
        text,
        values: [],
        durationMs: Date.now() - started,
        error: debugFehler(err),
        errorKind: classifyDataSourceError(err),
      },
    };
  }
}

/**
 * How long to wait for a foreign interface. Deliberately a named constant instead of
 * another env knob: the value should be generous enough for a slow remote system and
 * tight enough that a hanging service does not block the `/resolve` call. Before, there was
 * no limit at all — the source called a bare `fetch`.
 */
const REQUEST_TIMEOUT_MS = 20_000;

// `api`: read-only REST source. Endpoint/headers/body are token templates; SSRF guard as with the
// http_request step. JSON array → rows, a JSON object → one row. With `httpConnectorId` (N1)
// a reusable HTTP connector supplies base URL/auth/default headers — `endpoint` is then
// a relative path; without the ID the previous absolute URL path stays unchanged. Request build +
// rootPath/toRows are shared with server paging (`api-page.ts`) (`api-request.ts`).
//
// Dispatch runs through `performHttpRequest` — the same path as the `http_request` step (ADR
// 0106/0109). The source thereby inherits size limit, per-hop redirect check and time limit
// instead of having them a second time (or not at all).
registerDataSourceType(
  'api',
  async (dataSource, options) => {
    if (istOperationsQuelle(dataSource)) return runOperationSource(dataSource, options);
    const { context, isAdmin, collectDebug, bypassCache } = options;
    const started = Date.now();
    let text = 'GET';
    let req: BuiltApiRequest | null = null;

    try {
      req = await buildApiRequest(dataSource, context, isAdmin);
      if (req === null) return { rows: null, wartet: true };
      // The display version (ADR 0437): the debug text goes to admins (inspection mode,
      // element view) and via `test_data_source`/`debug_resolve_page` to the language model.
      text = `${req.method} ${req.secrets.displayUrl(req.url)}`;

      /**
       * Cache (ADR 0116, partly revised in ADR 0143).
       *
       * It hung on `collectDebug` — and thus also hit the **inspection mode**, which does not
       * want to bypass it at all: a hit was by construction never visible, and the mode showed something
       * the user never saw. Now bypassing is an intent of its own (`bypassCache`), which
       * the test run and the "frisch abrufen" (fetch fresh) button bring along; the mode reports
       * `cacheHit` instead.
       */
      const cacheSeconds = Number(dataSource['cacheSeconds'] ?? 0);
      const nutzeCache = !bypassCache && cacheSeconds > 0;
      const connectorId = dataSource['httpConnectorId'];
      const key = nutzeCache
        ? quellCacheSchluessel(
            context.app.APP_ID,
            req,
            typeof connectorId === 'number' ? await verbindungsStand(connectorId) : null
          )
        : '';
      if (nutzeCache) {
        const gespeichert = readApiCache(key);
        if (gespeichert) {
          if (!collectDebug) return { rows: gespeichert };
          return {
            rows: gespeichert,
            debug: {
              text,
              values: [],
              durationMs: Date.now() - started,
              rowCount: gespeichert.length,
              cacheHit: true,
            },
          };
        }
      }

      // A 401 with a fetched token: retry once with a fresh one (ADR 0435). No waiting time
      // on throttling — a page load should fail fast (ADR 0436).
      const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const gebaut = req;
      const res = await sendWithAuthRenewal(gebaut, (headers) =>
        performHttpRequest({
          url: gebaut.url,
          method: gebaut.method,
          headers,
          ...(gebaut.body !== undefined ? { body: gebaut.body } : {}),
          ...(gebaut.allowHosts ? { allowHosts: gebaut.allowHosts } : {}),
          responseAs: 'json',
          signal,
        })
      );

      // Check first, then read: a rejected request is not a row (ADR 0112).
      const failure = readApiFailureParts({
        status: res.status,
        ok: res.ok,
        body: res.body,
        errorPath: dataSource['errorPath'] as string | undefined,
        redact: (t) => gebaut.secrets.redact(t),
      });
      // Neutral, the plain text only in the parts (ADR 0443) — as with the `connector_call` step.
      if (failure) throw apiQuellFehler(failure, isAdmin);

      // Optional `rootPath`: pull the row array out of a nested/envelope response.
      // A secret of the request that the remote system reflects back (a follow-up address including
      // key) is never payload — it is scrubbed before the rows reach viewer, cache
      // or assistant (ADR 0437).
      const rows = gebaut.secrets.redactData(
        toRows(pickByPath(res.body, dataSource['rootPath'] as string | undefined))
      );
      // Only successes are stored: a rejected key that echoes for a minute
      // would be exactly the wrong information when fixing it.
      if (nutzeCache) writeApiCache(key, rows, cacheSeconds);
      if (!collectDebug) return { rows };
      return {
        rows,
        debug: { text, values: [], durationMs: Date.now() - started, rowCount: rows.length },
      };
    } catch (errRoh) {
      // Every exception — also one from further below — leaves the source without the request's
      // secrets: it ends up in log, error buffer, element error and debug (ADR 0437).
      const err = req ? req.secrets.redactError(errRoh) : errRoh;
      if (!collectDebug) throw err;
      return {
        rows: null,
        debug: {
          text,
          values: [],
          durationMs: Date.now() - started,
          error: debugFehler(err),
          errorKind: classifyDataSourceError(err),
        },
      };
    }
    // `deferInitialLoad` (last argument): external HTTP is the only source with
    // unpredictable latency — it should not block the page load; the viewer fetches it
    // afterwards via `/resolve` (ADR 0097).
  },
  { deferInitialLoad: true }
);
