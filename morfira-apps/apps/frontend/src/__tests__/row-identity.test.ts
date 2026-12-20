// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { recordKeyRowId } from '../features/elements/table/row-identity.js';

/**
 * The selection hangs on the record, not on the position (ADR 0261): After saving in the
 * detail form, the list reloaded, the changed row moved to the top — and the highlight
 * stayed at position 3, on a foreign row.
 */
describe('recordKeyRowId', () => {
  it('nimmt den Datensatz-Schlüssel, wenn alle Zeilen einen eindeutigen tragen', () => {
    const rows = [{ record_key: 'a' }, { record_key: 'b' }];
    const id = recordKeyRowId(rows)!;
    expect(id(rows[1]!, 1)).toBe('rk:b');
    // Dieselbe Zeile an anderer Stelle behält ihre Kennung.
    expect(id(rows[1]!, 0)).toBe('rk:b');
  });

  it('bleibt bei der Position, wenn ein Schlüssel fehlt oder doppelt ist', () => {
    expect(recordKeyRowId([{ record_key: 'a' }, { nr: 1 }])).toBeNull();
    expect(recordKeyRowId([{ record_key: 'a' }, { record_key: 'a' }])).toBeNull();
    expect(recordKeyRowId([{ record_key: '' }])).toBeNull();
    expect(recordKeyRowId([])).toBeNull();
  });
});
