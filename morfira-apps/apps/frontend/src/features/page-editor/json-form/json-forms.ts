/**
 * Which `json` fields of the properties panel have a form (ADR 0621).
 *
 * A field of type `json` is edited as text unless it is listed here. The description lives in the
 * frontend and not in `config_schema`: it says how a value is *edited*, not what it means — and a
 * label per row field would otherwise have to travel through a migration, the schema export and
 * the translation of the schema texts for every single field.
 *
 * `json-forms.test.ts` holds the list against the exported schema: every `json` field is either
 * described here or named in `JSON_STAYS_TEXT` — a new one forces the decision.
 */

/**
 * `boolean`: a checkmark — unset means the key is absent. `tri`: yes / no / not stated, where “no”
 * says something else than nothing. `list`: plain values, typed with commas.
 */
export type ItemFieldKind = 'text' | 'number' | 'color' | 'select' | 'boolean' | 'tri' | 'list';

export interface ItemField {
  /** Key inside the entry — also the i18n key of its label (`jsonForm.col.<key>`). */
  key: string;
  kind: ItemFieldKind;
  /** Choices of a `select`. A stored value outside of them stays selectable. */
  options?: readonly string[];
  /** Takes the whole width (a query, a long text). */
  wide?: boolean;
  /** Shown only after “more” — what most entries do not need. */
  more?: boolean;
}

export type JsonForm =
  /** A list of entries with the same fields. Keys the form does not know stay untouched. */
  | {
      kind: 'objects';
      fields: readonly ItemField[];
      max?: number;
      /** An empty list can be filled from the data model of the element's table. */
      prefill?: 'record-schema';
    }
  /** A list of plain values. */
  | { kind: 'values'; of: 'text' | 'number' | 'color' }
  /** Name → value, both text. */
  | { kind: 'pairs' };

const TONES = ['neutral', 'gut', 'warnung', 'kritisch', 'info'] as const;
export const RECORD_FORM_TYPES = [
  'text',
  'number',
  'boolean',
  'date',
  'datetime',
  'select',
  'multiselect',
  'textarea',
  'password',
] as const;

const text = (key: string, wide = false): ItemField => ({
  key,
  kind: 'text',
  ...(wide ? { wide } : {}),
});
const select = (key: string, options: readonly string[]): ItemField => ({
  key,
  kind: 'select',
  options,
});

const OPTIONS: JsonForm = { kind: 'objects', fields: [text('value'), text('label')] };
const TONE_THRESHOLDS: JsonForm = {
  kind: 'objects',
  fields: [
    { key: 'value', kind: 'number' },
    select('tone', TONES),
    { key: 'color', kind: 'color' },
  ],
};
const CONTEXT_SOURCES: JsonForm = {
  kind: 'objects',
  max: 10,
  fields: [
    select('type', ['sql', 'external_sql']),
    text('label'),
    text('query', true),
    { key: 'connectorId', kind: 'number' },
  ],
};
const PAIRS: JsonForm = { kind: 'pairs' };
const TEXTS: JsonForm = { kind: 'values', of: 'text' };

