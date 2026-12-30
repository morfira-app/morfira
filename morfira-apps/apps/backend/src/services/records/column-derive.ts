import {
  columnFieldOf,
  editFromField,
  formatAusFeld,
  type DerivedEdit,
} from '@morfira/builder-shared';
import type { RecordField } from '@morfira/zod-schemas';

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
 * on creation, prefill (ADR 0200) — the rule for that is `editFromField` in `@morfira/builder-shared`,
 * the create window applies the same one (ADR 0641).
 */
export function deriveColumn(field: RecordField, ctx: DeriveContext = {}): DerivedColumn {
  const base: DerivedColumn = { field: field.name, title: field.label ?? field.name };
  const edit = editFromField(field, ctx);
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
      // key, instead of a column that is always empty (finding D16). What is entered is the record of the
      // target table (`inputType: 'reference'`, ADR 0641) — until then a generated page did not ask
      // for a required relation at all, and every new record failed on it.
      return withEdit({ ...base, field: columnFieldOf(field), filter: { type: 'text' } });
    default:
      return withEdit({ ...base, filter: { type: 'text' } });
  }
}

/** All fields of a schema as columns — in the order of the data model. */
export function deriveColumns(
  fields: readonly RecordField[],
  ctx: DeriveContext = {}
): DerivedColumn[] {
  return fields.map((f) => deriveColumn(f, ctx));
}
