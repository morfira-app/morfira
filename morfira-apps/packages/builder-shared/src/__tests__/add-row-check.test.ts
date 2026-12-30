import { describe, it, expect } from 'vitest';
import { collectAddRowIssues, type AddRowCheckInput } from '../add-row-check.js';
import type { CheckedColumn, CollectionSchemaRef } from '../add-row-plan.js';

/**
 * Guard for the create check.
 *
 * The occasion was a case that only showed up in the running page — and there as a rejected
 * save attempt with no hint of the cause: a table had exactly one editable column
 * (the title), while the data model listed the document number as a required and key field.
 * Every create ended server-side in `required`.
 *
 * The check has to hit the server's asymmetry (`validateAndCoerce`): on **create**
 * required fields are enforced and schema `default`s are set, on **update** only the
 * fields that were sent are checked. Whoever “simplifies” these tests loses exactly the warning
 * the function exists for.
 *
 * Since ADR 0641 the window of the standard action asks for the missing field itself — there the
 * finding is information (`requiredAdded`). The error stays where nobody completes anything: with an
 * own action. The cases below therefore run through an own action (`own`) unless they say otherwise.
 */

const base: AddRowCheckInput = {
  columns: [],
  mode: 'dialog',
  builtin: 'record_create',
  collection: 'rechnungen',
};

const check = (over: Partial<AddRowCheckInput>) => collectAddRowIssues({ ...base, ...over });
const codes = (over: Partial<AddRowCheckInput>) => check(over).map((i) => i.code);
/** The same table with an own action as the target — nobody completes its window. */
const own = { builtin: undefined, actionId: 7 };

const titel: CheckedColumn = { field: 'titel', title: 'Titel', edit: { editable: true } };
const nummer: CheckedColumn = { field: 'nummer', title: 'Nr' };

/** The model from the occasion: “Nr” is required **and** key, “titel” is free. */
const schema: CollectionSchemaRef = {
  keyField: 'nummer',
  fields: [
    { name: 'nummer', label: 'Nr', required: true },
    { name: 'titel', label: 'Titel' },
  ],
};

describe('der Anlass: Pflicht- und Schlüsselfeld nicht erfassbar', () => {
  it('meldet das nicht erfassbare Pflichtfeld als Fehler — mit seinem lesbaren Namen', () => {
    const issues = check({ ...own, columns: [titel, nummer], schema });
    const required = issues.find((i) => i.code === 'requiredMissing');
    expect(required?.level).toBe('error');
    expect(required?.fields).toEqual(['Nr']);
  });

  it('meldet den fehlenden Schlüssel nicht doppelt, wenn er schon als Pflichtfeld dran war', () => {
    // Two messages for one cause read like two problems — the builder would then look for two.
    expect(codes({ ...own, columns: [titel, nummer], schema })).toEqual(['requiredMissing']);
  });

  it('schweigt, sobald die Spalte zum Anlegen freigegeben ist', () => {
    const fixed = { ...nummer, edit: { editable: true } };
    expect(codes({ columns: [titel, fixed], schema })).toEqual([]);
  });

  it('lässt eine stille Vorbelegung als Erfassung gelten — ohne sichtbares Feld', () => {
    // `${sys.TODAY}` & co.: the field gets a value without anyone typing it (ADR 0258).
    const preset: CheckedColumn = {
      ...nummer,
      edit: { editable: true, scope: 'preset', defaultValue: '${sys.TODAY}' },
    };
    expect(codes({ columns: [titel, preset], schema })).toEqual([]);
  });

  it('zählt eine gemerkte Vorbelegung an einer nicht bearbeitbaren Spalte NICHT', () => {
    // The finding behind ADR 0258: the check was green, the runtime never sent the value along —
    // every create failed anyway on the required field.
    const remembered: CheckedColumn = { ...nummer, edit: { defaultValue: '${sys.TODAY}' } };
    const switchedOff: CheckedColumn = {
      ...nummer,
      edit: { editable: false, defaultValue: '${sys.TODAY}' },
    };
    expect(codes({ ...own, columns: [titel, remembered], schema })).toEqual(['requiredMissing']);
    expect(codes({ ...own, columns: [titel, switchedOff], schema })).toEqual(['requiredMissing']);
  });

  it('lässt einen Schema-Default gelten — den setzt der Server selbst', () => {
    const withDefault: CollectionSchemaRef = {
      ...schema,
      fields: [
        { name: 'nummer', label: 'Nr', required: true, default: 'AUTO' },
        { name: 'titel', label: 'Titel' },
      ],
    };
    // The warning about the key stays: the server fills it, but with the same value for everyone.
    expect(codes({ columns: [titel, nummer], schema: withDefault })).toEqual(['keyMissing']);
  });
});

