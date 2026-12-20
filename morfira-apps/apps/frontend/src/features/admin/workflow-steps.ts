import type { StepErrorMode, WorkflowStepType } from '@morfira/zod-schemas';
import {
  connectorCallPayload,
  eInvoicePayload,
  eInvoiceReadPayload,
  operationParamsFromRaw,
  readValidation,
  type ConditionOperator,
  type HttpMethod,
  type ResponseAs,
} from './action-steps.js';
import {
  attachmentsFromRaw,
  attachmentsToPayload,
  type EditableEmailAttachment,
} from './email-attachments.js';
import { isParserOptionRecord } from './records/import-options.js';

export type NotifyLevel = 'info' | 'success' | 'warning' | 'error';
export type LogLevel = 'info' | 'warn' | 'error';

/** Editor-local, stringified representation of a workflow step (see action-steps.ts for the rationale). */
export interface EditableWorkflowStep {
  type: WorkflowStepType;
  /** save_resource: retain (years, ADR 0320) — empty means no. */
  retainYears: string;
  name: string;
  onError: StepErrorMode;
  /** Log line for users (ADR 0416), token template — for every step. */
  logText: string;
  /** approval/user_interaction (ADR 0416): page of the task, reason required, target variable. */
  pageSlug: string;
  requireComment: 'never' | 'reject' | 'always';
  commentKey: string;
  /** Deadline in hours (ADR 0417), text in the editor. */
  dueHours: string;
  /** Four-eyes rule (ADR 0417). */
  notStarter: boolean;
  retryMax: string;
  targetAppId: string;
  actionId: string;
  resultKey: string;
  left: string;
  operator: ConditionOperator;
  right: string;
  onFalse: 'stop' | 'continue';
  key: string;
  value: string;
  ms: string;
  eventName: string;
  payload: string;
  broadcast: boolean;
  workflowId: string;
  recipient: string;
  level: NotifyLevel;
  title: string;
  body: string;
  prompt: string;
  systemPrompt: string;
  question: string;
  maxTokens: string;
  temperature: string;
  model: string; // ai_*: optional model (from Core's registry); '' = instance-wide default model
  // council (Core ADR 020): agreement threshold from which the `consensus` exit is taken
  consensusThreshold: string;
  // agent (ADR 0510): name of the Core agent and its variables as JSON text ({"ton": "…"})
  agent: string;
  agentVariables: string;
  // approval (R12) / for_each (R13) / stop
  message: string;
  // approval (R12) / user_interaction: optional responsibility (user/group) — controls the
  // interaction jump-off in the workflow-status element. Empty = everyone with permission.
  assignToKind: 'user' | 'group';
  assignToValue: string;
  // user_interaction: input/output vars key, column definition (JSON) + row add/delete switches.
  inputKey: string;
  outputKey: string;
  columns: string; // JSON text: [{ key, label?, editable?, additional?, inputType?, ... }]
  /** user_interaction: task contract (ADR 0415) as JSON text — `[{ key, mode, type?, from?, … }]`. */
  fields: string;
  allowAddRows: boolean;
  allowDeleteRows: boolean;
  sourceKey: string;
  itemVar: string;
  /** for_each: 'collect' collects failed rows instead of tipping over the run. */
  onItemError: 'abort' | 'collect';
  /** for_each: target of the failed rows (only with 'collect'). */
  errorKey: string;
  // parallel (R13) — branches as JSON (array of { targetAppId, actionId, resultKey? })
  branches: string;
  maxConcurrency: string;
  // query / record store
  query: string;
  connectorId: string; // '' = local pool
  collection: string;
  recordKey: string;
  dataMap: string; // JSON text: { field: valueTemplate }
  // db_transfer (ADR 0242): source = table (sourceSchema/sourceTable) or query (`query`)
  sourceSchema: string;
  sourceTable: string;
  transferMapping: string; // JSON text: [{ column, field }]
  keyColumn: string;
  transferMode: 'upsert' | 'replace';
  // transform / aggregate
  operations: string; // JSON text (array of ops)
  groupBy: string;
  // switch / validate
  field: string;
  cases: string; // JSON text: [{ value, handle }]
  defaultHandle: string;
  rules: string; // JSON text: [{ field, check, ... }]
  // http_request / send_email / render_report
  method: HttpMethod;
  responseAs: ResponseAs;
  /** '' = free URL; otherwise the ID of an HTTP connector (base, auth, headers from there). */
  httpConnectorId: string;
  /** Treat a 4xx/5xx response as an error instead of letting it pass as success. */
  expectOk: boolean;
  /** connector_call: key of the operation on the connector (ADR 0440). */
  operation: string;
  /** connector_call: values of the parameters — key → token template. */
  operationParams: Record<string, string>;
  /** Paging rule as JSON text ('' = none); the step then fetches all pages. */
  paginate: string;
  url: string;
  headers: string; // JSON text
  to: string;
  subject: string;
  /** send_email: body as HTML (was lost when saving in the editor until 2026-10). */
  html: boolean;
  /** send_email: attachments (ADR 0313) — `artifact` does not exist in the workflow. */
  attachments: EditableEmailAttachment[];
  /** e_invoice: visual part of a ZUGFeRD invoice (ADR 0318) — none or one row. */
  invoicePdf: EditableEmailAttachment[];
  /** e_invoice_read: the incoming invoice (ADR 0319) — none or one row. */
  readFile: EditableEmailAttachment[];
  /** e_invoice_read: readable view as PDF to `resultKey.view`. */
  renderView: boolean;
  filename: string;
  reportId: string;
  // log
  logLevel: LogLevel;
  // AI data-enrichment (R2)
  textColumn: string;
  categories: string; // JSON text: string[]
  resultColumn: string;
  schemaText: string; // JSON text: { field: type }
  promptTemplate: string;
  // Dokumenten-Steps (ADR 0033) — schema/prompt reuse schemaText/prompt; bytes via resourceId or sourceKey
  resourceId: string;
  mimeType: string;
  languages: string; // comma-separated, e.g. "deu, eng"
  // parse_file — registry key of the format + the settings declared by the parser
  /** remote_call: stepKey of the skill-provided definition. */
  remoteStep: string;
  /** remote_call/js_transform: parameter or input. */
  macroParams: string;
  fn: string;
  /** solve: name of the saved optimization model (ADR 0147). */
  solverModel: string;
  /** solve: '' = the default method stored in the model. */
  solverEngine: string;
  /** solve: token template that delivers a JSON object with all values. */
  solverValues: string;
  /** solve: '' = time budget of the model. */
  solverTimeBudget: string;
  /** solve: '' = start value of the model. */
  solverSeed: string;
  /** solve: what happens on infeasibility — abort · explain · continue (ADR 0153). */
  solverOnInfeasible: string;
  /** solve: token to the result of a previous stage ('' = no chain, ADR 0154). */
  solverInheritFrom: string;
  /** solve: warmstart · lexicographic · fix. */
  solverInheritMode: string;
  /** solve: share of the inherited target value that must be held ('' = full). */
  solverInheritTolerance: string;

