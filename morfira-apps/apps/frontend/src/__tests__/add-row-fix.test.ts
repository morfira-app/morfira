// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { CollectionSchemaRef } from '@morfira/builder-shared';
import {
  applyAddRowFix,
  dataModelHref,
  type AddRowFixContext,
  type ColumnLike,
} from '../features/page-editor/table-config/add-row-fix.js';

/**
 * Guard for the ways out of a finding of the create check (ADR 0258).
 *
 * A button that promises to “fix” must not change more than necessary: “Beim Anlegen erfassen”
 * (capture on create) must not incidentally make a document number editable in the cell, and a newly created column
 * must come from the same derivation as “Spalten aus Tabelle lesen” (read columns from table) — otherwise
 * there would be a text field for a date.
 */

const schema: CollectionSchemaRef = {
  keyField: 'nummer',
  fields: [
    { name: 'nummer', label: 'Nr', required: true },
    { name: 'titel', label: 'Titel' },
  ],
};

const titel: ColumnLike = { field: 'titel', title: 'Titel', edit: { editable: true } };

const ctx = (columns: ColumnLike[], over: Partial<AddRowFixContext> = {}): AddRowFixContext => ({
  columns,
  schema,
  ...over,
});

const columnsOf = (effect: ReturnType<typeof applyAddRowFix>) => {
  if (effect.kind !== 'columns') throw new Error(`erwartet: columns, ist: ${effect.kind}`);
  return effect.columns;
};

describe('Beim Anlegen erfassen', () => {
  it('macht eine vorhandene Spalte nur für das Anlegen bearbeitbar — Pflicht wie im Modell', () => {
    const nummer: ColumnLike = { field: 'nummer', title: 'Nr', width: 80 };
    const effect = applyAddRowFix(
      { kind: 'captureOnCreate', field: 'nummer', label: 'Nr' },
      ctx([titel, nummer])
    );
    expect(columnsOf(effect)[1]).toEqual({
      field: 'nummer',
      title: 'Nr',
      width: 80,
      edit: { editable: true, scope: 'create', required: true },
    });
    expect(effect.kind === 'columns' && effect.focus).toEqual({
      field: 'nummer',
      target: 'column',
    });
  });

  it('lässt eine Spalte, die schon beim Ändern bearbeitbar war, beides', () => {
    const nummer: ColumnLike = { field: 'nummer', edit: { editable: true, scope: 'update' } };
    const effect = applyAddRowFix(
      { kind: 'captureOnCreate', field: 'nummer', label: 'Nr' },
      ctx([nummer])
    );
    expect(columnsOf(effect)[0]?.edit).toEqual({ editable: true, required: true });
  });

  it('macht aus einer stillen Vorbelegung eine Eingabe beim Anlegen und behält den Wert', () => {
    const nummer: ColumnLike = {
      field: 'nummer',
      edit: { editable: true, scope: 'preset', defaultValue: 'R-1' },
    };
    const effect = applyAddRowFix(
      { kind: 'captureOnCreate', field: 'nummer', label: 'Nr' },
      ctx([nummer])
    );
    expect(columnsOf(effect)[0]?.edit).toEqual({
      editable: true,
      scope: 'create',
      required: true,
      defaultValue: 'R-1',
    });
  });

  it('legt eine fehlende Spalte aus der Ableitung des Datenmodells an', () => {
    const derived: ColumnLike[] = [
      {
        field: 'datum',
        title: 'Datum',
        filter: { type: 'date' },
        edit: { editable: true, inputType: 'date' },
      },
    ];
    const effect = applyAddRowFix(
      { kind: 'captureOnCreate', field: 'datum', label: 'Datum' },
      ctx([titel], { derived, schema: { fields: [{ name: 'datum', required: true }] } })
    );
    expect(columnsOf(effect)[1]).toEqual({
      field: 'datum',
      title: 'Datum',
      filter: { type: 'date' },
      edit: { editable: true, inputType: 'date', scope: 'create', required: true },
    });
  });

  it('legt sie ohne Ableitung aus Feldname und Beschriftung an', () => {
    const effect = applyAddRowFix(
      { kind: 'captureOnCreate', field: 'nummer', label: 'Nr' },
      ctx([titel])
    );
    expect(columnsOf(effect)[1]).toEqual({
      field: 'nummer',
      title: 'Nr',
      edit: { editable: true, scope: 'create', required: true },
    });
  });
});

describe('Vorbelegung setzen', () => {
  it('legt eine fehlende Spalte ausgeblendet als stille Vorbelegung an und springt ins Feld', () => {
    const effect = applyAddRowFix(
      { kind: 'setPreset', field: 'datum', label: 'Datum' },
      ctx([titel])
    );
    expect(columnsOf(effect)[1]).toEqual({
      field: 'datum',
      title: 'Datum',
      visible: false,
      edit: { editable: true, scope: 'preset' },
    });
    expect(effect.kind === 'columns' && effect.focus).toEqual({
      field: 'datum',
      target: 'defaultValue',
    });
  });

  it('macht auch aus einer abgeleiteten Anlege-Spalte eine stille Vorbelegung', () => {
    const derived: ColumnLike[] = [{ field: 'datum', edit: { editable: true, scope: 'create' } }];
    const effect = applyAddRowFix(
      { kind: 'setPreset', field: 'datum', label: 'Datum' },
      ctx([titel], { derived })
    );
    expect(columnsOf(effect)[1]?.edit).toEqual({ editable: true, scope: 'preset' });
  });

  it('lässt eine vorhandene Anlege-Spalte, wie sie ist — die Vorbelegung steht dann im Feld', () => {
    const datum: ColumnLike = { field: 'datum', edit: { editable: true, scope: 'create' } };
    const effect = applyAddRowFix(
      { kind: 'setPreset', field: 'datum', label: 'Datum' },
      ctx([datum])
    );
    expect(columnsOf(effect)[0]).toEqual(datum);
  });

  it('macht eine nicht bearbeitbare Spalte zur stillen Vorbelegung und behält ihren Wert', () => {
    const datum: ColumnLike = {
      field: 'datum',
      edit: { editable: false, scope: 'create', defaultValue: '${sys.TODAY}' },
    };
    const effect = applyAddRowFix(
      { kind: 'setPreset', field: 'datum', label: 'Datum' },
      ctx([datum])
    );
    expect(columnsOf(effect)[0]?.edit).toEqual({
      editable: true,
      scope: 'preset',
      defaultValue: '${sys.TODAY}',
    });
  });
});

