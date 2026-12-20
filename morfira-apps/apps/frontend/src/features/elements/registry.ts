import { type ComponentType, lazy } from 'react';
import type { PageElement } from '@morfira/types';

export interface ElementProps {
  element: PageElement;
  initialData: unknown[];
  appId: number;
  pageId: number;
  /**
   * The stored personal display state of this element (ADR 0075) — sort order,
   * columns, filters. Kept generic: only the respective element knows what is in it.
   */
  layout?: Record<string, unknown>;
}

export interface ElementRegistration {
  type: string;
  component: ComponentType<ElementProps>;
  label: string;
  category: 'data' | 'input' | 'visualization' | 'action' | 'layout' | 'workflow';
  defaultConfig: Record<string, unknown>;
  configScope: string;
}

const registry = new Map<string, ElementRegistration>();

export function registerElement(reg: ElementRegistration): void {
  registry.set(reg.type, reg);
}

export function getElement(type: string): ElementRegistration | undefined {
  return registry.get(type);
}

export function getAllElements(): ElementRegistration[] {
  return Array.from(registry.values());
}

// ── Registrations ────────────────────────────────────────────────────────────

registerElement({
  type: 'text',
  component: lazy(() => import('./text/TextElement.js')),
  label: 'Text',
  category: 'data',
  defaultConfig: { content: '', renderMode: 'text' },
  configScope: 'element.text',
});

registerElement({
  type: 'kpi',
  component: lazy(() => import('./kpi/KpiElement.js')),
  label: 'KPI-Karte',
  category: 'visualization',
  defaultConfig: { label: '', valueColumn: 'value' },
  configScope: 'element.kpi',
});

registerElement({
  type: 'button',
  component: lazy(() => import('./button/ButtonElement.js')),
  label: 'Button',
  category: 'action',
  defaultConfig: { label: 'Klicken', variant: 'primary', action: { type: 'navigate', url: '/' } },
  configScope: 'element.button',
});

registerElement({
  type: 'datepicker',
  component: lazy(() => import('./input/DatePickerElement.js')),
  label: 'Datumsauswahl',
  category: 'input',
  defaultConfig: { paramKey: 'date', label: 'Datum', autoApply: true },
  configScope: 'element.datepicker',
});

registerElement({
  type: 'dropdown',
  component: lazy(() => import('./input/DropdownElement.js')),
  label: 'Auswahl',
  category: 'input',
  defaultConfig: { paramKey: 'value', label: 'Auswählen', autoApply: true },
  configScope: 'element.dropdown',
});

registerElement({
  type: 'multiselect',
  component: lazy(() => import('./input/MultiSelectElement.js')),
  label: 'Mehrfachauswahl',
  category: 'input',
  defaultConfig: { paramKey: 'values', label: 'Auswählen', autoApply: true },
  configScope: 'element.multiselect',
});

registerElement({
  type: 'input',
  component: lazy(() => import('./input/TextInputElement.js')),
  label: 'Textfeld',
  category: 'input',
  defaultConfig: { label: 'Suche', autoApply: true, debounceMs: 400 },
  configScope: 'element.input',
});

registerElement({
  type: 'number-input',
  component: lazy(() => import('./input/NumberInputElement.js')),
  label: 'Zahlenfeld',
  category: 'input',
  defaultConfig: { label: 'Wert', autoApply: true, debounceMs: 400 },
  configScope: 'element.number-input',
});

registerElement({
  type: 'toggle',
  component: lazy(() => import('./input/ToggleElement.js')),
  label: 'Umschalter',
  category: 'input',
  defaultConfig: { label: 'Aktiv', autoApply: true, onValue: 'true', offValue: '' },
  configScope: 'element.toggle',
});

registerElement({
  type: 'json-field',
  component: lazy(() => import('./json-field/JsonFieldElement.js')),
  label: 'JSON-Feld',
  category: 'input',
  defaultConfig: { label: 'JSON', height: '160px' },
  configScope: 'element.json-field',
});

registerElement({
  type: 'note-editor',
  component: lazy(() => import('./note-editor/NoteEditorElement.js')),
  label: 'Notiz-Editor',
  category: 'input',
  defaultConfig: {
    valueField: 'body_md',
    idField: 'id',
    versionField: 'version',
    saveDebounceMs: 2000,
    preview: true,
    height: '400px',
  },
  configScope: 'element.note-editor',
});

