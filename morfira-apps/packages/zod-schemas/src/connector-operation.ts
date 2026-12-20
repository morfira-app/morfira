import { z } from 'zod';

import { httpPaginateSchema } from './action.js';
import {
  METHOD_OVERRIDE_HEADERS,
  METHOD_OVERRIDE_PARAM,
  hatSteuerzeichen,
} from './methoden-ueberschreiber.js';
import { POLL_MARKER_PARAM_TYPES, pollStateSchema } from './workflow-abfrage.js';

/**
 * Operations on the HTTP connector (ADR 0439).
 *
 * Until now a connector was only a **connection** (base address, login, releases); what the
 * counterpart can do was known to nobody except the builder, who copied path, field names and body shape
 * anew from the documentation in every `http_request` step. An operation is exactly **one**
 * call (E2) as data: path, method, typed parameters, body template, where the rows are and
 * where the counterpart puts its error message. It is executed by the `connector_call` step
 * (ADR 0440) via the same dispatch as `http_request` — no code per connector.
 *
 * **What an operation never contains:** a secret and an address outside the connector. The path
 * is relative, without placeholders except `{param}`, without query and without `${…}`; constant headers are
 * literal; body and query templates know only `${param.<key>}`. This keeps the request on the
 * origin of the connector (ADR 0164/0436), and a `${secret:…}` cannot even
 * appear in an operation.
 */

/** Value types of a parameter — they decide how a value is read and inserted (Ä7). */
export const CONNECTOR_PARAM_TYPES = [
  'text',
  'number',
  'boolean',
  'date',
  'datetime',
  'select',
  'json',
  'list',
] as const;
export type ConnectorParamType = (typeof CONNECTOR_PARAM_TYPES)[number];

/** Where a value lands: path segment, query parameter, header or body. */
export const CONNECTOR_PARAM_LOCATIONS = ['path', 'query', 'header', 'body'] as const;
export type ConnectorParamLocation = (typeof CONNECTOR_PARAM_LOCATIONS)[number];

/**
 * Output format for `date`/`datetime` (Ä11): `date` = `YYYY-MM-DD`, `iso-offset` = local time with
 * offset (`2026-11-12T10:00:00+01:00`), `local` = local time without offset (the time zone is fixed in the
 * body, Graph `{ dateTime, timeZone }`), `utc` = `2026-11-12T09:00:00Z`. Local time is that of the
 * platform (`Europe/Berlin`, ADR 0259).
 */
export const CONNECTOR_DATE_FORMATS = ['date', 'iso-offset', 'local', 'utc'] as const;
export type ConnectorDateFormat = (typeof CONNECTOR_DATE_FORMATS)[number];

/**
 * Encoder for values in query languages (Ä12): `jql-string` puts the value in as a JQL string in
 * double quotation marks (`\` and `"` escaped), `odata-string` as an OData literal in single ones
 * (`'` doubled) — for a list each element, separated by `, `. `raw` inserts the value
 * explicitly unchanged: the author makes the statement that they cannot change the query.
 */
export const CONNECTOR_ENCODERS = ['jql-string', 'odata-string', 'raw'] as const;
export type ConnectorEncoder = (typeof CONNECTOR_ENCODERS)[number];

/**
 * What an operation effects. In this cut (ADR 0440) only stored: `connector_call` counts for
 * oversight across the board as a side effect like `http_request`. Phase 4 (B8) reads `effect` to let a
 * purely reading call run without confirmation. Whoever sets `effect` makes the statement.
 */
export const CONNECTOR_EFFECTS = ['read', 'write', 'delete'] as const;
export type ConnectorEffect = (typeof CONNECTOR_EFFECTS)[number];

export const CONNECTOR_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** Key of an operation or a parameter: stable, `snake_case` — steps refer to it. */
const KEY_RE = /^[a-z][a-z0-9_]{0,59}$/;
const KEY_MESSAGE = 'key: lower-case letters, digits and underscore, starting with a letter';

/** A header name per RFC 9110 (`token`). */
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

/**
 * Headers that an operation may not set: login belongs to the connector (it wins anyway,
 * but a literal `Authorization` would be a secret in the operation), and framing headers
 * are determined by the dispatch.
 */
export const RESERVED_OPERATION_HEADERS = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  // Method overrides (ADR 0444, correction M1): with them a `GET` that “reads” becomes
  // a `DELETE` at the recipient — binding the effect to the method would lead nowhere.
  ...METHOD_OVERRIDE_HEADERS,
] as const;

/** Maximum number of parts of a field path (`fields.status.name` has three). */
export const MAX_FELD_TEILE = 8;

