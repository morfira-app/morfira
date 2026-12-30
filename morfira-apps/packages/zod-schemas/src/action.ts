import { z } from 'zod';

import {
  E_INVOICE_FORMATS,
  E_INVOICE_READ_VALIDATION_MODES,
  E_INVOICE_VALIDATION_MODES,
} from './e-invoice.js';
import { solverEngineSchema } from './solver.js';
import { appRoleSchema } from './rbac.js';
import { actionWebhookSchema, ohneLeereWebhookDeklaration } from './action-webhook.js';

/**
 * Action engine (phase 8). An action is a named, reusable step list of an app. Step types are
 * modeled as a discriminated union — new step types are data (schema + registered handler), not an
 * engine special case (analogous to the element registry).
 */

export const stepErrorModeSchema = z.enum(['abort', 'skip', 'retry']);
export type StepErrorMode = z.infer<typeof stepErrorModeSchema>;

const baseStepSchema = z.object({
  name: z.string().optional(),
  onError: stepErrorModeSchema.default('abort'),
  retryMax: z.number().int().positive().max(10).optional(),
});

/** `query`: parameterized SELECT query; result rows land under `${vars.resultKey}`. */
export const queryStepSchema = baseStepSchema.extend({
  type: z.literal('query'),
  query: z.string().min(1),
  resultKey: z.string().min(1),
  connectorId: z.number().int().positive().optional(), // Phase 9 (external source)
});

/** `write`: parameterized INSERT/UPDATE/DELETE; affected row count under `${vars.resultKey}`. */
export const writeStepSchema = baseStepSchema.extend({
  type: z.literal('write'),
  query: z.string().min(1),
  resultKey: z.string().optional(),
  /**
   * Explicitly confirmed: the statement hits **all** rows (`UPDATE`/`DELETE` without `WHERE`,
   * `TRUNCATE`). Without this confirmation the step rejects it (ADR 0220, `sqlTouchesAllRows`).
   */
  allRows: z.boolean().optional(),
});

/** `condition`: compares two token-resolved values; on `false` stop/continue the action. */
export const conditionStepSchema = baseStepSchema.extend({
  type: z.literal('condition'),
  left: z.string(),
  operator: z.enum(['==', '!=', '>', '<', '>=', '<=', 'empty', 'not_empty']),
  right: z.string().optional(),
  onFalse: z.enum(['stop', 'continue']).default('stop'),
});

/** `set_variable`: sets a run variable (`${vars.key}`) from a token-resolved text. */
export const setVariableStepSchema = baseStepSchema.extend({
  type: z.literal('set_variable'),
  key: z.string().min(1),
  value: z.string(),
});

/** `emit_event`: collects an event that is played onto the frontend event bus after a successful run.
 *  With `broadcast` it leaves the page context: delivery via SSE to all connected users
 *  with app access (ADR 0057) instead of via the triggerer's HTTP response. */
export const emitEventStepSchema = baseStepSchema.extend({
  type: z.literal('emit_event'),
  eventName: z.string().min(1),
  payload: z.record(z.unknown()).optional(),
  broadcast: z.boolean().optional(),
});

/** `delay`: waits (cancelable) a number of milliseconds. */
export const delayStepSchema = baseStepSchema.extend({
  type: z.literal('delay'),
  ms: z.number().int().nonnegative().max(60_000),
});

/** `notify`: persists a notification (phase 10) and pushes it via SSE after commit. */
export const notifyStepSchema = baseStepSchema.extend({
  type: z.literal('notify'),
  level: z.enum(['info', 'success', 'warning', 'error']).default('info'),
  title: z.string().min(1),
  body: z.string().optional(),
  /** Token-resolved recipient; default: the triggering user (`${user.USERNAME}`). */
  recipient: z.string().optional(),
});

/**
 * `reject`: ends the run **on business grounds** with a message to the user — the transaction rolls
 * back, the run ends with `status: 'rejected'` (not an error for monitoring), form and button
 * show the message and keep the inputs. Meant behind a `condition`: “check → reject”.
 * `field` optionally names the form field the message is attached to.
 *
 * Without it an action could not say “no”: two build assistants (Sonnet and Opus) independently
 * invented `SELECT '…'::int` as an abort, and the user read “invalid input syntax for
 * type integer” (demo findings L5/A6, ADR 0387).
 */
export const rejectStepSchema = baseStepSchema.extend({
  type: z.literal('reject'),
  message: z.string().min(1),
  field: z.string().optional(),
});

/**
 * Paging rule of a reading call (`http_request`).
 *
 * Without it a paginated interface could not be read: `for_each` iterates over a **finished** array,
 * and there is no `while` loop in the graph. Anyone who wanted to fetch 5,000 records at 100 each
 * could not build the flow — it would have had to call itself.
 *
 * The step therefore keeps fetching on its own until the interface returns nothing more or
 * `maxPages` is reached, and stores the merged elements as **one** row array. The limit is
 * mandatory with a default: a loop against a foreign counterpart without a cap is an outage waiting
 * for its cue.
 */
export const httpPaginateSchema = z.object({
  /**
   * - `cursor`: the response carries a continuation value (`nextPath`) that goes along as a query
   *   parameter (`cursorParam`) of the next request.
   * - `page`: page counter in `pageParam`, starting at `startPage`.
   * - `offset`: offset in `offsetParam`, increased by the number of elements read.
   * - `link`: the complete next address is in the `Link` header (`rel="next"`, RFC 8288) —
   *   the form used by GitHub, GitLab and many OpenAPI generators.
   * - `nextUrl`: the complete next address is in the **body** (`nextPath`) — Microsoft Graph
   *   and OData (`@odata.nextLink`). A literal key containing a dot is found (ADR 0436).
   *
   * With `link` and `nextUrl` the counterpart dictates the next address: it must stay on the
   * origin of the first request, otherwise the step aborts (ADR 0436).
   */
  mode: z.enum(['cursor', 'page', 'offset', 'link', 'nextUrl']),
  /** Path to the elements in the response (`data.items`); empty ⇒ the response **is** the list. */
  itemsPath: z.string().optional(),
  /** `cursor`: path to the continuation value; `nextUrl`: path to the next address (`@odata.nextLink`). */
  nextPath: z.string().optional(),
  /** `cursor`: name of the query parameter for the continuation value. */
  cursorParam: z.string().optional(),
  /** `page`/`offset`: name of the query parameter. */
  pageParam: z.string().optional(),
  offsetParam: z.string().optional(),
  /** `page`: first page number (many interfaces count from 1, some from 0). */
  startPage: z.number().int().nonnegative().optional(),
  /** Optional size parameter that is added to every request. */
  limitParam: z.string().optional(),
  limit: z.number().int().positive().max(10_000).optional(),
  /** Hard upper limit of fetches. */
  maxPages: z.number().int().positive().max(1000).default(20),
});
export type HttpPaginate = z.infer<typeof httpPaginateSchema>;

