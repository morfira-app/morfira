import { z } from 'zod';

import { dbTransferMappingSchema, dbTransferSourceSchema } from './db-console.js';
import {
  E_INVOICE_FORMATS,
  E_INVOICE_READ_VALIDATION_MODES,
  E_INVOICE_VALIDATION_MODES,
} from './e-invoice.js';
import { solverEngineSchema } from './solver.js';
import { workflowPollTriggerSchema } from './workflow-abfrage.js';
import {
  MAX_EMAIL_ATTACHMENTS,
  emailAttachmentFromResourceSchema,
  emailAttachmentFromVarSchema,
  stepErrorModeSchema,
  startNodeSchema,
  graphEdgeSchema,
  graphPositionSchema,
  legacyStepsToGraph,
  switchCaseSchema,
  transformOpSchema,
  aggregateOpSchema,
  httpPaginateSchema,
  validateRuleSchema,
  connectorCallFields,
} from './action.js';

/**
 * Workflow engine (phase 11). A workflow is a global, cross-app orchestration on top of the
 * action engine. Step types are a discriminated union (new type = data + registered
 * handler, analogous to action steps). Unlike action steps, workflow steps do **not** run in a
 * shared transaction — every `invoke_action` brings its own.
 */

const baseWorkflowStepSchema = z.object({
  name: z.string().optional(),
  onError: stepErrorModeSchema.default('abort'),
  retryMax: z.number().int().positive().max(10).optional(),
  /**
   * Log line for users (ADR 0416): token template, resolved after
   * the step and shown in the run's log — “Angebot ${vars.angebot.nr} an
   * ${vars.angebot.kunde} versendet” (offer … sent to …). Users never see raw step outputs (ADR 0185).
   */
  logText: z.string().max(500).optional(),
});

/**
 * What a human additionally specifies at a wait point (phase 3/4, ADR 0416): the page of the task,
 * whether a justification is mandatory and where it is written to.
 */
const wartepunktFelder = {
  /** Page of the app on which the task is processed (jump with `?runId=`). */
  pageSlug: z.string().max(120).optional(),
  /** Justification: never mandatory (default), on return/reject, or always. */
  requireComment: z.enum(['never', 'reject', 'always']).optional(),
  /** Variable into which the justification is written (empty = log only). */
  commentKey: z.string().max(120).optional(),
  /**
   * Deadline in hours from reaching the wait point (phase 4, ADR 0417). After that the run follows the
   * edge `overdue` if there is one; otherwise the assignees are reminded once.
   */
  dueHours: z.number().positive().max(8760).optional(),
  /** Four-eyes rule: whoever started the run may not decide here (ADR 0417). */
  notStarter: z.boolean().optional(),
};

/** `invoke_action`: runs an action of a (target) app; its result vars optionally under `resultKey`. */
export const invokeActionStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('invoke_action'),
  targetAppId: z.number().int().positive(),
  actionId: z.number().int().positive(),
  resultKey: z.string().optional(),
});

export const workflowConditionStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('condition'),
  left: z.string(),
  operator: z.enum(['==', '!=', '>', '<', '>=', '<=', 'empty', 'not_empty']),
  right: z.string().optional(),
  onFalse: z.enum(['stop', 'continue']).default('stop'),
});

export const workflowSetVariableStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('set_variable'),
  key: z.string().min(1),
  value: z.string(),
});

export const workflowDelayStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('delay'),
  ms: z.number().int().nonnegative().max(300_000),
});

/** `emit_event`: emits a domain event on the server workflow bus (explicit chaining).
 *  With `broadcast` additionally via SSE to all connected users with access to `targetAppId`
 *  (mandatory with broadcast — workflows are cross-app, the target app is explicit; ADR 0057). */
export const workflowEmitEventStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('emit_event'),
  eventName: z.string().min(1),
  payload: z.record(z.unknown()).optional(),
  broadcast: z.boolean().optional(),
  targetAppId: z.number().int().positive().optional(),
});

/**
 * `invoke_workflow`: starts another workflow and waits for its completion; its
 * result vars optionally under `resultKey`. A cycle guard in the engine core aborts self/
 * ring calls (see `callStack` in the engine).
 */
export const workflowInvokeWorkflowStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('invoke_workflow'),
  workflowId: z.number().int().positive(),
  resultKey: z.string().optional(),
});

/**
 * `notify`: persists a notification under a target app and pushes it immediately via SSE
 * (workflows are cross-app → the app under which the notification is stored is explicit).
 */
export const workflowNotifyStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('notify'),
  targetAppId: z.number().int().positive(),
  recipient: z.string().optional(),
  level: z.enum(['info', 'success', 'warning', 'error']).default('info'),
  title: z.string().min(1),
  body: z.string().optional(),
});

/** `ai_completion`: a single LLM call; the answer lands in `${vars.resultKey}`. */
export const workflowAiCompletionStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ai_completion'),
  prompt: z.string().min(1),
  systemPrompt: z.string().optional(),
  resultKey: z.string().min(1),
  maxTokens: z.number().int().positive().max(8000).optional(),
  temperature: z.number().min(0).max(1).optional(),
  /** Optional: model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/** `ai_condition`: LLM makes a yes/no decision; branches the graph via the true/false edges. */
export const workflowAiConditionStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ai_condition'),
  question: z.string().min(1),
  systemPrompt: z.string().optional(),
  resultKey: z.string().optional(),
  /** Optional: model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/**
 * `council`: several AI roles deliberate the same question (Core ADR-020).
 *
 * Why this is not `ai_completion` with a council setup as the model — that would work, in fact,
 * and deliver a better answer: this step additionally fetches the **structure** (individual voices,
 * consensus, dissent) and branches on it. Whoever wants only the text still uses `ai_completion`.
 */