/** A placeholder `${…}` — in an operation allowed only as `${param.<key>}` (or `${item}`). */
const PLATZHALTER_RE = /\$\{([^}]*)\}/g;

/** The parameters a template points to (`${param.<key>}`), including the disallowed placeholders. */
export function templateParamRefs(text: string): { keys: string[]; invalid: string[] } {
  const keys: string[] = [];
  const invalid: string[] = [];
  for (const m of text.matchAll(PLATZHALTER_RE)) {
    const inner = (m[1] ?? '').trim();
    const ref = /^param\.([a-z][a-z0-9_]*)$/.exec(inner);
    if (ref?.[1]) keys.push(ref[1]);
    else invalid.push(m[0]);
  }
  return { keys, invalid };
}

/** All strings of a JSON template (leaves and keys), recursively. */
function strings(value: unknown, out: { leaves: string[]; keys: string[] }): void {
  if (typeof value === 'string') out.leaves.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.keys.push(k);
      strings(v, out);
    }
  }
}

/** The `{name}` placeholders of a path. */
export function pathPlaceholders(path: string): string[] {
  return [...path.matchAll(/\{([^}]*)\}/g)].map((m) => m[1] ?? '');
}

/**
 * A finding of the schema with a **code** and parts (`params.code`, `params.*`) — the UI
 * turns it into a sentence at the field (`connectorOps.issue.<code>`); the English `message` remains
 * for server messages and logs.
 */
function befund(
  ctx: z.RefinementCtx,
  path: (string | number)[],
  code: string,
  message: string,
  teile: Record<string, string | number> = {}
): void {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, message, params: { code, ...teile } });
}

const paramDefaultSchema = z.union([
  z.string().max(4000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(1000)).max(100),
]);

const DATUM_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ZEITPUNKT_RE =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;
/** A number in machine notation — no `0x10`, no `1e`, no spaces. */
export const DEZIMALZAHL_RE = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/;

/** Does the preset fit the type? Otherwise every run would fail, instead of saving telling it. */
function vorgabePasst(p: {
  type: ConnectorParamType;
  default?: unknown;
  options?: string[] | undefined;
}): boolean {
  const d = p.default;
  if (d === undefined) return true;
  switch (p.type) {
    case 'number':
      return (
        (typeof d === 'number' && Number.isFinite(d)) ||
        (typeof d === 'string' && DEZIMALZAHL_RE.test(d))
      );
    case 'boolean':
      return typeof d === 'boolean' || d === 'true' || d === 'false';
    case 'date':
      return typeof d === 'string' && DATUM_RE.test(d);
    case 'datetime':
      return typeof d === 'string' && ZEITPUNKT_RE.test(d);
    case 'select':
      return typeof d === 'string' && (p.options ?? []).includes(d);
    case 'list':
      return Array.isArray(d) || typeof d === 'string';
    case 'json':
      if (typeof d !== 'string') return true;
      try {
        JSON.parse(d);
        return true;
      } catch {
        return false;
      }
    default:
      return typeof d === 'string' || typeof d === 'number' || typeof d === 'boolean';
  }
}