/** `http_request`: outgoing HTTP call (token-resolved); response (JSON/text) → `${vars.resultKey}`. */
export const httpRequestStepSchema = baseStepSchema.extend({
  type: z.literal('http_request'),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  url: z.string().min(1),
  headers: z.record(z.string()).optional(),
  body: z.string().optional(),
  /** Optional: structured JSON body — every string leaf (recursively, also in arrays/objects) is
   *  token-resolved AND then serialized **safely** (`JSON.stringify`), so values with
   *  quotation marks/line breaks do not break the body — unlike a hand-built `body`
   *  string template. Literal numbers/booleans are preserved. Overrides `body`; content type json. */
  bodyJson: z.record(z.unknown()).optional(),
  /** Optional: `multipart/form-data` instead of a string body — one file (token-resolved content) +
   *  any form fields; for upload APIs (e.g. Morfira Core's RAG ingestion). Overrides `body`/content type
   *  (fetch sets the boundary). Generic for any file upload API. */
  multipart: z
    .object({
      fileField: z.string().default('file'),
      filename: z.string().default('upload.txt'),
      /** Content as **text** (token template). For binary files use `fileSourceKey`. */
      fileContent: z.string().optional(),
      /**
       * Variable with the **file** — the same envelope that `load_resource` and
       * `http_request` with `responseAs: 'base64'` deliver (`{ base64, mimeType, filename }`);
       * a subfield like `antwort.body` is allowed.
       *
       * Without it an upload to a foreign service was possible **only for text files**:
       * `fileContent` is a resolved token, i.e. a string — a base64 envelope ended up in it as
       * *text* in the blob, and the counterpart received `JVBERi0x…` instead of a
       * PDF. That is exactly what broke the path “scanned invoice → Core's knowledge base”.
       */
      fileSourceKey: z.string().min(1).optional(),
      fields: z.record(z.string()).optional(),
    })
    .refine((m) => m.fileContent !== undefined || m.fileSourceKey !== undefined, {
      message: 'multipart braucht fileContent (Text) oder fileSourceKey (Datei)',
    })
    .optional(),
  resultKey: z.string().optional(),
  /**
   * Shape of the response in `${vars.resultKey}.body`: `auto` (default — JSON for a json content type,
   * otherwise text), `text`, `json` or **`base64`**. The latter delivers `{ base64, mimeType, filename }`
   * — the same shape as `load_resource`, so that `parse_file`/`ocr_extract`/`ai_vision_extract`
   * connect to it directly. Without this choice a PDF or image behind a link was unreachable:
   * the body was read as text, and bytes turned into a garbled string in the process.
   */
  responseAs: z.enum(['auto', 'text', 'json', 'base64']).optional(),
  /**
   * Optional **HTTP connector**: base address, default headers and auth then come from the
   * admin-curated descriptor, and `url` is the **path** on it (`/` = the base itself; an
   * absolute address replaces it). The per-connector allowlist `allowPrivateHosts` applies as well —
   * the only fine-grained way to an intranet address without pulling the global switch.
   *
   * The earlier guardrail “only the `api` data source reads via connectors, writing calls
   * stay with the step” remains for the **data source** (it runs without confirmation in the
   * page context). Denying the step the connector, on the other hand, only forced address, auth and
   * secrets to be maintained anew in every step — worse for security, not better.
   */
  httpConnectorId: z.number().int().positive().optional(),
  /**
   * Paging: the step keeps fetching on its own and stores **all** elements as one row array
   * (instead of the response envelope). Only useful for reading calls.
   */
  paginate: httpPaginateSchema.optional(),
  /** If true the step (and the run) fails on a 4xx/5xx response — the API error message
   *  thus becomes visible in the caller (e.g. form) instead of passing as “successful”. */
  expectOk: z.boolean().optional(),
});

/**
 * Fields of the `connector_call` step (ADR 0440) — action and workflow share them.
 *
 * Calls a named **operation** of an HTTP connector (ADR 0439): the step names only connector,
 * operation and the values of its parameters; path, method, encoding, body shape, paging and the place
 * of the error message come from the operation. Executed via the same dispatch as `http_request`
 * (`runHttpStep`) — protection against internal targets, size limit, login, secret rules and approval
 * apply unchanged. A response outside 2xx is always an error (the operation is a
 * declared call, not probing).
 *
 * Result under `resultKey`: for an operation with `resultPath` the **rows**, otherwise the body.
 */
export const connectorCallFields = {
  /**
   * The connector — required to run. Optional in the schema because a bundle import without a matching
   * connector cannot set the identifier: the action stays loadable, saving, problems panel and
   * run report the gap loudly (ADR 0440).
   */
  httpConnectorId: z.number().int().positive().optional(),
  /** Key of the operation on the connector (`vorgaenge_suchen`). */
  operation: z.string().min(1).max(60),
  /**
   * Values of the parameters: key → token template (`${vars.id}`, `${params.titel}`). A template that is
   * exactly one token delivers the value with its type (list, number, object); a value that does not
   * resolve counts as not given.
   */
  params: z.record(z.string().max(4000)).optional(),
  resultKey: z.string().optional(),
};

export const connectorCallStepSchema = baseStepSchema.extend({
  type: z.literal('connector_call'),
  ...connectorCallFields,
});

/** Maximum number of attachments per mail — an invoice with enclosures, not an archive dispatch. */
export const MAX_EMAIL_ATTACHMENTS = 10;

/** Optional display name of an attachment (token-resolved); without it the name of the source applies. */
const emailAttachmentName = { filename: z.string().optional() };

/** Attachment from a stored file of the app (`application_resource` id, token-resolved). */
export const emailAttachmentFromResourceSchema = z.object({
  source: z.literal('resource'),
  resourceId: z.string().min(1),
  ...emailAttachmentName,
});

/** Attachment from a variable: the file envelope `{ base64, mimeType, filename }` (dot paths allowed). */
export const emailAttachmentFromVarSchema = z.object({
  source: z.literal('var'),
  sourceKey: z.string().min(1),
  ...emailAttachmentName,
});

/**
 * An attachment to `send_email` in an **action** (ADR 0313). Three sources:
 *  - `resource`: a stored file of the app (`application_resource`, id token-resolved) — from
 *    `save_resource`, an upload or the inbox.
 *  - `var`: the file envelope from `load_resource` or `http_request` with `responseAs: base64`.
 *  - `artifact`: an export **of this run** (`render_report`, `pdf_export`, `excel_export`); without
 *    an index the most recently produced one — the same rule as `save_resource`.
 *
 * Until 2026-10 the step knew no attachment. The help of `render_report` nevertheless promised
 * “send PDF” — meaning a path that did not exist.
 */
export const emailAttachmentSchema = z.discriminatedUnion('source', [
  emailAttachmentFromResourceSchema,
  emailAttachmentFromVarSchema,
  z.object({
    source: z.literal('artifact'),
    artifactIndex: z.number().int().nonnegative().optional(),
    ...emailAttachmentName,
  }),
]);
export type EmailAttachmentSpec = z.infer<typeof emailAttachmentSchema>;

/**
 * `send_email`: sends an email (env-gated SMTP transport; all fields token-resolved).
 * `resultKey` receives the **proof of dispatch** `{ messageId, to, sentAt, attachments }` — for an
 * invoice, provable dispatch is the fulfilled duty, even if the customer does not accept.
 */
export const sendEmailStepSchema = baseStepSchema.extend({
  type: z.literal('send_email'),
  to: z.string().min(1),
  subject: z.string().min(1),
  body: z.string(),
  html: z.boolean().optional(),
  attachments: z.array(emailAttachmentSchema).max(MAX_EMAIL_ATTACHMENTS).optional(),
  resultKey: z.string().optional(),
});

/**
 * `e_invoice` (ADR 0315): generates an e-invoice (XRechnung CII/UBL, CII EN 16931 or ZUGFeRD) from the
 * contract by BT numbers in `${vars.sourceKey}`, checks it at the validation service (ADR 0316)
 * and stores it as a download artifact — `save_resource` and `send_email` take it from there. The
 * verdict (`valid` / `released` / `not_checked`), the messages and the validation report go to
 * `resultKey`.
 *
 * `pdf` (ADR 0318) is the visual part of a ZUGFeRD invoice, usually the report from `render_report`
 * (`{ source: "artifact" }`). If it comes from an export of this run, the invoice **replaces** that
 * export — the run then offers one PDF for download, not two.
 */
export const eInvoiceStepSchema = baseStepSchema.extend({
  type: z.literal('e_invoice'),
  sourceKey: z.string().min(1),
  format: z.enum(E_INVOICE_FORMATS).default('xrechnung-cii'),
  validation: z.enum(E_INVOICE_VALIDATION_MODES).default('auto'),
  /** Rules whose violation is explicitly accepted (e.g. `BR-AE-02`). Never syntax errors. */
  allowRules: z.array(z.string().min(1)).max(20).optional(),
  /** Embedded attachments (BG-24), e.g. the bill of quantities — the same sources as for mails. */
  attachments: z.array(emailAttachmentSchema).max(MAX_EMAIL_ATTACHMENTS).optional(),
  /** Visual part for `zugferd`/`zugferd-xrechnung` — the same sources as an attachment. */
  pdf: emailAttachmentSchema.optional(),
  filename: z.string().optional(),
  resultKey: z.string().optional(),
});

