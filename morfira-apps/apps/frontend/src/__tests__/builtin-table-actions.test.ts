import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  canRunBuiltin,
  getBuiltinTableAction,
  isBuiltinTarget,
  listBuiltinTableActions,
  rowRecordData,
  rowRecordKey,
  tableWriteCollection,
  type BuiltinActionSlot,
} from '../features/elements/table/builtin-actions.js';
import { typedEditValue } from '../features/elements/table/table-edit.js';
import { hasSaveTarget } from '../features/page-editor/table-config/use-table-config.js';

vi.mock('../lib/api-client.js', () => ({
  api: {
    // The data model of the target table — without fields as long as a test specifies none.
    get: vi.fn().mockResolvedValue({ data: { fields: [] } }),
    post: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
}));

const { api } = await import('../lib/api-client.js');
await import('../features/elements/table/builtin-actions-record.js');

/**
 * Guard for the standard actions (ADR 0070). Two promises hang on it:
 *
 * 1. **They do not write around ADR 0013.** Every record action must land on the actionless
 *    endpoints of the record store — the same ones the `record-form` element calls. A
 *    write path of its own would be the difference between “second caller” and “second truth”.
 * 2. **The picker asks the registry.** Which action appears where is decided by the
 *    `slots` of the registration — a list maintained by hand in the editor would drift apart
 *    with the next entry.
 */

const APP_ID = 4;
const COLLECTION = 'rechnungen';
const url = (path = '') => `/api/apps/${APP_ID}/records/${COLLECTION}${path}`;

const run = (key: string, input: Parameters<typeof runInput>[0] = {}) => {
  const action = getBuiltinTableAction(key);
  if (!action) throw new Error(`unbekannte Standard-Aktion: ${key}`);
  return action.run({ appId: APP_ID, collection: COLLECTION, ...runInput(input) });
};

function runInput(input: {
  rows?: Array<Record<string, unknown>>;
  field?: string;
  values?: Record<string, unknown>;
}) {
  return {
    rows: input.rows ?? [],
    ...(input.field !== undefined ? { field: input.field } : {}),
    ...(input.values !== undefined ? { values: input.values } : {}),
  };
}

beforeEach(() => {
  vi.mocked(api.get).mockClear();
  vi.mocked(api.post).mockClear();
  vi.mocked(api.delete).mockClear();
});

describe('Registry der Standard-Aktionen', () => {
  const EXPECTED: Record<string, BuiltinActionSlot> = {
    record_delete: 'row',
    record_duplicate: 'row',
    record_delete_selected: 'header',
    record_save_cell: 'cell-save',
    record_create: 'add-row',
  };

  it('bietet jede ausgelieferte Aktion an genau ihrer Stelle an', () => {
    for (const [key, slot] of Object.entries(EXPECTED)) {
      expect(listBuiltinTableActions(slot).map((a) => a.key)).toContain(key);
      const elsewhere = (['row', 'header', 'cell-save', 'add-row'] as BuiltinActionSlot[])
        .filter((s) => s !== slot)
        .flatMap((s) => listBuiltinTableActions(s).map((a) => a.key));
      expect(elsewhere).not.toContain(key);
    }
  });

  it('gibt jeder Aktion eine Beschriftung und den Record-Aktionen ihr Collection-Erfordernis', () => {
    for (const key of Object.keys(EXPECTED)) {
      const action = getBuiltinTableAction(key);
      expect(action?.labelKey).toMatch(/^tableBuiltin\./);
      expect(action?.needsCollection).toBe(true);
    }
  });

  it('belegt die löschenden Aktionen mit Stil und Rückfrage vor (Regel 19d)', () => {
    for (const key of ['record_delete', 'record_delete_selected']) {
      const action = getBuiltinTableAction(key);
      expect(action?.variant).toBe('danger');
      expect(action?.confirmKeys?.title).toMatch(/^tableBuiltin\./);
      expect(action?.confirmKeys?.text).toMatch(/^tableBuiltin\./);
    }
  });
});

describe('Ziel-Erkennung', () => {
  it('erkennt eine Standard-Aktion und lässt eine gebaute Aktion in Ruhe', () => {
    expect(isBuiltinTarget({ builtin: 'record_delete' })).toBe(true);
    expect(isBuiltinTarget({ builtin: 'record_delete', actionId: 12 })).toBe(true);
    expect(isBuiltinTarget({ actionId: 12 })).toBe(false);
    expect(isBuiltinTarget({ builtin: '' })).toBe(false);
    expect(isBuiltinTarget({})).toBe(false);
  });

  it('erklärt eine Record-Aktion ohne Collection für nicht ausführbar', () => {
    expect(canRunBuiltin('record_delete', COLLECTION)).toBe(true);
    expect(canRunBuiltin('record_delete', '')).toBe(false);
    // A key from a newer version must not count as executable.
    expect(canRunBuiltin('record_teleport', COLLECTION)).toBe(false);
  });

  // ADR 0228: a SQL table reads via query and writes into the chosen target table.
  it('nimmt bei einer record-Quelle deren Tabelle — eine daneben gesetzte Zieltabelle zählt nicht', () => {
    const record = { type: 'record', collection: 'rechnungen' };
    expect(tableWriteCollection(record, undefined)).toBe('rechnungen');
    expect(tableWriteCollection(record, { targetCollection: 'kunden' })).toBe('rechnungen');
  });

  it('nimmt bei jeder anderen Quelle die gewählte Zieltabelle, sonst nichts', () => {
    const sql = { type: 'sql', query: 'SELECT * FROM rechnungen' };
    expect(tableWriteCollection(sql, { targetCollection: ' rechnungen ' })).toBe('rechnungen');
    // Nothing is guessed from the SQL text (ADR 0206) — without a choice, no target.
    expect(tableWriteCollection(sql, undefined)).toBe('');
    expect(tableWriteCollection(sql, { targetCollection: '' })).toBe('');
    expect(tableWriteCollection(null, { targetCollection: 'rechnungen' })).toBe('rechnungen');
  });
});

describe('Record-Aktionen schreiben über den aktionslosen Record-Weg', () => {
  it('löscht die geklickte Zeile über ihren record_key', async () => {
    await run('record_delete', { rows: [{ record_key: 'abc-1', nummer: 'R-1' }] });
    expect(api.delete).toHaveBeenCalledWith(url('/abc-1'));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('kodiert Sonderzeichen im Schlüssel', async () => {
    await run('record_delete', { rows: [{ record_key: 'a/b c' }] });
    expect(api.delete).toHaveBeenCalledWith(url('/a%2Fb%20c'));
  });

  it('verweigert das Löschen einer Zeile ohne Schlüssel, statt irgendetwas zu treffen', async () => {
    await expect(run('record_delete', { rows: [{ nummer: 'R-1' }] })).rejects.toThrow(/record_key/);
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('löscht die ganze Auswahl parallel', async () => {
    await run('record_delete_selected', {
      rows: [{ record_key: 'a' }, { record_key: 'b' }, { record_key: 'c' }],
    });
    expect(api.delete).toHaveBeenCalledTimes(3);
    expect(vi.mocked(api.delete).mock.calls.map((c) => c[0])).toEqual([
      url('/a'),
      url('/b'),
      url('/c'),
    ]);
  });

  it('dupliziert ohne Schlüssel und ohne die Zeitstempel des Stores', async () => {
    await run('record_duplicate', {
      rows: [
        {
          record_key: 'abc-1',
          _createdAt: '2026-01-01T00:00:00Z',
          _updatedAt: '2026-01-02T00:00:00Z',
          nummer: 'R-1',
          betrag: 42,
        },
      ],
    });
    expect(api.post).toHaveBeenCalledWith(url(), { data: { nummer: 'R-1', betrag: 42 } });
  });

  it('dupliziert nur die Felder der Zieltabelle — Join- und Label-Spalten bleiben zurück', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      data: { fields: [{ name: 'nummer' }, { name: 'betrag' }, { name: 'kunde' }] },
    });
    await run('record_duplicate', {
      rows: [
        {
          record_key: 'abc-1',
          nummer: 'R-1',
          betrag: 42,
          kunde: 'k-7',
          kunde_label: 'Müller GmbH',
          kunde_ort: 'Köln',
        },
      ],
    });
    expect(api.get).toHaveBeenCalledWith(url('/schema'));
    expect(api.post).toHaveBeenCalledWith(url(), {
      data: { nummer: 'R-1', betrag: 42, kunde: 'k-7' },
    });
  });

  it('dupliziert ohne Auto-Wert — die Kopie bekommt ihre eigene Nummer (ADR 0259)', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      data: { fields: [{ name: 'nummer', auto: { kind: 'sequence' } }, { name: 'betrag' }] },
    });
    await run('record_duplicate', { rows: [{ record_key: 'R-1', nummer: 'R-1', betrag: 42 }] });
    expect(api.post).toHaveBeenCalledWith(url(), { data: { betrag: 42 } });
  });

  it('speichert eine Zellen-Änderung als Patch auf den bestehenden Datensatz', async () => {
    await run('record_save_cell', {
      rows: [{ record_key: 'abc-1', nummer: 'R-1', betrag: 42 }],
      field: 'betrag',
      values: { betrag: 99 },
    });
    expect(api.post).toHaveBeenCalledWith(url(), { recordKey: 'abc-1', data: { betrag: 99 } });
  });

  it('legt eine neue Zeile ohne Schlüssel an', async () => {
    await run('record_create', { values: { nummer: 'R-2', betrag: 7 } });
    expect(api.post).toHaveBeenCalledWith(url(), { data: { nummer: 'R-2', betrag: 7 } });
  });
});