export const connectorOperationParamSchema = z
  .object({
    key: z.string().regex(KEY_RE, KEY_MESSAGE),
    label: z.string().max(120).optional(),
    description: z.string().max(500).optional(),
    in: z.enum(CONNECTOR_PARAM_LOCATIONS),
    /**
     * Name at the target (query parameter, header, field of the flat body) — if missing, `key` applies. For
     * `path` it does not exist: the placeholder in the path is named like the parameter (`{schluessel}`).
     */
    name: z.string().min(1).max(200).optional(),
    type: z
      .enum(CONNECTOR_PARAM_TYPES, {
        errorMap: (_issue, ctx) => ({
          message:
            ctx.data === 'file'
              ? "type 'file' is not part of operations — files go through http_request (multipart)"
              : `type must be one of ${CONNECTOR_PARAM_TYPES.join(', ')}`,
        }),
      })
      .default('text'),
    required: z.boolean().optional(),
    /** Preset when the step names no value (Ä5) — must fit type and options. */
    default: paramDefaultSchema.optional(),
    /** Always the preset, not offered in the step form (Ä5) — e.g. Jira's `fields`. */
    fixed: z.boolean().optional(),
    /** Choice values for `select`. */
    options: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
    /** Output format for `date`/`datetime` (Ä11). */
    format: z.enum(CONNECTOR_DATE_FORMATS).optional(),
    /**
     * Encoder (Ä12): `jql-string`/`odata-string` turn the value — for `list` each element — into a
     * literal of the query language; `raw` explicitly says “deliberately raw”. Applies everywhere the value is inserted as
     * text. In a template with text next to it mandatory for `text` and `list`.
     */
    encode: z.enum(CONNECTOR_ENCODERS).optional(),
    /**
     * `list` only: shape per element (one level, `${item}` is the element) — “a@x.de, b@y.de”
     * becomes `[{ emailAddress: { address: "a@x.de" } }, …]` (Ä8). Without a template the list stays a
     * list of texts.
     */
    itemTemplate: z.unknown().optional(),
  })
  // Strict: a typo (`requried`) would otherwise vanish silently, and the parameter would be optional.
  .strict()
  .superRefine((p, ctx) => {
    const b = (path: string, code: string, message: string, teile: Record<string, string> = {}) =>
      befund(ctx, [path], code, message, teile);
    if (p.fixed && p.default === undefined)
      b('fixed', 'fixedNeedsDefault', 'a fixed parameter needs a default');
    if (p.type === 'select' && !p.options)
      b('options', 'selectNeedsOptions', 'a select parameter needs options');
    if (p.type !== 'select' && p.options)
      b('options', 'optionsOnlyForSelect', 'options are only for select');
    if (p.format && p.type !== 'date' && p.type !== 'datetime')
      b('format', 'formatOnlyForDate', 'format is only for date and datetime');
    if (p.encode && p.type === 'json')
      b('encode', 'encodeNotForJson', 'encode is not available for json');
    if (p.itemTemplate !== undefined && p.type !== 'list')
      b('itemTemplate', 'itemTemplateOnlyForList', 'itemTemplate is only for list');
    if (p.in === 'path' && p.name !== undefined)
      b('name', 'pathParamNoName', 'a path parameter is named by its key ({key} in the path)');
    if (p.in === 'path' && (p.type === 'list' || p.type === 'json'))
      b('type', 'pathParamType', 'a path parameter cannot be a list or json');
    if (
      (p.in === 'query' || p.in === 'body') &&
      (p.name ?? p.key).toLowerCase() === METHOD_OVERRIDE_PARAM
    )
      b(
        'name',
        'methodOverride',
        `'${METHOD_OVERRIDE_PARAM}' overrides the method at the receiver — not allowed`,
        {
          name: p.name ?? p.key,
        }
      );
    if (p.in === 'header') {
      const name = p.name ?? p.key;
      if (!HEADER_NAME_RE.test(name)) b('name', 'headerName', 'not a valid header name');
      if ((RESERVED_OPERATION_HEADERS as readonly string[]).includes(name.toLowerCase()))
        b('name', 'headerReserved', 'this header belongs to the connector or the transport', {
          name,
        });
      if (p.type === 'json') b('type', 'headerJson', 'a header parameter cannot be json');
    }
    if (!vorgabePasst(p))
      b(
        'default',
        p.type === 'select' ? 'defaultOption' : 'defaultType',
        p.type === 'select'
          ? 'the default is not one of the options'
          : `the default does not fit the type ${p.type}`,
        { type: p.type }
      );
    if (p.itemTemplate !== undefined) {
      const found = { leaves: [] as string[], keys: [] as string[] };
      strings(p.itemTemplate, found);
      const bad = [...found.leaves, ...found.keys].flatMap((s) =>
        [...s.matchAll(PLATZHALTER_RE)].map((m) => m[0]).filter((t) => t !== '${item}')
      );
      if (bad[0] !== undefined)
        b(
          'itemTemplate',
          'itemTemplatePlaceholder',
          `itemTemplate knows only \${item}, not ${bad[0]}`,
          {
            placeholder: bad[0],
          }
        );
    }
  });
export type ConnectorOperationParam = z.infer<typeof connectorOperationParamSchema>;

/**
 * Paging at the operation: like `paginate` on `http_request`, but **without** `itemsPath` — the place of the
 * rows is `resultPath` (Ä2, the same path twice was a superfluous field). `strict`, so that a
 * `itemsPath` brought along stands out instead of vanishing silently.
 */
export const connectorOperationPaginateSchema = httpPaginateSchema
  .omit({ itemsPath: true })
  .strict()
  .superRefine((p, ctx) => {
    const need = (field: string, value: unknown) => {
      if (value === undefined || value === '')
        befund(ctx, [field], 'pagingNeeds', `mode '${p.mode}' needs ${field}`, {
          mode: p.mode,
          field,
        });
    };
    if (p.mode === 'cursor') {
      need('nextPath', p.nextPath);
      need('cursorParam', p.cursorParam);
    }
    if (p.mode === 'nextUrl') need('nextPath', p.nextPath);
    if (p.mode === 'page') need('pageParam', p.pageParam);
    if (p.mode === 'offset') need('offsetParam', p.offsetParam);
  });