/**
 * `e_invoice_read` (ADR 0319): reads an incoming e-invoice — plain XML (XRechnung/EN 16931, CII
 * or UBL) or a PDF with an embedded invoice (ZUGFeRD/Factur-X) — by BT keys, as the
 * contract of `e_invoice` knows them. If the file is not an e-invoice, the step does **not** abort:
 * `kind` is then `none` with a reason, and the flow continues to OCR/vision. The file comes via
 * the same sources as an attachment; `render` stores a readable view as a PDF download.
 */
export const eInvoiceReadStepSchema = baseStepSchema.extend({
  type: z.literal('e_invoice_read'),
  file: emailAttachmentSchema,
  validation: z.enum(E_INVOICE_READ_VALIDATION_MODES).default('auto'),
  render: z.boolean().optional(),
  resultKey: z.string().optional(),
});

/** `excel_export`: serializes a rows array from `${vars.sourceKey}` as an .xlsx download artifact. */
export const excelExportStepSchema = baseStepSchema.extend({
  type: z.literal('excel_export'),
  sourceKey: z.string().min(1),
  filename: z.string().min(1).default('export.xlsx'),
  sheetName: z.string().optional(),
});

/** `pdf_export`: serializes a rows array from `${vars.sourceKey}` as a .pdf table download. */
export const pdfExportStepSchema = baseStepSchema.extend({
  type: z.literal('pdf_export'),
  sourceKey: z.string().min(1),
  filename: z.string().min(1).default('export.pdf'),
  title: z.string().optional(),
});

/** `render_report`: renders a report template of the app into a PDF download artifact (report editor). */
export const renderReportStepSchema = baseStepSchema.extend({
  type: z.literal('render_report'),
  reportId: z.number().int().positive(),
  filename: z.string().min(1).default('report.pdf'),
});

/** Operators of the `transform` `filter` operation (pure, no code eval). */
export const transformFilterOperatorSchema = z.enum([
  '==',
  '!=',
  '>',
  '<',
  '>=',
  '<=',
  'contains',
  'empty',
  'not_empty',
]);
export type TransformFilterOperator = z.infer<typeof transformFilterOperatorSchema>;

/** A single declarative row transformation (pure, tested in `transform-ops`). */
export const transformOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('rename'), from: z.string().min(1), to: z.string().min(1) }),
  z.object({
    op: z.literal('filter'),
    field: z.string().min(1),
    operator: transformFilterOperatorSchema,
    value: z.string().optional(),
  }),
  z.object({ op: z.literal('select'), fields: z.array(z.string().min(1)).min(1) }),
  z.object({ op: z.literal('drop'), fields: z.array(z.string().min(1)).min(1) }),
  z.object({
    op: z.literal('sort'),
    field: z.string().min(1),
    dir: z.enum(['asc', 'desc']).default('asc'),
  }),
  z.object({ op: z.literal('limit'), count: z.number().int().nonnegative() }),
  // R11 — declarative date operation (no code-eval). `format` reformats, `add` shifts by
  // days/months, `diff` computes the day difference between two fields → `to`. `field` may be a
  // path (`volumeInfo.publishedDate`); `year` yields only the year (ADR 0375).
  z.object({
    op: z.literal('date'),
    field: z.string().min(1),
    action: z.enum(['format', 'add', 'diff', 'start_of', 'end_of']),
    to: z.string().optional(),
    format: z.enum(['iso', 'date', 'de', 'year']).optional(),
    addDays: z.number().int().optional(),
    addMonths: z.number().int().optional(),
    unit: z.enum(['day', 'week', 'month', 'year']).optional(),
    otherField: z.string().optional(),
  }),
  // R11 — declarative compute over numeric fields (whitelisted arithmetic, no eval).
  z.object({
    op: z.literal('compute'),
    to: z.string().min(1),
    operator: z.enum(['+', '-', '*', '/']),
    left: z.string().min(1),
    right: z.string().min(1),
  }),
  /**
   * `join`: fetch fields from a **second** row set (lookup via a key field).
   *
   * The case for which there was no answer: a table brings customer numbers, the names are
   * in a master-data query. Declaratively these could not be joined — the only way was to write both
   * into the record store and merge them with SQL. `withKey` names the variable with the
   * lookup rows (dot paths allowed), `keep` decides about rows without a match.
   */
  z.object({
    op: z.literal('join'),
    withKey: z.string().min(1),
    leftField: z.string().min(1),
    /** Field on the lookup side; if not given, the same as `leftField`. */
    rightField: z.string().optional(),
    /** Which fields are taken over; empty = all except the key field. */
    fields: z.array(z.string().min(1)).optional(),
    /** Name prefix of the fields taken over — against collisions with same-named columns. */
    prefix: z.string().optional(),
    /** `all` keeps rows without a match (fields stay empty), `matching` discards them. */
    keep: z.enum(['all', 'matching']).default('all'),
  }),
  /**
   * `unpivot`: columns become rows — the standard case for a table taken over from Excel
   * (twelve month columns should become twelve rows). Either `fields` names the columns to pivot,
   * or `keep` names the ones that stay and **all others** are pivoted: anyone processing a foreign
   * workbook often knows only the key columns, not the set of value columns.
   *
   * Columns that are not pivoted **stay** as context on every generated row — silently discarding
   * them would be the more unpleasant surprise. Anyone who wants to get rid of them puts a `drop` before.
   */
  z.object({
    op: z.literal('unpivot'),
    fields: z.array(z.string().min(1)).optional(),
    keep: z.array(z.string().min(1)).optional(),
    nameField: z.string().min(1).default('merkmal'),
    valueField: z.string().min(1).default('wert'),
    /** Leave out rows whose value is empty — the majority in wide workbooks. */
    dropEmpty: z.boolean().optional(),
  }),
  /** `dedupe`: remove duplicates; the **first** row wins. Without `fields` the whole row counts. */
  z.object({
    op: z.literal('dedupe'),
    fields: z.array(z.string().min(1)).optional(),
  }),
  /**
   * `flatten`: nested objects to columns (`kunde.ort` → `kunde_ort`). A JSON response
   * is almost never flat; `transform`/`aggregate` and every table work on columns, though.
   * Without `field` the whole row is spread out, with `field` only that one.
   */
  z.object({
    op: z.literal('flatten'),
    field: z.string().optional(),
    separator: z.string().min(1).max(3).default('_'),
    depth: z.number().int().positive().max(5).default(2),
  }),
  /**
   * `explode`: an array field becomes several rows (one per element). Without `into` object elements
   * merge with the row, with `into` the element lands under that name.
   */
  z.object({
    op: z.literal('explode'),
    field: z.string().min(1),
    into: z.string().optional(),
    /** Keep rows with an empty/missing array (otherwise they are dropped). */
    keepEmpty: z.boolean().optional(),
  }),
]);
export type TransformOp = z.infer<typeof transformOpSchema>;

