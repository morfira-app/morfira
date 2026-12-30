import { writerFields } from '@morfira/builder-shared';

import { currentRowScope } from '../../db/row-scope.js';
import type { CollectionTable } from './collection-table.js';

/**
 * **The server names the person of a new row** (ADR 0627).
 *
 * A table whose rule says “sees their own rows” shows a row only to the person its field names. If
 * a new row leaves that field empty, nobody but the manager would see it — the person who just
 * wrote it included. So the server fills it with who is writing: their row in the people table for
 * a reference, their login for a text field. A value that is given stays; whether it is allowed is
 * the database's question (writing for somebody else is refused there). Only for new rows — a
 * change never moves a row to another person by leaving a field out.
 */
export function personenfeldEintragen(
  table: Pick<CollectionTable, 'appId' | 'schema'>,
  data: Record<string, unknown>
): Record<string, unknown> {
  // Both places can name a person: who sees the row, and who may change it (ADR 0628). The create
  // window reads the same list, so that it does not ask for them (ADR 0641).
  const felder = writerFields(table.schema.rowAccess);
  if (felder.length === 0) return data;
  const scope = currentRowScope();
  let out = data;
  for (const feld of felder) {
    const gegeben = out[feld];
    if (gegeben !== undefined && gegeben !== null && gegeben !== '') continue;
    const typ = table.schema.fields.find((f) => f.name === feld)?.type;
    const wert = typ === 'reference' ? scope?.apps.get(table.appId)?.self : scope?.login;
    if (wert) out = { ...out, [feld]: wert };
  }
  return out;
}