registerElement({
  type: 'table',
  component: lazy(() => import('./table/TableElement.js')),
  label: 'Tabelle',
  category: 'data',
  defaultConfig: { columns: [], options: { pagination: true, pageSize: 25 } },
  configScope: 'element.table',
});

registerElement({
  type: 'spreadsheet',
  component: lazy(() => import('./spreadsheet/SpreadsheetElement.js')),
  label: 'Tabellenblatt',
  category: 'data',
  defaultConfig: {
    rows: 20,
    cols: 8,
    editable: true,
    allowAddRows: true,
    allowAddCols: true,
    allowAddSheets: true,
    showRowNumbers: true,
    columnHeaders: 'fields',
  },
  configScope: 'element.spreadsheet',
});

registerElement({
  type: 'chart',
  component: lazy(() => import('./chart/ChartElement.js')),
  label: 'Diagramm',
  category: 'visualization',
  defaultConfig: { chartType: 'bar', datasetColumns: [], labelColumn: '' },
  configScope: 'element.chart',
});

registerElement({
  type: 'computed',
  component: lazy(() => import('./computed/ComputedElement.js')),
  label: 'Berechnetes Feld',
  category: 'data',
  defaultConfig: { expression: '', format: 'number', label: 'Ergebnis' },
  configScope: 'element.computed',
});

registerElement({
  type: 'container',
  component: lazy(() => import('./container/ContainerElement.js')),
  label: 'Container',
  category: 'layout',
  defaultConfig: { layout: 'row', gap: 8, children: [] },
  configScope: 'element.container',
});

registerElement({
  type: 'dialog',
  component: lazy(() => import('./dialog/DialogElement.js')),
  label: 'Dialog / Drawer',
  category: 'layout',
  defaultConfig: { variant: 'modal', openEvent: 'open-dialog', children: [] },
  configScope: 'element.dialog',
});

registerElement({
  type: 'form',
  component: lazy(() => import('./form/FormElement.js')),
  label: 'Formular / Filter',
  category: 'input',
  defaultConfig: { layout: 'row', gap: 12, children: [], showReset: true },
  configScope: 'element.form',
});

registerElement({
  type: 'gauge',
  component: lazy(() => import('./gauge/GaugeElement.js')),
  label: 'Tacho',
  category: 'visualization',
  defaultConfig: { label: '', valueColumn: 'value', min: 0, max: 100 },
  configScope: 'element.gauge',
});

registerElement({
  type: 'progress',
  component: lazy(() => import('./progress/ProgressElement.js')),
  label: 'Fortschritt',
  category: 'visualization',
  defaultConfig: { label: '', valueColumn: 'value', max: 100, showValue: true },
  configScope: 'element.progress',
});

registerElement({
  type: 'status',
  component: lazy(() => import('./status/StatusElement.js')),
  label: 'Status',
  category: 'visualization',
  defaultConfig: { label: '', valueColumn: 'value', mappings: [] },
  configScope: 'element.status',
});

// Page header (ADR 0482): title, purpose and up to two buttons; the grid measures the height from the content.
registerElement({
  type: 'page-header',
  component: lazy(() => import('./page-header/PageHeaderElement.js')),
  label: 'Seitenkopf',
  category: 'layout',
  defaultConfig: { title: '', description: '' },
  configScope: 'element.page-header',
});

registerElement({
  type: 'link',
  component: lazy(() => import('./link/LinkElement.js')),
  label: 'Link',
  category: 'action',
  defaultConfig: { label: 'Link', url: '/', target: '_self', variant: 'link' },
  configScope: 'element.link',
});

registerElement({
  type: 'html',
  component: lazy(() => import('./html/HtmlElement.js')),
  label: 'HTML',
  category: 'data',
  defaultConfig: { content: '' },
  configScope: 'element.html',
});

registerElement({
  type: 'iframe',
  component: lazy(() => import('./iframe/IframeElement.js')),
  label: 'Einbettung',
  category: 'data',
  defaultConfig: { url: '', heightPx: 400 },
  configScope: 'element.iframe',
});

registerElement({
  type: 'sql-editor',
  component: lazy(() => import('./sql-editor/SqlEditorElement.js')),
  label: 'SQL-Editor',
  category: 'data',
  defaultConfig: { query: '', dialect: 'postgres' },
  configScope: 'element.sql-editor',
});