export const workflowCouncilStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('council'),
  question: z.string().min(1),
  systemPrompt: z.string().optional(),
  resultKey: z.string().min(1),
  /** Council setup in Core, as a model reference (`@<connection>/<slug>`) — field type `core-model`. */
  model: z.string().min(1),
  /**
   * From what level of agreement the `consensus` outcome is taken. The council delivers the share
   * of votes that fall on the most common stance; below that it goes via `dissent`.
   */
  consensusThreshold: z.number().min(0).max(1).default(0.7),
});

/**
 * `agent`: run an **agent of Core** (Apps ADR 0510).
 *
 * The agent brings tools, sub-agents, knowledge and approvals with it; the step gives it a
 * task (token-resolved) and may set its variables — only insofar as the agent releases them
 * (`param_policy`, checked in Core). If the agent has an output schema, the answer lies as an **object**
 * under `resultKey.data`, and subsequent steps use it like fields.
 *
 * Two outcomes: `done` — finished, nothing waits; `pending` — the agent has requested an approval
 * that a human decides in Oversight. If the run fails or ends aborted, the
 * step fails (`onError`, `try`).
 */
export const workflowAgentStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('agent'),
  /** Name of the agent in Core. */
  agent: z.string().min(1).max(100),
  question: z.string().min(1),
  /** Variables of the agent (token-resolved) — only released ones, otherwise Core rejects the run. */
  variables: z.record(z.string(), z.string()).optional(),
  resultKey: z.string().min(1),
});

/**
 * Optional responsibility (user/group) for an interaction step. Controls in the workflow-status element
 * to whom the jump to the interaction page is offered: `user` matches the login name, `group`
 * one of the user's roles/groups (req.auth.roles). Empty = every authorized person (previous behavior).
 */
export const workflowAssignToSchema = z.object({
  kind: z.enum(['user', 'group']),
  value: z.string().min(1),
});
export type WorkflowAssignTo = z.infer<typeof workflowAssignToSchema>;

/** `approval` (R12): pauses the run for a human decision; resumes onto approved/rejected (branching). */
export const workflowApprovalStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('approval'),
  message: z.string().optional(),
  assignTo: workflowAssignToSchema.optional(),
  ...wartepunktFelder,
});

/**
 * Column definition of a `user_interaction` step. Controls the editable grid of the interaction page:
 * `key` is the field name in the rows, `editable` makes the cell editable, `additional` marks
 * a **predefined additional column** (no value in the input rows, to be filled by the user). `inputType`
 * + `required`/`options`/`min`/`max`/`pattern` follow the inline editor of the `table` element
 * (`features/elements/table/table-edit.ts`).
 */
export const workflowInteractionColumnSchema = z.object({
  key: z.string().min(1),
  label: z.string().optional(),
  editable: z.boolean().optional(),
  additional: z.boolean().optional(),
  inputType: z.enum(['text', 'number', 'date', 'select', 'checkbox', 'textarea']).optional(),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  pattern: z.string().optional(),
});
export type WorkflowInteractionColumn = z.infer<typeof workflowInteractionColumnSchema>;

/**
 * A field of the task contract. The **step** determines
 * what a human sees (`show`), changes (`edit`) and fills in (`fill`); the page only displays it,
 * the server delivers only these fields and checks the return against them
 * (`@morfira/builder-shared/aufgaben-vertrag.ts`). `from` is a dot path into the run variables
 * (default for show/edit: `key`); `rows` is a grid with `columns` as before.
 */
export const workflowTaskFieldSchema = z.object({
  key: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Feldschlüssel: Buchstaben, Ziffern, Unterstrich'),
  label: z.string().optional(),
  mode: z.enum(['show', 'edit', 'fill']),
  type: z
    .enum(['text', 'number', 'date', 'select', 'checkbox', 'textarea', 'file', 'rows'])
    .optional(),
  from: z.string().optional(),
  help: z.string().optional(),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  pattern: z.string().optional(),
  columns: z.array(workflowInteractionColumnSchema).optional(),
  allowAddRows: z.boolean().optional(),
  allowDeleteRows: z.boolean().optional(),
});
export type WorkflowTaskField = z.infer<typeof workflowTaskFieldSchema>;

/**
 * `user_interaction`: pauses the run for a real user interaction (beyond `approval`).
 * The rows from `${vars.inputKey}` are shown editable on a standard page (element `workflow-interaction`);
 * the assigned user may change cells, add/delete rows and
 * fill predefined additional columns, **save** (draft) and finally **release**
 * (`released`) or **reject/return** (`rejected`). The collected record is written on resume to
 * `${vars.outputKey}` (default = `inputKey` or `interactionResult`); afterwards the graph follows
 * the edge of the chosen handle (branching, analogous to `approval`).
 */
export const workflowUserInteractionStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('user_interaction'),
  message: z.string().optional(),
  assignTo: workflowAssignToSchema.optional(),
  inputKey: z.string().optional(),
  outputKey: z.string().optional(),
  columns: z.array(workflowInteractionColumnSchema).optional(),
  allowAddRows: z.boolean().default(true),
  allowDeleteRows: z.boolean().default(true),
  ...wartepunktFelder,
  /**
   * Task contract (phase 2). If set ⇒ the task consists of these fields, and
   * `${vars.outputKey}` receives an object `{ <field>: <value> }`; `inputKey`/`columns` then do
   * not apply. Empty ⇒ the previous grid.
   */
  fields: z
    .array(workflowTaskFieldSchema)
    .max(50)
    .refine((f) => new Set(f.map((x) => x.key)).size === f.length, 'Feldschlüssel doppelt')
    .optional(),
});