  /** solve: does a value error tip the step? (default on; off = correction loop) */
  solverFailOnInvalidValues: boolean;
  jsInput: string;
  jsFailOnError: boolean;
  format: string;
  formatOptions: Record<string, string | number | boolean>;
  /** e_invoice: `auto` | `required` (ADR 0316). */
  validation: string;
  /** e_invoice: released rules, comma-separated. */
  allowRules: string;
  // html_extract
  rowSelector: string;
  fieldSelectors: string;
  baseUrl: string;
}

export const WF_STEP_TYPES: WorkflowStepType[] = [
  'invoke_action',
  'invoke_workflow',
  'condition',
  'switch',
  'set_variable',
  'delay',
  'approval',
  'user_interaction',
  'for_each',
  'parallel',
  'stop',
  'emit_event',
  'query',
  'transform',
  'aggregate',
  'validate',
  'upsert_record',
  'delete_record',
  'db_transfer',
  'notify',
  'http_request',
  'connector_call',
  'send_email',
  'render_report',
  'log',
  'set_subject',
  'ai_completion',
  'ai_condition',
  'council',
  'agent',
  'ai_classify',
  'ai_extract',
  'ai_summarize',
  'load_resource',
  'save_resource',
  'e_invoice',
  'e_invoice_read',
  'parse_file',
  'html_extract',
  'remote_call',
  'solve',
  'js_transform',
  'ocr_extract',
  'ai_vision_extract',
];

