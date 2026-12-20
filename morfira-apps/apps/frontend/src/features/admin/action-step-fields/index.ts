import type { ComponentType } from 'react';
import type { ActionStepType } from '@morfira/zod-schemas';

import type { ActionStepFieldsProps } from './shared.js';
import SqlSteps from './SqlSteps.js';
import RecordSteps from './RecordSteps.js';
import MacroFields from './MacroFields.js';
import ConditionFields from './ConditionFields.js';
import SetVariableFields from './SetVariableFields.js';
import EmitEventFields from './EmitEventFields.js';
import DelayFields from './DelayFields.js';
import NotifyFields from './NotifyFields.js';
import RejectFields from './RejectFields.js';
import LogFields from './LogFields.js';
import SwitchFields from './SwitchFields.js';
import TransformSteps from './TransformSteps.js';
import IoSteps from './IoSteps.js';
import ConnectorCallFields from './ConnectorCallFields.js';
import RenderReportFields from './RenderReportFields.js';
import AiDataSteps from './AiDataSteps.js';
import AiSummarizeFields from './AiSummarizeFields.js';
import AgentActionFields from './AgentActionFields.js';
import AiGenerateFields from './AiGenerateFields.js';
import KnowledgeCheckFields from './KnowledgeCheckFields.js';
import OrchestrationSteps from './OrchestrationSteps.js';
import FileSteps from './FileSteps.js';
import PluggableSteps from './PluggableSteps.js';
import JsTransformFields from './JsTransformFields.js';
import DocumentSteps from './DocumentSteps.js';
import SolveFields from './SolveFields.js';
import EInvoiceActionFields from './EInvoiceFields.js';
import EInvoiceReadActionFields from './EInvoiceReadFields.js';

export type { ActionStepFieldsProps, ConnectorOption } from './shared.js';

/**
 * One action step type = one field component (registry instead of a type chain in the editor monolith,
 * rule 15a — the same pattern as `workflow-step-fields/`, rule 15c). Group types share
 * one component; the grouping follows the thematic handler files of the backend
 * (`services/actions/steps-*.ts`), so that form and handler sit together.
 *
 * A new step type registers its component here — `ActionStepFields.tsx` stays untouched.
 * Guard: `action-step-fields.test.ts` (coverage of the `actionStepSchema` union + no `switch`
 * in the dispatcher).
 */
export const actionStepFieldRegistry: Partial<
  Record<ActionStepType, ComponentType<ActionStepFieldsProps>>
> = {
  // steps.ts — SQL + flow control
  query: SqlSteps,
  write: SqlSteps,
  condition: ConditionFields,
  set_variable: SetVariableFields,
  emit_event: EmitEventFields,
  delay: DelayFields,
  notify: NotifyFields,
  reject: RejectFields,
  log: LogFields,
  switch: SwitchFields,
  transform: TransformSteps,
  aggregate: TransformSteps,
  validate: TransformSteps,
  // steps-records.ts
  upsert_record: RecordSteps,
  delete_record: RecordSteps,
  query_records: RecordSteps,
  // macro-steps.ts
  macro: MacroFields,
  // steps-io.ts
  http_request: IoSteps,
  connector_call: ConnectorCallFields,
  send_email: IoSteps,
  excel_export: IoSteps,
  pdf_export: IoSteps,
  // steps-report.ts
  render_report: RenderReportFields,
  // steps-ai.ts
  ai_classify: AiDataSteps,
  ai_extract: AiDataSteps,
  ai_summarize: AiSummarizeFields,
  ai_generate: AiGenerateFields,
  agent: AgentActionFields,
  knowledge_check: KnowledgeCheckFields,
  // steps-orchestration.ts
  invoke_action: OrchestrationSteps,
  for_each: OrchestrationSteps,
  try: OrchestrationSteps,
  // steps-files.ts
  import_file: FileSteps,
  parse_file: FileSteps,
  html_extract: FileSteps,
  save_resource: FileSteps,
  // steps-wasm.ts / steps-remote.ts
  wasm_transform: PluggableSteps,
  js_transform: JsTransformFields,
  solve: SolveFields,
  remote_call: PluggableSteps,
  // steps-documents.ts
  load_resource: DocumentSteps,
  ocr_extract: DocumentSteps,
  ai_vision_extract: DocumentSteps,
  // steps-e-invoice.ts
  e_invoice: EInvoiceActionFields,
  e_invoice_read: EInvoiceReadActionFields,
};
