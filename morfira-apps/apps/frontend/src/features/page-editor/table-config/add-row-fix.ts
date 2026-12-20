import type {
  AddRowFix,
  CollectionSchemaRef,
  DataModelReason,
} from '../../elements/table/add-row-check.js';
import type { EditConfigDef } from '../../elements/table/table-edit.js';

/**
 * The ways out of a finding of the creation check, carried out (ADR 0258) — **pure**.
 *
 * `collectAddRowIssues` says *what* resolves a finding; here is *how* that looks in the configuration.
 * Separated because the check should also serve at runtime and for the assistant, while
 * changing the configuration belongs to the editor alone.
 *
 * A way never silently changes more than needed: "Beim Anlegen erfassen" (capture on creation) makes a column editable only for
 * **creating** (a document number should not become changeable in the cell afterwards), and a
 * column that does not exist yet arises from the derivation of the data model (ADR 0080/0200) —
 * the same rule as "Spalten aus Tabelle lesen" (read columns from table), no second rebuild in the editor.
 */

/** A column as it stands in `config.columns` — foreign settings travel along unchanged. */
export type ColumnLike = Record<string, unknown> & {
  field: string;
  title?: string;
  visible?: boolean;
  edit?: EditConfigDef;
};

export interface AddRowFixContext {
  columns: readonly ColumnLike[];
  schema?: CollectionSchemaRef | undefined;
  /** Derived columns of the data model (`/records/schemas` → `columns`), template for new ones. */
  derived?: readonly ColumnLike[] | undefined;
}

/**
 * What a way does to the configuration:
 * - `columns`: new column list; `focus` then opens the column (`target` = where the view goes)
 * - `addRow`: change to `options.editing.addRow` (`remove` = keys to remove)
 *
 * "Im Datenmodell klären" (clarify in the data model) changes nothing here — it is a link (`dataModelHref`).
 */
export type AddRowFixEffect =
  | {
      kind: 'columns';
      columns: ColumnLike[];
      focus?: { field: string; target: 'column' | 'defaultValue' };
    }
  | { kind: 'addRow'; patch: Record<string, unknown>; remove: string[] };

/** The ways that change the table's configuration — everything except the jump into the data model. */
export type ConfigFix = Exclude<AddRowFix, { kind: 'openDataModel' }>;

/**
 * The address of the data model editor for a field (ADR 0258): workspace "Datenbank" (database), table
 * marked, dialog open, field highlighted — and the occasion, so that the fitting next
 * steps are shown there. A table of another app (`schema.tabelle`, ADR 0236) is maintained there,
 * not here: then `null`.
 */
export function dataModelHref(
  appSlug: string,
  collection: string,
  field: string,
  reason: DataModelReason
): string | null {
  if (!appSlug || !collection || collection.includes('.')) return null;
  const search = new URLSearchParams({ tab: 'database', table: collection, field, reason });
  return `/${encodeURIComponent(appSlug)}/admin/data?${search.toString()}`;
}

export function applyAddRowFix(fix: ConfigFix, ctx: AddRowFixContext): AddRowFixEffect {
  switch (fix.kind) {
    case 'captureOnCreate':
      return {
        kind: 'columns',
        columns: upsertColumn(ctx, fix.field, fix.label, (edit) =>
          captureEdit(edit, fix.field, ctx)
        ),
        focus: { field: fix.field, target: 'column' },
      };
    case 'setPreset': {
      // An existing creation column keeps its input — the preset then stands in the field and
      // stays changeable. Otherwise (also for a new column) it becomes a silent preset.
      const current = ctx.columns.find((c) => c.field === fix.field)?.edit;
      const keepInput =
        current?.editable === true && current.scope !== 'update' && current.scope !== 'preset';
      return {
        kind: 'columns',
        columns: upsertColumn(
          ctx,
          fix.field,
          fix.label,
          (edit) =>
            keepInput && edit ? edit : { ...stripScope(edit), editable: true, scope: 'preset' },
          { hidden: true }
        ),
        focus: { field: fix.field, target: 'defaultValue' },
      };
    }
    case 'showColumn':
      return {
        kind: 'columns',
        columns: ctx.columns.map((c) => (c.field === fix.field ? withoutHidden(c) : c)),
        focus: { field: fix.field, target: 'column' },
      };
    case 'useDialog':
      return { kind: 'addRow', patch: { mode: 'dialog' }, remove: ['position'] };
    case 'useBuiltinCreate':
      return { kind: 'addRow', patch: { builtin: 'record_create' }, remove: ['actionId'] };
  }
}

/** "Beim Anlegen erfassen" (capture on creation): editable on creating, required as in the data model. */
function captureEdit(
  edit: EditConfigDef | undefined,
  field: string,
  ctx: AddRowFixContext
): EditConfigDef {
  const required = ctx.schema?.fields.some((f) => f.name === field && f.required) ?? false;
  // If the column was already editable (just when changing), it may stay so — then both.
  const scope =
    edit?.editable === true && edit.scope === 'update' ? ('always' as const) : ('create' as const);
  return {
    ...stripScope(edit),
    editable: true,
    ...(scope === 'create' ? { scope } : {}),
    ...(required ? { required: true } : {}),
  };
}

function stripScope(edit: EditConfigDef | undefined): EditConfigDef {
  const next: EditConfigDef = { ...edit };
  delete next.scope;
  return next;
}

function withoutHidden(column: ColumnLike): ColumnLike {
  const next = { ...column };
  delete next.visible;
  return next;
}

/**
 * Changes the edit defaults of a column — or creates it if it does not exist. A new
 * column arises from the derived one of the data model (filter type, input type, option values),
 * otherwise from field name and label. `hidden` creates it hidden: a silent preset
 * needs no space in the list.
 */
function upsertColumn(
  ctx: AddRowFixContext,
  field: string,
  label: string,
  edit: (current: EditConfigDef | undefined) => EditConfigDef,
  options: { hidden?: boolean } = {}
): ColumnLike[] {
  const existing = ctx.columns.find((c) => c.field === field);
  if (existing) {
    return ctx.columns.map((c) => (c.field === field ? { ...c, edit: edit(c.edit) } : c));
  }
  const template = ctx.derived?.find((c) => c.field === field);
  const base: ColumnLike = template ? { ...template } : { field, title: label };
  if (!base.title) base.title = label;
  return [
    ...ctx.columns,
    { ...base, ...(options.hidden ? { visible: false } : {}), edit: edit(base.edit) },
  ];
}
