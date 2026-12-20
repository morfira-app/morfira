import { isPdfEInvoiceFormat, type ActionStepType, type StepErrorMode } from '@morfira/zod-schemas';

import {
  attachmentsFromRaw,
  attachmentsToPayload,
  type EditableEmailAttachment,
} from './email-attachments.js';
import { isParserOptionRecord } from './records/import-options.js';

/**
 * Editor-local, fully-stringified representation of an action step (all inputs are controlled
 * text/select fields). Converted to the real discriminated-union shape on save via
 * `stepToPayload`; the backend Zod schema (`actionStepSchema`) is the validating authority.
 */
export type ConditionOperator = '==' | '!=' | '>' | '<' | '>=' | '<=' | 'empty' | 'not_empty';
export type NotifyLevel = 'info' | 'success' | 'warning' | 'error';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** Shape of the HTTP response in the result variable (`base64` yields a file envelope). */
export type ResponseAs = 'auto' | 'text' | 'json' | 'base64';

export interface EditableStep {
  type: ActionStepType;
  name: string;
  onError: StepErrorMode;
  retryMax: string;
  query: string;
  resultKey: string;
  connectorId: string; // '' = local pool
  left: string;
  operator: ConditionOperator;
  right: string;
  onFalse: 'stop' | 'continue';
  key: string;
  value: string;
  eventName: string;
  payload: string; // JSON text
  broadcast: boolean;
  /** write: explicitly confirmed that the statement hits all rows (ADR 0220). */
  allRows: boolean;
  /** solve: name of the stored optimization model (ADR 0147). */
  solverModel: string;
  /** solve: '' = the default method stored in the model. */
  solverEngine: string;
  /** solve: token template that yields a JSON object with all values. */
  solverValues: string;
  /** solve: '' = time budget of the model. */
  solverTimeBudget: string;
  /** solve: '' = seed of the model. */
  solverSeed: string;
  /** solve: what happens on infeasibility — abort · explain · continue (ADR 0153). */
  solverOnInfeasible: string;
  /** solve: token for the result of a preceding stage ('' = no chain, ADR 0154). */
  solverInheritFrom: string;
  /** solve: warmstart · lexicographic · fix. */
  solverInheritMode: string;
  /** solve: share of the inherited target value that must be held ('' = full). */
  solverInheritTolerance: string;

