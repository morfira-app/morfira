import type { ContextTree } from '@morfira/types';
import { resolveTokens } from '@morfira/token-resolver';
import { resolveSecretRefs } from '../../secrets/service.js';
import {
  loadHttpConnector,
  buildHttpRequest,
  resolveJsonTokens,
  withQuery,
  RequestSecrets,
} from '../../http-connectors/index.js';
import type { AuthSession, HttpRequestOverlay } from '../../http-connectors/index.js';
import { stripEmptyQueryParams } from './query-params.js';
import type { ApiFailureParts } from './api-failure.js';
import { AppError } from '../../../middleware/error-handler.js';
import { SchrittFehler } from '../../schritt-fehler.js';
import { ueberschreiberDerFreienQuelle } from '@morfira/builder-shared';
import { adresseMitMethodenParameter } from '@morfira/zod-schemas';

/**
 * The error of a rejected response (ADR 0112, ADR 0443): the **message is neutral** (status or
 * kind), what the remote system said is only in the parts (`gegenstelle`) — the same design as
 * for the `connector_call` step (ADR 0440 § 3). Until here the message carried the plain text, and every
 * exit that passed it on gave it to everyone: the server paging of a table and the
 * user assistant (`query_view`) also to viewers. If the source runs for an admin, it stays
 * with the previous information (status including message).
 */
export function apiQuellFehler(f: ApiFailureParts, isAdmin: boolean): AppError {
  // An admin gets the information as before; the error arises here from the view of the one for whom
  // the source runs (page, paging, assistant) — and for everyone else carries the plain text only separately.
  if (isAdmin) return new AppError(502, 'DATA_SOURCE_ERROR', f.text);
  return new SchrittFehler(502, 'DATA_SOURCE_ERROR', f.neutral, {
    art: 'source_failed',
    teile: { status: f.status },
    ...(f.gegenstelle !== undefined ? { gegenstelle: f.gegenstelle } : {}),
  });
}

/**
 * Resolves the `queryParams` values (secrets like tokens, exactly as with the headers) and returns the
 * pairs — or **`null`** if a value still carries an unresolved token.
 *
 * The `null` is the same brake as in the address: as long as nobody has entered anything, there is
 * nothing to fetch. It has to apply **here**, before encoding — afterwards `${…}` would long since have become
 * `%24%7B…`, and the check on the finished address would come to nothing.
 *
 * `skipEmpty` decides about empty values, with the same meaning as `skipEmptyQuery` in the
 * address: an empty filter should mean "no filter" and not "empty string".
 *
 * **With `skipEmpty` an unresolved token no longer brakes either.** Whoever sets the switch
 * declares each of these parameters optional — then "has no value yet" is the same as
 * "is empty": not set. Without this distinction an optional filter via an
 * input field cannot be built at all: a select field with the default "All" has the initial value `''`,
 * and an **empty** initial value is deliberately not prefilled on the server (ADR 0161, so that
 * `/traces/${…}` keeps waiting instead of asking for `/traces/`). On first load the
 * placeholder was still in the parameter, the source did not even ask — and the list, which was
 * complete without a filter, stayed empty. That is exactly how the monitoring's run list
 * disappeared on 2026-09-21, when it got its three filters.
 *
 * The brake stays where it belongs: in the **address** (a path without a value is a different
 * address) and in every `queryParams` **without** this switch.
 */
export async function resolveQueryParams(
  raw: Record<string, string> | undefined,
  resolveValue: (value: string) => Promise<string>,
  skipEmpty: boolean
): Promise<Record<string, string> | null> {
  const out: Record<string, string> = {};
  for (const [key, template] of Object.entries(raw ?? {})) {
    if (key === '') continue; // a still empty editor row is not a parameter
    const value = await resolveValue(template);
    if (value.includes('${')) {
      if (!skipEmpty) return null;
      continue; // optional parameter without a value — not set, not braked
    }
    if (value === '' && skipEmpty) continue;
    out[key] = value;
  }
  return out;
}

/** The effective HTTP request of an `api` data source (connector **or** absolute URL path). */
export interface BuiltApiRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body: string | undefined;
  /** F2: per-connector SSRF allowlist (only the connector path sets it). */
  allowHosts: string[] | undefined;
  /** Fetched token (only connector with `oauth2_client`, ADR 0435) — sent via `sendWithAuthRenewal`. */
  auth?: AuthSession;
  /**
   * What is secret about this request (ADR 0437): the connector's login and every resolved
   * `${secret:…}` — also from `queryParams` and headers of the source itself. `url` belongs only to the
   * dispatch; debug output and messages use `secrets.displayUrl(url)` or `secrets.redact`.
   */
  secrets: RequestSecrets;
}

/**
 * Builds the request of an `api` data source: `httpConnectorId` ⇒ base URL/auth/headers from the
 * connector (endpoint = relative path), otherwise absolute URL. Resolves `${secret:…}` + tokens and,
 * with `skipEmptyQuery`, removes empty query parameters (F6). Returns `null` if without a connector
 * no endpoint is set (nothing to query). Shared by the `api` source and server paging.
 */
