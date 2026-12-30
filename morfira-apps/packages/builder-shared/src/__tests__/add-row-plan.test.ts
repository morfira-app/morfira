import { describe, it, expect } from 'vitest';
import {
  addRowInputs,
  impliedAddRowValues,
  planAddRow,
  type AddRowMode,
  type CheckedColumn,
  type CollectionSchemaRef,
} from '../add-row-plan.js';
import { collectAddRowIssues } from '../add-row-check.js';

/**
 * What the create window asks for (ADR 0641). The cases are those of the example apps: a time sheet
 * whose window did not ask for the order, a list whose required customer stood in a read-only
 * column — every save ended in `required`, and no check said a word.
 */

const stundenzettel: CollectionSchemaRef = {
  fields: [
    { name: 'nummer', label: 'Nummer', type: 'text', auto: { kind: 'sequence' }, required: true },
    {
      name: 'auftrag',
      label: 'Auftrag',
      type: 'reference',
      required: true,
      reference: { collection: 'auftraege', display: 'nummer' },
    },
    { name: 'datum', label: 'Datum', type: 'date', required: true },
    { name: 'stunden', label: 'Stunden', type: 'number' },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      options: ['offen'],
      required: true,
      default: 'offen',
    },
  ],
};
/** As generated before ADR 0641: the relation shows its label and cannot be entered. */
const spalten: CheckedColumn[] = [
  { field: 'nummer', title: 'Nummer' },
  { field: 'auftrag_label', title: 'Auftrag' },
  { field: 'datum', title: 'Datum', edit: { editable: true, inputType: 'date', required: true } },
  { field: 'stunden', title: 'Stunden', edit: { editable: true, inputType: 'number' } },
];

const plan = (
  columns: readonly CheckedColumn[],
  mode: AddRowMode = 'dialog',
  over: Partial<Parameters<typeof planAddRow>[0]> = {}
) => planAddRow({ columns, mode, builtin: 'record_create', schema: stundenzettel, ...over });
const fragtNach = (columns: readonly CheckedColumn[], mode: AddRowMode = 'dialog') =>
  addRowInputs(columns, plan(columns, mode), stundenzettel).map((i) => i.field);

describe('das Fenster fragt nach jedem Pflichtfeld', () => {
  it('ergänzt den Pflichtverweis an der Stelle seiner Spalte', () => {
    expect(fragtNach(spalten)).toEqual(['auftrag', 'datum', 'stunden']);
    const [auftrag] = addRowInputs(spalten, plan(spalten), stundenzettel);
    expect(auftrag).toEqual({
      field: 'auftrag',
      title: 'Auftrag',
      edit: { editable: true, inputType: 'reference', required: true },
    });
  });

  it('hängt ein Pflichtfeld ohne Spalte hinten an', () => {
    expect(fragtNach([spalten[3]!])).toEqual(['stunden', 'auftrag', 'datum']);
  });

  it('fragt nicht nach dem, was das Modell selbst setzt', () => {
    // `nummer` is assigned by the database, `status` has a default.
    expect(fragtNach(spalten)).not.toContain('nummer');
    expect(fragtNach(spalten)).not.toContain('status');
  });

  it('lässt ein vollständiges Fenster genau, wie es ist', () => {
    const ganz: CheckedColumn[] = [
      { field: 'datum', edit: { editable: true, inputType: 'date' } },
      { field: 'auftrag_label', edit: { editable: true, inputType: 'reference' } },
    ];
    expect(plan(ganz).added).toEqual([]);
    expect(fragtNach(ganz)).toEqual(['datum', 'auftrag']);
  });

  it('markiert als Pflicht, was das Modell verlangt, auch wo die Spalte es nicht sagt', () => {
    const ohneAngabe: CheckedColumn[] = [
      { field: 'datum', edit: { editable: true, inputType: 'date' } },
      { field: 'stunden', edit: { editable: true, inputType: 'number' } },
      { field: 'status', edit: { editable: true, inputType: 'select' } },
    ];
    const pflicht = (p: ReturnType<typeof plan>) =>
      addRowInputs(ohneAngabe, p, stundenzettel)
        .filter((i) => i.edit.required)
        .map((i) => i.field);
    // `status` has a default: left empty, the model fills it.
    expect(pflicht(plan(ohneAngabe))).toEqual(['datum', 'auftrag']);
    // An own action decides itself what it needs.
    expect(
      pflicht(planAddRow({ columns: ohneAngabe, mode: 'dialog', schema: stundenzettel }))
    ).toEqual([]);
  });

  it('verlangt kein Häkchen: ein Ja/Nein-Feld ist nie leer', () => {
    const schema: CollectionSchemaRef = {
      fields: [{ name: 'dringend', type: 'boolean', required: true }],
    };
    const columns: CheckedColumn[] = [
      { field: 'dringend', edit: { editable: true, inputType: 'checkbox' } },
    ];
    const p = planAddRow({ columns, mode: 'dialog', builtin: 'record_create', schema });
    expect(addRowInputs(columns, p, schema)[0]!.edit.required).toBeUndefined();
  });

  it('fragt niemanden nach sich selbst: Die Person der Zeile trägt der Server ein (ADR 0627)', () => {
    const verweis: CheckedColumn = {
      field: 'auftrag_label',
      title: 'Auftrag',
      edit: { editable: true, inputType: 'reference' },
    };
    for (const rowAccess of [
      { see: { own: { field: 'auftrag' } } },
      { see: {}, change: { own: { field: 'auftrag' } } },
    ]) {
      const schema = { ...stundenzettel, rowAccess };
      const felder = (columns: CheckedColumn[], mode: AddRowMode) => {
        const p = plan(columns, mode, { schema });
        expect(p.mode).toBe(mode); // the draft row stays a row
        return addRowInputs(columns, p, schema);
      };
      expect(felder(spalten, 'dialog').map((i) => i.field)).toEqual(['datum', 'stunden']);
      felder(spalten, 'inline');
      // Whoever may write for others gets the column — without having to fill it in.
      expect(felder([verweis, ...spalten.slice(2)], 'dialog')[0]).toMatchObject({
        field: 'auftrag',
        edit: verweis.edit,
      });
      expect(
        collectAddRowIssues({
          columns: spalten,
          mode: 'dialog',
          builtin: 'record_create',
          collection: 'zeiten',
          schema,
        })
      ).toEqual([]);
    }
  });

  it('zählt eine stille Vorbelegung als erfasst, eine leere nicht', () => {
    const mit = (defaultValue?: string): CheckedColumn[] => [
      ...spalten,
      {
        field: 'auftrag',
        visible: false,
        edit: { editable: true, scope: 'preset', ...(defaultValue ? { defaultValue } : {}) },
      },
    ];
    expect(fragtNach(mit('${params.AUFTRAG}'))).toEqual(['datum', 'stunden']);
    expect(fragtNach(mit())).toEqual(['auftrag', 'datum', 'stunden']);
  });

  it('schreibt zwei Spalten desselben Feldes nur einmal', () => {
    const doppelt: CheckedColumn[] = [
      { field: 'auftrag', edit: { editable: true, inputType: 'select' } },
      { field: 'auftrag_label', edit: { editable: true, inputType: 'reference' } },
      spalten[2]!,
    ];
    expect(fragtNach(doppelt)).toEqual(['auftrag', 'datum']);
  });
});