/** `for_each` (R13): invokes a target action once per row in `${vars.sourceKey}` (sequential v1). */
export const workflowForEachStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('for_each'),
  sourceKey: z.string().min(1),
  targetAppId: z.number().int().positive(),
  actionId: z.number().int().positive(),
  itemVar: z.string().min(1).default('item'),
  resultKey: z.string().optional(),
  /**
   * What an error in **one** row means.
   *
   * `abort` (default, previous behavior) topples the whole run. When handing many rows to
   * a foreign interface this is almost always wrong: a single rejected row — a
   * missing required field, a duplicate conflict — then discards the 499 successful ones too, and on the
   * next run everything starts over. `collect` continues and collects the failed
   * rows including the message under `errorKey`; whoever wants to keep them appends an `upsert_record`
   * (the error store that one otherwise builds by hand).
   */
  onItemError: z.enum(['abort', 'collect']).default('abort'),
  /** Target of the failed rows: `[{ item, error }]`. Only with `collect`. */
  errorKey: z.string().optional(),
});

/**
 * `parallel` (R13): fan-out — runs several action branches concurrently and joins
 * (waits for all). Each branch gets its own copy of the current vars; results are merged
 * back under each branch's `resultKey` after the join (no shared-state race). A failing
 * branch fails the step (honouring its `onError`). `maxConcurrency` caps simultaneous runs.
 */
export const workflowParallelBranchSchema = z.object({
  targetAppId: z.number().int().positive(),
  actionId: z.number().int().positive(),
  resultKey: z.string().optional(),
});

export const workflowParallelStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('parallel'),
  branches: z.array(workflowParallelBranchSchema).min(1).max(20),
  maxConcurrency: z.number().int().positive().max(20).optional(),
});

// ── Control ───────────────────────────────────────────────────────────────
/** `switch`: multiple branching based on a token-resolved value (N named outcomes). */
export const workflowSwitchStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('switch'),
  field: z.string().min(1),
  cases: z.array(switchCaseSchema).min(1),
  defaultHandle: z.string().min(1).default('default'),
});

/** `stop`: ends the run at this point (terminal marker; optional closing text). */
export const workflowStopStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('stop'),
  message: z.string().optional(),
});

// ── Data ───────────────────────────────────────────────────────────────────
/** `transform`: purely reshapes a rows array from `${vars.sourceKey}` → `${vars.resultKey}`. */
export const workflowTransformStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('transform'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  operations: z.array(transformOpSchema).default([]),
});

/** `aggregate`: computes metrics over `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`. */
export const workflowAggregateStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('aggregate'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  groupBy: z.string().optional(),
  operations: z.array(aggregateOpSchema).min(1),
});

/** `validate`: checks the rows from `${vars.sourceKey}` against declarative rules → `${vars.resultKey}`. */
export const workflowValidateStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('validate'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  rules: z.array(validateRuleSchema).min(1),
});

/**
 * `query`: parameterized SELECT query against a (target) app; result rows → `${vars.resultKey}`.
 * Without `connectorId` it runs read-only on the local pool, otherwise via the external connector.
 */
export const workflowQueryStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('query'),
  targetAppId: z.number().int().positive(),
  query: z.string().min(1),
  resultKey: z.string().min(1),
  connectorId: z.number().int().positive().optional(),
});

/** `upsert_record`: writes a record into the app record store of a (target) app (patch merge). */
export const workflowUpsertRecordStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('upsert_record'),
  targetAppId: z.number().int().positive(),
  collection: z.string().min(1),
  recordKey: z.string().optional(),
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  resultKey: z.string().optional(),
});

/** `delete_record`: removes a record from the app record store of a (target) app. */
export const workflowDeleteRecordStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('delete_record'),
  targetAppId: z.number().int().positive(),
  collection: z.string().min(1),
  recordKey: z.string().min(1),
  resultKey: z.string().optional(),
});

/**
 * `db_transfer`: import from an external database into a table of the (target) app — **all**
 * rows of the source in one step, via the same path as the import dialog (ADR 0233). With
 * a schedule this is the regular reconciliation (ADR 0242). The table must exist; without
 * `keyColumn` only `replace` is allowed (otherwise every run doubles the existing data).
 */
export const workflowDbTransferStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('db_transfer'),
  targetAppId: z.number().int().positive(),
  connectorId: z.number().int().positive(),
  source: dbTransferSourceSchema,
  collection: z.string().min(1).max(100),
  mapping: z.array(dbTransferMappingSchema).min(1),
  keyColumn: z.string().max(128).optional(),
  mode: z.enum(['upsert', 'replace']).default('upsert'),
  resultKey: z.string().optional(),
});

// ── Integration / output ─────────────────────────────────────────────────────
/**
 * `http_request`: outgoing HTTP call (token-resolved, SSRF-protected); response → `${vars.resultKey}`.
 *
 * **Same capabilities as the action step** — both run through the same implementation
 * (`services/http-step.ts`). Previously this one was the weaker copy: no structured
 * JSON body, no file upload, no `${secret:…}` in headers and no `expectOk`. Of all places the
 * workflow, the place for time- and event-driven handovers, thereby did not send secrets along
 * at all and carried on contentedly after a `500`.
 */
