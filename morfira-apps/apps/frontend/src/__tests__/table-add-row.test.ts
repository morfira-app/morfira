// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  initialCreateValues,
  isCellEditable,
  isCreateField,
  isPresetField,
  presetCreateValues,
  validateEditValue,
  type EditConfigDef,
} from '../features/elements/table/table-edit.js';

/**
 * Guard for the creation defaults per column (ADR 0071).
 *
 * The two questions “may an existing row be changed here?” and “does this column belong in the
 * creation form?” were **the same** one until now (`edit.editable`). Separating them is the
 * core: A document number is set on creation and never again afterwards, an edit note the
 * other way around. Whoever confuses the two helpers builds in exactly the bug that `scope` fixes.
 */

// `exactOptionalPropertyTypes`: a missing `edit` is something other than `edit: undefined`.
const col = (field: string, edit?: EditConfigDef): { field: string; edit?: EditConfigDef } =>
  edit === undefined ? { field } : { field, edit };

describe('isCellEditable / isCreateField', () => {
  it('lässt eine gewöhnliche Spalte beides', () => {
    const edit: EditConfigDef = { editable: true };
    expect(isCellEditable(edit)).toBe(true);
    expect(isCreateField(edit)).toBe(true);
  });

  it('hält „nur beim Anlegen" aus der Zelle heraus', () => {
    const edit: EditConfigDef = { editable: true, scope: 'create' };
    expect(isCellEditable(edit)).toBe(false);
    expect(isCreateField(edit)).toBe(true);
  });

  it('hält „nur beim Ändern" aus dem Anlege-Formular heraus', () => {
    const edit: EditConfigDef = { editable: true, scope: 'update' };
    expect(isCellEditable(edit)).toBe(true);
    expect(isCreateField(edit)).toBe(false);
  });

  it('hält „nie – beim Anlegen vorbelegen“ aus Zelle und Formular heraus (ADR 0258)', () => {
    const edit: EditConfigDef = { editable: true, scope: 'preset', defaultValue: 'x' };
    expect(isCellEditable(edit)).toBe(false);
    expect(isCreateField(edit)).toBe(false);
    expect(isPresetField(edit)).toBe(true);
    expect(isPresetField({ editable: false, scope: 'preset' })).toBe(false);
  });

  it('sagt zu einer nicht bearbeitbaren Spalte überall nein', () => {
    expect(isCellEditable({ editable: false, scope: 'create' })).toBe(false);
    expect(isCreateField({ editable: false, scope: 'create' })).toBe(false);
    expect(isCellEditable(undefined)).toBe(false);
    expect(isCreateField(undefined)).toBe(false);
  });
});

describe('initialCreateValues', () => {
  const upper = (tpl: string) => tpl.replace('${sys.TODAY}', '2026-08-17');

  it('belegt nur Anlege-Spalten mit einer Vorgabe vor — token-aufgelöst', () => {
    const values = initialCreateValues(
      [
        col('datum', { editable: true, defaultValue: '${sys.TODAY}' }),
        col('status', { editable: true, defaultValue: 'offen' }),
        col('nummer', { editable: true }),
      ],
      upper
    );
    expect(values).toEqual({ datum: '2026-08-17', status: 'offen' });
  });

  it('überspringt Spalten, die im Anlegen gar nicht vorkommen', () => {
    const values = initialCreateValues(
      [
        col('vermerk', { editable: true, scope: 'update', defaultValue: 'x' }),
        col('gesperrt', { defaultValue: 'y' }),
      ],
      upper
    );
    expect(values).toEqual({});
  });

  it('unterscheidet „keine Vorgabe" von „mit Leerstring belegt"', () => {
    // An empty string as a default would be an input — for a required field the difference
    // between “not yet filled in” and “filled in with ''”.
    const values = initialCreateValues([col('a', { editable: true, defaultValue: '' })], upper);
    expect(values).toEqual({});
    expect('a' in values).toBe(false);
  });
});

describe('validateEditValue an der Entwurfszeile', () => {
  it('meldet ein leeres Pflichtfeld — auch mit Vorgabe-Semantik', () => {
    expect(validateEditValue({ required: true }, '')).toBe('required');
    expect(validateEditValue({ required: true }, '  ')).toBe('required');
    expect(validateEditValue({ required: true }, 'x')).toBeNull();
  });

  it('lässt ein leeres Feld ohne Pflicht durch', () => {
    expect(validateEditValue({}, '')).toBeNull();
  });
});

describe('presetCreateValues (ADR 0258)', () => {
  const resolve = (tpl: string) => tpl.replace('${user.USERNAME}', 'anna');

  it('liefert nur stille Vorbelegungen — token-aufgelöst, leere fehlen', () => {
    const values = presetCreateValues(
      [
        col('erfasser', { editable: true, scope: 'preset', defaultValue: '${user.USERNAME}' }),
        col('leer', { editable: true, scope: 'preset' }),
        col('datum', { editable: true, defaultValue: '2026-01-01' }),
        col('alt', { editable: false, scope: 'preset', defaultValue: 'x' }),
      ],
      resolve
    );
    expect(values).toEqual({ erfasser: 'anna' });
  });
});