/** Constant headers of the operation (Ä4): literal, without secret, without placeholders. */
const operationHeadersSchema = z.record(z.string().max(2000)).superRefine((h, ctx) => {
  for (const [name, value] of Object.entries(h)) {
    if (!HEADER_NAME_RE.test(name)) befund(ctx, [name], 'headerName', 'not a valid header name');
    else if ((RESERVED_OPERATION_HEADERS as readonly string[]).includes(name.toLowerCase()))
      befund(
        ctx,
        [name],
        'headerReserved',
        'this header belongs to the connector or the transport',
        {
          name,
        }
      );
    if (value.includes('${'))
      befund(
        ctx,
        [name],
        'headerConstant',
        'operation headers are constant — no ${…} (a value goes through a header parameter)'
      );
    if (/[\r\n]/.test(value))
      befund(ctx, [name], 'headerLineBreak', 'a header value cannot contain a line break');
    else if (hatSteuerzeichen(value))
      befund(ctx, [name], 'controlChar', 'a header value contains a control or bidi character');
  }
});

/**
 * Which effect fits which method (ADR 0439, correction): `DELETE` always deletes; `PUT`/`PATCH`
 * never read; `GET` never deletes. `POST` stays free — search endpoints (Jira `search` as POST, Graph
 * `$batch`) read via `POST`, others write or delete with it.
 */
export function effectFitsMethod(effect: ConnectorEffect, method: string): boolean {
  if (method === 'DELETE') return effect === 'delete';
  if (method === 'PUT' || method === 'PATCH') return effect !== 'read';
  if (method === 'GET') return effect !== 'delete';
  return true;
}

/** Headers whose value may be a result (K10): harmless, without login or session. */
export const CONNECTOR_RESULT_HEADERS = ['location', 'content-location', 'etag'] as const;

/**
 * What `resultHeader` delivers (acceptance N2): `whole` the whole header (default), `lastSegment` the
 * last path segment of the address in it, decoded — the identifier of what was created, where a
 * counterpart names it only as an address (`Location: …/users/4f2a-…` with Keycloak).
 */
export const CONNECTOR_RESULT_HEADER_PARTS = ['whole', 'lastSegment'] as const;
export type ConnectorResultHeaderPart = (typeof CONNECTOR_RESULT_HEADER_PARTS)[number];

/** Is the parameter populated on every call — required or preset? */
function immerBelegt(p: Pick<ConnectorOperationParam, 'required' | 'default'>): boolean {
  return p.required === true || p.default !== undefined;
}

/** Exactly one placeholder and nothing else — then the field is the value, not a text template. */
const NUR_PLATZHALTER_RE = /^\$\{param\.[a-z][a-z0-9_]*\}$/;

/** A text template that drops out entirely if its only — optional — parameter is empty. */
export interface EntfallendeVorlage {
  /** `query`: a query template; `body`: a leaf of the body template. */
  ort: 'query' | 'body';
  /** Name of the query template or path of the body leaf (`fields.summary`). */
  name: string;
  /** The optional parameter it hangs on. */
  param: string;
}

/**
 * The text templates of an operation that drop out **together with their fixed text** when their only
 * parameter is empty (N-M2). The schema allows exactly **one** optional parameter in a template
 * (several: `templateOptionalMix`) — on purpose, because “no filter without a search term” is often wanted.
 * It is dangerous when the template carries a fixed condition (`project = ABC AND text ~ …`): without a
 * value the condition drops out too, and the search runs over everything. The editor and the test run therefore show
 * this consequence visibly; a fixed condition belongs on a required parameter or in its
 * own template. A field that is **exactly** one placeholder does not count — there dropping out is the
 * expected effect (Ä6).
 */
export function entfallendeVorlagen(op: {
  params: ReadonlyArray<Pick<ConnectorOperationParam, 'key' | 'required' | 'default'>>;
  query?: Record<string, string> | undefined;
  body?: unknown;
}): EntfallendeVorlage[] {
  const byKey = new Map(op.params.map((p) => [p.key, p]));
  const out: EntfallendeVorlage[] = [];
  const pruefe = (tpl: string, ort: EntfallendeVorlage['ort'], name: string) => {
    if (NUR_PLATZHALTER_RE.test(tpl)) return;
    const keys = [...new Set(templateParamRefs(tpl).keys)];
    const k = keys[0];
    if (keys.length !== 1 || k === undefined) return;
    const p = byKey.get(k);
    if (p && !immerBelegt(p)) out.push({ ort, name, param: k });
  };
  for (const [name, tpl] of Object.entries(op.query ?? {})) pruefe(tpl, 'query', name);
  const gehe = (v: unknown, pfad: string) => {
    if (typeof v === 'string') pruefe(v, 'body', pfad);
    else if (Array.isArray(v)) v.forEach((x, i) => gehe(x, pfad ? `${pfad}.${i}` : String(i)));
    else if (v !== null && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) gehe(x, pfad ? `${pfad}.${k}` : k);
  };
  gehe(op.body, '');
  return out;
}