function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v);
}

export function emptyWfStep(type: WorkflowStepType): EditableWorkflowStep {
  return {
    type,
    name: '',
    onError: 'abort',
    logText: '',
    pageSlug: '',
    requireComment: 'never',
    commentKey: '',
    dueHours: '',
    notStarter: false,
    retryMax: '',
    targetAppId: '',
    actionId: '',
    resultKey: '',
    left: '',
    operator: '==',
    right: '',
    onFalse: 'stop',
    key: '',
    value: '',
    ms: '1000',
    eventName: '',
    payload: '',
    broadcast: false,
    workflowId: '',
    recipient: '',
    level: 'info',
    title: '',
    body: '',
    prompt: '',
    systemPrompt: '',
    question: '',
    maxTokens: '',
    temperature: '',
    consensusThreshold: '',
    agent: '',
    agentVariables: '',
    model: '',
    message: '',
    assignToKind: 'user',
    assignToValue: '',
    inputKey: '',
    outputKey: '',
    columns: '',
    fields: '',
    allowAddRows: true,
    allowDeleteRows: true,
    sourceKey: '',
    itemVar: 'item',
    onItemError: 'abort',
    errorKey: 'failed',
    branches: '',
    maxConcurrency: '',
    query: '',
    connectorId: '',
    collection: '',
    recordKey: '',
    dataMap: '',
    sourceSchema: '',
    sourceTable: '',
    transferMapping: '',
    keyColumn: '',
    transferMode: 'upsert',
    operations: '',
    groupBy: '',
    field: '',
    cases: '',
    defaultHandle: 'default',
    rules: '',
    method: 'GET',
    responseAs: 'auto',
    httpConnectorId: '',
    expectOk: false,
    operation: '',
    operationParams: {},
    paginate: '',
    url: '',
    headers: '',
    to: '',
    subject: '',
    html: false,
    attachments: [],
    invoicePdf: [],
    // After an intake channel the invoice is present as a resource of the target app.
    readFile: type === 'e_invoice_read' ? [{ source: 'resource', ref: '', filename: '' }] : [],
    renderView: false,
    filename: '',
    retainYears: '',
    reportId: '',
    logLevel: 'info',
    textColumn: '',
    categories: '',
    resultColumn: 'category',
    schemaText: '',
    promptTemplate: '',
    resourceId: '',
    mimeType: '',
    languages: '',
    remoteStep: '',
    macroParams: '',
    fn: '',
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
    format: type === 'e_invoice' ? 'xrechnung-cii' : 'csv',
    formatOptions: {},
    validation: 'auto',
    allowRules: '',
    rowSelector: '',
    fieldSelectors: '',
    baseUrl: '',
  };
}

/** `db_transfer`: source and mapping into the editor fields (the SQL source shares `query`). */
function transferFromRaw(raw: Record<string, unknown>): Partial<EditableWorkflowStep> {
  if (raw['type'] !== 'db_transfer') return {};
  const source = (raw['source'] ?? {}) as {
    kind?: string;
    schema?: string;
    name?: string;
    sql?: string;
  };
  return {
    query: source.kind === 'query' ? str(source.sql) : '',
    sourceSchema: source.kind === 'table' ? str(source.schema) : '',
    sourceTable: source.kind === 'table' ? str(source.name) : '',
    transferMapping: raw['mapping'] !== undefined ? JSON.stringify(raw['mapping'], null, 2) : '',
    keyColumn: str(raw['keyColumn']),
    transferMode: raw['mode'] === 'replace' ? 'replace' : 'upsert',
  };
}

