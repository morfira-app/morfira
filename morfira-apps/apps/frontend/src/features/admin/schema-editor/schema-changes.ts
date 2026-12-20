import {
  cleanList,
  draftProtection,
  draftRules,
  draftRowAccess,
  draftTransitions,
  draftUniqueGroups,
  fieldToPayload,
  type SchemaDraft,
} from './schema-draft.js';

/**
 * What differs in the draft from the saved state — per field and as a summary (ADR 0264).
 *
 * The “Struktur” (structure) tab collects changes before they are saved. Whoever touched three fields
 * and removed one should see before saving **what** is open, not only **that** something is
 * open — and on the row, which fields it concerns. Comparison is via the
 * row identity (like `detectRenames`): a renamed field is “changed”, not “removed and
 * new”.
 */

export type FieldStatus = 'new' | 'changed' | 'unchanged';

export interface DraftChanges {
  /** Status per row ID of the draft. */
  status: ReadonlyMap<string, FieldStatus>;
  /** New fields with names — an empty new row drops out on save and does not count. */
  added: string[];
  /** Changed fields, with the draft's name. */
  changed: string[];
  /** Removed fields, with the saved name. */
  removed: string[];
  /** The table's details: key field, description, further words. */
  table: boolean;
  /** Only the order of the fields is different. */
  reordered: boolean;
}

export function draftChanges(draft: SchemaDraft, loaded: SchemaDraft | null): DraftChanges {
  const before = new Map((loaded?.fields ?? []).map((f) => [f.rowId, f]));
  const status = new Map<string, FieldStatus>();
  const added: string[] = [];
  const changed: string[] = [];

  for (const f of draft.fields) {
    const old = before.get(f.rowId);
    if (!old) {
      status.set(f.rowId, 'new');
      if (f.name.trim()) added.push(f.name.trim());
      continue;
    }
    const same = JSON.stringify(fieldToPayload(f)) === JSON.stringify(fieldToPayload(old));
    status.set(f.rowId, same ? 'unchanged' : 'changed');
    if (!same) changed.push(f.name.trim() || old.name);
  }

  const kept = new Set(draft.fields.map((f) => f.rowId));
  const removed = (loaded?.fields ?? [])
    .filter((f) => !kept.has(f.rowId) && f.name.trim())
    .map((f) => f.name.trim());

  const table =
    loaded !== null &&
    (draft.keyField.trim() !== loaded.keyField.trim() ||
      draft.description.trim() !== loaded.description.trim() ||
      JSON.stringify(cleanList(draft.synonyms)) !== JSON.stringify(cleanList(loaded.synonyms)) ||
      JSON.stringify(draftUniqueGroups(draft)) !== JSON.stringify(draftUniqueGroups(loaded)) ||
      JSON.stringify(draftProtection(draft)) !== JSON.stringify(draftProtection(loaded)) ||
      // Rules, status chains, append only (ADR 0405/0406) — they too are details of the table.
      draft.appendOnly !== loaded.appendOnly ||
      JSON.stringify(draftRules(draft)) !== JSON.stringify(draftRules(loaded)) ||
      JSON.stringify(draftTransitions(draft)) !== JSON.stringify(draftTransitions(loaded)) ||
      // Who sees which rows (ADR 0625).
      JSON.stringify(draftRowAccess(draft)) !== JSON.stringify(draftRowAccess(loaded)));

  const order = (fields: SchemaDraft['fields']) =>
    fields.filter((f) => before.has(f.rowId) && kept.has(f.rowId)).map((f) => f.rowId);
  const reordered =
    loaded !== null && JSON.stringify(order(draft.fields)) !== JSON.stringify(order(loaded.fields));

  return { status, added, changed, removed, table, reordered };
}