registerElement({
  type: 'sql-builder',
  component: lazy(() => import('./sql-builder/SqlBuilderElement.js')),
  label: 'SQL-Builder',
  category: 'data',
  defaultConfig: { query: '', dialect: 'postgres' },
  configScope: 'element.sql-builder',
});

// ── Content elements ───────────────────────────────────────────────────────────

registerElement({
  type: 'markdown',
  component: lazy(() => import('./markdown/MarkdownElement.js')),
  label: 'Markdown',
  category: 'data',
  defaultConfig: { content: '' },
  configScope: 'element.markdown',
});

registerElement({
  type: 'image',
  component: lazy(() => import('./image/ImageElement.js')),
  label: 'Bild',
  category: 'data',
  defaultConfig: { src: '', fit: 'contain' },
  configScope: 'element.image',
});

registerElement({
  type: 'json',
  component: lazy(() => import('./json/JsonElement.js')),
  label: 'JSON',
  category: 'data',
  defaultConfig: { source: 'rows' },
  configScope: 'element.json',
});

registerElement({
  type: 'diff',
  component: lazy(() => import('./diff/DiffElement.js')),
  label: 'Diff',
  category: 'visualization',
  defaultConfig: {},
  configScope: 'element.diff',
});

registerElement({
  type: 'graph',
  component: lazy(() => import('./graph/GraphElement.js')),
  label: 'Graph',
  category: 'visualization',
  defaultConfig: {},
  configScope: 'element.graph',
});

registerElement({
  type: 'property-grid',
  component: lazy(() => import('./property-grid/PropertyGridElement.js')),
  label: 'Property-Grid',
  category: 'input',
  defaultConfig: {},
  configScope: 'element.property-grid',
});

registerElement({
  type: 'wizard',
  component: lazy(() => import('./wizard/WizardElement.js')),
  label: 'Wizard',
  category: 'layout',
  defaultConfig: { steps: [] },
  configScope: 'element.wizard',
});

registerElement({
  type: 'tabs',
  component: lazy(() => import('./tabs/TabsElement.js')),
  label: 'Reiter',
  category: 'layout',
  defaultConfig: { tabs: [] },
  configScope: 'element.tabs',
});

registerElement({
  type: 'detail-card',
  component: lazy(() => import('./detail-card/DetailCardElement.js')),
  label: 'Detail-Karte',
  category: 'data',
  defaultConfig: { rowIndex: 0 },
  configScope: 'element.detail-card',
});

// ── Input elements ─────────────────────────────────────────────────────────────

registerElement({
  type: 'date-range',
  component: lazy(() => import('./input/DateRangeElement.js')),
  label: 'Datumsbereich',
  category: 'input',
  defaultConfig: { label: 'Zeitraum', autoApply: true },
  configScope: 'element.date-range',
});

registerElement({
  type: 'file-upload',
  component: lazy(() => import('./input/FileUploadElement.js')),
  label: 'Datei-Upload',
  category: 'input',
  defaultConfig: { label: 'Datei', maxSizeMb: 5 },
  configScope: 'element.file-upload',
});

registerElement({
  type: 'transfer-list',
  component: lazy(() => import('./input/TransferListElement.js')),
  label: 'Übertragungsliste',
  category: 'input',
  defaultConfig: { label: 'Auswahl' },
  configScope: 'element.transfer-list',
});

registerElement({
  type: 'record-form',
  component: lazy(() => import('./record-form/RecordFormElement.js')),
  label: 'Datensatz-Formular',
  category: 'input',
  // Without `layout`: from appearance generation 2 on, short fields sit two by two by themselves, otherwise one column as
  // before (ADR 0485). A prefilled `column` would have locked every new form into one column.
  defaultConfig: { collection: '', clearOnSuccess: true },
  configScope: 'element.record-form',
});

registerElement({
  type: 'record-history',
  component: lazy(() => import('./record-history/RecordHistoryElement.js')),
  label: 'Datensatz-Verlauf',
  category: 'data',
  defaultConfig: { collection: '', maxEntries: 20, showData: false },
  configScope: 'element.record-history',
});

registerElement({
  type: 'search',
  component: lazy(() => import('./search/SearchElement.js')),
  label: 'Suche',
  category: 'input',
  defaultConfig: { maxResults: 25 },
  configScope: 'element.search',
});

registerElement({
  type: 'saved-views',
  component: lazy(() => import('./saved-views/SavedViewsElement.js')),
  label: 'Gespeicherte Ansichten',
  category: 'input',
  defaultConfig: { viewKey: '', allowShared: true },
  configScope: 'element.saved-views',
});