describe('rowRecordKey / rowRecordData', () => {
  it('liest den Schlüssel nur, wenn es einer ist', () => {
    expect(rowRecordKey({ record_key: 'k' })).toBe('k');
    expect(rowRecordKey({ record_key: 7 })).toBe('');
    expect(rowRecordKey({})).toBe('');
  });

  it('behält die Nutzdaten und lässt die Store-Felder zurück', () => {
    expect(
      rowRecordData({ record_key: 'k', _createdAt: 'x', _updatedAt: 'y', a: 1, b: null })
    ).toEqual({ a: 1, b: null });
  });
});

describe('hasSaveTarget — der Warnhinweis am Häkchen „Editierbar"', () => {
  const cfg = (editing: unknown) => ({ options: { editing } });

  it('erkennt die Standard-Aktion als Speicher-Ziel', () => {
    expect(hasSaveTarget(cfg({ saveBuiltin: 'record_save_cell' }))).toBe(true);
  });

  it('erkennt weiterhin eine gebaute Aktion', () => {
    expect(hasSaveTarget(cfg({ saveActionId: 12 }))).toBe(true);
  });

  it('warnt, solange nichts gewählt ist', () => {
    expect(hasSaveTarget(cfg({}))).toBe(false);
    expect(hasSaveTarget(cfg({ saveBuiltin: '' }))).toBe(false);
    expect(hasSaveTarget(cfg({ saveActionId: 0 }))).toBe(false);
    expect(hasSaveTarget(cfg(undefined))).toBe(false);
    expect(hasSaveTarget(undefined)).toBe(false);
    expect(hasSaveTarget({})).toBe(false);
  });
});

describe('typedEditValue', () => {
  it('macht aus einer Zahleneingabe eine Zahl — sonst rechnete die nächste Summe auf Text', () => {
    expect(typedEditValue('42', 'number')).toBe(42);
    expect(typedEditValue('-3.5', 'number')).toBe(-3.5);
  });

  it('lässt eine geleerte Zahl leer statt 0', () => {
    expect(typedEditValue('', 'number')).toBe('');
    expect(typedEditValue('   ', 'number')).toBe('');
  });

  it('gibt eine unlesbare Zahl unverändert weiter — der Server entscheidet', () => {
    expect(typedEditValue('abc', 'number')).toBe('abc');
  });

  it('wandelt das Kontrollkästchen in einen Wahrheitswert', () => {
    expect(typedEditValue('true', 'checkbox')).toBe(true);
    expect(typedEditValue('false', 'checkbox')).toBe(false);
  });

  it('lässt Text Text', () => {
    expect(typedEditValue('R-1', 'text')).toBe('R-1');
    expect(typedEditValue('2026-08-17', 'date')).toBe('2026-08-17');
    expect(typedEditValue('R-1', undefined)).toBe('R-1');
  });
});
