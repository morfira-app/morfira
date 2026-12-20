import { api } from '../../../lib/api-client.js';
import {
  registerBuiltinTableAction,
  rowRecordData,
  rowRecordKey,
  type BuiltinActionInput,
} from './builtin-actions.js';

/**
 * The factory-shipped standard actions of the table: the complete CRUD set over the
 * app record store (ADR 0030) — create, change, duplicate, delete — without an
 * action having to be built for it.
 *
 * All four take the same actionless path as the `record-form` element
 * (`POST /api/apps/:appId/records/:collection`, `DELETE …/:recordKey`): validated server-side against the
 * collection schema, `editor`-gated, audited and historized. There is no write path of
 * its own here — only a second caller of the existing one.
 *
 * Registration via side-effect import (like the record field types and the connector drivers):
 * whoever imports `builtin-actions-record.js` has the set.
 */

const recordsUrl = (appId: number, collection: string): string =>
  `/api/apps/${appId}/records/${encodeURIComponent(collection)}`;

/**
 * The field names of the data model of the target table — `null` if it has none. A table without a
 * model takes what comes; there is nothing there to filter against.
 */
async function loadSchemaFieldNames(input: BuiltinActionInput): Promise<Set<string> | null> {
  const schema = await api.get<{ data: { fields?: Array<{ name?: unknown; auto?: unknown }> } }>(
    `${recordsUrl(input.appId, input.collection)}/schema`
  );
  const fields = schema.data.fields ?? [];
  const names = fields
    .map((f) => f.name)
    .filter((n): n is string => typeof n === 'string' && n !== '');
  if (names.length === 0) return null;
  // An auto value (ADR 0259) is not copied: the copy gets its own number — with that of the
  // original it would fail on uniqueness.
  const auto = new Set(fields.filter((f) => f.auto).map((f) => f.name));
  return new Set(names.filter((n) => !auto.has(n)));
}

function pickFields(data: Record<string, unknown>, keep: Set<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([field]) => keep.has(field)));
}

/** Writes a record; without `recordKey` a new one comes into being (the server assigns the UUID). */
async function writeRecord(
  input: BuiltinActionInput,
  recordKey: string | undefined,
  data: Record<string, unknown>
): Promise<void> {
  await api.post(recordsUrl(input.appId, input.collection), {
    ...(recordKey ? { recordKey } : {}),
    data,
  });
}

registerBuiltinTableAction({
  key: 'record_delete',
  slots: ['row'],
  needsCollection: true,
  labelKey: 'tableBuiltin.recordDelete',
  icon: 'boxicons:bx-trash',
  variant: 'danger',
  confirmKeys: { title: 'tableBuiltin.confirmDeleteTitle', text: 'tableBuiltin.confirmDeleteText' },
  run: async (input) => {
    const row = input.rows[0];
    if (!row) return;
    const key = rowRecordKey(row);
    if (!key) throw new Error('row has no record_key');
    await api.delete(`${recordsUrl(input.appId, input.collection)}/${encodeURIComponent(key)}`);
  },
});

registerBuiltinTableAction({
  key: 'record_delete_selected',
  slots: ['header'],
  needsCollection: true,
  labelKey: 'tableBuiltin.recordDeleteSelected',
  icon: 'boxicons:bx-trash',
  variant: 'danger',
  confirmKeys: {
    title: 'tableBuiltin.confirmDeleteSelectedTitle',
    text: 'tableBuiltin.confirmDeleteSelectedText',
  },
  run: async (input) => {
    const keys = input.rows.map(rowRecordKey).filter(Boolean);
    if (keys.length === 0) throw new Error('no selected row has a record_key');
    // Independent deletions run in parallel (rule 26); one failure tips the whole call,
    // so that the interface does not report a success that was only partial.
    await Promise.all(
      keys.map((key) =>
        api.delete(`${recordsUrl(input.appId, input.collection)}/${encodeURIComponent(key)}`)
      )
    );
  },
});

registerBuiltinTableAction({
  key: 'record_duplicate',
  slots: ['row'],
  needsCollection: true,
  labelKey: 'tableBuiltin.recordDuplicate',
  icon: 'boxicons:bx-copy',
  run: async (input) => {
    const row = input.rows[0];
    if (!row) return;
    // Without `recordKey` the store creates a new record; the copy inherits only the payload —
    // and of that only the fields of the target table. A row carries more than that: columns from a
    // join or calculated values of an SQL source (ADR 0228), `<field>_label` of resolved
    // relations. The store rejects unknown fields (O1), the copy would fail on that.
    const data = rowRecordData(row);
    const schemaFields = await loadSchemaFieldNames(input);
    await writeRecord(input, undefined, schemaFields ? pickFields(data, schemaFields) : data);
  },
});

registerBuiltinTableAction({
  key: 'record_save_cell',
  slots: ['cell-save'],
  needsCollection: true,
  labelKey: 'tableBuiltin.recordSaveCell',
  run: async (input) => {
    const row = input.rows[0];
    if (!row) return;
    const key = rowRecordKey(row);
    if (!key) throw new Error('row has no record_key');
    // Patch merge in the store: only the changed field is written, the rest stays untouched.
    await writeRecord(input, key, input.values ?? {});
  },
});

registerBuiltinTableAction({
  key: 'record_create',
  slots: ['add-row'],
  needsCollection: true,
  labelKey: 'tableBuiltin.recordCreate',
  run: async (input) => {
    await writeRecord(input, undefined, input.values ?? {});
  },
});

registerBuiltinTableAction({
  key: 'record_reorder',
  slots: ['row-reorder'],
  needsCollection: true,
  labelKey: 'tableBuiltin.recordReorder',
  run: async (input) => {
    const reorder = input.reorder;
    if (!reorder || reorder.writes.length === 0) return;
    // One after another instead of in parallel — unlike when deleting a selection. The writes
    // concern the same sort column of the same collection; if a uniqueness check ran
    // on it, the order in the network would decide success or failure with parallel runs.
    for (const write of reorder.writes) {
      await writeRecord(input, write.recordKey, { [reorder.field]: write.position });
    }
  },
});