export const workflowHttpRequestStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('http_request'),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  url: z.string().min(1),
  headers: z.record(z.string()).optional(),
  body: z.string().optional(),
  /** Structured JSON body: string leaves token-resolved, then safely serialized. */
  bodyJson: z.record(z.unknown()).optional(),
  /** `multipart/form-data`: one file + form fields (for upload APIs). */
  multipart: z
    .object({
      fileField: z.string().default('file'),
      filename: z.string().default('upload.txt'),
      fileContent: z.string(),
      fields: z.record(z.string()).optional(),
    })
    .optional(),
  /** If true the step fails on a 4xx/5xx response instead of counting it as success. */
  expectOk: z.boolean().optional(),
  /**
   * Optional **HTTP connector**: base address, default headers and auth then come from the
   * admin-curated descriptor, and `url` is the **path** on it (`/` = the base itself; an
   * absolute address replaces it). The per-connector allowlist `allowPrivateHosts` applies too — the
   * only fine-grained way to an intranet address without pulling the global switch.
   *
   * The earlier guardrail “only the `api` data source reads via connectors, writing calls
   * stay with the step” remains for the **data source** (it runs without confirmation in the
   * page context). Denying the step the connector, on the other hand, only forced maintaining address, auth and
   * secrets anew in every step — worse for security, not better.
   */
  httpConnectorId: z.number().int().positive().optional(),
  /** Paging — as in the action step (same implementation). */
  paginate: httpPaginateSchema.optional(),
  /**
   * Target app for connector **and** secrets. A workflow is cross-app and has none of its own;
   * without a value only the instance-wide ones therefore apply. Pretending an app membership would be more
   * dangerous here than omitting it.
   */
  targetAppId: z.number().int().positive().optional(),
  resultKey: z.string().optional(),
  /**
   * Shape of the response in `${vars.resultKey}.body`: `auto` (default — JSON for a json content type,
   * otherwise text), `text`, `json` or **`base64`**. The latter delivers `{ base64, mimeType, filename }`
   * — the same shape as `load_resource`, so that `parse_file`/`ocr_extract`/`ai_vision_extract`
   * can dock onto it directly. Without this choice a PDF or image behind a link was unreachable:
   * the body was read as text, and bytes turned into a garbled string in the process.
   */
  responseAs: z.enum(['auto', 'text', 'json', 'base64']).optional(),
});

/**
 * `connector_call`: a named operation of an HTTP connector (ADR 0440) — the same fields and
 * the same dispatch as in the action. As with `http_request`, only `targetAppId` makes the connectors
 * of an app reachable; without it only the instance-wide ones apply.
 */
export const workflowConnectorCallStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('connector_call'),
  ...connectorCallFields,
  targetAppId: z.number().int().positive().optional(),
});

/**
 * An attachment to `send_email` in the **workflow** (ADR 0313): a stored file of the step's target app
 * or a file envelope from the variables (`render_report`, `load_resource`, `http_request`
 * with base64). An export “of this run” as in the action does not exist here — a workflow passes
 * files on via variables.
 */
export const workflowEmailAttachmentSchema = z.discriminatedUnion('source', [
  emailAttachmentFromResourceSchema,
  emailAttachmentFromVarSchema,
]);
export type WorkflowEmailAttachmentSpec = z.infer<typeof workflowEmailAttachmentSchema>;

/**
 * `send_email`: sends an email (env-gated SMTP transport; all fields token-resolved).
 * `resultKey` receives the proof of dispatch `{ messageId, to, sentAt, attachments }`.
 */
export const workflowSendEmailStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('send_email'),
  to: z.string().min(1),
  subject: z.string().min(1),
  body: z.string(),
  html: z.boolean().optional(),
  attachments: z.array(workflowEmailAttachmentSchema).max(MAX_EMAIL_ATTACHMENTS).optional(),
  /**
   * The app from which `resource` attachments come — as with `http_request` it is on the step, because
   * a workflow has none itself. Without it a `resource` attachment is an error, not a riddle.
   */
  targetAppId: z.number().int().positive().optional(),
  resultKey: z.string().optional(),
});

/**
 * `render_report`: renders a report template of a (target) app to a PDF and stores it
 * (filename/base64/mimeType) under `${vars.resultKey}` (workflows have no download channel).
 */
export const workflowRenderReportStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('render_report'),
  targetAppId: z.number().int().positive(),
  reportId: z.number().int().positive(),
  filename: z.string().min(1).default('report.pdf'),
  resultKey: z.string().optional(),
});

/**
 * `save_resource`: stores a file from `${vars.sourceKey}` as a resource of the target app (ADR 0313).
 * The source is the file envelope `{ base64, mimeType, filename }` from `render_report`, `load_resource`
 * or `http_request` (`responseAs: base64`); `${vars.resultKey}` receives `{ id, url, filename }`.
 * Until 2026-10 the step existed only in actions — a workflow might want to send a generated PDF,
 * but could not store it anywhere.
 */
export const workflowSaveResourceStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('save_resource'),
  targetAppId: z.number().int().positive(),
  sourceKey: z.string().min(1),
  /** Optional display file name (token-resolved; overrides that of the source). */
  filename: z.string().optional(),
  resultKey: z.string().optional(),
  /**
   * Retention (ADR 0320): the file is kept until the end of the calendar year “today + years” —
   * no deletion, no replacement, no retrieval without login. For invoices 8 (§ 147 AO).
   */
  retainYears: z.number().int().min(1).max(30).optional(),
});

