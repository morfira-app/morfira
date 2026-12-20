/**
 * Emoji icon per page element type — for the editor palette, saved building blocks and everywhere
 * an element type should be visually recognizable.
 *
 * Before, the mapping was a local `getEmoji` function in `EditorToolbox.tsx` and covered
 * **11 of 60** types; the remaining 49 got an empty square. A palette in which two
 * thirds of the tiles look alike does not help with searching — it forces reading every
 * label.
 *
 * Chosen in each case is the character that shows the **function**, not the kind of data: `search` is
 * the magnifier, `form` the funnel (it is the filter element), `computed` the sum sign.
 * Equal families share one visual language (all AI elements carry the spark, all
 * workflow elements the same arrow circle), so that the palette shows groups at a glance.
 *
 * Counterpart for action/workflow steps: `admin/flow-builder/step-icons.ts`.
 * Guard against new gaps: `element-icons.test.ts`.
 */
const ELEMENT_EMOJI: Record<string, string> = {
  // ── Daten & Listen ────────────────────────────────────────────────────────
  text: '📝',
  table: '⊞',
  spreadsheet: '🧮',
  'pivot-table': '🔄',
  markdown: '📄',
  json: '{ }',
  'json-field': '{;}',
  diff: '±',
  image: '🖼️',
  iframe: '🪟',
  html: '</>',
  'pdf-preview': '📕',
  search: '🔎',
  'saved-views': '🔖',
  'record-form': '🗃️',
  'record-history': '🕘',
  'note-editor': '🗒️',
  'file-upload': '📎',

  // ── Kennzahlen & Visualisierung ───────────────────────────────────────────
  kpi: '📊',
  chart: '📈',
  gauge: '🎚️',
  progress: '▰',
  sparkline: '〰️',
  'metric-group': '🧮',
  comparison: '⚖️',
  status: '🚦',
  computed: '∑',
  graph: '🕸️',
  sankey: '🌊',
  timeline: '📆',
  calendar: '🗓️',
  kanban: '🗂️',
  swimlane: '🏊',
  tree: '🌳',
  'property-grid': '📇',

  // ── Eingabe ───────────────────────────────────────────────────────────────
  input: '⌨️',
  'number-input': '#️⃣',
  toggle: '🔀',
  dropdown: '▾',
  multiselect: '☑',
  datepicker: '📅',
  'date-range': '🗓',
  'transfer-list': '↔️',
  form: '🔻',
  wizard: '🧭',

  // ── Aktion & Navigation ───────────────────────────────────────────────────
  button: '🔘',
  link: '🔗',

  // ── Layout ────────────────────────────────────────────────────────────────
  'page-header': '🪧',
  container: '⬛',
  tabs: '🗂',
  dialog: '🪟',
  'detail-card': '🪪',

  // ── Abfrage-Werkzeuge ─────────────────────────────────────────────────────
  'sql-editor': '🔤',
  'sql-builder': '🔧',

  // ── Workflow (gemeinsame Bildsprache) ─────────────────────────────────────
  'workflow-status': '🔄',
  'workflow-trigger': '▶️',
  'approval-inbox': '📥',
  'task-list': '✅',
  'workflow-interaction': '🙋',

  // ── AI (shared visual language: the spark) ────────────────────────────────
  'ai-chat': '💬',
  'solver-input': '📝',
  'solver-result': '⚖️',
  council: '🏛️',
  agent: '🤖',
  'agent-workspace': '🧰',
  'agent-overview': '📋',
  'ai-summary': '✨',
  knowledge: '🧠',
  'knowledge-context': '📌',
  notebook: '📓',
  'knowledge-coverage': '🧭',
  'knowledge-interview': '🎙️',
};

/** Neutral placeholder tile for types without a mapping (e.g. runtime manifests). */
export const ELEMENT_ICON_FALLBACK = '⬜';

/** Icon of an element type; unknown types degrade to the placeholder. */
export function elementIcon(type: string): string {
  return ELEMENT_EMOJI[type] ?? ELEMENT_ICON_FALLBACK;
}

/** All mapped types — for the coverage guard. */
export function iconedElementTypes(): string[] {
  return Object.keys(ELEMENT_EMOJI);
}