describe('Schlüssel und Eindeutigkeit', () => {
  it('warnt beim nicht erfassten Schlüsselfeld, ohne das Anlegen zu verbieten', () => {
    const optionalKey: CollectionSchemaRef = {
      keyField: 'nummer',
      fields: [{ name: 'nummer', label: 'Nr' }],
    };
    const issues = check({ columns: [titel, nummer], schema: optionalKey });
    expect(issues).toMatchObject([{ level: 'warning', code: 'keyMissing', fields: ['Nr'] }]);
  });

  it('warnt beim nicht erfassten Eindeutigkeits-Feld', () => {
    const unique: CollectionSchemaRef = {
      fields: [{ name: 'ust_id', label: 'USt-IdNr.', unique: true }],
    };
    const issues = check({ columns: [titel], schema: unique });
    expect(issues).toMatchObject([
      { level: 'warning', code: 'uniqueMissing', fields: ['USt-IdNr.'] },
    ]);
  });

  it('meldet ein Feld, das Pflicht und eindeutig ist, nur einmal', () => {
    const both: CollectionSchemaRef = {
      fields: [{ name: 'ust_id', label: 'USt-IdNr.', unique: true, required: true }],
    };
    expect(codes({ ...own, columns: [titel], schema: both })).toEqual(['requiredMissing']);
  });
});

describe('Erreichbarkeit des Weges', () => {
  it('meldet ein fehlendes Schreib-Ziel', () => {
    expect(codes({ columns: [titel], builtin: undefined })).toContain('noTarget');
  });

  it('meldet eine Standard-Aktion ohne Tabelle des Datenmodells', () => {
    expect(codes({ columns: [titel], collection: '' })).toContain('builtinWithoutCollection');
  });

  it('meldet ein leeres Anlege-Formular', () => {
    expect(codes({ columns: [nummer] })).toContain('noFields');
  });

  it('prüft bei der Seiten-Erfassung nur die Adresse — die Seite schreibt selbst', () => {
    expect(codes({ mode: 'page', columns: [], builtin: undefined })).toEqual(['noUrl']);
    expect(codes({ mode: 'page', url: '/erfassen', columns: [], builtin: undefined })).toEqual([]);
  });
});

describe('Entwurfszeile', () => {
  it('warnt bei einem ausgeblendeten Anlege-Feld — dort gibt es keine Zelle dafür', () => {
    const hidden: CheckedColumn = {
      field: 'intern',
      title: 'Intern',
      visible: false,
      edit: { editable: true },
    };
    const issues = check({ mode: 'inline', columns: [titel, hidden] });
    expect(issues).toMatchObject([{ level: 'warning', code: 'hiddenInline', fields: ['Intern'] }]);
  });

  it('lässt dasselbe im Fenster durchgehen — dort ist die Spaltenliste nicht die Feldliste', () => {
    const hidden: CheckedColumn = { field: 'intern', visible: false, edit: { editable: true } };
    expect(codes({ mode: 'dialog', columns: [titel, hidden] })).toEqual([]);
  });
});

describe('ohne Datenmodell', () => {
  it('prüft nur den Weg, nicht die Vollständigkeit', () => {
    // The record store allows collections without a model; there nobody knows what complete means.
    expect(codes({ columns: [titel] })).toEqual([]);
  });
});

