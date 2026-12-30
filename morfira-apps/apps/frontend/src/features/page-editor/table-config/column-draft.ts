import type { RowFormatRule } from '../../elements/table/row-format.js';

/** Edit defaults of a column (editor view of the runtime `EditConfigDef`). */
export interface ColumnEditDraft {
  editable?: boolean;
  inputType?: string;
  required?: boolean;
  min?: number;
  max?: number;
  pattern?: string;
  options?: string[];
  optionsSource?: { ref?: string; valueField?: string; labelField?: string };
  defaultValue?: string;
  placeholder?: string;
  scope?: string;
}

/**
 * When an editable column allows input. Creating and changing are not the same operation:
 * a document number is set on creation and never again, an edit note the
 * other way round. Before, you had to decide on one of the two. `preset`: no input,
 * on creation the preset is set silently (ADR 0258).
 */
export const EDIT_SCOPES = ['always', 'create', 'update', 'preset'] as const;

/** A column as the editor holds it — the stored form of the `columns` config. */
export interface ColumnDraft {
  field: string;
  title?: string;
  /** Explanation of the column — tooltip on the header, for terms a heading cannot capture. */
  description?: string;
  width?: number;
  align?: 'left' | 'right' | 'center';
  frozen?: 'left' | 'right';
  responsivePriority?: number;
  visible?: boolean;
  sortable?: boolean;
  filter?: {
    type: string;
    options?: string[];
    searchable?: boolean;
    /** Option values from another element — the same form as `edit.optionsSource`. */
    optionsSource?: { ref?: string; valueField?: string; labelField?: string };
  };
  footer?: string;
  /** Header aggregate (E3) — the same calculation as `footer`, only above the table. */
  headerAggregate?: string;
  formatter?: { type: string; params?: Record<string, unknown> };
  computed?: {
    op: string;
    fields?: string[];
    /** `function`: name of the stored calculation rule (ADR 0073). */
    fn?: string;
    separator?: string;
    precision?: number;
  };
  edit?: ColumnEditDraft;
  cellFormat?: RowFormatRule[];
}

export type ColumnKey = keyof ColumnDraft;

/**
 * Input types of the cell editor. Which defaults make sense depends on the type: bounds apply only
 * to numbers, a pattern only to text, option values only to the two choice types. Showing them
 * indiscriminately was misleading — a minimum on a checkbox does nothing. The list is that of the
 * running table — a type the table knows and the editor does not would be lost on the next save.
 */
export { EDIT_INPUT_TYPES } from '@morfira/builder-shared';

/** Input types that let you choose from a list (static values or a source element). */
export const OPTION_INPUT_TYPES: readonly string[] = ['select', 'autocomplete'];

/** What "Spalten lesen" (read columns) did — the button reports it instead of acting silently. */
export interface MergeResult {
  columns: ColumnDraft[];
  /** Neu angelegte Spalten. */
  added: number;
  /** Existing columns whose edit defaults were supplemented from the data model. */
  completed: number;
}

/** A field report of the data source (see `DataSourceField`). */
interface SourceField {
  name: string;
  label?: string;
  column?: Record<string, unknown>;
}

/**
 * Supplements the edit defaults of an existing column with what the data model says —
 * **only what is missing**. A deliberately switched-off column (`editable: false`) stays untouched; for that
 * the "Editierbar" (editable) checkmark has remembered the switching off since ADR 0200 instead of deleting the defaults.
 *
 * The old, ineffective form of the derivation (`edit: { type }`) counts as "nothing set": it was
 * never in a runtime check and is replaced by the proper one.
 */
function completeEdit(
  current: ColumnEditDraft | undefined,
  derived: ColumnEditDraft
): ColumnEditDraft | null {
  if (current?.editable === false) return null;
  const base: ColumnEditDraft & { type?: unknown } = { ...(current ?? {}) };
  delete base.type;
  const next: ColumnEditDraft = { ...derived, ...base };
  return JSON.stringify(next) === JSON.stringify(current ?? null) ? null : next;
}

/**
 * "Spalten lesen" (read columns): adds the fields of the data source as columns — and existing columns with their
 * **edit defaults** (ADR 0200).
 *
 * Comparison runs via the **field name of the column** — not via title or position. Whoever
 * renamed a column, formatted it or made it editable does not lose that through a second
 * click: only what is missing is added, and only what saving needs (input type, required,
 * key only on creation, option values, preset). Filter and format of an existing
 * column stay as they are — there "not set" is often a decision. The order
 * stays: existing first, new appended at the end.
 */
export function mergeDataSourceColumns(
  columns: readonly ColumnDraft[],
  fields: readonly SourceField[]
): MergeResult {
  const out = columns.map((c) => ({ ...c }));
  const known = new Set(out.map((c) => c.field));
  const touched = new Set<number>();
  let added = 0;
  for (const field of fields) {
    if (field.name === '') continue;
    // If the source brings a derived column (record collections since ADR 0080), it applies:
    // filter type, format, option values and edit are in the data model. Its field name is the
    // comparison key — for a relation that is `<field>_label`, not the field name of the
    // model; compared via that, a second click would create the column again.
    const derived = field.column as unknown as ColumnDraft | undefined;
    const target = derived?.field ?? field.name;
    if (known.has(target)) {
      if (!derived?.edit) continue;
      out.forEach((col, i) => {
        if (col.field !== target) return;
        const edit = completeEdit(col.edit, derived.edit!);
        if (edit) {
          out[i] = { ...col, edit };
          touched.add(i);
        }
      });
      continue;
    }
    known.add(target); // a column reported twice must not arise twice
    out.push(derived ? { ...derived } : { field: field.name, title: field.label ?? field.name });
    added += 1;
  }
  return { columns: out, added, completed: touched.size };
}