  /** solve: does a value error fail the step? (default on; off = correction loop) */
  solverFailOnInvalidValues: boolean;
  /** js_transform: token template of the input (JSON text or a `${…}` expression). */
  jsInput: string;
  /** js_transform: does a guest error fail the step? (default on) */
  jsFailOnError: boolean;
  ms: string;
  level: NotifyLevel;
  title: string;
  body: string;
  recipient: string;
  // Phase 17 — I/O steps
  method: HttpMethod;
  responseAs: ResponseAs;
  /** '' = free address; otherwise the id of an HTTP connector (base, auth, headers from there). */
  httpConnectorId: string;
  /** Treat a 4xx/5xx response as an error instead of letting it pass as success. */
  expectOk: boolean;
  /** connector_call: key of the operation on the connector (ADR 0440). */
  operation: string;
  /** connector_call: values of the parameters — key → token template. */
  operationParams: Record<string, string>;
  /** Pagination rule as JSON text ('' = none); the step then fetches all pages. */
  paginate: string;
  /** `multipart/form-data` upload as JSON — text or file from a variable (A7/A1). */
  multipart: string;
  url: string;
  headers: string; // JSON text
  to: string;
  subject: string;
  /** send_email: body as HTML (was lost on saving in the editor until 2026-10). */
  html: boolean;
  /** send_email: attachments (ADR 0313). */
  attachments: EditableEmailAttachment[];
  /** e_invoice: visual part of a ZUGFeRD invoice (ADR 0318) — none or one row. */
  invoicePdf: EditableEmailAttachment[];
  /** e_invoice_read: the incoming invoice (ADR 0319) — none or one row. */
  readFile: EditableEmailAttachment[];
  /** e_invoice_read: store a readable view as PDF. */
  renderView: boolean;
  sourceKey: string;
  filename: string;
  reportId: string;
  // transform / aggregate
  operations: string; // JSON text (array of ops)
  groupBy: string;
  // switch / validate (R3)
  field: string;
  cases: string; // JSON text: [{ value, handle }]
  defaultHandle: string;
  rules: string; // JSON text: [{ field, check, ... }]
  // AI data-enrichment (R2)
  textColumn: string;
  categories: string; // JSON text: string[]
  resultColumn: string;
  schemaText: string; // JSON text: { field: type }
  promptTemplate: string;
  maxTokens: string;
  // Record-store steps (App-Record-Store)
  collection: string;
  recordKey: string;
  dataMap: string; // JSON text: { field: valueTemplate }
  // Macro runtime step (G7 v2)
  macroType: string;
  macroParams: string; // JSON text: { paramKey: value }
  // Orchestration (invoke_action / for_each / try)
  actionId: string;
  itemVar: string;
  /** for_each: 'collect' collects failed rows instead of failing the run. */
  onItemError: 'abort' | 'collect';
  errorKey: string;
  // log
  logLevel: 'info' | 'warn' | 'error';
  message: string;
  // agent (ADR 0510): name of the Core agent, task and variables as JSON text
  agent: string;
  agentQuestion: string;
  agentVariables: string;
  // ai_generate
  prompt: string;
  systemPrompt: string;
  temperature: string;
  model: string; // ai_*: optional model (from Core's registry); '' = instance-wide default model
  /** knowledge_check: at most this many section pairs per run (ADR 0347). */
  checkLimit: string;
  // import_file / parse_file
  format: string;
  keyField: string;
  /**
   * Settings **declared** by the parser (delimiter, header row, sheet) — as an object, not
   * as JSON text: the interface renders real fields from them (`ImportOptionFields`), they come
   * from the registry and are not free text.
   */
  formatOptions: Record<string, string | number | boolean>;
  // html_extract — row selector, field selectors (JSON text) and the base for relative links
  rowSelector: string;
  fieldSelectors: string;
  baseUrl: string;
  // save_resource
  artifactIndex: string;
  /** save_resource: retain (years, ADR 0320) — empty means no. */
  retainYears: string;
  /** e_invoice: `auto` = validate if a validation service is there; `required` = abort otherwise (ADR 0316). */
  validation: string;
  /** e_invoice: approved rules, comma-separated (e.g. “BR-AE-02”). */
  allowRules: string;
  // wasm_transform (Stufe C / AL5) — params reuse the macroParams JSON field
  fn: string;
  // remote_call (Stufe C / AL6) — params reuse the macroParams JSON field
  remoteStep: string;
  // Document steps (ADR 0033) — schema/prompt reuse schemaText/prompt; bytes via resourceId or sourceKey
  resourceId: string;
  mimeType: string;
  languages: string; // comma-separated, e.g. "deu, eng"
}

export type LogLevel = 'info' | 'warn' | 'error';
export const LOG_LEVELS: LogLevel[] = ['info', 'warn', 'error'];

export const STEP_TYPES: ActionStepType[] = [
  'query',
  'write',
  'upsert_record',
  'delete_record',
  'query_records',
  'macro',
  'condition',
  'set_variable',
  'emit_event',
  'delay',
  'notify',
  'reject',
  'http_request',
  'connector_call',
  'send_email',
  'excel_export',
  'pdf_export',
  'render_report',
  'transform',
  'aggregate',
  'switch',
  'validate',
  'ai_classify',
  'ai_extract',
  'ai_summarize',
  'ai_generate',
  'agent',
  'knowledge_check',
  'invoke_action',
  'for_each',
  'try',
  'log',
  'import_file',
  'parse_file',
  'html_extract',
  'save_resource',
  'e_invoice',
  'e_invoice_read',
  'wasm_transform',
  'solve',
  'js_transform',
  'remote_call',
  'load_resource',
  'ocr_extract',
  'ai_vision_extract',
];

export const HTTP_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export const RESPONSE_AS_MODES: ResponseAs[] = ['auto', 'text', 'json', 'base64'];