// ── Visualization elements (lightweight) ───────────────────────────────────────

registerElement({
  type: 'sparkline',
  component: lazy(() => import('./sparkline/SparklineElement.js')),
  label: 'Sparkline',
  category: 'visualization',
  defaultConfig: { valueColumn: 'value', variant: 'line' },
  configScope: 'element.sparkline',
});

registerElement({
  type: 'metric-group',
  component: lazy(() => import('./metric-group/MetricGroupElement.js')),
  label: 'Metrik-Gruppe',
  category: 'visualization',
  defaultConfig: { metrics: [] },
  configScope: 'element.metric-group',
});

registerElement({
  type: 'comparison',
  component: lazy(() => import('./comparison/ComparisonElement.js')),
  label: 'Vergleich',
  category: 'visualization',
  defaultConfig: { currentColumn: 'current', previousColumn: 'previous', deltaFormat: 'percent' },
  configScope: 'element.comparison',
});

registerElement({
  type: 'pivot-table',
  component: lazy(() => import('./pivot-table/PivotTableElement.js')),
  label: 'Pivot-Tabelle',
  category: 'data',
  defaultConfig: { agg: 'sum', showTotal: true },
  configScope: 'element.pivot-table',
});

registerElement({
  type: 'timeline',
  component: lazy(() => import('./timeline/TimelineElement.js')),
  label: 'Zeitleiste',
  category: 'visualization',
  defaultConfig: { titleColumn: 'title' },
  configScope: 'element.timeline',
});

registerElement({
  type: 'tree',
  component: lazy(() => import('./tree/TreeElement.js')),
  label: 'Baum',
  category: 'data',
  defaultConfig: { parentField: 'parent_id', defaultExpanded: true },
  configScope: 'element.tree',
});

// ── Visualization elements (heavyweight) ───────────────────────────────────────

registerElement({
  type: 'kanban',
  component: lazy(() => import('./kanban/KanbanElement.js')),
  label: 'Kanban',
  category: 'visualization',
  defaultConfig: { groupColumn: 'status', titleColumn: 'title' },
  configScope: 'element.kanban',
});

registerElement({
  type: 'calendar',
  component: lazy(() => import('./calendar/CalendarElement.js')),
  label: 'Kalender',
  category: 'visualization',
  defaultConfig: { dateColumn: 'date', titleColumn: 'title' },
  configScope: 'element.calendar',
});

registerElement({
  type: 'swimlane',
  component: lazy(() => import('./swimlane/SwimlaneElement.js')),
  label: 'Swimlane',
  category: 'visualization',
  defaultConfig: { laneColumn: 'lane', stageColumn: 'stage', titleColumn: 'title' },
  configScope: 'element.swimlane',
});

registerElement({
  type: 'sankey',
  component: lazy(() => import('./sankey/SankeyElement.js')),
  label: 'Sankey',
  category: 'visualization',
  defaultConfig: { sourceColumn: 'source', targetColumn: 'target' },
  configScope: 'element.sankey',
});

// ── Report / Workflow / AI elements ─────────────────────────────────────────────

registerElement({
  type: 'pdf-preview',
  component: lazy(() => import('./pdf-preview/PdfPreviewElement.js')),
  label: 'PDF-Vorschau',
  category: 'data',
  defaultConfig: { autoLoad: true, showDownload: true, height: '600px' },
  configScope: 'element.pdf-preview',
});

registerElement({
  type: 'workflow-status',
  component: lazy(() => import('./workflow-status/WorkflowStatusElement.js')),
  label: 'Workflow-Status',
  category: 'workflow',
  defaultConfig: { maxEntries: 5, showSteps: true },
  configScope: 'element.workflow-status',
});

registerElement({
  type: 'workflow-trigger',
  component: lazy(() => import('./workflow-trigger/WorkflowTriggerElement.js')),
  label: 'Workflow starten',
  category: 'workflow',
  defaultConfig: { buttonLabel: 'Starten', confirm: true, pollStatus: false },
  configScope: 'element.workflow-trigger',
});

registerElement({
  type: 'approval-inbox',
  component: lazy(() => import('./approval-inbox/ApprovalInboxElement.js')),
  label: 'Freigabe-Inbox',
  category: 'workflow',
  defaultConfig: { maxEntries: 10, confirm: true },
  configScope: 'element.approval-inbox',
});