export async function buildApiRequest(
  dataSource: Record<string, unknown>,
  context: ContextTree,
  isAdmin: boolean
): Promise<BuiltApiRequest | null> {
  // What the source resolves itself (`queryParams`, headers, body without a connector) is captured by this
  // catcher; the connector build is caught by `buildHttpRequest` itself (ADR 0437). An exception from the
  // build only goes out sanitized — the caller does not have any `secrets` yet.
  // No method override (second round, N2): even a stored source that arose before the rule
  // does not send — the reading fetch would become a different one at the recipient.
  const funde = ueberschreiberDerFreienQuelle(dataSource);
  if (funde.length > 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `data source: "${funde.join(', ')}" overrides the method at the receiver — not sent`
    );
  }
  const secrets = new RequestSecrets();
  let gebaut: BuiltApiRequest | null;
  try {
    gebaut = await baueApiRequest(dataSource, context, isAdmin, secrets);
  } catch (err) {
    throw secrets.redactError(err);
  }
  // The **resolved** address (final round R2): the endpoint is resolved raw (existing behavior — the
  // encoding path is `queryParams`), so a viewer value `a&_method=DELETE` ends up in the query.
  // Then nothing goes out.
  if (gebaut && adresseMitMethodenParameter(gebaut.url)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'data source: the resolved address carries "_method", which overrides the method at the receiver — not sent'
    );
  }
  return gebaut;
}

async function baueApiRequest(
  dataSource: Record<string, unknown>,
  context: ContextTree,
  isAdmin: boolean,
  secrets: RequestSecrets
): Promise<BuiltApiRequest | null> {
  const resolveRaw = async (raw: string): Promise<string> =>
    resolveTokens(await resolveSecretRefs(raw, context.app.APP_ID), context, isAdmin);
  const resolveValue = secrets.track(resolveRaw);

  let url: string;
  let method: 'GET' | 'POST';
  let headers: Record<string, string> = {};
  let body: string | undefined;
  let allowHosts: string[] | undefined;
  let auth: BuiltApiRequest['auth'];

  const skipEmpty = Boolean(dataSource['skipEmptyQuery']);
  const queryParams = await resolveQueryParams(
    dataSource['queryParams'] as Record<string, string> | undefined,
    resolveValue,
    skipEmpty
  );
  if (queryParams === null) return null;

  const httpConnectorId = dataSource['httpConnectorId'] as number | undefined;
  if (httpConnectorId) {
    const connector = await loadHttpConnector(context.app.APP_ID, httpConnectorId, {
      activeOnly: true,
    });
    const overlay: HttpRequestOverlay = {
      method: dataSource['method'] === 'POST' ? 'POST' : 'GET',
    };
    const rawPath = dataSource['endpoint'];
    if (typeof rawPath === 'string' && rawPath.length > 0) overlay.path = rawPath;
    if (Object.keys(queryParams).length > 0) overlay.query = queryParams;
    if (dataSource['headers']) overlay.headers = dataSource['headers'] as Record<string, string>;
    if (dataSource['body'] !== undefined) overlay.body = dataSource['body'];
    const built = await buildHttpRequest(connector.config, overlay, resolveRaw, resolveRaw, {
      connectorId: connector.id,
    });
    secrets.absorb(built.secrets);
    url = built.url;
    method = built.method;
    headers = built.headers;
    body = built.body;
    allowHosts = connector.config.allowPrivateHosts;
    auth = built.auth;
  } else {
    const endpoint = resolveTokens(
      (dataSource['endpoint'] as string | undefined) ?? '',
      context,
      isAdmin
    );
    if (!endpoint) return null;
    // The brake has to apply **here**, on the raw path: `withQuery` builds via `new URL()` and returns
    // `toString()` — which turns `${` into `%24%7B`, and the check further below comes to
    // nothing. It only became visible when a source had both: token in the path AND
    // `queryParams`. Without parameters `withQuery` did not run at all, which is why the old spot held.
    if (endpoint.includes('${')) return null;
    method = dataSource['method'] === 'POST' ? 'POST' : 'GET';
    for (const [k, v] of Object.entries((dataSource['headers'] ?? {}) as Record<string, string>)) {
      headers[k] = await resolveValue(v);
    }
    url = withQuery(endpoint, queryParams);
    if (method === 'POST' && dataSource['body'] !== undefined) {
      // As with the connector path: the body is part of the request, so its tokens are resolved.
      body = JSON.stringify(await resolveJsonTokens(dataSource['body'], resolveValue));
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
    }
  }

  if (dataSource['skipEmptyQuery']) url = stripEmptyQueryParams(url);
  // A token that nobody could resolve stays literally in place (`${params.note_id}`). In an
  // address that means: there is nothing to fetch yet — e.g. an editor whose note is not yet
  // chosen. Without this brake the token goes to the remote system as an identifier, and the page
  // shows a validation error instead of "empty". Only the address, not the body: in text
  // `${…}` can legitimately occur (a note about tokens).
  if (url.includes('${')) return null;
  return { url, method, headers, body, allowHosts, secrets, ...(auth ? { auth } : {}) };
}

/** Descends a dot path into a parsed JSON value (e.g. `data.items`). */
export function pickByPath(value: unknown, path: string | undefined): unknown {
  if (!path) return value;
  let cur = value;
  for (const seg of path.split('.')) {
    cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[seg] : undefined;
  }
  return cur;
}

/** Normalizes a value into rows: array → rows, an object → one row, otherwise empty. */
export function toRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
}

/** Appends query parameters to a URL (respects an existing `?`). */
export function appendQuery(url: string, params: Record<string, string>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== '');
  if (entries.length === 0) return url;
  const qs = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return url.includes('?') ? `${url}&${qs}` : `${url}?${qs}`;
}