export const ERROR_MODES: StepErrorMode[] = ['abort', 'skip', 'retry'];

export const OPERATORS: ConditionOperator[] = [
  '==',
  '!=',
  '>',
  '<',
  '>=',
  '<=',
  'empty',
  'not_empty',
];

export const NOTIFY_LEVELS: NotifyLevel[] = ['info', 'success', 'warning', 'error'];

export function emptyStep(type: ActionStepType): EditableStep {
  return {
    type,
    name: '',
    onError: 'abort',
    retryMax: '',
    query: '',
    resultKey: '',
    connectorId: '',
    left: '',
    operator: '==',
    right: '',
    onFalse: 'stop',
    key: '',
    value: '',
    eventName: '',
    payload: '',
    broadcast: false,
    allRows: false,
    solverModel: '',
    solverEngine: '',
    solverValues: '',
    solverTimeBudget: '',
    solverSeed: '',
    solverOnInfeasible: 'abort',
    solverInheritFrom: '',
    solverInheritMode: 'warmstart',
    solverInheritTolerance: '',
    solverFailOnInvalidValues: true,
    jsInput: '{}',
    jsFailOnError: true,
    ms: '1000',
    level: 'info',
    title: '',
    body: '',
    recipient: '',
    method: 'GET',
    responseAs: 'auto',
    httpConnectorId: '',
    expectOk: false,
    operation: '',
    operationParams: {},
    paginate: '',
    multipart: '',
    url: '',
    headers: '',
    to: '',
    subject: '',
    html: false,
    attachments: [],
    invoicePdf: [],
    // The incoming invoice usually comes as a stored file (upload, intake).
    readFile: type === 'e_invoice_read' ? [{ source: 'resource', ref: '', filename: '' }] : [],
    renderView: false,
    sourceKey: '',
    filename: '',
    reportId: '',
    operations: '',
    groupBy: '',
    field: '',
    cases: '',
    defaultHandle: 'default',
    rules: '',
    textColumn: '',
    categories: '',
    resultColumn: 'category',
    schemaText: '',
    promptTemplate: '',
    maxTokens: '',
    collection: '',
    recordKey: '',
    dataMap: '',
    macroType: '',
    macroParams: '',
    checkLimit: '10',
    actionId: '',
    itemVar: 'item',
    onItemError: 'abort',
    errorKey: 'error',
    logLevel: 'info',
    message: '',
    agent: '',
    agentQuestion: '',
    agentVariables: '',
    prompt: '',
    systemPrompt: '',
    temperature: '',
    model: '',
    // e_invoice shares `format` with the file steps, but has its own default.
    format: type === 'e_invoice' ? 'xrechnung-cii' : 'csv',
    keyField: '',
    formatOptions: {},
    rowSelector: '',
    fieldSelectors: '',
    baseUrl: '',
    artifactIndex: '',
    retainYears: '',
    validation: 'auto',
    allowRules: '',
    fn: '',
    remoteStep: '',
    resourceId: '',
    mimeType: '',
    languages: '',
  };
}

function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v);
}