/**
 * `e_invoice` (ADR 0315): as in the action, but the invoice goes as a file envelope to
 * `resultKey.file` (workflows have no download). `targetAppId` is needed only for attachments or
 * a visual part from stored files.
 */
export const workflowEInvoiceStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('e_invoice'),
  targetAppId: z.number().int().positive().optional(),
  sourceKey: z.string().min(1),
  format: z.enum(E_INVOICE_FORMATS).default('xrechnung-cii'),
  validation: z.enum(E_INVOICE_VALIDATION_MODES).default('auto'),
  allowRules: z.array(z.string().min(1)).max(20).optional(),
  attachments: z.array(workflowEmailAttachmentSchema).max(MAX_EMAIL_ATTACHMENTS).optional(),
  /** Visual part for ZUGFeRD (ADR 0318): the report from `render_report` in a variable. */
  pdf: workflowEmailAttachmentSchema.optional(),
  filename: z.string().optional(),
  resultKey: z.string().min(1),
});

/**
 * `e_invoice_read` (ADR 0319): as in the action; the readable view (`render`) goes as a file envelope
 * to `resultKey.view`. `targetAppId` is needed if the file is a stored resource —
 * the usual case after an inbound channel (`resource:uploaded` with `resourceId`).
 */
export const workflowEInvoiceReadStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('e_invoice_read'),
  targetAppId: z.number().int().positive().optional(),
  file: workflowEmailAttachmentSchema,
  validation: z.enum(E_INVOICE_READ_VALIDATION_MODES).default('auto'),
  render: z.boolean().optional(),
  resultKey: z.string().min(1),
});

/** `log`: writes a token-resolved message to the step log (diagnostics). */
/**
 * `set_subject` (phase 4, ADR 0417): binds the run to a record — “Angebot A-17” (offer A-17). Afterwards
 * “Meine Aufgaben” (My tasks), the log and a status matrix with record filter show the reference. For
 * runs that an event starts; a button (`workflow-trigger`) sets it itself at start.
 */
export const workflowSetSubjectStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('set_subject'),
  targetAppId: z.number().int().positive(),
  collection: z.string().min(1).max(120),
  /** Key of the record, token template (`${vars.angebot.record_key}`). */
  recordKey: z.string().min(1).max(500),
});

export const workflowLogStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('log'),
  message: z.string().min(1),
  level: z.enum(['info', 'warn', 'error']).default('info'),
});

// ── AI data enrichment (R2) ───────────────────────────────────────────────────
/** `ai_classify`: assigns a category to every row from `${vars.sourceKey}` → `${vars.resultKey}`. */
export const workflowAiClassifyStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ai_classify'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  textColumn: z.string().min(1),
  categories: z.array(z.string()).min(1),
  resultColumn: z.string().min(1).default('category'),
  /** Optional: model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/** `ai_extract`: pulls structured fields from free text per row → `${vars.resultKey}`. */
export const workflowAiExtractStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ai_extract'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  textColumn: z.string().min(1),
  schema: z.record(z.string(), z.string()),
  /** Optional: model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/** `ai_summarize`: summarizes all rows from `${vars.sourceKey}` into one text → `${vars.resultKey}`. */
export const workflowAiSummarizeStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ai_summarize'),
  sourceKey: z.string().min(1),
  resultKey: z.string().min(1),
  promptTemplate: z.string().min(1),
  maxTokens: z.number().int().positive().max(4096).optional(),
  /** Optional: model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

/**
 * Document steps (ADR 0033): scanned documents of a target app (`application_resource`) into data.
 * The source of the bytes is `resourceId` (resource id) **or** `sourceKey` (base64 from `${vars.*}`) +
 * `mimeType`. `ocr_extract` extracts text (images via Tesseract, digital PDFs via text layer),
 * `ai_vision_extract` extracts structured fields via the vision model (also from scanned PDFs).
 */
export const workflowLoadResourceStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('load_resource'),
  targetAppId: z.number().int().positive(),
  resourceId: z.string().min(1),
  resultKey: z.string().min(1),
});

/**
 * `remote_call`: delegates to a **skill-provided** out-of-process step (AL6).
 *
 * The landing place for everything that must run outside the backend process — a browser service,
 * a special library, a third-party system with its own protocol. It existed only in actions;
 * a workflow reached it only via a dedicated intermediate action.
 */

/**
 * `solve`: solves a stored optimization model (ADR 0147/0148).
 *
 * **The three inflows of the values** — all three end up in the same structure:
 *  - `valueFields`: pairs, maintained in the properties (each value is a token template),
 *  - `values`: a token template that delivers a whole JSON object (`${vars.problem}`),
 *  - both mixed; `valueFields` wins, because the field is the more specific statement.
 *
 * The second way is the one for language models: an `ai_generate` step produces the object, this
 * step accepts it. The **structure** comes from the stored model — the
 * language model fills parameters, it does not write constraints.
 *
 * Result in `${vars.resultKey}`: `{ rows, metrics, explanation }` — rows first, so that
 * `transform`/`upsert_record`/table connect directly.
 */
