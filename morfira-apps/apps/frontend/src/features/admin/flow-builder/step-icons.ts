/**
 * Emoji icon per action-/workflow-step type for the node-based flow editor (palette + nodes).
 * Purely presentational — a missing type degrades to a neutral placeholder.
 */
const STEP_EMOJI: Record<string, string> = {
  start: '▶',
  // Action steps
  query: '🔎',
  write: '✏️',
  upsert_record: '🗂️',
  delete_record: '🗑️',
  db_transfer: '🔄',
  macro: '🧩',
  condition: '🔀',
  reject: '⛔',
  set_variable: '📦',
  emit_event: '📡',
  delay: '⏳',
  notify: '🔔',
  http_request: '🌐',
  connector_call: '🔌',
  send_email: '✉️',
  excel_export: '📊',
  pdf_export: '📄',
  render_report: '🧾',
  transform: '🔧',
  aggregate: '➗',
  switch: '🔢',
  validate: '✅',
  ai_classify: '🏷️',
  ai_extract: '🔍',
  ai_summarize: '📝',
  ai_generate: '✨',
  knowledge_check: '⚖️',
  log: '🪵',
  set_subject: '📌',
  stop: '⏹️',
  try: '🛟',
  import_file: '📥',
  parse_file: '🧾',
  html_extract: '🕸️',
  save_resource: '💾',
  e_invoice: '📑',
  e_invoice_read: '📥',
  load_resource: '📎',
  ocr_extract: '🔠',
  ai_vision_extract: '👁️',
  // Workflow steps
  invoke_action: '⚡',
  invoke_workflow: '🔗',
  ai_completion: '🤖',
  ai_condition: '🧠',
  council: '🏛️',
  agent: '🤖',
  approval: '🛂',
  user_interaction: '✍️',
  for_each: '🔁',
  parallel: '🍴',
  // Added 2026-08-11: until then these three fell back to the placeholder.
  query_records: '🗄️',
  wasm_transform: '⚙️',
  js_transform: '🧮',
  solve: '⚖️',
  remote_call: '📞',
};

export function stepIcon(type: string): string {
  return STEP_EMOJI[type] ?? '⬜';
}
