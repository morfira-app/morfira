// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { workflowConfigSchema } from '@morfira/zod-schemas';
import {
  WF_STEP_TYPES,
  emptyWfStep,
  wfStepToPayload,
  type EditableWorkflowStep,
} from '../features/admin/workflow-steps.js';

/**
 * Reproduces the Workflow-Builder "insert a step + save" path for EVERY palette step type:
 * emptyWfStep(type) → fill the type's required fields (as the property panel would) →
 * wfStepToPayload → wrap in a start→step graph → workflowConfigSchema (the exact save-time check
 * in WorkflowBuilderShell.save). A type that cannot be saved when correctly filled is a real bug.
 */

// Per-type required-field fills, mirroring the WorkflowStepFields property panel placeholders.
const FILL: Record<string, Partial<EditableWorkflowStep>> = {
  invoke_action: { targetAppId: '1', actionId: '2' },
  invoke_workflow: { workflowId: '3' },
  condition: { left: '${vars.x}', right: '1' },
  switch: { field: '${vars.s}', cases: '[{ "value": "OK", "handle": "ok" }]' },
  set_variable: { key: 'k', value: 'v' },
  delay: { ms: '1000' },
  approval: { message: 'Bitte freigeben' },
  user_interaction: { message: 'Bitte prüfen', inputKey: 'rows', columns: '[{ "key": "name" }]' },
  for_each: { sourceKey: 'rows', targetAppId: '1', actionId: '2' },
  parallel: { branches: '[{ "targetAppId": 1, "actionId": 2 }]' },
  stop: { message: 'fertig' },
  emit_event: { eventName: 'order:approved' },
  query: { targetAppId: '1', query: 'SELECT 1', resultKey: 'rows' },
  transform: {
    sourceKey: 'rows',
    resultKey: 'out',
    operations: '[{ "op": "filter", "field": "status", "operator": "==", "value": "open" }]',
  },
  aggregate: {
    sourceKey: 'rows',
    resultKey: 'out',
    operations: '[{ "op": "sum", "field": "amount", "resultField": "total" }]',
  },
  validate: {
    sourceKey: 'rows',
    resultKey: 'errors',
    rules: '[{ "field": "email", "check": "regex", "pattern": "^[^@]+@[^@]+$" }]',
  },
  upsert_record: {
    targetAppId: '1',
    collection: 'contacts',
    dataMap: '{ "name": "${vars.name}" }',
  },
  delete_record: { targetAppId: '1', collection: 'contacts', recordKey: '${vars.id}' },
  db_transfer: {
    targetAppId: '1',
    connectorId: '7',
    sourceSchema: 'public',
    sourceTable: 'kunden',
    collection: 'kunden',
    transferMapping: '[{ "column": "Name", "field": "name" }]',
    keyColumn: 'id',
    transferMode: 'replace',
  },
  notify: { targetAppId: '1', title: 'Hinweis' },
  http_request: { url: 'https://api.example.com/${vars.id}' },
  connector_call: {
    targetAppId: '1',
    httpConnectorId: '3',
    operation: 'vorgang_lesen',
    operationParams: { schluessel: '${vars.k}', leer: '' },
  },
  send_email: { to: '${vars.email}', subject: 'Betreff', body: 'Text' },
  render_report: { targetAppId: '1', reportId: '2' },
  log: { message: '${vars.x}' },
  set_subject: { targetAppId: '3', collection: 'angebote', recordKey: '${vars.nr}' },
  ai_completion: { prompt: '${vars.text}', resultKey: 'answer' },
  ai_condition: { question: 'Ist das dringend?', resultKey: 'urgent' },
  council: {
    question: 'Sollen wir das Vorhaben starten?',
    model: '@core/produktentscheidung',
    resultKey: 'rat',
  },
  agent: { agent: 'mahnwesen', question: 'Prüfe Rechnung ${vars.nr}', resultKey: 'mahnung' },
  ai_classify: {
    sourceKey: 'rows',
    resultKey: 'out',
    textColumn: 'text',
    categories: '["Bug", "Feature"]',
  },
  ai_extract: {
    sourceKey: 'rows',
    resultKey: 'out',
    textColumn: 'text',
    schemaText: '{ "betrag": "number" }',
  },
  ai_summarize: { sourceKey: 'rows', resultKey: 'summary', promptTemplate: 'Fasse zusammen.' },
  load_resource: { targetAppId: '1', resourceId: '${vars.resourceId}', resultKey: 'doc' },
  save_resource: {
    targetAppId: '1',
    sourceKey: 'pdf',
    filename: 'rechnung.pdf',
    resultKey: 'datei',
  },
  e_invoice: { sourceKey: 'rechnung.0.bt', resultKey: 'erechnung' },
  e_invoice_read: {
    targetAppId: '1',
    readFile: [{ source: 'resource', ref: '${vars.resourceId}', filename: '' }],
    resultKey: 'eingang',
  },
  parse_file: { format: 'csv', sourceKey: 'doc', resultKey: 'rows' },
  remote_call: { remoteStep: 'browser_task', resultKey: 'ergebnis' },
  js_transform: { targetAppId: '1', fn: 'normalisiere', resultKey: 'sauber' },
  solve: { targetAppId: '1', solverModel: 'auswahl', resultKey: 'plan' },
  html_extract: {
    sourceKey: 'antwort.body',
    resultKey: 'rows',
    fieldSelectors: '{ "titel": "td.name", "link": "td.name a@href" }',
  },
  ocr_extract: { targetAppId: '1', resourceId: '${vars.resourceId}', resultKey: 'text' },
  ai_vision_extract: {
    targetAppId: '1',
    resourceId: '${vars.resourceId}',
    schemaText: '{ "rechnungsnummer": "string" }',
    resultKey: 'fields',
  },
};

/** Wrap a single step payload in the minimal graph the builder serializes on save. */
function graphFor(payload: Record<string, unknown>) {
  return {
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      { ...payload, id: 'n0', position: { x: 0, y: 110 } },
    ],
    edges: [{ id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' }],
  };
}

describe('Workflow-Builder: every step type inserts + saves', () => {
  it('covers every palette type in the fill map', () => {
    const missing = WF_STEP_TYPES.filter((t) => !(t in FILL));
    expect(missing).toEqual([]);
  });

  it.each(WF_STEP_TYPES)('“%s” saves when its required fields are filled', (type) => {
    const editable: EditableWorkflowStep = { ...emptyWfStep(type), ...FILL[type] };
    const payload = wfStepToPayload(editable);
    expect(payload, `wfStepToPayload returned nothing for ${type}`).toBeTruthy();

    const result = workflowConfigSchema.safeParse(graphFor(payload));
    if (!result.success) {
      throw new Error(`${type} failed to save: ${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });
});