describe('Verweis: das Feld heißt anders als seine Spalte (ADR 0641)', () => {
  const mitKunde: CollectionSchemaRef = {
    fields: [
      { name: 'titel', label: 'Titel' },
      {
        name: 'kunde',
        label: 'Kunde',
        type: 'reference',
        required: true,
        reference: { collection: 'kunden', display: 'name' },
      },
      { name: 'datum', label: 'Datum', type: 'date', required: true },
    ],
  };
  const label: ColumnLike = { field: 'kunde_label', title: 'Kunde' };
  const erfasse = (columns: ColumnLike[], field = 'kunde') =>
    applyAddRowFix(
      { kind: 'captureOnCreate', field, label: 'Kunde' },
      ctx(columns, { schema: mitKunde })
    );

  it('erfasst ihn in der Spalte mit der Bezeichnung und springt dorthin', () => {
    const effect = erfasse([titel, label]);
    expect(columnsOf(effect)[1]).toEqual({
      ...label,
      edit: { editable: true, inputType: 'reference', scope: 'create', required: true },
    });
    expect(effect.kind === 'columns' && effect.focus?.field).toBe('kunde_label');
  });

  it('legt eine fehlende Spalte unter diesem Namen an — nicht unter dem des Feldes', () => {
    expect(columnsOf(erfasse([titel]))[1]).toMatchObject({
      field: 'kunde_label',
      edit: { inputType: 'reference' },
    });
  });

  it('nimmt eine Spalte, die ihn schon beim Ändern erfasst, statt eine zweite anzulegen', () => {
    const auswahl: ColumnLike = {
      field: 'kunde',
      edit: { editable: true, inputType: 'select', scope: 'update' },
    };
    const spalten = columnsOf(erfasse([label, auswahl]));
    expect(spalten).toHaveLength(2);
    expect(spalten[0]).toEqual(label);
    expect(spalten[1]?.edit).toEqual({ editable: true, inputType: 'select', required: true });
  });

  it('belegt über dieselbe Spalte still vor', () => {
    const effect = applyAddRowFix(
      { kind: 'setPreset', field: 'kunde', label: 'Kunde' },
      ctx([titel], { schema: mitKunde })
    );
    expect(columnsOf(effect)[1]).toEqual({
      field: 'kunde_label',
      title: 'Kunde',
      visible: false,
      edit: { editable: true, inputType: 'reference', scope: 'preset' },
    });
  });

  it('gibt auch einem Datum seine Eingabeart, wenn die Spalte keine hat', () => {
    expect(columnsOf(erfasse([{ field: 'datum' }], 'datum'))[0]?.edit).toMatchObject({
      inputType: 'date',
    });
  });
});

describe('Erfassungsweg', () => {
  it('blendet eine Spalte ein, ohne andere anzufassen', () => {
    const intern: ColumnLike = { field: 'intern', visible: false, edit: { editable: true } };
    const effect = applyAddRowFix(
      { kind: 'showColumn', field: 'intern', label: 'Intern' },
      ctx([titel, intern])
    );
    expect(columnsOf(effect)).toEqual([titel, { field: 'intern', edit: { editable: true } }]);
  });

  it('stellt auf Fenster um und nimmt die Position der Entwurfszeile weg', () => {
    expect(applyAddRowFix({ kind: 'useDialog' }, ctx([]))).toEqual({
      kind: 'addRow',
      patch: { mode: 'dialog' },
      remove: ['position'],
    });
  });

  it('nimmt die Standard-Aktion und entfernt eine eigene', () => {
    expect(applyAddRowFix({ kind: 'useBuiltinCreate' }, ctx([]))).toEqual({
      kind: 'addRow',
      patch: { builtin: 'record_create' },
      remove: ['actionId'],
    });
  });
});

describe('dataModelHref', () => {
  it('führt in den Arbeitsplatz „Datenbank“ mit Tabelle, Feld und Anlass', () => {
    expect(dataModelHref('buero', 'rechnungen', 'nummer', 'key')).toBe(
      '/buero/admin/data?tab=database&table=rechnungen&field=nummer&reason=key'
    );
  });

  it('kodiert Sonderzeichen', () => {
    expect(dataModelHref('a b', 't', 'feld&x', 'required')).toBe(
      '/a%20b/admin/data?tab=database&table=t&field=feld%26x&reason=required'
    );
  });

  it('bietet für Tabellen anderer Apps und ohne App keinen Link an', () => {
    expect(dataModelHref('buero', 'lager.artikel', 'nr', 'key')).toBeNull();
    expect(dataModelHref('', 'rechnungen', 'nr', 'key')).toBeNull();
  });
});
