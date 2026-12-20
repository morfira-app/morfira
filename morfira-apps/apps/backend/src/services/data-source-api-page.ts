import type { ContextTree } from '@morfira/types';
import { performHttpRequest } from './http-fetch.js';
import { sendWithAuthRenewal } from './http-connectors/build.js';
import { readResponsePath } from './var-path.js';
import { readApiFailureParts } from './data-sources/sources/api-failure.js';
import {
  apiQuellFehler,
  buildApiRequest,
  appendQuery,
  pickByPath,
  toRows,
} from './data-sources/sources/api-request.js';
import {
  baueOperationsAnfrage,
  istOperationsQuelle,
  ladeOperationsQuelle,
  mitSeite,
  quellParameter,
  sendeOperationsQuelle,
  zeilenAus,
  meldeNichtFlach,
} from './data-sources/sources/api-operation.js';

/**
 * Server-side paging for the `api` data source (B3) — the REST counterpart to
 * `runPagedDataSourceQuery` (SQL). Builds the request like the `api` source, appends the paging
 * query parameters (names from `apiPaging`, default `limit`/`offset`), extracts the rows via
 * `rootPath` and the total count via `apiPaging.totalPath`. If the API does not return the total,
 * it is `-1` (unknown) → the pager shows next/previous without a page count. Sort/filter
 * are **not** pushed down (that is up to the respective API), unlike the SQL path.
 */
export interface ApiPagingConfig {
  limitParam?: string;
  offsetParam?: string;
  totalPath?: string;
}

/** How long to wait for the remote system — the same value as for the `api` source. */
const REQUEST_TIMEOUT_MS = 20_000;

export async function runPagedApiQuery(
  dataSource: Record<string, unknown> | null,
  context: ContextTree,
  isAdmin: boolean,
  opts: { limit: number; offset: number }
): Promise<{ rows: unknown[]; total: number } | null> {
  if (!dataSource) return null;
  if (istOperationsQuelle(dataSource)) {
    return runPagedOperationQuery(dataSource, context, isAdmin, opts);
  }
  const req = await buildApiRequest(dataSource, context, isAdmin);
  if (req === null) return null;

  const paging = (dataSource['apiPaging'] ?? {}) as ApiPagingConfig;
  const url = appendQuery(req.url, {
    [paging.limitParam ?? 'limit']: String(opts.limit),
    [paging.offsetParam ?? 'offset']: String(opts.offset),
  });

  /*
   * The same dispatch as the `api` source (ADR 0112/0170): hop check, size limit, time limit.
   * Before, paging called `fetch` bare — the SSRF guard only saw the start address, and via the
   * user assistant (`query_view`) this path was already reachable for `viewer`.
   */
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let res: Awaited<ReturnType<typeof performHttpRequest>>;
  try {
    res = await sendWithAuthRenewal(req, (headers) =>
      performHttpRequest({
        url,
        method: req.method,
        headers,
        ...(req.body !== undefined ? { body: req.body } : {}),
        ...(req.allowHosts ? { allowHosts: req.allowHosts } : {}),
        responseAs: 'json',
        signal,
      })
    );
  } catch (err) {
    // Continue without the request's secrets (ADR 0437) — via `query_view` the error reaches
    // the user assistant and thus the language model.
    throw req.secrets.redactError(err);
  }
  // A rejected request is not a row — the same decision as for the `api` source.
  const failure = readApiFailureParts({
    status: res.status,
    ok: res.ok,
    body: res.body,
    errorPath: dataSource['errorPath'] as string | undefined,
    redact: (t) => req.secrets.redact(t),
  });
  // Neutral — the remote system's plain text only in the parts (ADR 0443). Up to here this answer went
  // via the paging route and the user assistant also to viewers.
  if (failure) throw apiQuellFehler(failure, isAdmin);
  const parsed = res.body;

  // Secrets echoed back from the request are not payload (ADR 0437) — via `query_view`
  // the rows reach the user assistant.
  const rows = req.secrets.redactData(
    toRows(pickByPath(parsed, dataSource['rootPath'] as string | undefined))
  );
  const totalRaw = paging.totalPath ? pickByPath(parsed, paging.totalPath) : undefined;
  const total = Number(totalRaw);
  return { rows, total: Number.isFinite(total) && total >= 0 ? total : -1 };
}

/**
 * Server paging of an **operation** as a source (ADR 0443): the same request as when loading, plus
 * `limit`/`offset` (names from `apiPaging`); the operation's own paging is dropped — the page decides
 * the table. Rows from the operation's result path, the total from `totalPath`.
 */
async function runPagedOperationQuery(
  dataSource: Record<string, unknown>,
  context: ContextTree,
  isAdmin: boolean,
  opts: { limit: number; offset: number }
): Promise<{ rows: unknown[]; total: number } | null> {
  const quelle = await ladeOperationsQuelle(dataSource, context.app.APP_ID);
  const basis = baueOperationsAnfrage(quelle.op, quellParameter(dataSource), context, isAdmin);
  if (basis === null) return null;
  const paging = (dataSource['apiPaging'] ?? {}) as ApiPagingConfig;
  const limitParam = paging.limitParam ?? 'limit';
  const offsetParam = paging.offsetParam ?? 'offset';
  // Only what the operation declares is sent (post-acceptance for ADR 0446): `query_view` appended
  // `limit=10&offset=0` to every operation — parameters that no human released for them. If
  // the operation knows both as query parameters, the server pages; otherwise it is limited in memory.
  const deklariert = (name: string) =>
    (quelle.op.params ?? []).some((p) => p.in === 'query' && (p.name ?? p.key) === name);
  const serverSeitig = deklariert(limitParam) && deklariert(offsetParam);
  const req = serverSeitig
    ? mitSeite(basis, { limitParam, offsetParam, limit: opts.limit, offset: opts.offset })
    : basis;
  const result = await sendeOperationsQuelle(quelle, req, context, isAdmin, {
    ohneBlaettern: true,
  });
  const alle = zeilenAus(
    result,
    quelle.op.fields,
    meldeNichtFlach(quelle.connector.name, quelle.op.key)
  );
  if (!serverSeitig) {
    // Limited in memory: the rows of the response are known — their number is the total of the table
    // (post-acceptance round 3). If the remote system delivers page by page without the operation
    // declaring paging, further rows are missing; the source editor says so beforehand.
    return { rows: alle.slice(opts.offset, opts.offset + opts.limit), total: alle.length };
  }
  const totalRaw = paging.totalPath ? readResponsePath(result.body, paging.totalPath) : undefined;
  const total = Number(totalRaw);
  return { rows: alle, total: Number.isFinite(total) && total >= 0 ? total : -1 };
}