/** Build an `EditableStep` from a persisted step object (edit mode). */
export function editableFromStep(raw: Record<string, unknown>): EditableStep {
  const base = emptyStep((raw['type'] as ActionStepType) ?? 'query');
  return {
    ...base,
    name: str(raw['name']),
    onError: (raw['onError'] as StepErrorMode) ?? 'abort',
    retryMax: str(raw['retryMax']),
    query: str(raw['query']),
    resultKey: str(raw['resultKey']),
    // js_transform: `input` falls back to '{}', `failOnError` is on by default —
    // a missing value in existing data must not lead to silently continuing in the error case.
    jsInput: raw['input'] === undefined ? '{}' : str(raw['input']),
    jsFailOnError: raw['failOnError'] !== false,
    solverModel: str(raw['model']),
    solverEngine: str(raw['engine']),
    solverValues: str(raw['values']),
    solverTimeBudget: raw['timeBudgetMs'] !== undefined ? String(raw['timeBudgetMs']) : '',
    solverSeed: raw['seed'] !== undefined ? String(raw['seed']) : '',
    // The default is on: a missing value in existing data must not lead to silently continuing with
    // an empty solution (the same rule as for `failOnError` of js_transform).
    solverOnInfeasible: str(raw['onInfeasible']) || 'abort',
    solverInheritFrom: str((raw['inherit'] as Record<string, unknown> | undefined)?.['from']),
    solverInheritMode:
      str((raw['inherit'] as Record<string, unknown> | undefined)?.['mode']) || 'warmstart',
    solverInheritTolerance: str(
      (raw['inherit'] as Record<string, unknown> | undefined)?.['tolerance']
    ),
    solverFailOnInvalidValues: raw['failOnInvalidValues'] !== false,
    connectorId: str(raw['connectorId']),
    left: str(raw['left']),
    operator: (raw['operator'] as ConditionOperator) ?? '==',
    right: str(raw['right']),
    onFalse: (raw['onFalse'] as 'stop' | 'continue') ?? 'stop',
    key: str(raw['key']),
    value: str(raw['value']),
    eventName: str(raw['eventName']),
    payload: raw['payload'] !== undefined ? JSON.stringify(raw['payload'], null, 2) : '',
    broadcast: raw['broadcast'] === true,
    allRows: raw['allRows'] === true,
    ms: raw['ms'] !== undefined ? String(raw['ms']) : '1000',
    checkLimit: raw['limit'] !== undefined ? String(raw['limit']) : '10',
    level: (raw['level'] as NotifyLevel) ?? 'info',
    title: str(raw['title']),
    body: str(raw['body']),
    recipient: str(raw['recipient']),
    method: (raw['method'] as HttpMethod) ?? 'GET',
    responseAs: (raw['responseAs'] as ResponseAs) ?? 'auto',
    httpConnectorId: str(raw['httpConnectorId']),
    expectOk: raw['expectOk'] === true,
    operation: str(raw['operation']),
    operationParams: operationParamsFromRaw(raw['params']),
    paginate: raw['paginate'] !== undefined ? JSON.stringify(raw['paginate'], null, 2) : '',
    multipart: raw['multipart'] !== undefined ? JSON.stringify(raw['multipart'], null, 2) : '',
    url: str(raw['url']),
    headers: raw['headers'] !== undefined ? JSON.stringify(raw['headers'], null, 2) : '',
    to: str(raw['to']),
    subject: str(raw['subject']),
    html: raw['html'] === true,
    attachments: attachmentsFromRaw(raw['attachments']),
    invoicePdf: attachmentsFromRaw(raw['pdf'] === undefined ? [] : [raw['pdf']]),
    readFile: attachmentsFromRaw(raw['file'] === undefined ? [] : [raw['file']]),
    renderView: raw['render'] === true,
    sourceKey: str(raw['sourceKey']),
    filename: str(raw['filename']),
    reportId: str(raw['reportId']),
    operations: raw['operations'] !== undefined ? JSON.stringify(raw['operations'], null, 2) : '',
    groupBy: str(raw['groupBy']),
    field: str(raw['field']),
    cases: raw['cases'] !== undefined ? JSON.stringify(raw['cases'], null, 2) : '',
    defaultHandle: raw['defaultHandle'] !== undefined ? str(raw['defaultHandle']) : 'default',
    rules: raw['rules'] !== undefined ? JSON.stringify(raw['rules'], null, 2) : '',
    textColumn: str(raw['textColumn']),
    categories: raw['categories'] !== undefined ? JSON.stringify(raw['categories'], null, 2) : '',
    resultColumn: raw['resultColumn'] !== undefined ? str(raw['resultColumn']) : 'category',
    schemaText: raw['schema'] !== undefined ? JSON.stringify(raw['schema'], null, 2) : '',
    promptTemplate: str(raw['promptTemplate']),
    maxTokens: str(raw['maxTokens']),
    collection: str(raw['collection']),
    recordKey: str(raw['recordKey']),
    dataMap: raw['data'] !== undefined ? JSON.stringify(raw['data'], null, 2) : '',
    macroType: str(raw['macroType']),
    macroParams: raw['params'] !== undefined ? JSON.stringify(raw['params'], null, 2) : '',
    actionId: str(raw['actionId']),
    itemVar: raw['itemVar'] !== undefined ? str(raw['itemVar']) : 'item',
    onItemError: raw['onItemError'] === 'collect' ? 'collect' : 'abort',
    errorKey: raw['errorKey'] !== undefined ? str(raw['errorKey']) : 'error',
    logLevel: (raw['level'] as LogLevel) ?? 'info',
    message: str(raw['message']),
    agent: str(raw['agent']),
    agentQuestion: str(raw['question']),
    agentVariables:
      raw['variables'] && typeof raw['variables'] === 'object'
        ? JSON.stringify(raw['variables'], null, 2)
        : '',
    prompt: str(raw['prompt']),
    systemPrompt: str(raw['systemPrompt']),
    temperature: str(raw['temperature']),
    model: str(raw['model']),
    format: raw['format'] !== undefined ? str(raw['format']) : base.format,
    keyField: str(raw['keyField']),
    formatOptions: isParserOptionRecord(raw['options']) ? raw['options'] : {},
    rowSelector: str(raw['rowSelector']),
    fieldSelectors: raw['fields'] !== undefined ? JSON.stringify(raw['fields'], null, 2) : '',
    baseUrl: str(raw['baseUrl']),
    artifactIndex: str(raw['artifactIndex']),
    retainYears: str(raw['retainYears']),
    validation: readValidation(raw['validation']),
    allowRules: Array.isArray(raw['allowRules']) ? (raw['allowRules'] as string[]).join(', ') : '',
    fn: str(raw['fn']),
    remoteStep: str(raw['step']),
    resourceId: str(raw['resourceId']),
    mimeType: str(raw['mimeType']),
    languages: Array.isArray(raw['languages']) ? (raw['languages'] as string[]).join(', ') : '',
  };
}

