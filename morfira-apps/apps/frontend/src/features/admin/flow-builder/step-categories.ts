/**
 * Category mapping of the action/workflow step types for the category-grouped palette
 * of the `FlowEditor` (sub-tabs, analogous to the page builder toolbox). Purely presentational — a type
 * not listed ends up in `control`. Both builders share this one source.
 */
export type StepCategory = 'control' | 'orchestration' | 'data' | 'ai' | 'io';

const STEP_CATEGORY: Record<string, StepCategory> = {
  // Control
  condition: 'control',
  reject: 'control',
  switch: 'control',
  set_variable: 'control',
  delay: 'control',
  approval: 'control',
  user_interaction: 'control',
  for_each: 'control',
  parallel: 'control',
  stop: 'control',
  try: 'control',
  // Orchestration
  invoke_action: 'orchestration',
  invoke_workflow: 'orchestration',
  emit_event: 'orchestration',
  macro: 'orchestration',
  // Data
  query: 'data',
  write: 'data',
  transform: 'data',
  aggregate: 'data',
  validate: 'data',
  upsert_record: 'data',
  delete_record: 'data',
  db_transfer: 'data',
  query_records: 'data',
  import_file: 'data',
  parse_file: 'data',
  html_extract: 'data',
  wasm_transform: 'data',
  js_transform: 'data',
  load_resource: 'data',
  ocr_extract: 'data',
  // KI
  ai_completion: 'ai',
  ai_condition: 'ai',
  council: 'ai',
  agent: 'ai',
  ai_classify: 'ai',
  ai_extract: 'ai',
  ai_summarize: 'ai',
  ai_generate: 'ai',
  knowledge_check: 'ai',
  ai_vision_extract: 'ai',
  // Integration / Output
  notify: 'io',
  http_request: 'io',
  connector_call: 'io',
  send_email: 'io',
  render_report: 'io',
  excel_export: 'io',
  pdf_export: 'io',
  save_resource: 'io',
  e_invoice: 'io',
  e_invoice_read: 'io',
  remote_call: 'io',
  log: 'io',
  set_subject: 'data',
};

/** Category of a step type (defaults to `control` for unmapped types). */
export function stepCategory(type: string): StepCategory {
  return STEP_CATEGORY[type] ?? 'control';
}

/** Ordered category tabs for the palette; `all` first, then each category with its i18n label key. */
export const CATEGORY_TABS: Array<{ id: 'all' | StepCategory; labelKey: string }> = [
  { id: 'all', labelKey: 'flowBuilder.catAll' },
  { id: 'control', labelKey: 'flowBuilder.catControl' },
  { id: 'orchestration', labelKey: 'flowBuilder.catOrchestration' },
  { id: 'data', labelKey: 'flowBuilder.catData' },
  { id: 'ai', labelKey: 'flowBuilder.catAi' },
  { id: 'io', labelKey: 'flowBuilder.catIo' },
];
