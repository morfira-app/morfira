// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  blankRow,
  serializeRows,
  validateGrid,
  type InteractionColumn,
} from '../features/elements/workflow-interaction/interaction-grid.js';

function col(partial: Partial<InteractionColumn> & { key: string }): InteractionColumn {
  return {
    label: partial.key,
    editable: false,
    additional: false,
    inputType: 'text',
    required: false,
    ...partial,
  };
}

describe('blankRow', () => {
  it('initialises only editable columns ("" / false for checkbox)', () => {
    const row = blankRow([
      col({ key: 'name', editable: false }),
      col({ key: 'note', editable: true }),
      col({ key: 'ok', editable: true, inputType: 'checkbox' }),
    ]);
    expect(row).toEqual({ note: '', ok: false });
  });
});

describe('validateGrid', () => {
  const columns = [
    col({ key: 'name', editable: true, required: true }),
    col({ key: 'amount', editable: true, inputType: 'number' }),
    col({ key: 'ok', editable: true, inputType: 'checkbox' }),
  ];

  it('flags a required editable cell that is empty', () => {
    const errors = validateGrid([{ name: '', amount: '5' }], columns);
    expect(errors).toEqual([{ rowIndex: 0, key: 'name' }]);
  });

  it('flags a non-numeric value in a number column', () => {
    const errors = validateGrid([{ name: 'A', amount: 'x' }], columns);
    expect(errors).toContainEqual({ rowIndex: 0, key: 'amount' });
  });

  it('passes a fully valid grid and never validates checkbox columns', () => {
    expect(validateGrid([{ name: 'A', amount: '5', ok: true }], columns)).toEqual([]);
  });

  it('does not validate read-only columns', () => {
    const cols = [col({ key: 'id', editable: false, required: true })];
    expect(validateGrid([{ id: '' }], cols)).toEqual([]);
  });
});

describe('serializeRows', () => {
  const columns = [
    col({ key: 'id', editable: false }),
    col({ key: 'amount', editable: true, inputType: 'number' }),
    col({ key: 'ok', editable: true, inputType: 'checkbox' }),
    col({ key: 'note', editable: true }),
  ];

  it('coerces number/checkbox editable cells and leaves read-only/text cells untouched', () => {
    const [out] = serializeRows([{ id: 'X', amount: '5', ok: 'on', note: 'hi' }], columns);
    expect(out).toEqual({ id: 'X', amount: 5, ok: true, note: 'hi' });
  });

  it('maps an empty number cell to null', () => {
    const [out] = serializeRows([{ amount: '' }], columns);
    expect(out!['amount']).toBeNull();
  });
});

describe('validateGrid prüft Auswahlwerte wie der Server', () => {
  it('meldet einen Wert außerhalb der Auswahl', () => {
    const errors = validateGrid(
      [{ status: 'erfunden' }],
      [col({ key: 'status', editable: true, inputType: 'select', options: ['ok'] })]
    );
    expect(errors).toEqual([{ rowIndex: 0, key: 'status' }]);
  });
});