describe('Wege aus dem Befund (ADR 0258)', () => {
  const fixes = (over: Partial<AddRowCheckInput>, code: string) =>
    check(over).find((i) => i.code === code)?.fixes ?? [];

  it('bietet beim Pflicht-Schlüssel Erfassen und Datenmodell an — keine Vorbelegung', () => {
    // A fixed value in a key collides on the second entry; offering it would be a trap.
    expect(fixes({ ...own, columns: [titel, nummer], schema }, 'requiredMissing')).toEqual([
      { kind: 'captureOnCreate', field: 'nummer', label: 'Nr' },
      { kind: 'openDataModel', field: 'nummer', label: 'Nr', reason: 'key' },
    ]);
  });

  it('bietet bei einem gewöhnlichen Pflichtfeld zusätzlich die Vorbelegung an', () => {
    const plain: CollectionSchemaRef = {
      fields: [{ name: 'datum', label: 'Datum', required: true }],
    };
    expect(fixes({ ...own, columns: [titel], schema: plain }, 'requiredMissing')).toEqual([
      { kind: 'captureOnCreate', field: 'datum', label: 'Datum' },
      { kind: 'setPreset', field: 'datum', label: 'Datum' },
      { kind: 'openDataModel', field: 'datum', label: 'Datum', reason: 'required' },
    ]);
  });

  it('nennt die Wege je Feld, wenn mehrere Pflichtfelder fehlen', () => {
    const two: CollectionSchemaRef = {
      fields: [
        { name: 'a', required: true },
        { name: 'b', required: true },
      ],
    };
    const fields = fixes({ ...own, columns: [titel], schema: two }, 'requiredMissing').map((f) =>
      'field' in f ? f.field : '-'
    );
    expect(new Set(fields)).toEqual(new Set(['a', 'b']));
  });

  it('schlägt ohne Ziel die Standard-Aktion vor, wenn eine Tabelle da ist — sonst nichts', () => {
    expect(fixes({ columns: [titel], builtin: undefined }, 'noTarget')).toEqual([
      { kind: 'useBuiltinCreate' },
    ]);
    expect(fixes({ columns: [titel], builtin: undefined, collection: '' }, 'noTarget')).toEqual([]);
  });

  it('bietet in der Entwurfszeile Einblenden je Feld und den Wechsel ins Fenster an', () => {
    const hidden: CheckedColumn = { field: 'intern', visible: false, edit: { editable: true } };
    expect(fixes({ mode: 'inline', columns: [titel, hidden] }, 'hiddenInline')).toEqual([
      { kind: 'showColumn', field: 'intern', label: 'intern' },
      { kind: 'useDialog' },
    ]);
  });
});

describe('stille Vorbelegung (ADR 0258)', () => {
  it('warnt bei „vorbelegen“ ohne Wert — die Spalte setzt so nichts', () => {
    const leer: CheckedColumn = { field: 'erfasser', edit: { editable: true, scope: 'preset' } };
    expect(check({ columns: [titel, leer] })).toMatchObject([
      { level: 'warning', code: 'presetEmpty', fields: ['erfasser'] },
    ]);
  });

  it('meldet ein leeres Pflichtfeld nur einmal — als Pflichtangabe', () => {
    const leer: CheckedColumn = { ...nummer, edit: { editable: true, scope: 'preset' } };
    expect(codes({ ...own, columns: [titel, leer], schema })).toEqual(['requiredMissing']);
  });

  it('warnt bei fester Vorbelegung eines Schlüssels oder eindeutigen Feldes', () => {
    const fest: CheckedColumn = {
      ...nummer,
      edit: { editable: true, scope: 'preset', defaultValue: 'R-1' },
    };
    const issue = check({ columns: [titel, fest], schema }).find(
      (i) => i.code === 'presetConstant'
    );
    expect(issue?.fields).toEqual(['Nr']);
    expect(issue?.fixes).toContainEqual({
      kind: 'openDataModel',
      field: 'nummer',
      label: 'Nr',
      reason: 'constant',
    });
  });

  it('lässt eine Vorbelegung mit Token am eindeutigen Feld durchgehen', () => {
    // `${sys.NOW}` or similar is a different value on each create — whether it is unique, the check cannot know.
    const token: CheckedColumn = {
      ...nummer,
      edit: { editable: true, scope: 'preset', defaultValue: '${sys.NOW}' },
    };
    expect(codes({ columns: [titel, token], schema })).toEqual([]);
  });
});

