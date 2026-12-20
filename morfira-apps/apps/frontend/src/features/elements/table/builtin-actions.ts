/**
 * Standard actions of the table — the registry.
 *
 * Until now every writing table capability was a **self-built** action: whoever wanted to delete a
 * row created a `delete_record` graph in the action builder and chose it
 * under “Aktion wählen” (choose action). That is right for the special case (ADR 0013: the table never writes
 * by itself) — for the normal case it was work without a decision: always the same graph, once
 * per table.
 *
 * A standard action is exactly this normal case, fully wired. It does **not** write past
 * the engine, but takes the same actionless path as the `record-form` element
 * (`POST`/`DELETE /api/apps/:appId/records/:collection[/:recordKey]`, ADR 0030) — validated
 * server-side, RBAC-gated (`editor`), audited and historized. Whoever needs more than “write/delete
 * record” (follow-up steps, external systems, approvals) still chooses an action of their own;
 * the standard actions do not replace it, they spare it in the usual case.
 *
 * Extension point (seam registry): a new standard action is a `registerBuiltinTableAction`
 * entry, not a branch in `TableElement`. The registrations live in `builtin-actions-record.ts`
 * and are pulled in from there via side-effect import.
 */

/** The places in the table editor where an action is chosen. */
export type BuiltinActionSlot = 'row' | 'header' | 'cell-save' | 'add-row' | 'row-reorder';

/** Everything a standard action knows at runtime about its place of use. */
export interface BuiltinActionInput {
  appId: number;
  /**
   * The table that is written to (`tableWriteCollection`): that of the `record` data source, for
   * every other source the chosen target table (ADR 0228); empty without either. Actions with
   * `needsCollection` are then not offered or executed at all.
   */
  collection: string;
  /** Affected rows: one for row actions, the selection for header actions, none when creating. */
  rows: Array<Record<string, unknown>>;
  /** Cell saving: the changed field. */
  field?: string;
  /**
   * Cell saving: the new value under its field name. New row: all field values of the dialog.
   * Already typed (`typedEditValue`) — the caller knows the input type of the column, the
   * registry does not.
   */
  values?: Record<string, unknown>;
  /**
   * Row reordering: the positions to be written (ADR 0074). `computeReorderWrites` calculated
   * them — the action only writes what came out there.
   */
  reorder?: { field: string; writes: Array<{ recordKey: string; position: number }> };
}

export interface BuiltinTableAction {
  /** Stable key — stands like this in the element configuration (`builtin: "record_delete"`). */
  key: string;
  /** At which choice fields the action appears. */
  slots: BuiltinActionSlot[];
  /** Needs a table as the write target (all record actions: yes) — see `tableWriteCollection`. */
  needsCollection: boolean;
  /** i18n key of the label — also the default for the button if the builder sets none. */
  labelKey: string;
  /** Default icon `<setId>:<name>` (icon set registry, ADR 0006). */
  icon?: string;
  variant?: 'default' | 'danger';
  /**
   * Prefilled follow-up question (i18n key). Applies only if the builder has not set one of their own —
   * a deleting standard action thereby asks **out of the box** (rule 19d), without anyone having to
   * remember it.
   */
  confirmKeys?: { title: string; text: string };
  /** Runs the action; throws on failure (the caller reports it via the event bus). */
  run: (input: BuiltinActionInput) => Promise<void>;
}

const registry = new Map<string, BuiltinTableAction>();

/** Registers a standard action. A second entry for the same key does not overwrite. */
export function registerBuiltinTableAction(action: BuiltinTableAction): void {
  if (registry.has(action.key)) {
    console.warn(`[table] Standard-Aktion "${action.key}" ist bereits registriert`);
    return;
  }
  registry.set(action.key, action);
}

export function getBuiltinTableAction(key: string): BuiltinTableAction | undefined {
  return registry.get(key);
}

/** The standard actions selectable at this place, in order of registration. */
export function listBuiltinTableActions(slot: BuiltinActionSlot): BuiltinTableAction[] {
  return [...registry.values()].filter((a) => a.slots.includes(slot));
}

/**
 * Does an action configuration carry its target as a standard action? A `builtin` key beats
 * an `actionId` set at the same time — when switching in the editor the old choice would otherwise
 * stay in the configuration as a silent second candidate.
 */
export function isBuiltinTarget(target: {
  builtin?: string | undefined;
  actionId?: number | undefined;
}): boolean {
  return typeof target.builtin === 'string' && target.builtin.length > 0;
}

/**
 * Where the record actions of a table write to (ADR 0228).
 *
 * If the table reads from a `record` source, its table is the target — a target table set next to it
 * does not count then, otherwise the table would read from A and write to B. For every other
 * source (above all SQL) the `targetCollection` chosen under “Bearbeitung” (editing) applies: reading is done by
 * query, writing into a table of the data model — like an editable query in Access.
 * The target is deliberately **not** guessed from the SQL text (ADR 0206: the text is the truth,
 * and a join has more than one candidate).
 */
export function tableWriteCollection(
  dataSource: { type?: string; collection?: string | undefined } | null | undefined,
  editing: { targetCollection?: string | undefined } | null | undefined
): string {
  if (dataSource?.type === 'record') return (dataSource.collection ?? '').trim();
  return (editing?.targetCollection ?? '').trim();
}

/**
 * Is the standard action executable here at all? Without a write target (`tableWriteCollection`)
 * the record action lacks its target — the button is then not shown, instead of failing
 * on click.
 */
export function canRunBuiltin(key: string, collection: string): boolean {
  const action = registry.get(key);
  if (!action) return false;
  return !action.needsCollection || collection.length > 0;
}

/** The natural key of a record row; `''` if the row has none. */
export function rowRecordKey(row: Record<string, unknown>): string {
  const key = row['record_key'];
  return typeof key === 'string' ? key : '';
}

/**
 * The payload of a record row without the key/timestamp fields that the store itself
 * sets (`flattenRecord`). Basis for duplicating: a copied `record_key` would not be a
 * duplicate, but an overwrite.
 */
export function rowRecordData(row: Record<string, unknown>): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(row)) {
    if (field === 'record_key' || field === '_createdAt' || field === '_updatedAt') continue;
    // The mark "last written by an AI" (ADR 0618) belongs to the row, not to the record's data.
    if (field === '_ki') continue;
    data[field] = value;
  }
  return data;
}