/** Key: `<scope>/<field_key>` as in `config_schema`. */
export const JSON_FORMS: Readonly<Record<string, JsonForm>> = {
  'element.dropdown/staticData': OPTIONS,
  'element.multiselect/staticData': OPTIONS,
  'element.transfer-list/staticData': OPTIONS,
  'element.gauge/thresholds': {
    kind: 'objects',
    fields: [
      { key: 'value', kind: 'number' },
      { key: 'color', kind: 'color' },
    ],
  },
  'element.kpi/thresholds': TONE_THRESHOLDS,
  'element.progress/thresholds': TONE_THRESHOLDS,
  'element.status/mappings': {
    kind: 'objects',
    fields: [text('value'), text('label'), select('tone', TONES), { key: 'color', kind: 'color' }],
  },
  'element.chart/datasetColumns': {
    kind: 'objects',
    fields: [text('field'), text('label'), { key: 'color', kind: 'color' }],
  },
  'element.detail-card/fields': { kind: 'objects', fields: [text('column'), text('label')] },
  'element.record-form/groups': { kind: 'objects', fields: [text('field'), text('title')] },
  'element.workflow-trigger/payloadFields': {
    kind: 'objects',
    fields: [text('key'), text('label'), text('placeholder'), text('defaultValue')],
  },
  'element.spreadsheet/columns': {
    kind: 'objects',
    fields: [
      text('key'),
      text('title'),
      { key: 'width', kind: 'number' },
      select('format', ['number', 'currency', 'percent', 'date']),
      select('type', ['text', 'number', 'date', 'select']),
    ],
  },
  'element.spreadsheet/conditionalFormats': {
    kind: 'objects',
    fields: [
      text('column'),
      select('op', ['gt', 'lt', 'eq', 'contains', 'empty', 'notEmpty']),
      { key: 'value', kind: 'number' },
      select('tone', ['red', 'green', 'amber', 'blue']),
    ],
  },
  // The most used one (ADR 0621). `optionsSource` is not a row of inputs — it stays in the entry
  // and is edited as JSON.
  'element.record-form/fields': {
    kind: 'objects',
    prefill: 'record-schema',
    fields: [
      text('name'),
      text('label'),
      select('type', RECORD_FORM_TYPES),
      { key: 'required', kind: 'boolean' },
      { key: 'options', kind: 'list', wide: true, more: true },
      { key: 'defaultValue', kind: 'text', more: true },
      { key: 'suffix', kind: 'text', more: true },
      { key: 'fullWidth', kind: 'tri', more: true },
      { key: 'helpText', kind: 'text', wide: true, more: true },
    ],
  },
  'element.ai-chat/contextSources': CONTEXT_SOURCES,
  'element.ai-summary/contextSources': CONTEXT_SOURCES,

  'element.chart/options.colors': { kind: 'values', of: 'color' },
  'element.iframe/allowedDomains': TEXTS,
  'element.kanban/columns': TEXTS,
  'element.swimlane/stages': TEXTS,
  'element.transfer-list/defaultSelected': TEXTS,
  'element.task-list/workflowIds': { kind: 'values', of: 'number' },

  'element.button/action.params': PAIRS,
  'element.button/action.resultMappings': PAIRS,
  'element.calendar/resourceColors': PAIRS,
  'element.fragment/params': PAIRS,
  'element.record-form/submitParams': PAIRS,
  'element.solver-input/rowBindings': PAIRS,
  'element.workflow-interaction/fieldRefs': PAIRS,
  'element.agent/variables': PAIRS,
};

/**
 * `json` fields that stay text on purpose: nested too deeply for rows of inputs, free by nature,
 * or written by a builder and not by hand.
 */
export const JSON_STAYS_TEXT: readonly string[] = [
  'element.metric-group/metrics',
  'element.spreadsheet/sheets',
  'element.json-field/defaultValue',
  'element.sql-builder/model',
];

export function jsonFormFor(scope: string | undefined, fieldKey: string): JsonForm | undefined {
  return scope ? JSON_FORMS[`${scope}/${fieldKey}`] : undefined;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isScalar = (v: unknown): v is string | number =>
  typeof v === 'string' || typeof v === 'number';

/**
 * Can the form show this value without losing anything? Empty always fits. Everything else has to
 * have the shape the form writes — a placeholder text (`${…}`) or a hand-written variant does not,
 * and then the text field is shown.
 */
export function fitsForm(form: JsonForm, value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (form.kind === 'pairs') {
    return isPlainObject(value) && Object.values(value).every((v) => typeof v === 'string');
  }
  if (!Array.isArray(value)) return false;
  if (form.kind === 'values') return value.every(isScalar);
  return value.every(
    (entry) => isPlainObject(entry) && form.fields.every((f) => fitsField(f, entry[f.key]))
  );
}

/** Can this input show the stored value? An unset key always can. */
function fitsField(field: ItemField, value: unknown): boolean {
  if (value === undefined) return true;
  if (field.kind === 'boolean' || field.kind === 'tri') return typeof value === 'boolean';
  if (field.kind === 'list') return Array.isArray(value) && value.every(isScalar);
  return isScalar(value);
}

/** A field of a stored data model, as far as the prefill reads it. */
export interface ModelField {
  name: string;
  label?: string;
  type?: string;
  required?: boolean;
  options?: string[];
}

/**
 * The entries of `record-form.fields` that say what the data model says — the starting point for
 * someone who wants to change a few of them. A type the form does not know (a reference) is left
 * out: the form then takes it from the model, as it does for an empty list.
 */
export function fieldsFromModel(fields: readonly ModelField[]): Record<string, unknown>[] {
  const known: readonly string[] = RECORD_FORM_TYPES;
  return fields.map((f) => ({
    name: f.name,
    ...(f.label ? { label: f.label } : {}),
    ...(f.type && known.includes(f.type) ? { type: f.type } : {}),
    ...(f.required ? { required: true } : {}),
    ...(f.options && f.options.length > 0 ? { options: [...f.options] } : {}),
  }));
}