/** `transform`: reshapes a rows array from `${vars.sourceKey}` without a DB round trip → `${vars.resultKey}`. */
export const transformStepSchema = baseStepSchema.extend({
  type: z.literal('transform'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  operations: z.array(transformOpSchema).default([]),
});

/** Aggregate functions of the `aggregate` operation. */
export const aggregateFnSchema = z.enum([
  'count',
  'count_distinct',
  'sum',
  'avg',
  'min',
  'max',
  'first',
  'last',
  'collect',
]);
export type AggregateFn = z.infer<typeof aggregateFnSchema>;

/** A single metric of the `aggregate` operation (`field` optional for `count`). */
export const aggregateOpSchema = z.object({
  op: aggregateFnSchema,
  field: z.string().optional(),
  resultField: z.string().optional(),
});
export type AggregateOp = z.infer<typeof aggregateOpSchema>;

/** `aggregate`: computes metrics over `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`. */
export const aggregateStepSchema = baseStepSchema.extend({
  type: z.literal('aggregate'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  groupBy: z.string().optional(),
  operations: z.array(aggregateOpSchema).min(1),
});

/** `switch`: multiple branching based on a token-resolved value (N named outputs). */
export const switchCaseSchema = z.object({ value: z.string(), handle: z.string().min(1) });
export type SwitchCase = z.infer<typeof switchCaseSchema>;
export const switchStepSchema = baseStepSchema.extend({
  type: z.literal('switch'),
  field: z.string().min(1),
  cases: z.array(switchCaseSchema).min(1),
  defaultHandle: z.string().min(1).default('default'),
});

/** `validate`: checks the rows from `${vars.sourceKey}` against declarative rules (no code eval). */
export const validateCheckSchema = z.enum([
  'required',
  'min',
  'max',
  'min_length',
  'max_length',
  'regex',
  'in_list',
  'unique',
]);
export type ValidateCheck = z.infer<typeof validateCheckSchema>;
export const validateRuleSchema = z.object({
  field: z.string().min(1),
  check: validateCheckSchema,
  value: z.union([z.string(), z.number()]).optional(),
  pattern: z.string().optional(),
  list: z.array(z.string()).optional(),
  message: z.string().optional(),
});
export type ValidateRule = z.infer<typeof validateRuleSchema>;
export const validateStepSchema = baseStepSchema.extend({
  type: z.literal('validate'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  rules: z.array(validateRuleSchema).min(1),
});

/**
 * AI data enrichment steps (R2): batch LLM over the rows from `${vars.sourceKey}`. They use the
 * env-gated, tool-less `createChatMessage` path — no write path. `ai_classify` assigns a category to
 * each row, `ai_extract` pulls structured fields from free text, `ai_summarize`
 * summarizes all rows into one text.
 */
export const aiClassifyStepSchema = baseStepSchema.extend({
  type: z.literal('ai_classify'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  textColumn: z.string().min(1),
  categories: z.array(z.string()).min(1),
  resultColumn: z.string().min(1).default('category'),
  /** Optional: a model registered in Morfira Core; empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

export const aiExtractStepSchema = baseStepSchema.extend({
  type: z.literal('ai_extract'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  textColumn: z.string().min(1),
  // Field name → type hint (e.g. { betrag: 'number', faellig_am: 'date' }).
  schema: z.record(z.string(), z.string()),
  /** Optional: a model registered in Morfira Core; empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

export const aiSummarizeStepSchema = baseStepSchema.extend({
  type: z.literal('ai_summarize'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  promptTemplate: z.string().min(1),
  maxTokens: z.number().int().positive().max(4096).optional(),
  /** Optional: a model registered in Morfira Core; empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/**
 * `knowledge_check`: the review run of the content gardener (ADR 0347, Core ADR-062). Fetches from
 * Morfira Core the section pairs not yet judged (similar, with contradicting values),
 * lets a model judge each pair and returns the judgments to Core — there they attach to the content
 * of both sections and appear in the maintenance report. Never changes a note. The connector passes
 * on the identity (`forwardEndUser`); only someone who belongs to the approval group at Core may check.
 * Result (counts per outcome) under `${vars.resultKey}`.
 */
export const knowledgeCheckStepSchema = baseStepSchema.extend({
  type: z.literal('knowledge_check'),
  /** The HTTP connector to Morfira Core. */
  httpConnectorId: z.number().int().positive().optional(),
  /** Name of the knowledge collection, token-resolved (e.g. `${app.COLLECTION}`). */
  collection: z.string().min(1),
  /** At most this many pairs per run. */
  limit: z.number().int().min(1).max(20).default(10),
  resultKey: z.string().min(1).default('pruefung'),
  /** Optional, token-resolved; empty ⇒ the assistant's model (function `agent`). */
  model: z.string().optional(),
});

/**
 * Record store steps (app record store, migration 034): the writing path into app-owned data.
 * `upsert_record` creates/updates a record (patch merge), `delete_record` removes it.
 * All text/value fields are token-resolved; `data` values may be string/number/boolean/null
 * (only strings are token-resolved). Writing happens on the run transaction client.
 */
export const upsertRecordStepSchema = baseStepSchema.extend({
  type: z.literal('upsert_record'),
  collection: z.string().min(1),
  /** Token-resolved natural key; empty ⇒ new UUID record. */
  recordKey: z.string().optional(),
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  /**
   * Alternative to `data` for **generic** writers (skill-fed runtime agent): a
   * token-resolved JSON string that is parsed into the `data` object. This lets a record CRUD macro
   * write arbitrary fields via a single string param (macro params are string-typed).
   */
  dataJson: z.string().optional(),
  /** Optional: stores the (possibly generated) key under `${vars.resultKey}`. */
  resultKey: z.string().optional(),
});

export const deleteRecordStepSchema = baseStepSchema.extend({
  type: z.literal('delete_record'),
  collection: z.string().min(1),
  recordKey: z.string().min(1),
  /** Optional: stores the number of deleted rows (0/1) under `${vars.resultKey}`. */
  resultKey: z.string().optional(),
});

/**
 * `query_records` reads the app record store (read-only) into the run: stores the rows as an array under
 * `${vars.resultKey}`. The reading counterpart to `upsert_record` — actions/workflows (and the
 * skill-fed runtime agent) can use it to read records without the detour via a page
 * data source. App-scoped via the execution context (`ctx.app.APP_ID`).
 */
export const queryRecordsStepSchema = baseStepSchema.extend({
  type: z.literal('query_records'),
  collection: z.string().min(1),
  /** Required: stores the row array under `${vars.resultKey}`. */
  resultKey: z.string().min(1),
  /** Optional exact filter `field=value` (token-resolved). */
  whereField: z.string().optional(),
  whereValue: z.string().optional(),
  limit: z.number().int().positive().optional(),
});

/**
 * `macro`: the one generic runtime step type (G7 v2). References an
 * `action_step_type_manifest` via `macroType`; the engine sets the token-resolved `params` as
 * run variables and executes the manifest's body core steps linearly. Codeless — no eval.
 */
export const macroStepSchema = baseStepSchema.extend({
  type: z.literal('macro'),
  macroType: z.string().min(1),
  params: z.record(z.string(), z.string()).default({}),
  resultKey: z.string().optional(),
});

/**
 * Orchestration steps (composition on top of the action engine). All three reference another
 * action **of the same app** and execute its graph **inline** on the same run transaction client
 * and variable context — no second `runAction`, so that single-transaction atomicity (ADR
 * 0013) is preserved. Cycles are detected via the run's call stack and aborted.
 */

/** `invoke_action`: runs a sub-action once inline; its variables land under `${vars.resultKey}`. */
export const actionInvokeStepSchema = baseStepSchema.extend({
  type: z.literal('invoke_action'),
  actionId: z.number().int().positive(),
  resultKey: z.string().optional(),
});

/**
 * `for_each`: iterates over the rows from `${vars.sourceKey}` and runs the sub-action inline per row;
 * in each iteration the row is under `${vars.itemVar}`. All iterations share transaction and
 * variable scope (bulk writing stays atomic) — unlike the workflow `for_each` (own TX per run).
 */
export const forEachStepSchema = baseStepSchema.extend({
  type: z.literal('for_each'),
  sourceKey: z.string().min(1),
  actionId: z.number().int().positive(),
  itemVar: z.string().min(1).default('item'),
  resultKey: z.string().optional(),
  /**
   * What an error in **one** row means.
   *
   * `abort` (default, previous behavior) topples the whole run. When handing many rows to
   * a foreign interface that is almost always wrong: a single rejected row — a
   * missing required field, a duplicate conflict — then discards the 499 successful ones too, and on the
   * next run everything starts over. `collect` keeps going and collects the failed
   * rows with their message under `errorKey`; anyone who wants to keep them appends an `upsert_record`
   * (the error store that one otherwise builds by hand).
   */
  onItemError: z.enum(['abort', 'collect']).default('abort'),
  /** Target of the failed rows: `[{ item, error }]`. Only with `collect`. */
  errorKey: z.string().optional(),
});

/**
 * `try`: runs a sub-action in a SAVEPOINT. Success ⇒ branch `success`; an error rolls back only
 * to the SAVEPOINT (the surrounding transaction stays usable), stores the message under
 * `${vars.errorKey}` and follows the branch `error`. This way a partial error does not abort the whole action.
 */
export const tryStepSchema = baseStepSchema.extend({
  type: z.literal('try'),
  actionId: z.number().int().positive(),
  errorKey: z.string().min(1).default('error'),
  resultKey: z.string().optional(),
});

/** `log`: writes a token-resolved diagnostic line to the server log — a pure debug/audit helper (no DB effect). */
export const logStepSchema = baseStepSchema.extend({
  type: z.literal('log'),
  level: z.enum(['info', 'warn', 'error']).default('info'),
  message: z.string().min(1),
});

/**
 * `ai_generate`: free LLM text generation via the tool-less `createChatMessage` path (G2 facade,
 * env-gated). Prompt/system are token-resolved; the answer lands as text under `${vars.resultKey}`.
 */
export const aiGenerateStepSchema = baseStepSchema.extend({
  type: z.literal('ai_generate'),
  prompt: z.string().min(1),
  systemPrompt: z.string().optional(),
  resultKey: z.string().min(1),
  maxTokens: z.number().int().positive().max(4096).optional(),
  temperature: z.number().min(0).max(2).optional(),
  /** Optional: a model registered in Morfira Core; empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/**
 * `agent`: an agent of the Core handles a task (Apps ADR 0510) — like the workflow step of the same
 * name, but without branching: the result (`answer`, `data` per output schema,
 * `runId`, `approvals`) is under `${vars.resultKey}`; whether an approval is waiting is told by
 * `approvals.length`. Variables only as far as the agent is granted them (checked in the Core).
 */
export const agentStepSchema = baseStepSchema.extend({
  type: z.literal('agent'),
  agent: z.string().min(1).max(100),
  question: z.string().min(1),
  variables: z.record(z.string(), z.string()).optional(),
  resultKey: z.string().min(1),
});

/**
 * `import_file`: parses token-resolved file text from `${vars.sourceKey}` via the file parser registry
 * (rule 15g) and thereby replaces the collection in the app record store — written on the run transaction
 * client (commits only with the action). `format` is a registry key (data, not an enum).
 */
export const importFileStepSchema = baseStepSchema.extend({
  type: z.literal('import_file'),
  collection: z.string().min(1),
  format: z.string().min(1),
  sourceKey: z.string().min(1),
  /** Optional data field whose value serves as the natural `record_key` (instead of a UUID). */
  keyField: z.string().optional(),
  /**
   * Settings **declared** by the parser (separator, quotation mark, header row, sheet,
   * header row number). The admin endpoint passed them through long ago, the step did not: a headerless
   * file thereby lost its first row to the column names, and a workbook with a cover sheet
   * could not be read in via a flow at all — both without an error message.
   */
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  /** Optional: stores the number of imported records under `${vars.resultKey}`. */
  resultKey: z.string().optional(),
});

/**
 * `parse_file`: reads a file via the parser registry (rule 15g) and stores the **rows** under
 * `${vars.resultKey}` — without writing anything.
 *
 * Distinction from `import_file`: that one replaces a collection and returns only the count. For
 * the chain “read file → reshape → hand over via interface” the record store would be a detour
 * with a side effect — the data should travel through the run, not end up in the stock. Anyone who wants to
 * store them nevertheless appends `upsert_record` or `import_file`.
 *
 * The source is `sourceKey` (string **or** the `{ base64, … }` object from `load_resource` or
 * a base64 fetch) or `resourceId` (stored resource). `options` passes through the settings
 * **declared** by the parser (separator, header row, sheet, header row number) — without
 * them only the format's default applies, and a headerless file silently loses its first row
 * to the column names.
 */
export const parseFileStepSchema = baseStepSchema.extend({
  type: z.literal('parse_file'),
  /** Registry key of the format (`csv`, `json`, `xlsx`, …) — data, not an enum. */
  format: z.string().min(1),
  /** Variable with the content (text, base64 or `{ base64 }`); alternative to `resourceId`. */
  sourceKey: z.string().optional(),
  /** Token-resolved `application_resource` id; alternative to `sourceKey`. */
  resourceId: z.string().optional(),
  /** Settings declared by the parser; it ignores unknown keys. */
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  /** Target in `vars`: the step writes the row array there. */
  resultKey: z.string().min(1),
});

/**
 * `html_extract`: an HTML page becomes **rows** — declaratively via selectors, without a browser.
 *
 * The gap was obvious as soon as one looked for it: `http_request` fetches the body of a page,
 * but only `application/json` was parsed. Everything else stayed raw text, and a price list,
 * a directory or a results table behind a link was thus unreachable. Core's
 * `web_source` plugin can turn HTML into text — but exclusively as a **knowledge source** for RAG,
 * not as a building block of a flow.
 *
 * `rowSelector` names the repeating unit (row, card, list entry); if missing,
 * exactly one row comes from the whole document. A field selector reads the **text** (`"h2 a"`),
 * an **attribute** (`"h2 a@href"`) or an attribute of the row element itself (`"@id"`).
 * Address attributes are made absolute against `baseUrl` — an `href="/seite/2"` in the
 * result row would otherwise be worthless.
 *
 * **No fetch of its own:** anyone who wants to fetch puts `http_request` before it (headers, auth, SSRF guard,
 * size limit). A second fetch path alongside would bypass exactly these guardrails.
 */
export const htmlExtractStepSchema = baseStepSchema.extend({
  type: z.literal('html_extract'),
  /** Variable with the HTML (text or the `{ base64 }` envelope of a fetch; dot paths allowed). */
  sourceKey: z.string().min(1),
  /** The repeating unit; empty ⇒ one row from the whole document. */
  rowSelector: z.string().optional(),
  /** Field name → selector (`sel` = text · `sel@attr` = attribute · `@attr` = on the row element). */
  fields: z.record(z.string(), z.string()).refine((f) => Object.keys(f).length > 0, {
    message: 'html_extract: at least one field is required',
  }),
  /** Base for relative addresses — token-resolved, usually the fetched page. */
  baseUrl: z.string().optional(),
  resultKey: z.string().min(1),
});

/**
 * `save_resource`: persists a previously generated export artifact (`excel_export`/`pdf_export`/
 * `render_report`) into `application_resource` (R5). The run transaction client writes the DB row;
 * `${vars.resultKey}` receives `{ id, url }`.
 */
export const saveResourceStepSchema = baseStepSchema.extend({
  type: z.literal('save_resource'),
  /** Index in the run's artifact list; if not given, the most recently generated artifact. */
  artifactIndex: z.number().int().nonnegative().optional(),
  /**
   * Store a file envelope from `${vars.sourceKey}` instead of an artifact — as in the workflow
   * (ADR 0313). Needed for the validation report of `e_invoice` (`erechnung.reportFile`, ADR 0315),
   * which is not supposed to become a download.
   */
  sourceKey: z.string().min(1).optional(),
  /** Optional display file name (overrides that of the artifact). */
  filename: z.string().optional(),
  resultKey: z.string().optional(),
  /**
   * Retention (ADR 0320): the file stays until the end of the calendar year “today + years” —
   * no deletion, no replacement, no retrieval without login. For invoices 8 (§ 147 AO).
   */
  retainYears: z.number().int().min(1).max(30).optional(),
});

/**
 * `wasm_transform` (stage C / AL5): applies a skill-provided, **sandboxed** WASM transform
 * (`compute:wasm`) to the rows from `${vars.sourceKey}`; the result array lands under
 * `${vars.resultKey}`. Pure — no network/FS/time; hard CPU/memory/timeout limits.
 */
/**
 * `js_transform` (ADR 0068): runs a **stored** calculation rule
 * (`application_js_function`) in a QuickJS sandbox on `input`; result and status land
 * under `resultKey`.
 *
 * Why a reference (`fn`) and not inline code: the use case is LLM-generated code. If it
 * were sent along on every run, every run would be attackable (audit finding S-01) and the result
 * not reproducible over time. The code is generated once, checked, stored — the
 * step executes only what has been approved.
 */
export const jsTransformStepSchema = baseStepSchema.extend({
  type: z.literal('js_transform'),
  /** Name of the stored function in this app. */
  fn: z.string().min(1).max(100),
  /** Token template for the input; JSON text or a single `${…}` expression. */
  input: z.string().default('{}'),
  /** Target in `vars`: the step writes `{ ok, value, error, durationMs }` there. */
  resultKey: z.string().min(1),
  /**
   * `true` (default): a guest error topples the step. `false`: the step keeps running and the
   * status is in `vars[resultKey].ok` — for flows that handle the error case themselves.
   */
  failOnError: z.boolean().optional(),
});

export const wasmTransformStepSchema = baseStepSchema.extend({
  type: z.literal('wasm_transform'),
  /** fnKey of the skill-provided transform (transform-fn seam). */
  fn: z.string().min(1),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  /** Optional, token-resolved parameters passed to the function as `params`. */
  params: z.record(z.string()).optional(),
});

/**
 * `remote_call` (stage C / AL6): delegates to a **skill-provided** out-of-process step
 * (`remote-step` seam) whose logic runs in a service of its own. The backend POSTs `input`
 * (optionally from `${vars.sourceKey}`) + `params` to the declared service URL (capability
 * `net:plugin:<host>`); the answer lands under `${vars.resultKey}`. Process boundary = security boundary.
 */

/**
 * `solve`: solves a stored optimization model (ADR 0147/0148).
 *
 * **The three inflows of the values** — all three land in the same structure:
 *  - `valueFields`: pairs, maintained in the properties (each value is a token template),
 *  - `values`: a token template that delivers a whole JSON object (`${vars.problem}`),
 *  - both mixed; `valueFields` wins, because the field is the more specific statement.
 *
 * The second way is the one for language models: an `ai_generate` step produces the object, this
 * step receives it. The **structure** comes from the stored model — the
 * language model fills parameters, it does not write restrictions.
 *
 * Result in `${vars.resultKey}`: `{ rows, metrics, explanation }` — rows first, so that
 * `transform`/`upsert_record`/table connect directly.
 */
export const solveStepSchema = baseStepSchema.extend({
  type: z.literal('solve'),
  /** Name of the stored model in the target app. */
  model: z.string().min(1).max(60),
  /** Empty ⇒ the default method stored in the model. */
  engine: solverEngineSchema.optional(),
  /** Token template that delivers a JSON object with all values. */
  values: z.string().optional(),
  /** Individual values from the properties; each value is a token template. */
  valueFields: z.record(z.string(), z.string()).optional(),
  /** Overrides the time budget of the model. */
  timeBudgetMs: z.number().int().min(100).max(3_600_000).optional(),
  /** Overrides the seed of the model — same seed, same result. */
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  /**
   * What should happen when there is **no** feasible solution:
   *
   *  - `abort` (default): the step topples. A flow that keeps running silently with an empty solution
   *    is worse than an abort with a reason.
   *  - `explain`: the run continues, and `explanation.relaxation` says **which condition would have to
   *    give by how much** (ADR 0153) — “doesn't work” becomes “M2 would need six hours
   *    more”. Costs a second, short computation pass.
   *  - `continue`: the run continues, without a second computation pass. For flows that handle the case
   *    themselves (e.g. report the demand instead of aborting).
   */
  onInfeasible: z.enum(['abort', 'explain', 'continue']).optional(),
  /**
   * `true` (default): values that do not fit the model topple the step. `false`: the run
   * continues, `metrics.status` is `invalid_values` and `issues` says, with location, what
   * is missing — the basis of the correction loop: AI delivers values, the step says what is missing,
   * a second attempt corrects it.
   */
  failOnInvalidValues: z.boolean().optional(),
  /**
   * Chain: what is taken over from a preliminary stage (ADR 0154). `from` is a token for the
   * result of a previous `solve` step (`${vars.stufe1}`).
   *
   *  - `warmstart`: its solution as a **starting point** — nothing is fixed, it is just faster.
   *  - `lexicographic`: its objective value as a **bound** (`tolerance` = share, default 1 = full):
   *    “maximize the contribution margin, then minimize the routes at no less than 98% of it.”
   *  - `fix`: its solution as a **hard constraint** — stage 1 sets the shifts, stage 2 distributes
   *    the tasks within them.
   */
  inherit: z
    .object({
      from: z.string().min(1),
      mode: z.enum(['warmstart', 'lexicographic', 'fix']),
      tolerance: z.number().min(0).max(1).optional(),
    })
    .optional(),
  resultKey: z.string().min(1),
});

export const remoteCallStepSchema = baseStepSchema.extend({
  type: z.literal('remote_call'),
  /** stepKey of the skill-provided remote step definition. */
  step: z.string().min(1),
  /** Optional rows/data as `input` to the service. */
  sourceKey: z.string().optional(),
  resultKey: z.string().min(1),
  /** Optional, token-resolved parameters. */
  params: z.record(z.string()).optional(),
});

/**
 * Document steps (ADR 0033): the bridge from the scanned document (`application_resource`) to data.
 * The source of the bytes is either `resourceId` (token-resolved resource id) **or** `sourceKey`
 * (base64 bytes from `${vars.*}`, e.g. from an inbound webhook) together with `mimeType`.
 *
 *  - `load_resource` stores `{ base64, mimeType, filename }` of the resource under `${vars.resultKey}`.
 *  - `ocr_extract` pulls plain text via the OCR engine (images via Tesseract, digital PDFs via the text layer).
 *  - `ai_vision_extract` pulls structured fields via the vision model (also from pure scan PDFs).
 */
export const loadResourceStepSchema = baseStepSchema.extend({
  type: z.literal('load_resource'),
  resourceId: z.string().min(1),
  resultKey: z.string().min(1),
});

export const ocrExtractStepSchema = baseStepSchema.extend({
  type: z.literal('ocr_extract'),
  /** Token-resolved application_resource id (alternative to sourceKey). */
  resourceId: z.string().optional(),
  /** Variable key with base64 bytes (alternative to resourceId); then needs mimeType. */
  sourceKey: z.string().optional(),
  mimeType: z.string().optional(),
  /** OCR languages (Tesseract), e.g. ['deu', 'eng']; default deu+eng. */
  languages: z.array(z.string()).optional(),
  /** Share of light pixels (0–1) above which a rasterized scan page is skipped as empty (default 0.985). */
  blankThreshold: z.number().min(0).max(1).optional(),
  resultKey: z.string().min(1),
});

export const aiVisionExtractStepSchema = baseStepSchema.extend({
  type: z.literal('ai_vision_extract'),
  resourceId: z.string().optional(),
  sourceKey: z.string().optional(),
  mimeType: z.string().optional(),
  /** Field name → type hint (e.g. { betrag: 'number', rechnungsnummer: 'string' }). */
  schema: z.record(z.string(), z.string()),
  /** Optional, token-resolved additional instruction to the model. */
  prompt: z.string().optional(),
  resultKey: z.string().min(1),
  /** Optional: vision model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

export const actionStepSchema = z.discriminatedUnion('type', [
  queryStepSchema,
  writeStepSchema,
  upsertRecordStepSchema,
  deleteRecordStepSchema,
  queryRecordsStepSchema,
  macroStepSchema,
  conditionStepSchema,
  setVariableStepSchema,
  emitEventStepSchema,
  delayStepSchema,
  notifyStepSchema,
  rejectStepSchema,
  httpRequestStepSchema,
  connectorCallStepSchema,
  sendEmailStepSchema,
  eInvoiceStepSchema,
  eInvoiceReadStepSchema,
  excelExportStepSchema,
  pdfExportStepSchema,
  renderReportStepSchema,
  transformStepSchema,
  aggregateStepSchema,
  switchStepSchema,
  validateStepSchema,
  aiClassifyStepSchema,
  aiExtractStepSchema,
  aiSummarizeStepSchema,
  aiGenerateStepSchema,
  agentStepSchema,
  knowledgeCheckStepSchema,
  actionInvokeStepSchema,
  forEachStepSchema,
  tryStepSchema,
  logStepSchema,
  importFileStepSchema,
  parseFileStepSchema,
  htmlExtractStepSchema,
  saveResourceStepSchema,
  wasmTransformStepSchema,
  jsTransformStepSchema,
  solveStepSchema,
  remoteCallStepSchema,
  loadResourceStepSchema,
  ocrExtractStepSchema,
  aiVisionExtractStepSchema,
]);
export type ActionStep = z.infer<typeof actionStepSchema>;
export type ActionStepType = ActionStep['type'];

/**
 * Graph model (node-based flow editor). An action is a directed graph: every node is
 * a step (existing union + `id`/`position`) plus a dedicated `start` entry node; edges
 * wire up the nodes. `condition` nodes branch via the edge handles `true`/`false`, all
 * others via `out`. The engine traverses from `start` (see `services/graph-run.ts`).
 */
export const graphPositionSchema = z.object({ x: z.number(), y: z.number() });
const nodeExtras = { id: z.string().min(1), position: graphPositionSchema };

export const startNodeSchema = z.object({
  type: z.literal('start'),
  id: z.string().min(1),
  position: graphPositionSchema,
});

export const actionNodeSchema = z.discriminatedUnion('type', [
  startNodeSchema,
  queryStepSchema.extend(nodeExtras),
  writeStepSchema.extend(nodeExtras),
  upsertRecordStepSchema.extend(nodeExtras),
  deleteRecordStepSchema.extend(nodeExtras),
  queryRecordsStepSchema.extend(nodeExtras),
  macroStepSchema.extend(nodeExtras),
  conditionStepSchema.extend(nodeExtras),
  setVariableStepSchema.extend(nodeExtras),
  emitEventStepSchema.extend(nodeExtras),
  delayStepSchema.extend(nodeExtras),
  notifyStepSchema.extend(nodeExtras),
  rejectStepSchema.extend(nodeExtras),
  httpRequestStepSchema.extend(nodeExtras),
  connectorCallStepSchema.extend(nodeExtras),
  sendEmailStepSchema.extend(nodeExtras),
  eInvoiceStepSchema.extend(nodeExtras),
  eInvoiceReadStepSchema.extend(nodeExtras),
  excelExportStepSchema.extend(nodeExtras),
  pdfExportStepSchema.extend(nodeExtras),
  renderReportStepSchema.extend(nodeExtras),
  transformStepSchema.extend(nodeExtras),
  aggregateStepSchema.extend(nodeExtras),
  switchStepSchema.extend(nodeExtras),
  validateStepSchema.extend(nodeExtras),
  aiClassifyStepSchema.extend(nodeExtras),
  aiExtractStepSchema.extend(nodeExtras),
  aiSummarizeStepSchema.extend(nodeExtras),
  aiGenerateStepSchema.extend(nodeExtras),
  agentStepSchema.extend(nodeExtras),
  knowledgeCheckStepSchema.extend(nodeExtras),
  actionInvokeStepSchema.extend(nodeExtras),
  forEachStepSchema.extend(nodeExtras),
  tryStepSchema.extend(nodeExtras),
  logStepSchema.extend(nodeExtras),
  importFileStepSchema.extend(nodeExtras),
  parseFileStepSchema.extend(nodeExtras),
  htmlExtractStepSchema.extend(nodeExtras),
  saveResourceStepSchema.extend(nodeExtras),
  wasmTransformStepSchema.extend(nodeExtras),
  jsTransformStepSchema.extend(nodeExtras),
  solveStepSchema.extend(nodeExtras),
  remoteCallStepSchema.extend(nodeExtras),
  loadResourceStepSchema.extend(nodeExtras),
  ocrExtractStepSchema.extend(nodeExtras),
  aiVisionExtractStepSchema.extend(nodeExtras),
]);
export type ActionNode = z.infer<typeof actionNodeSchema>;

export const graphEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  // `true`/`false` for binary branches (condition/ai_condition), `out` for linear flow, or an
  // arbitrary case handle for a `switch` node (N named outputs).
  sourceHandle: z.string().min(1).default('out'),
});
export type GraphEdge = z.infer<typeof graphEdgeSchema>;

/** Type of an action parameter — parameters travel as text, the type checks whether it can be read. */
export const actionParamTypeSchema = z.enum(['text', 'number', 'boolean', 'date']);
export type ActionParamType = z.infer<typeof actionParamTypeSchema>;

/**
 * A parameter that means a record (ADR 0606): the value is the `record_key` of a record of
 * `collection`, `display` names the field a human knows it by — the same statement a `reference`
 * field of the data model makes (`recordReferenceSchema`), without the integrity settings, which
 * belong to a stored column. With it a proposing assistant may name the display value, and the
 * server resolves it to the key or names the candidates.
 */
export const actionParamReferenceSchema = z.object({
  collection: z.string().min(1).max(100),
  display: z.string().min(1).max(100).optional(),
});
export type ActionParamReference = z.infer<typeof actionParamReferenceSchema>;

/** An entry of the parameter contract; `key` is the name behind `${params.<key>}`. */
export const actionParamSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'key: Buchstaben, Ziffern und Unterstrich'),
  label: z.string().max(120).optional(),
  type: actionParamTypeSchema.default('text'),
  required: z.boolean().optional(),
  description: z.string().max(500).optional(),
  /** The parameter is the key of a record of this collection (ADR 0606). */
  reference: actionParamReferenceSchema.optional(),
});
export type ActionParam = z.infer<typeof actionParamSchema>;

const actionConfigBaseSchema = z.object({
  nodes: z.array(actionNodeSchema).default([]),
  edges: z.array(graphEdgeSchema).default([]),
  timeoutMs: z.number().int().positive().max(120_000).optional(),
  // B7: minimum app role allowed to run this action. The run endpoint enforces `editor` anyway;
  // `minRole` can only **raise** the bar (e.g. `admin` for destructive operations).
  // Like the rest of RBAC it applies only if the app has configured roles (opt-in, ADR 0018).
  minRole: appRoleSchema.optional(),
  /**
   * Parameter contract (ADR 0252): which `${params.*}` the action expects. Until then the
   * parameters were free (`record<string,string>`), and anyone who wanted to call an action had to
   * guess the keys from the steps — a human in the editor as much as an assistant. With a contract
   * the call by the AI checks required fields, type and unknown keys.
   */
  params: z.array(actionParamSchema).max(30).optional(),
  /**
   * Always require confirmation (ADR 0252): the risk level is derived from the steps
   * (`deriveActionRisk`); the admin can only **tighten** it. A `false` loosens nothing.
   */
  requireConfirmation: z.boolean().optional(),
  /**
   * “Mit Systemsicht” (ADR 0627, decision E6): the action sees every row of its app, whoever
   * triggers it — for what has to look past one person's rows (the next free number, an overlap
   * with somebody else's appointment). Without it an action sees what the person who triggers it
   * sees. A visible switch; the overview of rights names it.
   */
  systemView: z.boolean().optional(),
});

/**
 * The config as it is **written** (create, editor, assistant): with a checked
 * webhook declaration (ADR 0441) — signature check, confirmation handshake and the headers that
 * a workflow receives with the `webhook:received` event. The token itself is not here, only
 * its hash in `webhook_token_hash` (ADR 0179).
 */
export const actionConfigSchema = actionConfigBaseSchema.extend({
  webhook: actionWebhookSchema.optional(),
});

/**
 * The config as it is **stored** and read: `webhook` is not checked here,
 * but passed through unchanged (ADR 0441, addendum M1). An invalid declaration — from an
 * older bundle, by hand or from a later stricter schema — must neither break loading nor the
 * button run of the action, and it must never disappear during normalization: if it vanished,
 * the webhook would afterwards accept unsigned deliveries. It is read exclusively via
 * `actionWebhookSchema` (webhook inbound: invalid ⇒ reject).
 */
export const storedActionConfigSchema = actionConfigBaseSchema.extend({
  webhook: z.unknown().optional(),
});
export type ActionConfig = z.infer<typeof storedActionConfigSchema>;

/**
 * Backward compat: lifts an old `{ steps: [...] }` config to the graph form (`{ nodes, edges }`).
 * A config already in graph form is only validated. Pure function (tested) —
 * used everywhere existing data is read (engine, GET route).
 */
export function normalizeActionConfig(raw: unknown): ActionConfig {
  const obj = ohneLeereWebhookDeklaration(
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  );
  if (Array.isArray(obj['nodes'])) return storedActionConfigSchema.parse(obj);
  const steps = Array.isArray(obj['steps']) ? (obj['steps'] as Array<Record<string, unknown>>) : [];
  const graph = legacyStepsToGraph(steps);
  // The fields next to the steps travel along (review MCP S-27): without them an old config lost
  // `minRole`, `requireConfirmation` and the contract — and an admin action became executable
  // “immediately”, because the check runs on the normalized form.
  // Each field individually: an invalid one (nobody checked old configs) is discarded instead of
  // breaking the whole action — except `minRole` and `requireConfirmation`, which close when in doubt
  // (`admin` or ask) and `webhook`, which stays unchanged (see `storedActionConfigSchema`).
  const neben: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'steps' || k === 'nodes' || k === 'edges') continue;
    if (k === 'webhook') neben[k] = v;
    else if (storedActionConfigSchema.safeParse({ ...graph, [k]: v }).success) neben[k] = v;
    else if (k === 'minRole') neben[k] = 'admin';
    else if (k === 'requireConfirmation') neben[k] = true;
  }
  return storedActionConfigSchema.parse({ ...graph, ...neben });
}

/**
 * Chains a legacy step list into a graph: a `start` node → step 0 → step 1 → … Condition steps map
 * their `onFalse` to edges (`continue` ⇒ a `false` edge to the next node; `stop` ⇒ no `false` edge,
 * the branch ends — preserving the old `result.stop` semantics). Every other branching step reaches
 * the next one over the exits in `LEGACY_WEITER_AUSGAENGE`, never over `out` (ADR 0418).
 */
export function legacyStepsToGraph(steps: Array<Record<string, unknown>>): {
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
} {
  const nodes: Array<Record<string, unknown>> = [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
  ];
  const edges: Array<Record<string, unknown>> = [];
  const nodeId = (i: number) => `n${i}`;

  steps.forEach((step, i) => {
    nodes.push({ ...step, id: nodeId(i), position: { x: 0, y: (i + 1) * 120 } });
    const prev = i === 0 ? 'start' : nodeId(i - 1);
    const prevStep = i === 0 ? undefined : steps[i - 1];
    pushEdge(edges, prev, nodeId(i), prevStep);
  });

  return { nodes, edges };
}

/** Condition of the legacy form: `onFalse: "continue"` also continues at the no exit, otherwise it ends. */
const bedingungWeiter = (step: Record<string, unknown>): string[] =>
  step['onFalse'] === 'continue' ? ['true', 'false'] : ['true'];

/**
 * Via which exits a **branching** step of the legacy form (`{ steps: [...] }`) leads to the next
 * step. For these types the engines follow only the exit of their decision
 * (`graph-run.ts`, `BRANCHING_TYPES`) — an `out` edge leads nowhere. Until 2026-11 the
 * conversion attached everything except `condition` to `out`: a legacy-form workflow with an approval ended after
 * “Approve” silently as `success`, the steps after it never ran (existing-data finding B4).
 *
 * The same rules as the assistant's graph builder without branches (ADR 0418): a human waiting point
 * continues only after approval, a rejection ends the run. `condition` keeps
 * the meaning of the legacy form (`onFalse`, default `stop`); `ai_condition` is the same condition. Where
 * every exit continues (`switch`, `try`, `council`), the list is meant as “then it continues”
 * — like with any other step. Guard: `altform-verzweigungen.test.ts` (every type from
 * `BRANCHING_TYPES` is listed here).
 */
export const LEGACY_WEITER_AUSGAENGE: Readonly<
  Record<string, (step: Record<string, unknown>) => string[]>
> = {
  condition: bedingungWeiter,
  ai_condition: bedingungWeiter,
  council: () => ['consensus', 'dissent'],
  // Core agent (ADR 0510): done or an approval is waiting — both lead on.
  agent: () => ['done', 'pending'],
  approval: () => ['approved'],
  user_interaction: () => ['released'],
  try: () => ['success', 'error'],
  switch: (step) => {
    const faelle = Array.isArray(step['cases'])
      ? (step['cases'] as Array<{ handle?: unknown }>)
      : [];
    const handles = faelle.map((c) => c.handle).filter((h): h is string => typeof h === 'string');
    const vorgabe = typeof step['defaultHandle'] === 'string' ? step['defaultHandle'] : 'default';
    return [...new Set([...handles, vorgabe])];
  },
};

function pushEdge(
  edges: Array<Record<string, unknown>>,
  source: string,
  target: string,
  sourceStep: Record<string, unknown> | undefined
): void {
  const base = { id: `${source}->${target}`, source, target };
  const typ = sourceStep?.['type'];
  const weiter =
    typeof typ === 'string' && Object.hasOwn(LEGACY_WEITER_AUSGAENGE, typ)
      ? LEGACY_WEITER_AUSGAENGE[typ]
      : undefined;
  if (weiter && sourceStep) {
    for (const handle of weiter(sourceStep)) {
      edges.push({ ...base, id: `${source}->${target}:${handle}`, sourceHandle: handle });
    }
  } else {
    edges.push({ ...base, sourceHandle: 'out' });
  }
}

/** The authored SQL of a draft, for the editor's problems panel (ADR 0641) — as the steps carry it. */
export const checkActionSqlSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string(),
        type: z.enum(['query', 'write']),
        name: z.string().optional(),
        query: z.string(),
        connectorId: z.number().optional(),
        allRows: z.boolean().optional(),
      })
    )
    .max(200),
});
export type CheckActionSqlInput = z.infer<typeof checkActionSqlSchema>;