export function editableFromWfStep(raw: Record<string, unknown>): EditableWorkflowStep {
  const base = emptyWfStep((raw['type'] as WorkflowStepType) ?? 'invoke_action');
  return {
    ...base,
    name: str(raw['name']),
    onError: (raw['onError'] as StepErrorMode) ?? 'abort',
    logText: str(raw['logText']),
    pageSlug: str(raw['pageSlug']),
    requireComment:
      raw['requireComment'] === 'reject' || raw['requireComment'] === 'always'
        ? raw['requireComment']
        : 'never',
    commentKey: str(raw['commentKey']),
    dueHours: str(raw['dueHours']),
    notStarter: raw['notStarter'] === true,
    retryMax: str(raw['retryMax']),
    targetAppId: str(raw['targetAppId']),
    actionId: str(raw['actionId']),
    resultKey: str(raw['resultKey']),
    left: str(raw['left']),
    operator: (raw['operator'] as ConditionOperator) ?? '==',
    right: str(raw['right']),
    onFalse: (raw['onFalse'] as 'stop' | 'continue') ?? 'stop',
    key: str(raw['key']),
    value: str(raw['value']),
    ms: raw['ms'] !== undefined ? String(raw['ms']) : '1000',
    eventName: str(raw['eventName']),
    payload: raw['payload'] !== undefined ? JSON.stringify(raw['payload'], null, 2) : '',
    broadcast: raw['broadcast'] === true,
    workflowId: str(raw['workflowId']),
    recipient: str(raw['recipient']),
    level: (raw['level'] as NotifyLevel) ?? 'info',
    title: str(raw['title']),
    body: str(raw['body']),
    prompt: str(raw['prompt']),
    systemPrompt: str(raw['systemPrompt']),
    question: str(raw['question']),
    maxTokens: str(raw['maxTokens']),
    model: str(raw['model']),
    temperature: str(raw['temperature']),
    consensusThreshold: str(raw['consensusThreshold']),
    agent: str(raw['agent']),
    agentVariables:
      raw['variables'] && typeof raw['variables'] === 'object'
        ? JSON.stringify(raw['variables'], null, 2)
        : '',
    message: str(raw['message']),
    assignToKind:
      (raw['assignTo'] as { kind?: string } | undefined)?.kind === 'group' ? 'group' : 'user',
    assignToValue: str((raw['assignTo'] as { value?: unknown } | undefined)?.value),
    inputKey: str(raw['inputKey']),
    outputKey: str(raw['outputKey']),
    columns: raw['columns'] !== undefined ? JSON.stringify(raw['columns'], null, 2) : '',
    fields: raw['fields'] !== undefined ? JSON.stringify(raw['fields'], null, 2) : '',
    allowAddRows: raw['allowAddRows'] !== false,
    allowDeleteRows: raw['allowDeleteRows'] !== false,
    sourceKey: str(raw['sourceKey']),
    itemVar: raw['itemVar'] !== undefined ? str(raw['itemVar']) : 'item',
    onItemError: raw['onItemError'] === 'collect' ? 'collect' : 'abort',
    errorKey: raw['errorKey'] !== undefined ? str(raw['errorKey']) : 'failed',
    branches: raw['branches'] !== undefined ? JSON.stringify(raw['branches'], null, 2) : '',
    maxConcurrency: str(raw['maxConcurrency']),
    query: str(raw['query']),
    connectorId: str(raw['connectorId']),
    collection: str(raw['collection']),
    recordKey: str(raw['recordKey']),
    dataMap: raw['data'] !== undefined ? JSON.stringify(raw['data'], null, 2) : '',
    ...transferFromRaw(raw),
    operations: raw['operations'] !== undefined ? JSON.stringify(raw['operations'], null, 2) : '',
    groupBy: str(raw['groupBy']),
    field: str(raw['field']),
    cases: raw['cases'] !== undefined ? JSON.stringify(raw['cases'], null, 2) : '',
    defaultHandle: raw['defaultHandle'] !== undefined ? str(raw['defaultHandle']) : 'default',
    rules: raw['rules'] !== undefined ? JSON.stringify(raw['rules'], null, 2) : '',
    method: (raw['method'] as HttpMethod) ?? 'GET',
    responseAs: (raw['responseAs'] as ResponseAs) ?? 'auto',
    httpConnectorId: str(raw['httpConnectorId']),
    expectOk: raw['expectOk'] === true,
    operation: str(raw['operation']),
    operationParams: operationParamsFromRaw(raw['params']),
    paginate: raw['paginate'] !== undefined ? JSON.stringify(raw['paginate'], null, 2) : '',
    url: str(raw['url']),
    headers: raw['headers'] !== undefined ? JSON.stringify(raw['headers'], null, 2) : '',
    to: str(raw['to']),
    subject: str(raw['subject']),
    html: raw['html'] === true,
    attachments: attachmentsFromRaw(raw['attachments']),
    invoicePdf: attachmentsFromRaw(raw['pdf'] === undefined ? [] : [raw['pdf']]),
    readFile: attachmentsFromRaw(raw['file'] === undefined ? [] : [raw['file']]),
    renderView: raw['render'] === true,
    filename: str(raw['filename']),
    retainYears: str(raw['retainYears']),
    reportId: str(raw['reportId']),
    logLevel: (raw['level'] as LogLevel) ?? 'info',
    textColumn: str(raw['textColumn']),
    categories: raw['categories'] !== undefined ? JSON.stringify(raw['categories'], null, 2) : '',
    resultColumn: raw['resultColumn'] !== undefined ? str(raw['resultColumn']) : 'category',
    schemaText: raw['schema'] !== undefined ? JSON.stringify(raw['schema'], null, 2) : '',
    promptTemplate: str(raw['promptTemplate']),
    resourceId: str(raw['resourceId']),
    mimeType: str(raw['mimeType']),
    languages: Array.isArray(raw['languages']) ? (raw['languages'] as string[]).join(', ') : '',
    remoteStep: str(raw['step']),
    macroParams: raw['params'] !== undefined ? JSON.stringify(raw['params'], null, 2) : '',
    fn: str(raw['fn']),
    jsInput: raw['input'] === undefined ? '{}' : str(raw['input']),
    jsFailOnError: raw['failOnError'] !== false,
    solverModel: str(raw['model']),
    solverEngine: str(raw['engine']),
    solverValues: str(raw['values']),
    solverTimeBudget: raw['timeBudgetMs'] !== undefined ? String(raw['timeBudgetMs']) : '',
    solverSeed: raw['seed'] !== undefined ? String(raw['seed']) : '',
    // The default is on: a missing value in the existing data must not lead to silently continuing with
    // an empty solution (the same rule as with `failOnError` of js_transform).
    solverOnInfeasible: str(raw['onInfeasible']) || 'abort',
    solverInheritFrom: str((raw['inherit'] as Record<string, unknown> | undefined)?.['from']),
    solverInheritMode:
      str((raw['inherit'] as Record<string, unknown> | undefined)?.['mode']) || 'warmstart',
    solverInheritTolerance: str(
      (raw['inherit'] as Record<string, unknown> | undefined)?.['tolerance']
    ),
    solverFailOnInvalidValues: raw['failOnInvalidValues'] !== false,
    format: raw['format'] !== undefined ? str(raw['format']) : base.format,
    formatOptions: isParserOptionRecord(raw['options']) ? raw['options'] : {},
    validation: readValidation(raw['validation']),
    allowRules: Array.isArray(raw['allowRules']) ? (raw['allowRules'] as string[]).join(', ') : '',
    rowSelector: str(raw['rowSelector']),
    fieldSelectors: raw['fields'] !== undefined ? JSON.stringify(raw['fields'], null, 2) : '',
    baseUrl: str(raw['baseUrl']),
  };
}