export const connectorOperationSchema = z
  .object({
    key: z.string().regex(KEY_RE, KEY_MESSAGE),
    label: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    effect: z.enum(CONNECTOR_EFFECTS),
    method: z.enum(CONNECTOR_METHODS),
    /**
     * Path on the base address of the connector, with `{key}` for path parameters. No origin, no
     * query (that belongs in `params`/`query`), no `${…}`.
     */
    path: z.string().min(1).max(2000),
    params: z.array(connectorOperationParamSchema).max(50).default([]),
    /** Constant headers (Ä4), e.g. `X-Atlassian-Token: no-check`, `Prefer: …`. */
    headers: operationHeadersSchema.optional(),
    /**
     * Query templates: name → text with `${param.<key>}` — for values composed from
     * several parameters (JQL, OData `$filter`, Ä12). A `query` parameter that a template
     * points to does not additionally stand in the address by itself.
     */
    query: z.record(z.string().max(4000)).optional(),
    /**
     * Body template (JSON) with `${param.<key>}`. A leaf that is **exactly** one placeholder gets
     * the typed value (number, boolean, list, object — Ä7); if an optional value is missing, its key
     * drops out and every sub-object or array whose placeholders are all missing (Ä6). Without a template
     * the `body` parameters form a flat object.
     */
    body: z.union([z.record(z.unknown()), z.array(z.unknown())]).optional(),
    /** Where the rows are in the response — also when paging (Ä2). A key with a dot is found (Ä1). */
    resultPath: z.string().min(1).max(200).optional(),
    /**
     * Result from a response header instead of the body (K10) — e.g. `location` after a `201`
     * without a body (Keycloak: the identifier of what was created stands only there). Harmless headers only.
     */
    resultHeader: z.enum(CONNECTOR_RESULT_HEADERS).optional(),
    /** Whole header or only the last path segment of the address in it, decoded (acceptance N2). */
    resultHeaderPart: z.enum(CONNECTOR_RESULT_HEADER_PARTS).optional(),
    paginate: connectorOperationPaginateSchema.optional(),
    /**
     * A **human** has confirmed that this `POST` only reads (ADR 0444, correction M1). Only with
     * `effect: read` and `POST`. Only then may a data source send it — on every page call,
     * without anyone clicking. The assistant does not set the field itself: `set_connector_operations`
     * demands a follow-up question with a code for it and removes it on every change of the operation.
     */
    readConfirmed: z.literal(true).optional(),
    /**
     * Do not send without a body (ADR 0447, correction round): if no field remains after insertion
     * (all optional values empty), the call fails with a clear message instead of sending `{}` —
     * Jira names “request body is missing” as an error, and an empty `PATCH` changes nothing.
     */
    requireBody: z.literal(true).optional(),
    /**
     * Recommendation for polling on a schedule (ADR 0445/0447): kind of state with its fields. The trigger's
     * dialog suggests it; the trigger's declaration is checked as always — the recommendation
     * is only a suggestion, no binding.
     */
    pollHint: pollStateSchema.optional(),
    /**
     * The recommendation comes from a **foreign** template file (ADR 0447 N3) — set only when
     * creating from a file, never taken over from a file; the trigger calls it “laut Datei” (per file).
     */
    pollHintLautDatei: z.literal(true).optional(),
    /**
     * Where the counterpart puts its error message (Ä3) — a list, because Jira has two places
     * (`errorMessages`, `errors`); lists and objects are joined into one text.
     */
    errorPaths: z.array(z.string().min(1).max(200)).max(10).optional(),
    /** Fields of a row — information for autocompletion and column suggestion, no check. */
    fields: z.array(z.string().min(1).max(200)).max(100).optional(),
  })
  // Strict: `bodyType: "multipart"` or `resultpath` would otherwise vanish silently.
  .strict()
  .superRefine((op, ctx) => {
    const b = (
      path: (string | number)[],
      code: string,
      message: string,
      teile: Record<string, string | number> = {}
    ) => befund(ctx, path, code, message, teile);

    // Path: relative, without query, without `${…}`, without empty and dot segments.
    if (!op.path.startsWith('/')) b(['path'], 'pathStart', 'path must start with /');
    if (/[?#\s]/.test(op.path))
      b(['path'], 'pathQuery', 'path has no query, fragment or whitespace — use query parameters');
    if (op.path.includes('${'))
      b(['path'], 'pathPlaceholder', 'path has no ${…} — use {key} placeholders');
    if (op.path.includes('//') || /(^|\/)\.\.?(\/|$)/.test(op.path))
      b(['path'], 'pathSegments', 'path must not contain empty or dot segments');
    // Control and bidi characters (second round, N4): `/x/\u202Eetirw/` would look like `/x/write/`
    // in the follow-up question — whoever agrees must be able to read what is sent.
    if (hatSteuerzeichen(op.path))
      b(['path'], 'controlChar', 'path contains a control or bidi character');
    // Fields of a row (second round, reviewer N2): flattening dot paths costs per part — tightly
    // limited: at most 8 parts, none empty.
    (op.fields ?? []).forEach((f, i) => {
      const teile = f.split('.');
      if (teile.length > MAX_FELD_TEILE || teile.some((t) => t === ''))
        b(
          ['fields', i],
          'fieldPath',
          `a field path has at most ${MAX_FELD_TEILE} parts, none of them empty`,
          { max: MAX_FELD_TEILE }
        );
    });

    if (!effectFitsMethod(op.effect, op.method))
      b(['effect'], 'effectMethod', `effect '${op.effect}' does not fit method ${op.method}`, {
        effect: op.effect,
        method: op.method,
      });

    const byKey = new Map<string, ConnectorOperationParam>();
    op.params.forEach((p, i) => {
      if (byKey.has(p.key))
        b(['params', i, 'key'], 'duplicateParam', `duplicate parameter key '${p.key}'`, {
          param: p.key,
        });
      byKey.set(p.key, p);
    });

    // Path placeholder ↔ path parameter, in both directions.
    const placeholders = pathPlaceholders(op.path);
    for (const name of placeholders) {
      const p = byKey.get(name);
      if (!p || p.in !== 'path')
        b(['path'], 'pathNoParam', `{${name}} has no path parameter '${name}'`, { name });
    }
    op.params.forEach((p, i) => {
      if (p.in !== 'path') return;
      if (!placeholders.includes(p.key))
        b(
          ['params', i, 'key'],
          'pathParamUnused',
          `path parameter '${p.key}' is not used in the path`,
          {
            param: p.key,
          }
        );
      if (!immerBelegt(p))
        b(
          ['params', i, 'required'],
          'pathParamRequired',
          'a path parameter must be required or have a default',
          {
            param: p.key,
          }
        );
    });

    // Targets twice (K3): header (constant or parameter, case does not matter), query name, flat body.
    const kopf = new Set(Object.keys(op.headers ?? {}).map((n) => n.toLowerCase()));
    const queryNamen = new Set<string>();
    const bodyNamen = new Set<string>();
    op.params.forEach((p, i) => {
      const ziel = p.name ?? p.key;
      if (p.in === 'header') {
        if (kopf.has(ziel.toLowerCase()))
          b(['params', i, 'name'], 'headerTwice', `header '${ziel}' is set twice`, { name: ziel });
        kopf.add(ziel.toLowerCase());
      } else if (p.in === 'query') {
        if (queryNamen.has(ziel))
          b(['params', i, 'name'], 'queryTwice', `query '${ziel}' is set twice`, { name: ziel });
        queryNamen.add(ziel);
      } else if (p.in === 'body' && op.body === undefined) {
        if (bodyNamen.has(ziel))
          b(['params', i, 'name'], 'bodyFieldTwice', `body field '${ziel}' is set twice`, {
            name: ziel,
          });
        bodyNamen.add(ziel);
      }
    });

    /**
     * A text template (query or a body leaf that is more than exactly one placeholder):
     * - several parameters in it must all be populated — otherwise with a missing optional
     *   part the required part would drop out too (`project = X AND labels = …` without a label ⇒ search over all
     *   projects). Exactly **one** optional parameter remains allowed: then the template drops out.
     * - `text` and `list` with text next to them need an explicit encoder (also `raw`).
     */
    const textVorlage = (tpl: string, path: (string | number)[]) => {
      const keys = [...new Set(templateParamRefs(tpl).keys)];
      const genauEiner = NUR_PLATZHALTER_RE.test(tpl);
      if (keys.length > 1) {
        const offen = keys.find((k) => {
          const p = byKey.get(k);
          return p !== undefined && !immerBelegt(p);
        });
        if (offen)
          b(
            path,
            'templateOptionalMix',
            `'${offen}' is optional — a template with several parameters needs all of them required or with a default`,
            { param: offen }
          );
      }
      if (!genauEiner) {
        for (const k of keys) {
          const p = byKey.get(k);
          if (p && (p.type === 'text' || p.type === 'list') && p.encode === undefined)
            b(
              path,
              'templateNeedsEncode',
              `'${k}' stands in a template with text around it — set encode jql-string or odata-string ` +
                `(raw only for values that never come from users: a value could rewrite the query)`,
              { param: k }
            );
          // JSON has no text image in a template (N-M1): `{"a":1}` in the middle of a JQL query is
          // neither literal nor value. JSON stays allowed as the **whole** value of a body leaf.
          if (p && p.type === 'json')
            b(
              path,
              'templateJsonInText',
              `'${k}' is json — it can only be the whole value of a body field, not part of a template with text around it`,
              { param: k }
            );
        }
      }
    };

    // Body: only `${param.<body parameter>}`, no placeholders in keys, no body for GET.
    const bodyParams = op.params.filter((p) => p.in === 'body');
    if (op.method === 'GET' && (op.body !== undefined || bodyParams.length > 0))
      b(['body'], 'getNoBody', 'a GET operation has no body');
    if (op.body !== undefined) {
      const found = { leaves: [] as string[], keys: [] as string[] };
      strings(op.body, found);
      if (found.keys.some((k) => k.includes('${')))
        b(['body'], 'bodyKeyPlaceholder', 'body keys are constant — no ${…} in a key');
      const used = new Set<string>();
      for (const leaf of found.leaves) {
        const { keys, invalid } = templateParamRefs(leaf);
        if (invalid[0] !== undefined)
          b(
            ['body'],
            'templatePlaceholder',
            `the body knows only \${param.<key>}, not ${invalid[0]}`,
            {
              placeholder: invalid[0],
            }
          );
        for (const k of keys) {
          used.add(k);
          const p = byKey.get(k);
          if (!p)
            b(['body'], 'templateUnknownParam', `\${param.${k}} has no parameter '${k}'`, {
              param: k,
            });
          else if (p.in !== 'body')
            b(['body'], 'templateWrongLocation', `\${param.${k}} is not a body parameter`, {
              param: k,
              location: 'body',
            });
        }
        if (keys.length > 0) textVorlage(leaf, ['body']);
      }
      bodyParams.forEach((p) => {
        if (!used.has(p.key))
          b(
            ['body'],
            'bodyParamUnused',
            `body parameter '${p.key}' is not used in the body template`,
            {
              param: p.key,
            }
          );
      });
    }

    // Query templates: only `query` parameters, no name twice with a single parameter.
    if (op.query) {
      const inTemplate = new Set<string>();
      for (const [name, tpl] of Object.entries(op.query)) {
        const { keys, invalid } = templateParamRefs(tpl);
        if (invalid[0] !== undefined)
          b(
            ['query', name],
            'templatePlaceholder',
            `a query template knows only \${param.<key>}, not ${invalid[0]}`,
            {
              placeholder: invalid[0],
            }
          );
        for (const k of keys) {
          inTemplate.add(k);
          const p = byKey.get(k);
          if (!p)
            b(['query', name], 'templateUnknownParam', `\${param.${k}} has no parameter '${k}'`, {
              param: k,
            });
          else if (p.in !== 'query')
            b(['query', name], 'templateWrongLocation', `\${param.${k}} is not a query parameter`, {
              param: k,
              location: 'query',
            });
        }
        textVorlage(tpl, ['query', name]);
      }
      for (const p of op.params) {
        if (p.in === 'query' && !inTemplate.has(p.key) && op.query[p.name ?? p.key] !== undefined)
          b(
            ['query'],
            'queryTwice',
            `query '${p.name ?? p.key}' is set twice (template and parameter)`,
            {
              name: p.name ?? p.key,
            }
          );
      }
    }

    if (op.requireBody && op.method === 'GET')
      b(['requireBody'], 'requireBodyGet', 'requireBody makes no sense for GET');
    if (op.pollHint && op.effect !== 'read')
      b(['pollHint'], 'pollHintNotRead', 'only a reading operation can be polled');
    // The recommendation must fit the operation — the same rules as the trigger's declaration
    // (ADR 0445, `collectPollTriggerProblems`), otherwise the trigger would take over something unusable (N3).
    const hint = op.pollHint;
    if (hint?.kind === 'timestamp') {
      const p = op.params.find((x) => x.key === hint.param);
      if (!p || p.fixed)
        b(
          ['pollHint', 'param'],
          'pollHintParam',
          'the marker parameter is not an open parameter of this operation',
          {
            param: hint.param,
          }
        );
      else if (!(POLL_MARKER_PARAM_TYPES as readonly string[]).includes(p.type))
        b(
          ['pollHint', 'param'],
          'pollHintParamType',
          'the marker parameter cannot carry a timestamp',
          {
            param: p.key,
          }
        );
    }
    if (op.pollHint?.kind === 'delta' && op.pollHint.deltaParam !== undefined) {
      const p = op.params.find(
        (x) => x.key === (op.pollHint as { deltaParam?: string }).deltaParam
      );
      if (!p || p.fixed || ((p.required === true || p.in === 'path') && p.default === undefined))
        b(
          ['pollHint', 'deltaParam'],
          'pollHintParam',
          'the delta parameter must be an optional parameter of this operation',
          {
            param: String((op.pollHint as { deltaParam?: string }).deltaParam),
          }
        );
    }
    if (op.pollHint?.kind === 'delta' && op.paginate && op.paginate.mode !== 'nextUrl')
      b(['pollHint'], 'pollHintPaging', 'a delta recommendation needs paging by next address');
    if (op.pollHintLautDatei && !op.pollHint)
      b(['pollHintLautDatei'], 'pollHintLautDateiOhne', 'pollHintLautDatei without pollHint');
    // A preset of a body parameter would defeat `requireBody` — “set” would then always hold.
    if (op.requireBody && op.params.some((p) => p.in === 'body' && p.default !== undefined))
      b(
        ['requireBody'],
        'requireBodyDefault',
        'requireBody with a default on a body parameter would always send'
      );
    if (op.readConfirmed && (op.effect !== 'read' || op.method !== 'POST'))
      b(
        ['readConfirmed'],
        'readConfirmedOnlyPostRead',
        'readConfirmed is only for a POST with effect read'
      );
    for (const [k] of Object.entries(op.query ?? {}))
      if (k.toLowerCase() === METHOD_OVERRIDE_PARAM)
        b(
          ['query', k],
          'methodOverride',
          `'${METHOD_OVERRIDE_PARAM}' overrides the method at the receiver — not allowed`,
          {
            name: k,
          }
        );
    if (
      op.body &&
      !Array.isArray(op.body) &&
      Object.keys(op.body).some((k) => k.toLowerCase() === METHOD_OVERRIDE_PARAM)
    )
      b(
        ['body'],
        'methodOverride',
        `'${METHOD_OVERRIDE_PARAM}' overrides the method at the receiver — not allowed`,
        {
          name: METHOD_OVERRIDE_PARAM,
        }
      );
    if (op.resultHeaderPart !== undefined && op.resultHeader === undefined)
      b(
        ['resultHeaderPart'],
        'resultHeaderPartWithoutHeader',
        'resultHeaderPart needs resultHeader'
      );
    // An `ETag` is a version marker, not an address — its “last path segment” would be a
    // random piece of the marker (`W/"abc/def"` → `def"`). Only `Location`/`Content-Location` name
    // an address (ADR 0443, remainder from phase 2).
    if (op.resultHeaderPart === 'lastSegment' && op.resultHeader === 'etag')
      b(
        ['resultHeaderPart'],
        'resultHeaderPartNotAddress',
        'lastSegment is only for location and content-location — an etag is not an address',
        { header: op.resultHeader }
      );
    if (op.resultHeader && (op.resultPath !== undefined || op.paginate !== undefined))
      b(
        ['resultHeader'],
        'resultHeaderWithRows',
        'resultHeader cannot be combined with resultPath or paginate'
      );
  });
export type ConnectorOperation = z.infer<typeof connectorOperationSchema>;
/** The input form (before defaults) — for editor and templates. */
export type ConnectorOperationInput = z.input<typeof connectorOperationSchema>;

/** The operations of a connector: keys unique. */
export const connectorOperationsSchema = z
  .array(connectorOperationSchema)
  .max(200)
  .superRefine((ops, ctx) => {
    const seen = new Set<string>();
    ops.forEach((op, i) => {
      if (seen.has(op.key))
        befund(ctx, [i, 'key'], 'duplicateOperation', `duplicate operation key '${op.key}'`, {
          key: op.key,
        });
      seen.add(op.key);
    });
  });

/** The operation `key` of a connector descriptor — or `undefined`. */
export function findConnectorOperation(
  config: { operations?: ConnectorOperation[] | undefined } | null | undefined,
  key: string
): ConnectorOperation | undefined {
  return config?.operations?.find((op) => op.key === key);
}

/**
 * May a data source send this operation (ADR 0443, correction M1)? `GET` with `effect: read`;
 * a `POST` only if a human has confirmed that it reads (`readConfirmed`). One rule for
 * runtime, linter and UI.
 */
export function quelleDarfSenden(op: {
  effect: string;
  method: string;
  readConfirmed?: boolean | undefined;
}): boolean {
  if (op.effect !== 'read') return false;
  if (op.method === 'GET') return true;
  return op.method === 'POST' && op.readConfirmed === true;
}