export const createActionSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().optional(),
  config: actionConfigSchema,
});
export type CreateActionInput = z.infer<typeof createActionSchema>;

export const updateActionSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().optional(),
  /**
   * Stored form: an **unchanged** webhook declaration stays, even if it is invalid
   * (saving other fields must not topple it); a **changed** one is checked by the route against
   * `actionWebhookSchema` (ADR 0441, addendum M1).
   */
  config: storedActionConfigSchema.optional(),
  isActive: z.boolean().optional(),
  /** Concurrency token: the `updated_at` the editor saw when loading (collaboration option 1). */
  baseUpdatedAt: z.string().optional(),
});
export type UpdateActionInput = z.infer<typeof updateActionSchema>;

/** Run input: page/element/param/flow context + optional start variables. */
export const runActionInputSchema = z.object({
  pageId: z.number().int().optional(),
  elements: z.record(z.unknown()).optional(),
  params: z.record(z.string()).optional(),
  flow: z.record(z.string()).optional(),
  vars: z.record(z.unknown()).optional(),
  /**
   * Run silently (ADR 0227): no live messages about progress and success to the triggerer. For
   * runs whose result the element itself shows — the notebook editor's automatic saving
   * otherwise reported “Action completed” every few seconds. A failure still reports.
   */
  quiet: z.boolean().optional(),
});
export type RunActionInput = z.infer<typeof runActionInputSchema>;