export function wfStepToPayload(s: EditableWorkflowStep): Record<string, unknown> {
  const common: Record<string, unknown> = { type: s.type, onError: s.onError };
  if (s.name) common['name'] = s.name;
  if (s.logText.trim()) common['logText'] = s.logText.trim();
  // Fields of a wait point (ADR 0416) — only for approval and task.
  const wartepunkt: Record<string, unknown> = {
    ...(s.pageSlug.trim() ? { pageSlug: s.pageSlug.trim() } : {}),
    ...(s.requireComment !== 'never' ? { requireComment: s.requireComment } : {}),
    ...(s.commentKey.trim() ? { commentKey: s.commentKey.trim() } : {}),
    ...(Number(s.dueHours) > 0 ? { dueHours: Number(s.dueHours) } : {}),
    ...(s.notStarter ? { notStarter: true } : {}),
  };
  if (s.onError === 'retry' && s.retryMax) common['retryMax'] = Number(s.retryMax);

  switch (s.type) {
    case 'invoke_action':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        actionId: Number(s.actionId),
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
    case 'delay':
      return { ...common, ms: Number(s.ms) };
    case 'emit_event':
      return {
        ...common,
        eventName: s.eventName,
        ...(s.payload.trim() ? { payload: JSON.parse(s.payload) as unknown } : {}),
        ...(s.broadcast ? { broadcast: true } : {}),
        ...(s.broadcast && s.targetAppId.trim() ? { targetAppId: Number(s.targetAppId) } : {}),
      };
    case 'invoke_workflow':
      return {
        ...common,
        workflowId: Number(s.workflowId),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'notify':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        level: s.level,
        title: s.title,
        ...(s.recipient ? { recipient: s.recipient } : {}),
        ...(s.body ? { body: s.body } : {}),
      };
    case 'ai_completion':
      return {
        ...common,
        prompt: s.prompt,
        resultKey: s.resultKey,
        ...(s.systemPrompt ? { systemPrompt: s.systemPrompt } : {}),
        ...(s.maxTokens ? { maxTokens: Number(s.maxTokens) } : {}),
        ...(s.temperature ? { temperature: Number(s.temperature) } : {}),
        ...(s.model ? { model: s.model } : {}),
      };
    case 'ai_condition':
      return {
        ...common,
        question: s.question,
        ...(s.systemPrompt ? { systemPrompt: s.systemPrompt } : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(s.model ? { model: s.model } : {}),
      };
    case 'council': {
      // The default value is in the Zod schema; the empty input must not overwrite it with NaN.
      const threshold = Number(s.consensusThreshold);
      return {
        ...common,
        question: s.question,
        resultKey: s.resultKey,
        model: s.model,
        ...(s.systemPrompt ? { systemPrompt: s.systemPrompt } : {}),
        ...(Number.isFinite(threshold) && s.consensusThreshold
          ? { consensusThreshold: threshold }
          : {}),
      };
    }
    case 'agent':
      return {
        ...common,
        agent: s.agent,
        question: s.question,
        resultKey: s.resultKey,
        ...(s.agentVariables.trim()
          ? { variables: JSON.parse(s.agentVariables) as Record<string, string> }
          : {}),
      };
    case 'approval':
      return {
        ...common,
        ...wartepunkt,
        ...(s.message ? { message: s.message } : {}),
        ...(s.assignToValue ? { assignTo: { kind: s.assignToKind, value: s.assignToValue } } : {}),
      };
    case 'user_interaction':
      return {
        ...common,
        ...wartepunkt,
        ...(s.message ? { message: s.message } : {}),
        ...(s.assignToValue ? { assignTo: { kind: s.assignToKind, value: s.assignToValue } } : {}),
        ...(s.inputKey ? { inputKey: s.inputKey } : {}),
        ...(s.outputKey ? { outputKey: s.outputKey } : {}),
        ...(s.columns.trim() ? { columns: JSON.parse(s.columns) as unknown[] } : {}),
        allowAddRows: s.allowAddRows,
        allowDeleteRows: s.allowDeleteRows,
        ...(s.fields.trim() ? { fields: JSON.parse(s.fields) as unknown[] } : {}),
      };
    case 'for_each':
      return {
        ...common,
        sourceKey: s.sourceKey,
        targetAppId: Number(s.targetAppId),
        actionId: Number(s.actionId),
        itemVar: s.itemVar || 'item',
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(s.onItemError === 'collect'
          ? { onItemError: 'collect', errorKey: s.errorKey || 'failed' }
          : {}),
      };
    case 'parallel':
      return {
        ...common,
        branches: s.branches.trim() ? (JSON.parse(s.branches) as unknown) : [],
        ...(s.maxConcurrency ? { maxConcurrency: Number(s.maxConcurrency) } : {}),
      };
    case 'switch':
      return {
        ...common,
        field: s.field,
        cases: s.cases.trim() ? (JSON.parse(s.cases) as unknown[]) : [],
        defaultHandle: s.defaultHandle || 'default',
      };
    case 'stop':
      return { ...common, ...(s.message ? { message: s.message } : {}) };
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
    case 'validate':
      return {
        ...common,
        sourceKey: s.sourceKey,
        resultKey: s.resultKey,
        rules: s.rules.trim() ? (JSON.parse(s.rules) as unknown[]) : [],
      };
    case 'query':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        query: s.query,
        resultKey: s.resultKey,
        ...(s.connectorId ? { connectorId: Number(s.connectorId) } : {}),
      };
    case 'upsert_record':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        collection: s.collection,
        ...(s.recordKey ? { recordKey: s.recordKey } : {}),
        data: s.dataMap.trim() ? (JSON.parse(s.dataMap) as Record<string, unknown>) : {},
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'delete_record':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        collection: s.collection,
        recordKey: s.recordKey,
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'db_transfer':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        connectorId: Number(s.connectorId),
        source: s.query.trim()
          ? { kind: 'query', sql: s.query }
          : {
              kind: 'table',
              ...(s.sourceSchema.trim() ? { schema: s.sourceSchema.trim() } : {}),
              name: s.sourceTable.trim(),
            },
        collection: s.collection,
        mapping: s.transferMapping.trim() ? (JSON.parse(s.transferMapping) as unknown[]) : [],
        ...(s.keyColumn.trim() ? { keyColumn: s.keyColumn.trim() } : {}),
        mode: s.transferMode,
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'http_request':
      return {
        ...common,
        method: s.method,
        url: s.url,
        ...(s.headers.trim() ? { headers: JSON.parse(s.headers) as Record<string, string> } : {}),
        ...(s.body ? { body: s.body } : {}),
        ...(s.responseAs !== 'auto' ? { responseAs: s.responseAs } : {}),
        ...(s.httpConnectorId ? { httpConnectorId: Number(s.httpConnectorId) } : {}),
        ...(s.expectOk ? { expectOk: true } : {}),
        ...(s.paginate.trim()
          ? { paginate: JSON.parse(s.paginate) as Record<string, unknown> }
          : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'connector_call':
      return {
        ...common,
        ...connectorCallPayload(s),
        // Without a target app only instance-wide connectors apply (as when executing).
        ...(s.targetAppId.trim() ? { targetAppId: Number(s.targetAppId) } : {}),
      };
    case 'send_email': {
      const attachments = attachmentsToPayload(
        s.attachments.filter((a) => a.source !== 'artifact')
      );
      return {
        ...common,
        to: s.to,
        subject: s.subject,
        body: s.body,
        ...(s.html ? { html: true } : {}),
        ...(attachments ? { attachments } : {}),
        // The target app only applies to saved files — without them the step stays app-free.
        ...(s.targetAppId && attachments?.some((a) => a['source'] === 'resource')
          ? { targetAppId: Number(s.targetAppId) }
          : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    }
    case 'e_invoice': {
      const payload = eInvoicePayload({
        ...s,
        attachments: s.attachments.filter((a) => a.source !== 'artifact'),
        invoicePdf: s.invoicePdf.filter((a) => a.source !== 'artifact'),
      });
      const withResource = [
        ...((payload['attachments'] as Array<Record<string, unknown>> | undefined) ?? []),
        ...(payload['pdf'] ? [payload['pdf'] as Record<string, unknown>] : []),
      ].some((a) => a['source'] === 'resource');
      return {
        ...common,
        ...payload,
        // As with send_email: the target app is only needed for files from saved resources.
        ...(s.targetAppId && withResource ? { targetAppId: Number(s.targetAppId) } : {}),
      };
    }
    case 'e_invoice_read': {
      const payload = eInvoiceReadPayload({
        ...s,
        readFile: s.readFile.filter((a) => a.source !== 'artifact'),
      });
      const fromResource =
        (payload['file'] as Record<string, unknown> | undefined)?.['source'] === 'resource';
      return {
        ...common,
        ...payload,
        ...(s.targetAppId && fromResource ? { targetAppId: Number(s.targetAppId) } : {}),
      };
    }
    case 'save_resource':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        sourceKey: s.sourceKey,
        ...(s.filename ? { filename: s.filename } : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
        ...(s.retainYears ? { retainYears: Number(s.retainYears) } : {}),
      };
    case 'render_report':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        reportId: Number(s.reportId),
        ...(s.filename ? { filename: s.filename } : {}),
        ...(s.resultKey ? { resultKey: s.resultKey } : {}),
      };
    case 'log':
      return { ...common, message: s.message, level: s.logLevel };
    case 'set_subject':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        collection: s.collection,
        recordKey: s.recordKey,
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
    case 'load_resource':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
        resourceId: s.resourceId,
        resultKey: s.resultKey,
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
        ...(s.targetAppId ? { targetAppId: Number(s.targetAppId) } : {}),
      };
    case 'solve':
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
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
        targetAppId: Number(s.targetAppId),
        fn: s.fn,
        input: s.jsInput || '{}',
        resultKey: s.resultKey,
        ...(s.jsFailOnError ? {} : { failOnError: false }),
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
        // Only the chosen source travels along; `targetAppId` belongs to the resource, not to the variable.
        ...(s.resourceId
          ? {
              resourceId: s.resourceId,
              ...(s.targetAppId ? { targetAppId: Number(s.targetAppId) } : {}),
            }
          : { sourceKey: s.sourceKey }),
        ...(Object.keys(s.formatOptions).length > 0 ? { options: s.formatOptions } : {}),
      };
    case 'ocr_extract': {
      const langs = s.languages
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      return {
        ...common,
        targetAppId: Number(s.targetAppId),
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
        targetAppId: Number(s.targetAppId),
        ...(s.resourceId ? { resourceId: s.resourceId } : {}),
        ...(s.sourceKey ? { sourceKey: s.sourceKey } : {}),
        ...(s.mimeType ? { mimeType: s.mimeType } : {}),
        schema: s.schemaText.trim() ? (JSON.parse(s.schemaText) as Record<string, string>) : {},
        ...(s.prompt ? { prompt: s.prompt } : {}),
        resultKey: s.resultKey,
        ...(s.model ? { model: s.model } : {}),
      };
  }
}