registerElement({
  type: 'task-list',
  component: lazy(() => import('./task-list/TaskListElement.js')),
  label: 'Meine Aufgaben',
  category: 'workflow',
  defaultConfig: { maxEntries: 20, showProtocol: true, autoRefresh: true },
  configScope: 'element.task-list',
});

registerElement({
  type: 'workflow-interaction',
  component: lazy(() => import('./workflow-interaction/WorkflowInteractionElement.js')),
  label: 'User-Interaktion',
  category: 'workflow',
  defaultConfig: { confirm: true },
  configScope: 'element.workflow-interaction',
});

registerElement({
  type: 'solver-input',
  component: lazy(() => import('./solver-input/SolverInputElement.js')),
  label: 'Optimierung: Eingabe',
  category: 'input',
  defaultConfig: { model: '', rowBindings: {} },
  configScope: 'element.solver-input',
});

registerElement({
  type: 'solver-result',
  component: lazy(() => import('./solver-result/SolverResultElement.js')),
  label: 'Optimierung: Ergebnis',
  category: 'data',
  defaultConfig: { source: '', showExplanation: true, maxRows: 100 },
  configScope: 'element.solver-result',
});

registerElement({
  type: 'council',
  component: lazy(() => import('./council/CouncilElement.js')),
  label: 'KI-Gremium',
  category: 'data',
  defaultConfig: { question: '', model: '', protocolForEveryone: false },
  configScope: 'element.council',
});

registerElement({
  type: 'agent',
  component: lazy(() => import('./agent/AgentElement.js')),
  label: 'Agent',
  category: 'data',
  defaultConfig: { agent: '', mode: 'chat', showSteps: true, showHistory: true },
  configScope: 'element.agent',
});

registerElement({
  type: 'agent-workspace',
  component: lazy(() => import('./agent-workspace/AgentWorkspaceElement.js')),
  label: 'Agenten-Arbeitsplatz',
  category: 'data',
  defaultConfig: { app: '' },
  configScope: 'element.agent-workspace',
});

registerElement({
  type: 'agent-overview',
  component: lazy(() => import('./agent-overview/AgentOverviewElement.js')),
  label: 'Agenten-Übersicht',
  category: 'data',
  defaultConfig: { scope: 'app', days: 30 },
  configScope: 'element.agent-overview',
});

registerElement({
  type: 'ai-chat',
  component: lazy(() => import('./ai-chat/AiChatElement.js')),
  label: 'KI-Chat',
  category: 'data',
  defaultConfig: { temperature: 0.7, maxHeight: '500px' },
  configScope: 'element.ai-chat',
});

registerElement({
  type: 'knowledge',
  component: lazy(() => import('./knowledge/KnowledgeElement.js')),
  label: 'Wissens-Frage',
  category: 'data',
  defaultConfig: { maxHeight: '400px' },
  configScope: 'element.knowledge',
});

registerElement({
  type: 'knowledge-context',
  component: lazy(() => import('./knowledge-context/KnowledgeContextElement.js')),
  label: 'Wissen zum Kontext',
  category: 'data',
  defaultConfig: { collection: '', allowCreate: true, notePage: '/wissen/notizen' },
  configScope: 'element.knowledge-context',
});

registerElement({
  type: 'notebook',
  component: lazy(() => import('./notebook/NotebookElement.js')),
  label: 'Notizbuch',
  category: 'data',
  defaultConfig: { scope: '', allowCreate: true },
  configScope: 'element.notebook',
});

registerElement({
  type: 'knowledge-coverage',
  component: lazy(() => import('./knowledge-coverage/KnowledgeCoverageElement.js')),
  label: 'Wissen in den Apps',
  category: 'data',
  defaultConfig: { notePage: '/wissen/notizen' },
  configScope: 'element.knowledge-coverage',
});

registerElement({
  type: 'knowledge-interview',
  component: lazy(() => import('./knowledge-interview/KnowledgeInterviewElement.js')),
  label: 'Interview',
  category: 'data',
  defaultConfig: { notePage: '/wissen/notizen' },
  configScope: 'element.knowledge-interview',
});

registerElement({
  type: 'ai-summary',
  component: lazy(() => import('./ai-summary/AiSummaryElement.js')),
  label: 'KI-Zusammenfassung',
  category: 'data',
  defaultConfig: { autoGenerate: true, maxTokens: 500 },
  configScope: 'element.ai-summary',
});