/**
 * Convert an `EditableStep` to its persisted shape. Throws on invalid `emit_event` payload JSON
 * (surfaced to the user); all other validation is delegated to the backend Zod schema.
 */
export function stepToPayload(s: EditableStep): Record<string, unknown> {
  const common: Record<string, unknown> = { type: s.type, onError: s.onError };
  if (s.name) common['name'] = s.name;
  if (s.onError === 'retry' && s.retryMax) common['retryMax'] = Number(s.retryMax);

  switch (s.type) {
    case 'query':
      return {
        ...common,
        query: s.query,
        resultKey: s.resultKey,
        ...(s.connectorId ? { connectorId: Number(s.connectorId) } : {}),
      };
    case 'write':
      return {
        ...common,
        query: s.query,
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(s.allRows ? { allRows: true } : {}),
      };
    case 'upsert_record':
      return {
        ...common,
        collection: s.collection,
        ...(s.recordKey ? { recordKey: s.recordKey } : {}),
        data: s.dataMap.trim() ? (JSON.parse(s.dataMap) as Record<string, unknown>) : {},
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'delete_record':
      return {
        ...common,
        collection: s.collection,
        recordKey: s.recordKey,
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'query_records':
      return { ...common, collection: s.collection, resultKey: s.resultKey };
    case 'macro':
      return {
        ...common,
        macroType: s.macroType,
        params: s.macroParams.trim() ? (JSON.parse(s.macroParams) as Record<string, string>) : {},
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'condition':
      return {
        ...common,
        left: s.left,
        operator: s.operator,
        ...(s.right ? { right: s.right } : {}),
        onFalse: s.onFalse,
      };
    case 'set_variable':
      return { ...common, key: s.key, value: s.value };
    case 'emit_event':
      return {
        ...common,
        eventName: s.eventName,
        ...(s.payload.trim() ? { payload: JSON.parse(s.payload) as unknown } : {}),
        ...(s.broadcast ? { broadcast: true } : {}),
      };
    case 'delay':
      return { ...common, ms: Number(s.ms) };
    case 'notify':
      return {
        ...common,
        level: s.level,
        title: s.title,
        ...(s.body ? { body: s.body } : {}),
        ...(s.recipient ? { recipient: s.recipient } : {}),
      };
    case 'reject':
      return { ...common, message: s.message, ...(s.field ? { field: s.field } : {}) };
    case 'http_request':
      return {
        ...common,
        method: s.method,
        url: s.url,
        ...(s.headers.trim() ? { headers: JSON.parse(s.headers) as Record<string, string> } : {}),
        ...(s.body ? { body: s.body } : {}),
        // `auto` is the schema's default — sending it along would extend every existing step by a
        // field that changes nothing.
        ...(s.responseAs !== 'auto' ? { responseAs: s.responseAs } : {}),
        ...(s.httpConnectorId ? { httpConnectorId: Number(s.httpConnectorId) } : {}),
        ...(s.expectOk ? { expectOk: true } : {}),
        ...(s.paginate.trim()
          ? { paginate: JSON.parse(s.paginate) as Record<string, unknown> }
          : {}),
        ...(s.multipart.trim()
          ? { multipart: JSON.parse(s.multipart) as Record<string, unknown> }
          : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'connector_call':
      return { ...common, ...connectorCallPayload(s) };
    case 'send_email': {
      const attachments = attachmentsToPayload(s.attachments);
      return {
        ...common,
        to: s.to,
        subject: s.subject,
        body: s.body,
        ...(s.html ? { html: true } : {}),
        ...(attachments ? { attachments } : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    }
    case 'excel_export':
      return { ...common, sourceKey: s.sourceKey, ...(s.filename ? { filename: s.filename } : {}) };
    case 'pdf_export':
      return {
        ...common,
        sourceKey: s.sourceKey,
        ...(s.filename ? { filename: s.filename } : {}),
        ...(s.title ? { title: s.title } : {}),
      };
    case 'render_report':
      return {
        ...common,
        reportId: Number(s.reportId),
        ...(s.filename ? { filename: s.filename } : {}),
      };
    case 'transform':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        operations: s.operations.trim() ? (JSON.parse(s.operations) as unknown[]) : [],
      };
    case 'aggregate':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        ...(s.groupBy ? { groupBy: s.groupBy } : {}),
        operations: s.operations.trim() ? (JSON.parse(s.operations) as unknown[]) : [],
      };
    case 'switch':
      return {
        ...common,
        field: s.field,
        cases: s.cases.trim() ? (JSON.parse(s.cases) as unknown[]) : [],
        defaultHandle: s.defaultHandle || 'default',
      };
    case 'validate':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        rules: s.rules.trim() ? (JSON.parse(s.rules) as unknown[]) : [],
      };
    case 'ai_classify':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        textColumn: s.textColumn,
        categories: s.categories.trim() ? (JSON.parse(s.categories) as string[]) : [],
        resultColumn: s.resultColumn || 'category',
        ...(s.model ? { model: s.model } : {}),
      };
    case 'ai_extract':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        textColumn: s.textColumn,
        schema: s.schemaText.trim() ? (JSON.parse(s.schemaText) as Record<string, string>) : {},
        ...(s.model ? { model: s.model } : {}),
      };
    case 'ai_summarize':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        promptTemplate: s.promptTemplate,
        ...(s.maxTokens ? { maxTokens: Number(s.maxTokens) } : {}),
        ...(s.model ? { model: s.model } : {}),
      };
    case 'knowledge_check':
      return {
        ...common,
        ...(s.httpConnectorId ? { httpConnectorId: Number(s.httpConnectorId) } : {}),
        collection: s.collection,
        limit: Math.min(Math.max(Number(s.checkLimit) || 10, 1), 20),
        resultKey: s.resultKey || 'pruefung',
        ...(s.model ? { model: s.model } : {}),
      };
    case 'agent':
      return {
        ...common,
        agent: s.agent,
        question: s.agentQuestion,
        resultKey: s.resultKey,
        ...(s.agentVariables.trim()
          ? { variables: JSON.parse(s.agentVariables) as Record<string, string> }
          : {}),
      };
    case 'ai_generate':
      return {
        ...common,
        prompt: s.prompt,
        ...(s.systemPrompt ? { systemPrompt: s.systemPrompt } : {}),
        resultKey: s.resultKey,
        ...(s.maxTokens ? { maxTokens: Number(s.maxTokens) } : {}),
        ...(s.temperature ? { temperature: Number(s.temperature) } : {}),
        ...(s.model ? { model: s.model } : {}),
      };
    case 'invoke_action':
      return {
        ...common,
        actionId: Number(s.actionId),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'for_each':
      return {
        ...common,
        sourceKey: s.sourceKey,
        actionId: Number(s.actionId),
        itemVar: s.itemVar || 'item',
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(s.onItemError === 'collect'
          ? { onItemError: 'collect', errorKey: s.errorKey || 'failed' }
          : {}),
      };
    case 'try':
      return {
        ...common,
        actionId: Number(s.actionId),
        errorKey: s.errorKey || 'error',
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'log':
      return { ...common, level: s.logLevel, message: s.message };
    case 'import_file':
      return {
        ...common,
        collection: s.collection,
        format: s.format,
        sourceKey: s.sourceKey,
        ...(s.keyField ? { keyField: s.keyField } : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(Object.keys(s.formatOptions).length > 0 ? { options: s.formatOptions } : {}),
      };
    case 'html_extract':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        fields: JSON.parse(s.fieldSelectors || '{}') as Record<string, string>,
        ...(s.rowSelector ? { rowSelector: s.rowSelector } : {}),
        ...(s.baseUrl ? { baseUrl: s.baseUrl } : {}),
      };
    case 'parse_file':
      return {
        ...common,
        format: s.format,
        resultKey: s.resultKey,
        // Exactly one source travels along: `resourceId` beats `sourceKey`, as in the handler.
        ...(s.resourceId ? { resourceId: s.resourceId } : { sourceKey: s.sourceKey }),
        ...(Object.keys(s.formatOptions).length > 0 ? { options: s.formatOptions } : {}),
      };
    case 'save_resource':
      return {
        ...common,
        // One source travels along: the variable beats the artifact index, as in the handler.
        ...(s.sourceKey
          ? { sourceKey: s.sourceKey }
          : s.artifactIndex
            ? { artifactIndex: Number(s.artifactIndex) }
            : {}),
        ...(s.filename ? { filename: s.filename } : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(s.retainYears ? { retainYears: Number(s.retainYears) } : {}),
      };
    case 'e_invoice':
      return { ...common, ...eInvoicePayload(s) };
    case 'e_invoice_read':
      return { ...common, ...eInvoiceReadPayload(s) };
    case 'wasm_transform':
      return {
        ...common,
        fn: s.fn,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        ...(s.macroParams.trim()
          ? { params: JSON.parse(s.macroParams) as Record<string, string> }
          : {}),
      };
    case 'solve':
      return {
        ...common,
        model: s.solverModel,
        ...(s.solverEngine ? { engine: s.solverEngine } : {}),
        ...(s.solverValues ? { values: s.solverValues } : {}),
        ...(s.solverTimeBudget ? { timeBudgetMs: Number(s.solverTimeBudget) } : {}),
        ...(s.solverSeed ? { seed: Number(s.solverSeed) } : {}),
        ...(s.solverOnInfeasible && s.solverOnInfeasible !== 'abort'
          ? { onInfeasible: s.solverOnInfeasible }
          : {}),
        ...(s.solverInheritFrom
          ? {
              inherit: {
                from: s.solverInheritFrom,
                mode: s.solverInheritMode || 'warmstart',
                ...(s.solverInheritTolerance
                  ? { tolerance: Number(s.solverInheritTolerance) }
                  : {}),
              },
            }
          : {}),
        ...(s.solverFailOnInvalidValues ? {} : { failOnInvalidValues: false }),
        resultKey: s.resultKey,
      };
    case 'js_transform':
      return {
        ...common,
        fn: s.fn,
        input: s.jsInput,
        resultKey: s.resultKey,
        ...(s.jsFailOnError ? {} : { failOnError: false }),
      };
    case 'remote_call':
      return {
        ...common,
        step: s.remoteStep,
        resultKey: s.resultKey,
        ...(s.sourceKey ? { sourceKey: s.sourceKey } : {}),
        ...(s.macroParams.trim()
          ? { params: JSON.parse(s.macroParams) as Record<string, string> }
          : {}),
      };
    case 'load_resource':
      return { ...common, resourceId: s.resourceId, resultKey: s.resultKey };
    case 'ocr_extract': {
      const langs = s.languages
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      return {
        ...common,
        ...(s.resourceId ? { resourceId: s.resourceId } : {}),
        ...(s.sourceKey ? { sourceKey: s.sourceKey } : {}),
        ...(s.mimeType ? { mimeType: s.mimeType } : {}),
        ...(langs.length ? { languages: langs } : {}),
        resultKey: s.resultKey,
      };
    }
    case 'ai_vision_extract':
      return {
        ...common,
        ...(s.resourceId ? { resourceId: s.resourceId } : {}),
        ...(s.sourceKey ? { sourceKey: s.sourceKey } : {}),
        ...(s.mimeType ? { mimeType: s.mimeType } : {}),
        schema: s.schemaText.trim() ? (JSON.parse(s.schemaText) as Record<string, string>) : {},
        ...(s.prompt ? { prompt: s.prompt } : {}),
        resultKey: s.resultKey,
      };
  }
}

/** The parameter values of a stored `connector_call` — texts only (token templates). */
export function operationParamsFromRaw(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/**
 * Fields of `connector_call` (ADR 0440) — action and workflow share them. Empty values do not travel
 * along: “not given” is the same as empty for the operation (Ä6), and an empty key in the
 * stored step would be only noise.
 */
export function connectorCallPayload(s: {
  httpConnectorId: string;
  operation: string;
  operationParams: Record<string, string>;
  resultKey: string;
}): Record<string, unknown> {
  const params = Object.fromEntries(
    Object.entries(s.operationParams).filter(([, v]) => v.trim() !== '')
  );
  return {
    ...(s.httpConnectorId ? { httpConnectorId: Number(s.httpConnectorId) } : {}),
    operation: s.operation,
    ...(Object.keys(params).length > 0 ? { params } : {}),
    ...(s.resultKey ? { resultKey: s.resultKey } : {}),
  };
}

/** `required` and `off` stay what they are; everything else is `auto` (`off` exists only when reading). */
export function readValidation(raw: unknown): string {
  return raw === 'required' || raw === 'off' ? raw : 'auto';
}

/** Fields of `e_invoice_read` (ADR 0319) — action and workflow share them. */
export function eInvoiceReadPayload(s: {
  readFile: EditableEmailAttachment[];
  validation: string;
  renderView: boolean;
  resultKey: string;
}): Record<string, unknown> {
  const file = attachmentsToPayload(s.readFile)?.[0];
  return {
    ...(file ? { file } : {}),
    validation: readValidation(s.validation),
    ...(s.renderView ? { render: true } : {}),
    ...(s.resultKey ? { resultKey: s.resultKey } : {}),
  };
}

/** Fields of `e_invoice` (ADR 0315) — action and workflow share them. */
export function eInvoicePayload(s: {
  sourceKey: string;
  format: string;
  validation: string;
  allowRules: string;
  attachments: EditableEmailAttachment[];
  invoicePdf: EditableEmailAttachment[];
  filename: string;
  resultKey: string;
}): Record<string, unknown> {
  const attachments = attachmentsToPayload(s.attachments);
  // The visual part exists only for ZUGFeRD; with an XML format it would otherwise remain as legacy.
  const pdf = isPdfEInvoiceFormat(s.format) ? attachmentsToPayload(s.invoicePdf)?.[0] : undefined;
  const allowRules = s.allowRules
    .split(/[\s,;]+/)
    .map((r) => r.trim())
    .filter(Boolean);
  return {
    sourceKey: s.sourceKey,
    format: s.format,
    validation: s.validation === 'required' ? 'required' : 'auto',
    ...(allowRules.length ? { allowRules } : {}),
    ...(attachments ? { attachments } : {}),
    ...(pdf ? { pdf } : {}),
    ...(s.filename ? { filename: s.filename } : {}),
    ...(s.resultKey ? { resultKey: s.resultKey } : {}),
  };
}