export const workflowSolveStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('solve'),
  /** App that owns the model — **mandatory** here: the model is app-bound. */
  targetAppId: z.number().int().positive(),
  /** Name of the stored model in the target app. */
  model: z.string().min(1).max(60),
  /** Empty ⇒ the default method stored in the model. */
  engine: solverEngineSchema.optional(),
  /** Token template that delivers a JSON object with all values. */
  values: z.string().optional(),
  /** Individual values from the properties; each value is a token template. */
  valueFields: z.record(z.string(), z.string()).optional(),
  /** Overrides the model's time budget. */
  timeBudgetMs: z.number().int().min(100).max(3_600_000).optional(),
  /** Overrides the model's seed — same seed, same result. */
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  /**
   * What should happen when there is **no** feasible solution:
   *
   *  - `abort` (default): the step topples. A flow silently continuing with an empty solution
   *    is worse than an abort with a reason.
   *  - `explain`: the run continues, and `explanation.relaxation` says **which constraint by
   *    how much** would have to give (ADR 0153) — “geht nicht” (does not work) becomes “M2 would need six hours
   *    more”. Costs a second, short computation pass.
   *  - `continue`: the run continues, without a second computation pass. For flows that handle the case
   *    themselves (e.g. report demand instead of aborting).
   */
  onInfeasible: z.enum(['abort', 'explain', 'continue']).optional(),
  /**
   * `true` (default): values that do not fit the model topple the step. `false`: the run
   * continues, `metrics.status` is `invalid_values` and `issues` says with location what
   * is missing — the basis of the correction loop: AI delivers values, the step says what is missing,
   * a second attempt corrects it.
   */
  failOnInvalidValues: z.boolean().optional(),
  /**
   * Chain: what is taken over from a predecessor stage (ADR 0154). `from` is a token on the
   * result of a previous `solve` step (`${vars.stufe1}`).
   *
   *  - `warmstart`: its solution as a **starting point** — nothing is fixed, it just goes faster.
   *  - `lexicographic`: its objective value as a **bound** (`tolerance` = share, default 1 = full):
   *    “maximize the contribution margin, then minimize the routes at no less than 98 % of it.”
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

export const workflowRemoteCallStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('remote_call'),
  /** stepKey of the skill-provided remote step definition. */
  step: z.string().min(1),
  /** Optional rows/data as `input` to the service (dot paths allowed). */
  sourceKey: z.string().optional(),
  resultKey: z.string().min(1),
  params: z.record(z.string()).optional(),
  /** App for resolving the service token; without it the instance-wide one applies. */
  targetAppId: z.number().int().positive().optional(),
});

/**
 * `js_transform`: runs a **stored** calculation rule of an app in the QuickJS sandbox
 * (ADR 0068). For transformations that the declarative `transform` operations do not cover.
 */
export const workflowJsTransformStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('js_transform'),
  /** App that owns the rule — **mandatory** here: the code is app-bound. */
  targetAppId: z.number().int().positive(),
  fn: z.string().min(1).max(100),
  input: z.string().default('{}'),
  resultKey: z.string().min(1),
  failOnError: z.boolean().optional(),
});

/**
 * `parse_file`: reads a file via the parser registry (rule 15g) into **rows** under
 * `${vars.resultKey}` — without writing. Counterpart of the action step of the same name; in the workflow
 * it is the step that makes a time- or event-driven import possible at all without a detour
 * via an action.
 *
 * `targetAppId` is needed **only** for `resourceId` (the resource belongs to an app). Whoever reads from
 * `sourceKey` omits it: a mandatory app would be a dummy there.
 */
export const workflowParseFileStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('parse_file'),
  format: z.string().min(1),
  sourceKey: z.string().optional(),
  targetAppId: z.number().int().positive().optional(),
  resourceId: z.string().optional(),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  resultKey: z.string().min(1),
});

/** `html_extract`: rows are extracted from an HTML page (selectors, no browser) — like the action variant. */
export const workflowHtmlExtractStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('html_extract'),
  sourceKey: z.string().min(1),
  rowSelector: z.string().optional(),
  fields: z.record(z.string(), z.string()).refine((f) => Object.keys(f).length > 0, {
    message: 'html_extract: at least one field is required',
  }),
  baseUrl: z.string().optional(),
  resultKey: z.string().min(1),
});

export const workflowOcrExtractStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ocr_extract'),
  targetAppId: z.number().int().positive(),
  resourceId: z.string().optional(),
  sourceKey: z.string().optional(),
  mimeType: z.string().optional(),
  languages: z.array(z.string()).optional(),
  resultKey: z.string().min(1),
});

export const workflowAiVisionExtractStepSchema = baseWorkflowStepSchema.extend({
  type: z.literal('ai_vision_extract'),
  targetAppId: z.number().int().positive(),
  resourceId: z.string().optional(),
  sourceKey: z.string().optional(),
  mimeType: z.string().optional(),
  schema: z.record(z.string(), z.string()),
  prompt: z.string().optional(),
  resultKey: z.string().min(1),
  /** Optional: vision model (from Core's registry); empty ⇒ instance-wide default model. */
  model: z.string().optional(),
});