describe('Auto-Wert im Datenmodell (ADR 0259)', () => {
  it('lässt ein automatisch vergebenes Pflicht- und Schlüsselfeld ohne Spalte gelten', () => {
    const auto: CollectionSchemaRef = {
      keyField: 'nummer',
      fields: [
        { name: 'nummer', label: 'Nr', required: true, auto: { kind: 'sequence' } },
        { name: 'titel', label: 'Titel' },
      ],
    };
    expect(codes({ columns: [titel, nummer], schema: auto })).toEqual([]);
  });

  it('lässt ein automatisch vergebenes eindeutiges Feld gelten', () => {
    const auto: CollectionSchemaRef = {
      fields: [{ name: 'belegnr', unique: true, auto: { kind: 'sequence' } }],
    };
    expect(codes({ columns: [titel], schema: auto })).toEqual([]);
  });
});

describe('das Fenster der Standard-Aktion ergänzt sich selbst (ADR 0641)', () => {
  const kunde = {
    name: 'kunde',
    label: 'Kunde',
    type: 'reference',
    required: true,
    reference: { collection: 'kunden', display: 'name' },
  };
  const mitKunde: CollectionSchemaRef = {
    fields: [{ name: 'titel', label: 'Titel', required: true }, kunde],
  };
  const pflichtTitel: CheckedColumn = { ...titel, edit: { editable: true, required: true } };

  it('meldet das fehlende Pflichtfeld als Auskunft, nicht als Fehler — mit denselben Wegen', () => {
    const issues = check({ columns: [titel, nummer], schema });
    expect(issues).toMatchObject([{ level: 'info', code: 'requiredAdded', fields: ['Nr'] }]);
    expect(issues[0]?.fixes?.map((f) => f.kind)).toEqual(['captureOnCreate', 'openDataModel']);
  });

  it('bleibt beim Fehler, solange gar keine Spalte zum Anlegen da ist — dann erscheint kein Knopf', () => {
    expect(codes({ columns: [nummer], schema })).toEqual(['noFields', 'requiredMissing']);
  });

  it('nennt eine Beziehung bei ihrer Spalte — auch wenn dort nur die Beschriftung steht', () => {
    const spalte: CheckedColumn = { field: 'kunde_label', title: 'Auftraggeber' };
    expect(check({ columns: [pflichtTitel, spalte], schema: mitKunde })).toMatchObject([
      { code: 'requiredAdded', fields: ['Auftraggeber'] },
    ]);
  });

  it('schweigt, wenn eine Verweis-Spalte die Beziehung erfasst', () => {
    const spalte: CheckedColumn = {
      field: 'kunde_label',
      edit: { editable: true, inputType: 'reference', required: true },
    };
    expect(codes({ columns: [pflichtTitel, spalte], schema: mitKunde })).toEqual([]);
  });

  it('sagt bei der Entwurfszeile, dass sich stattdessen das Fenster öffnet', () => {
    const issues = check({ mode: 'inline', columns: [pflichtTitel], schema: mitKunde });
    expect(issues).toMatchObject([{ level: 'info', code: 'inlineOpensWindow', fields: ['Kunde'] }]);
  });

  it('bietet bei einem ausgeblendeten Pflichtfeld das Einblenden an, nicht das Erfassen', () => {
    const versteckt: CheckedColumn = {
      field: 'kunde_label',
      title: 'Kunde',
      visible: false,
      edit: { editable: true, inputType: 'reference', required: true },
    };
    const issues = check({
      mode: 'inline',
      columns: [pflichtTitel, versteckt],
      schema: mitKunde,
    });
    expect(issues).toMatchObject([{ code: 'inlineOpensWindow', fields: ['Kunde'] }]);
    expect(issues[0]?.fixes).toEqual([
      { kind: 'showColumn', field: 'kunde_label', label: 'Kunde' },
      { kind: 'useDialog' },
    ]);
  });
});
