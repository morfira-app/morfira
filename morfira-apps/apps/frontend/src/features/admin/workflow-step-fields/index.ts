import type { ComponentType } from 'react';

import type { WorkflowStepFieldsProps } from './shared.js';
import InvokeActionFields from './InvokeActionFields.js';
import ConditionFields from './ConditionFields.js';
import SetVariableFields from './SetVariableFields.js';
import DelayFields from './DelayFields.js';
import EmitEventFields from './EmitEventFields.js';
import InvokeWorkflowFields from './InvokeWorkflowFields.js';
import NotifyFields from './NotifyFields.js';
import AiCompletionFields from './AiCompletionFields.js';
import AiConditionFields from './AiConditionFields.js';
import CouncilFields from './CouncilFields.js';
import AgentFields from './AgentFields.js';
import ApprovalFields from './ApprovalFields.js';
import UserInteractionFields from './UserInteractionFields.js';
import ForEachFields from './ForEachFields.js';
import ParallelFields from './ParallelFields.js';
import SwitchFields from './SwitchFields.js';
import StopFields from './StopFields.js';
import QueryFields from './QueryFields.js';
import HttpRequestFields from './HttpRequestFields.js';
import ConnectorCallFields from './ConnectorCallFields.js';
import SendEmailFields from './SendEmailFields.js';
import RenderReportFields from './RenderReportFields.js';
import LogFields from './LogFields.js';
import SetSubjectFields from './SetSubjectFields.js';
import AiSummarizeFields from './AiSummarizeFields.js';
import TransformSteps from './TransformSteps.js';
import RecordSteps from './RecordSteps.js';
import AiDataSteps from './AiDataSteps.js';
import DocumentSteps from './DocumentSteps.js';
import FileSteps from './FileSteps.js';
import SaveResourceFields from './SaveResourceFields.js';
import EInvoiceWorkflowFields from './EInvoiceFields.js';
import EInvoiceReadWorkflowFields from './EInvoiceReadFields.js';
import PluggableSteps from './PluggableSteps.js';
import SolveFields from './SolveFields.js';
import DbTransferFields from './DbTransferFields.js';

export type { WorkflowStepFieldsProps } from './shared.js';

/**
 * One workflow step type = one field component (registry instead of a type chain in the editor monolith);
 * group types share one component (like `external` the SQL handler, ADR 0044 pattern).
 * A new step type registers its component here — WorkflowStepFields.tsx stays untouched.
 */
export const workflowStepFieldRegistry: Record<string, ComponentType<WorkflowStepFieldsProps>> = {
  invoke_action: InvokeActionFields,
  condition: ConditionFields,
  set_variable: SetVariableFields,
  delay: DelayFields,
  emit_event: EmitEventFields,
  invoke_workflow: InvokeWorkflowFields,
  notify: NotifyFields,
  ai_completion: AiCompletionFields,
  ai_condition: AiConditionFields,
  council: CouncilFields,
  agent: AgentFields,
  approval: ApprovalFields,
  user_interaction: UserInteractionFields,
  for_each: ForEachFields,
  parallel: ParallelFields,
  switch: SwitchFields,
  stop: StopFields,
  query: QueryFields,
  http_request: HttpRequestFields,
  connector_call: ConnectorCallFields,
  send_email: SendEmailFields,
  render_report: RenderReportFields,
  log: LogFields,
  set_subject: SetSubjectFields,
  ai_summarize: AiSummarizeFields,
  transform: TransformSteps,
  aggregate: TransformSteps,
  validate: TransformSteps,
  upsert_record: RecordSteps,
  delete_record: RecordSteps,
  db_transfer: DbTransferFields,
  ai_classify: AiDataSteps,
  ai_extract: AiDataSteps,
  parse_file: FileSteps,
  html_extract: FileSteps,
  remote_call: PluggableSteps,
  js_transform: PluggableSteps,
  solve: SolveFields,
  load_resource: DocumentSteps,
  save_resource: SaveResourceFields,
  e_invoice: EInvoiceWorkflowFields,
  e_invoice_read: EInvoiceReadWorkflowFields,
  ocr_extract: DocumentSteps,
  ai_vision_extract: DocumentSteps,
};