export const workflowStepSchema = z.discriminatedUnion('type', [
  invokeActionStepSchema,
  workflowConditionStepSchema,
  workflowSetVariableStepSchema,
  workflowDelayStepSchema,
  workflowEmitEventStepSchema,
  workflowInvokeWorkflowStepSchema,
  workflowNotifyStepSchema,
  workflowAiCompletionStepSchema,
  workflowAiConditionStepSchema,
  workflowCouncilStepSchema,
  workflowAgentStepSchema,
  workflowApprovalStepSchema,
  workflowUserInteractionStepSchema,
  workflowForEachStepSchema,
  workflowParallelStepSchema,
  workflowSwitchStepSchema,
  workflowStopStepSchema,
  workflowTransformStepSchema,
  workflowAggregateStepSchema,
  workflowValidateStepSchema,
  workflowQueryStepSchema,
  workflowUpsertRecordStepSchema,
  workflowDeleteRecordStepSchema,
  workflowDbTransferStepSchema,
  workflowHttpRequestStepSchema,
  workflowConnectorCallStepSchema,
  workflowSendEmailStepSchema,
  workflowRenderReportStepSchema,
  workflowLogStepSchema,
  workflowSetSubjectStepSchema,
  workflowAiClassifyStepSchema,
  workflowAiExtractStepSchema,
  workflowAiSummarizeStepSchema,
  workflowLoadResourceStepSchema,
  workflowSaveResourceStepSchema,
  workflowEInvoiceStepSchema,
  workflowEInvoiceReadStepSchema,
  workflowParseFileStepSchema,
  workflowHtmlExtractStepSchema,
  workflowSolveStepSchema,
  workflowRemoteCallStepSchema,
  workflowJsTransformStepSchema,
  workflowOcrExtractStepSchema,
  workflowAiVisionExtractStepSchema,
]);
export type WorkflowStep = z.infer<typeof workflowStepSchema>;
export type WorkflowStepType = WorkflowStep['type'];

/** Graph model — analogous to the action engine (see action.ts › *Graph-Modell* (graph model)). */
const wfNodeExtras = { id: z.string().min(1), position: graphPositionSchema };

export const workflowNodeSchema = z.discriminatedUnion('type', [
  startNodeSchema,
  invokeActionStepSchema.extend(wfNodeExtras),
  workflowConditionStepSchema.extend(wfNodeExtras),
  workflowSetVariableStepSchema.extend(wfNodeExtras),
  workflowDelayStepSchema.extend(wfNodeExtras),
  workflowEmitEventStepSchema.extend(wfNodeExtras),
  workflowInvokeWorkflowStepSchema.extend(wfNodeExtras),
  workflowNotifyStepSchema.extend(wfNodeExtras),
  workflowAiCompletionStepSchema.extend(wfNodeExtras),
  workflowAiConditionStepSchema.extend(wfNodeExtras),
  workflowCouncilStepSchema.extend(wfNodeExtras),
  workflowAgentStepSchema.extend(wfNodeExtras),
  workflowApprovalStepSchema.extend(wfNodeExtras),
  workflowUserInteractionStepSchema.extend(wfNodeExtras),
  workflowForEachStepSchema.extend(wfNodeExtras),
  workflowParallelStepSchema.extend(wfNodeExtras),
  workflowSwitchStepSchema.extend(wfNodeExtras),
  workflowStopStepSchema.extend(wfNodeExtras),
  workflowTransformStepSchema.extend(wfNodeExtras),
  workflowAggregateStepSchema.extend(wfNodeExtras),
  workflowValidateStepSchema.extend(wfNodeExtras),
  workflowQueryStepSchema.extend(wfNodeExtras),
  workflowUpsertRecordStepSchema.extend(wfNodeExtras),
  workflowDeleteRecordStepSchema.extend(wfNodeExtras),
  workflowDbTransferStepSchema.extend(wfNodeExtras),
  workflowHttpRequestStepSchema.extend(wfNodeExtras),
  workflowConnectorCallStepSchema.extend(wfNodeExtras),
  workflowSendEmailStepSchema.extend(wfNodeExtras),
  workflowRenderReportStepSchema.extend(wfNodeExtras),
  workflowLogStepSchema.extend(wfNodeExtras),
  workflowSetSubjectStepSchema.extend(wfNodeExtras),
  workflowAiClassifyStepSchema.extend(wfNodeExtras),
  workflowAiExtractStepSchema.extend(wfNodeExtras),
  workflowAiSummarizeStepSchema.extend(wfNodeExtras),
  workflowLoadResourceStepSchema.extend(wfNodeExtras),
  workflowSaveResourceStepSchema.extend(wfNodeExtras),
  workflowEInvoiceStepSchema.extend(wfNodeExtras),
  workflowEInvoiceReadStepSchema.extend(wfNodeExtras),
  workflowParseFileStepSchema.extend(wfNodeExtras),
  workflowHtmlExtractStepSchema.extend(wfNodeExtras),
  workflowRemoteCallStepSchema.extend(wfNodeExtras),
  workflowJsTransformStepSchema.extend(wfNodeExtras),
  workflowSolveStepSchema.extend(wfNodeExtras),
  workflowOcrExtractStepSchema.extend(wfNodeExtras),
  workflowAiVisionExtractStepSchema.extend(wfNodeExtras),
]);
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowConfigSchema = z.object({
  nodes: z.array(workflowNodeSchema).default([]),
  edges: z.array(graphEdgeSchema).default([]),
  timeoutMs: z.number().int().positive().max(3_600_000).optional(),
});
export type WorkflowConfig = z.infer<typeof workflowConfigSchema>;

/** Backward-compat: old `{ steps: [...] }` workflow config → graph form (see normalizeActionConfig). */
export function normalizeWorkflowConfig(raw: unknown): WorkflowConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  if (Array.isArray(obj['nodes'])) return workflowConfigSchema.parse(obj);
  const steps = Array.isArray(obj['steps']) ? (obj['steps'] as Array<Record<string, unknown>>) : [];
  const graph = legacyStepsToGraph(steps);
  return workflowConfigSchema.parse({
    ...graph,
    ...(typeof obj['timeoutMs'] === 'number' ? { timeoutMs: obj['timeoutMs'] } : {}),
  });
}

/** `poll` = polling trigger (ADR 0445): on a beat asks a reading connector operation. */
export const workflowTriggerTypeSchema = z.enum(['manual', 'event', 'cron', 'poll']);