describe('was unverändert bleibt', () => {
  it('ergänzt bei einer eigenen Aktion nichts — nur sie weiß, was sie braucht', () => {
    expect(plan(spalten, 'dialog', { builtin: undefined })).toMatchObject({
      completes: false,
      added: [],
    });
  });

  it('gibt einer Tabelle ohne Anlege-Spalte keine Felder — sie behält keinen Knopf', () => {
    const nurLesen = spalten.map(({ edit: _edit, ...c }) => c);
    expect(plan(nurLesen).completes).toBe(false);
    expect(addRowInputs(nurLesen, plan(nurLesen), stundenzettel)).toEqual([]);
  });

  it('fasst die Erfassung auf einer eigenen Seite nicht an', () => {
    expect(plan(spalten, 'page')).toEqual({
      mode: 'page',
      completes: false,
      added: [],
      outsideRow: [],
    });
  });
});

describe('Entwurfszeile', () => {
  it('öffnet das Fenster, wenn der Zeile die Zelle für ein Pflichtfeld fehlt', () => {
    const p = plan(spalten, 'inline');
    expect(p.mode).toBe('dialog');
    expect(p.outsideRow.map((f) => f.name)).toEqual(['auftrag']);
  });

  it('gilt auch für eine Spalte, die jemand ausgeblendet hat', () => {
    const versteckt: CheckedColumn[] = [
      { field: 'auftrag_label', edit: { editable: true, inputType: 'reference' } },
      { ...spalten[2]!, visible: false },
    ];
    const p = plan(versteckt, 'inline');
    expect(p.mode).toBe('dialog');
    // The window has the hidden column's field anyway — nothing has to be added.
    expect(p.added).toEqual([]);
    expect(p.outsideRow.map((f) => f.name)).toEqual(['datum']);
  });

  it('bleibt eine Zeile, sobald alle Pflichtfelder eine Zelle haben', () => {
    const ganz: CheckedColumn[] = [
      { field: 'auftrag_label', edit: { editable: true, inputType: 'reference' } },
      spalten[2]!,
    ];
    expect(plan(ganz, 'inline').mode).toBe('inline');
  });
});

describe('unberührtes Häkchen', () => {
  const schema: CollectionSchemaRef = {
    fields: [
      { name: 'bezahlt', type: 'boolean', required: true },
      { name: 'geliefert', type: 'boolean' },
      { name: 'aktiv', type: 'boolean', required: true, default: true },
    ],
  };
  const haken = (field: string): CheckedColumn => ({
    field,
    edit: { editable: true, inputType: 'checkbox' },
  });

  it('heißt bei einem Pflichtfeld „nein“ — sonst müsste man es setzen und wieder wegnehmen', () => {
    const columns = [haken('bezahlt'), haken('geliefert'), haken('aktiv')];
    const inputs = addRowInputs(columns, plan(columns, 'dialog', { schema }), schema);
    // An optional field may stay empty, and where the model has a default that one applies.
    expect(impliedAddRowValues(inputs, schema)).toEqual({ bezahlt: 'false' });
  });
});
