import { formatAusFeld } from '@morfira/builder-shared';
import type { RecordField } from '@morfira/zod-schemas';
import { LABEL_SUFFIX } from './reference-lookups.js';

/**
 * Derive table columns from the collection schema (ADR 0080, building block B4).
 *
 * “Spalten übernehmen” (adopt columns) existed so far only for SQL sources, and for `record` collections it carried since
 * ADR 0078 only field name and title. Everything else — filter type, format, choice values — was manual work,
 * **although it is in the schema**. Exactly the finishing touch that turns a raw table into a usable
 * list had to be done by hand per column.
 *
 * This derivation is the **one** rule for it: the CRUD generator uses it to build its page, and
 * the column editor offers the same. Two implementations of the same mapping would be
 * guaranteed drift — one would get a new field type, the other not.
 *
 * **It is a starting point, not a binding.** As soon as someone uses the column editor, their
 * configuration applies; a later schema change does not overwrite it.
 */

/**
 * The edit default of a column — **in the shape the table reads** (`EditConfigDef`,
 * `elements/table/table-edit.ts`): `editable` and `inputType`.
 *
 * Until 2026-10 this was `{ type: 'number' }`, and the CRUD generator put `editable` on the
 * column instead of in `edit`. The runtime read neither: derived columns were never
 * editable, inline edit of a generated page never worked (ADR 0200).
 */
export interface DerivedEdit {
  editable: true;
  inputType: 'text' | 'number' | 'date' | 'datetime' | 'select' | 'checkbox';
  required?: true;
  options?: string[];
  /** The key field is set on creation and never changed afterwards. */
  scope?: 'create';
  /** The data model's simple default as a prefill of the create form. */
  defaultValue?: string;
}

/** The derived draft of a column — the same shape the column editor saves. */
export interface DerivedColumn {
  field: string;
  title: string;
  filter?: {
    type: 'text' | 'select' | 'number' | 'date' | 'boolean' | 'datetime';
    options?: string[];
  };
  formatter?: { type: string; params?: Record<string, unknown> };
  align?: 'left' | 'right' | 'center';
  edit?: DerivedEdit;
}

/** What counts beyond the individual field: which field is the key. */
export interface DeriveContext {
  keyField?: string | undefined;
}

/** A default of the model that can be prefilled as text — objects and lists cannot. */
function presetOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/**
 * The edit default from the field. No return means: this column cannot honestly be edited
 * this way — a relation shows its label, the key would have to be written.
 */
function deriveEdit(field: RecordField, ctx: DeriveContext): DerivedEdit | undefined {
  // An auto value is assigned by the database (ADR 0259): no input on creation, and a number once
  // assigned is not changed in the cell.
  if (field.auto) return undefined;
  let inputType: DerivedEdit['inputType'];
  let options: string[] | undefined;
  switch (field.type) {
    case 'number':
      inputType = 'number';
      break;
    case 'boolean':
      inputType = 'checkbox';
      break;
    case 'date':
      inputType = 'date';
      break;
    case 'datetime':
      // Own input type: edited via `date`, the point in time would silently lose its time of day.
      inputType = 'datetime';
      break;
    case 'select':
      options = field.options ?? [];
      // A choice field without values is incomplete in the model — free text instead of an empty list.
      inputType = options.length > 0 ? 'select' : 'text';
      break;
    case 'reference':
      return undefined;
    default:
      inputType = 'text';
  }
  const preset = presetOf(field.default);
  return {
    editable: true,
    inputType,
    // A checkbox is never “empty” — required there would only produce an error message with no way out.
    ...(field.required && field.type !== 'boolean' ? { required: true as const } : {}),
    ...(inputType === 'select' && options && options.length > 0 ? { options } : {}),
    ...(ctx.keyField !== undefined && ctx.keyField === field.name
      ? { scope: 'create' as const }
      : {}),
    ...(preset !== undefined ? { defaultValue: preset } : {}),
  };
}

/**
 * The display format and alignment of a field — the **one** rule from
 * `@morfira/builder-shared` (`formatAusFeld`, ADR 0477), the same one that the build assistant applies when creating
 * a table and the editor button “Formate aus dem Datenmodell übernehmen” (adopt formats from the data model). Yes/no as
 * ✓/✗, date and point in time in the notation of the display language (ADR 0262), numbers by their
 * unit (ADR 0389) — also from the label (“Netto (EUR)”) —, choice as a badge (ADR 0477).
 */
function displayOf(field: RecordField): Pick<DerivedColumn, 'formatter' | 'align'> {
  const { formatter, align } = formatAusFeld(field);
  return { ...(formatter ? { formatter } : {}), ...(align ? { align } : {}) };
}

/**
 * A field of the data model becomes a column.
 *
 * The filter type follows the field type — that is the core: a date field gets a date filter,
 * a `select` its choice values from the schema, a `boolean` the yes/no filter (ADR 0076).
 * Numbers are right-aligned because they can be compared that way; yes/no, date, point in time, number and
 * choice get their display format (ADR 0262, 0389, 0477). Plus what saving needs: input type, required, key only
 * on creation, prefill (ADR 0200).
 */
export function deriveColumn(field: RecordField, ctx: DeriveContext = {}): DerivedColumn {
  const base: DerivedColumn = { field: field.name, title: field.label ?? field.name };
  const edit = deriveEdit(field, ctx);
  const withEdit = (col: DerivedColumn): DerivedColumn => (edit ? { ...col, edit } : col);

  switch (field.type) {
    case 'number':
      return withEdit({ ...base, filter: { type: 'number' }, ...displayOf(field) });
    case 'boolean':
      return withEdit({ ...base, filter: { type: 'boolean' }, ...displayOf(field) });
    case 'date':
      return withEdit({ ...base, filter: { type: 'date' }, ...displayOf(field) });
    case 'datetime':
      return withEdit({ ...base, filter: { type: 'datetime' }, ...displayOf(field) });
    case 'select': {
      const options = field.options ?? [];
      return withEdit({
        ...base,
        filter: { type: 'select', ...(options.length > 0 ? { options } : {}) },
        ...displayOf(field),
      });
    }
    case 'reference':
      // The relation shows its label, not the foreign key — the resolution is handled by the
      // data source (`resolveReferences`), here it only says which column is meant. Without a
      // display field the resolution creates no `_label` (reference-lookups.ts); then it stays with the
      // key, instead of a column that is always empty (finding D16).
      return showsReferenceLabel(field)
        ? { ...base, field: `${field.name}${LABEL_SUFFIX}`, filter: { type: 'text' } }
        : { ...base, filter: { type: 'text' } };
    default:
      return withEdit({ ...base, filter: { type: 'text' } });
  }
}

/** Does this field's column show the resolved label (`<feld>_label`) instead of the field value? */
export function showsReferenceLabel(field: RecordField): boolean {
  return (
    field.type === 'reference' && Boolean(field.reference?.collection && field.reference.display)
  );
}

/** All fields of a schema as columns — in the order of the data model. */
export function deriveColumns(
  fields: readonly RecordField[],
  ctx: DeriveContext = {}
): DerivedColumn[] {
  return fields.map((f) => deriveColumn(f, ctx));
}