/**
 * Triggers that fire **without a human's click** (ADR 0448): event, schedule, polling on a beat.
 * A new workflow with one of them is created switched off on the server if `isActive` is not
 * explicitly sent along — the default applies to every caller, not just editor and assistant.
 */
export const AUSLOESER_OHNE_MENSCHEN = ['event', 'cron', 'poll'] as const;

/** Is a new workflow created switched on? What is stated explicitly applies; otherwise only a manual one. */
export function startetEingeschaltet(triggerType: string, isActive?: boolean): boolean {
  if (isActive !== undefined) return isActive;
  return !(AUSLOESER_OHNE_MENSCHEN as readonly string[]).includes(triggerType);
}
export type WorkflowTriggerType = z.infer<typeof workflowTriggerTypeSchema>;

/**
 * Rough structure check of a 5-field cron expression (minute hour day month weekday). Keeps the
 * schema backend-free; the exact range/semantics validation is done by the scheduler in the backend
 * (`services/workflows/cron-match.ts` → `isValidCron`), invalid expressions never match there.
 */
const cronFieldRe = /^[\d*,/-]+$/;
function looksLikeCron(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  return parts.length === 5 && parts.every((p) => cronFieldRe.test(p));
}

/**
 * Trigger configuration of a `cron` workflow. Two variants:
 *  - `cronExpression` (calendar-based, takes precedence): “Mo 8:00” (Mon 8:00) = `0 8 * * 1`, “1. des Monats” (1st of the month) = `0 0 1 * *`.
 *  - `intervalSeconds` (every N seconds): simple fixed-interval run.
 */
export const workflowTriggerConfigSchema = z
  .object({
    intervalSeconds: z.number().int().positive().optional(),
    cronExpression: z
      .string()
      .trim()
      .refine(looksLikeCron, 'cronExpression must be 5 space-separated fields')
      .optional(),
  })
  // Strict since ADR 0445: otherwise this form would accept an invalid polling declaration as `{}` —
  // the fields would silently vanish, and a trigger without a connector would be stored.
  .strict();
export type WorkflowTriggerConfig = z.infer<typeof workflowTriggerConfigSchema>;

/** Trigger configuration: the polling one (ADR 0445) or that of the schedule. */
const anyTriggerConfigSchema = z.union([workflowPollTriggerSchema, workflowTriggerConfigSchema]);

/** A polling trigger needs its declaration — without it the workflow would be a trigger without a source. */
function abfrageBrauchtDeklaration(
  w: { triggerType?: string | undefined; triggerConfig?: unknown },
  ctx: z.RefinementCtx
): void {
  if (w.triggerType !== 'poll' || w.triggerConfig === undefined) return;
  if (workflowPollTriggerSchema.safeParse(w.triggerConfig).success) return;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['triggerConfig'],
    message: 'a poll trigger needs its declaration (connector, operation, state)',
  });
}

export const createWorkflowSchema = z
  .object({
    name: z.string().min(1).max(100),
    description: z.string().optional(),
    triggerType: workflowTriggerTypeSchema.default('manual'),
    triggerConfig: anyTriggerConfigSchema.optional(),
    config: workflowConfigSchema,
    /** Create switched off (ADR 0445) — polling begins only when a human switches it on. */
    isActive: z.boolean().optional(),
  })
  .superRefine(abfrageBrauchtDeklaration);
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;

export const updateWorkflowSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    description: z.string().optional(),
    triggerType: workflowTriggerTypeSchema.optional(),
    triggerConfig: anyTriggerConfigSchema.optional(),
    config: workflowConfigSchema.optional(),
    isActive: z.boolean().optional(),
    /**
     * Save even if the new version removes or changes the wait point of waiting runs —
     * these runs are aborted in the process (ADR 0309). Without the setting the server answers with
     * `409 WAITING_RUNS_AFFECTED` and the list of the runs.
     */
    abortWaitingRuns: z.boolean().optional(),
    /**
     * Save even if the new version invalidates the state of a polling trigger (different
     * connector, different operation, different values or state fields, ADR 0445 M2). The state then begins
     * “from now”. Without the setting the server answers with `409 POLL_STATE_RESET_REQUIRED`.
     */
    resetPollState: z.boolean().optional(),
  })
  .superRefine(abfrageBrauchtDeklaration);
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;

export const createSubscriptionSchema = z.object({
  eventPattern: z.string().min(1),
  filterConfig: z.record(z.unknown()).optional(),
});
export type CreateSubscriptionInput = z.infer<typeof createSubscriptionSchema>;

export const runWorkflowInputSchema = z.object({
  vars: z.record(z.unknown()).optional(),
  /** Page pass-through params merged into the run's initial vars (workflow-trigger element).
   *  `vars` and `params` are **values**, the server resolves nothing in them (ADR 0185). */
  params: z.record(z.string()).optional(),
  /** Deprecated (ADR 0185): the page snapshot served for server-side resolution of
   *  `${page.elements.*}`/`${flow.*}` in the values. The browser now does that before sending;
   *  the fields remain allowed so that an old browser state does not fail with 400, and
   *  are ignored. */
  elements: z.record(z.unknown()).optional(),
  flow: z.record(z.string()).optional(),
  /** Record to which the run is bound (ADR 0417) — table of the app and key. */
  subject: z
    .object({ collection: z.string().min(1).max(120), recordKey: z.string().min(1).max(500) })
    .optional(),
});
export type RunWorkflowInput = z.infer<typeof runWorkflowInputSchema>;
