// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  emptyDraft,
  newField,
  draftFromSchema,
  draftFromInference,
  draftToPayload,
  patchField,
  removeField,
  moveField,
  collectDraftProblems,
  detectRenames,
  isDraftDirty,
  feldBedeutung,
  applyBedeutungsVorschlag,
  entscheideVorschlag,
  nimmBelegteAn,
  offeneVorschlaege,
  ketteEinschalten,
  newRule,
  patchRule,
  regelTexte,
  schrittUmschalten,
  type SchemaDraft,
} from '../schema-draft.js';

function draft(overrides: Partial<SchemaDraft> = {}): SchemaDraft {
  return {
    collection: 'besucher',
    fields: [{ rowId: 'f1', name: 'name', type: 'text', origin: 'manual' }],
    keyField: '',
    loadedFrom: null,
    description: '',
    synonyms: [],
    uniqueGroups: [],
    lock: null,
    retentionYears: null,
    appendOnly: false,
    rules: [],
    transitions: {},
    groupRules: [],
    rowAccess: { ownRowId: null, roles: [] },
    ...overrides,
  };
}

describe('draftFromSchema', () => {
  it('markiert geladene Felder als bestehend und merkt sich die Herkunfts-Collection', () => {
    const result = draftFromSchema({
      collection: 'besucher',
      fields: [{ name: 'name', type: 'text', required: true }],
      keyField: 'name',
    });
    expect(result.fields[0]).toMatchObject({ name: 'name', origin: 'existing', required: true });
    expect(result.keyField).toBe('name');
    expect(result.loadedFrom).toBe('besucher');
  });

  it('gibt einer schemalosen Collection eine leere Startzeile', () => {
    const result = draftFromSchema({ collection: 'neu', fields: [] });
    expect(result.fields).toHaveLength(1);
    expect(result.fields[0]!.name).toBe('');
  });
});

describe('draftFromInference', () => {
  it('übernimmt die Felder als „abgeleitet" — die Fahne sagt, was noch niemand geprüft hat', () => {
    const result = draftFromInference('besucher', [
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'status', type: 'select', options: ['offen'] },
    ]);
    expect(result.fields.map((f) => f.origin)).toEqual(['inferred', 'inferred']);
    expect(result.fields[0]).toMatchObject({ name: 'name', label: 'Name', required: true });
    expect(result.fields[1]!.options).toEqual(['offen']);
  });

  it('setzt kein keyField — der Schlüssel bleibt eine menschliche Entscheidung', () => {
    const result = draftFromInference('c', [{ name: 'nummer', type: 'text' }]);
    expect(result.keyField).toBe('');
  });

  it('vergibt eigene Zeilen-Ids (Feldnamen taugen nicht als React-Key)', () => {
    const result = draftFromInference('c', [
      { name: 'a', type: 'text' },
      { name: 'a', type: 'text' },
    ]);
    expect(result.fields[0]!.rowId).not.toBe(result.fields[1]!.rowId);
  });
});

describe('draftToPayload: Auto-Wert (ADR 0259)', () => {
  it('nimmt den Auto-Wert mit — sonst nähme jedes Speichern ihn still wieder weg', () => {
    const auto = { kind: 'sequence' as const, format: 'R-{YYYY}-{0000}', reset: 'yearly' as const };
    const draft = draftFromSchema({
      collection: 'rechnungen',
      fields: [{ name: 'nummer', type: 'text', auto }],
    });
    expect(draftToPayload(draft).fields[0]).toEqual({ name: 'nummer', type: 'text', auto });
  });

  it('lässt ihn weg, wenn er ausgeschaltet wurde', () => {
    const draft = draftFromSchema({
      collection: 'rechnungen',
      fields: [{ name: 'nummer', type: 'number', auto: { kind: 'sequence' } }],
    });
    const aus = { ...draft, fields: draft.fields.map((f) => ({ ...f, auto: undefined })) };
    expect(draftToPayload(aus).fields[0]).toEqual({ name: 'nummer', type: 'number' });
  });
});

describe('draftToPayload', () => {
  it('wirft halbfertige Zeilen und leere Zusatzangaben weg', () => {
    const payload = draftToPayload(
      draft({
        fields: [
          { rowId: 'f1', name: '  titel  ', type: 'text', label: '  ', origin: 'manual' },
          { rowId: 'f2', name: '', type: 'number', origin: 'manual' },
        ],
      })
    );
    expect(payload.fields).toEqual([{ name: 'titel', type: 'text' }]);
  });

  it('behält required/unique/default/options', () => {
    const payload = draftToPayload(
      draft({
        fields: [
          {
            rowId: 'f1',
            name: 'status',
            type: 'select',
            required: true,
            unique: true,
            default: 'offen',
            options: ['offen', 'zu'],
            origin: 'manual',
          },
        ],
        keyField: 'status',
      })
    );
    expect(payload).toEqual({
      fields: [
        {
          name: 'status',
          type: 'select',
          required: true,
          unique: true,
          default: 'offen',
          options: ['offen', 'zu'],
        },
      ],
      keyField: 'status',
    });
  });

  it('lässt ein leeres keyField weg, statt es als leeren String zu senden', () => {
    expect(draftToPayload(draft({ keyField: '   ' }))).not.toHaveProperty('keyField');
  });
});

describe('Feld-Operationen', () => {
  it('macht ein geändertes Feld zu „von Hand" — geprüft ist geprüft', () => {
    const fields = [{ rowId: 'f1', name: 'a', type: 'text' as const, origin: 'inferred' as const }];
    expect(patchField(fields, 'f1', { name: 'b' })[0]).toMatchObject({
      name: 'b',
      origin: 'manual',
    });
  });

  it('lässt andere Zeilen unangetastet', () => {
    const fields = [
      { rowId: 'f1', name: 'a', type: 'text' as const, origin: 'inferred' as const },
      { rowId: 'f2', name: 'b', type: 'text' as const, origin: 'inferred' as const },
    ];
    expect(patchField(fields, 'f1', { name: 'x' })[1]).toEqual(fields[1]);
  });

  it('behält beim Löschen der letzten Zeile eine leere Startzeile', () => {
    const rest = removeField([{ rowId: 'f1', name: 'a', type: 'text', origin: 'manual' }], 'f1');
    expect(rest).toHaveLength(1);
    expect(rest[0]!.name).toBe('');
  });

  it('verschiebt eine Zeile und lässt die Ränder in Ruhe', () => {
    const fields = [newField(), newField(), newField()];
    const ids = fields.map((f) => f.rowId);
    expect(moveField(fields, ids[1]!, -1).map((f) => f.rowId)).toEqual([ids[1], ids[0], ids[2]]);
    expect(moveField(fields, ids[0]!, -1)).toBe(fields);
    expect(moveField(fields, ids[2]!, 1)).toBe(fields);
  });
});

describe('collectDraftProblems', () => {
  it('meldet einen Entwurf ohne Sammlungsnamen', () => {
    const problems = collectDraftProblems(draft({ collection: '' }));
    expect(problems.map((p) => p.id)).toContain('schema:no-collection');
  });

  it('meldet einen Entwurf ohne ein einziges benanntes Feld', () => {
    const problems = collectDraftProblems(draft({ fields: [newField()] }));
    expect(problems.map((p) => p.id)).toContain('schema:no-fields');
  });

  it('reicht die Befunde der geteilten Prüfung mit Sprungziel durch', () => {
    const problems = collectDraftProblems(
      draft({ fields: [{ rowId: 'f9', name: 'status', type: 'select', origin: 'manual' }] })
    );
    const issue = problems.find((p) => p.id.includes('select_without_options'));
    expect(issue).toMatchObject({ severity: 'error', targetId: 'f9' });
  });

  it('trägt einen unsauberen Feldnamen als Fehler — er wird ein Spaltenname (O4, ADR 0211)', () => {
    const problems = collectDraftProblems(
      draft({ fields: [{ rowId: 'f1', name: 'Kunden-Nr', type: 'text', origin: 'manual' }] })
    );
    const issue = problems.find((p) => p.id.includes('invalid_field_name'));
    expect(issue?.severity).toBe('error');
  });

  it('schweigt bei einem sauberen Entwurf', () => {
    expect(collectDraftProblems(draft())).toEqual([]);
  });
});

describe('detectRenames', () => {
  it('erkennt eine Umbenennung über die Zeilen-Identität', () => {
    const loaded = draftFromSchema({
      collection: 'c',
      fields: [
        { name: 'titel', type: 'text' },
        { name: 'betrag', type: 'number' },
      ],
    });
    const renamed = {
      ...loaded,
      fields: patchField(loaded.fields, loaded.fields[0]!.rowId, { name: 'bezeichnung' }),
    };

    expect(detectRenames(renamed, loaded)).toEqual([{ from: 'titel', to: 'bezeichnung' }]);
  });

  it('meldet nichts für ein neu hinzugefügtes Feld (keine Vorgeschichte)', () => {
    const loaded = draftFromSchema({ collection: 'c', fields: [{ name: 'titel', type: 'text' }] });
    const added = { ...loaded, fields: [...loaded.fields, newField()] };

    expect(detectRenames(added, loaded)).toEqual([]);
  });

  it('meldet nichts, solange nur der Typ geändert wurde', () => {
    const loaded = draftFromSchema({ collection: 'c', fields: [{ name: 'betrag', type: 'text' }] });
    const retyped = {
      ...loaded,
      fields: patchField(loaded.fields, loaded.fields[0]!.rowId, { type: 'number' }),
    };

    expect(detectRenames(retyped, loaded)).toEqual([]);
  });

  it('meldet nichts bei einer Neuanlage — es gibt keinen Vorzustand', () => {
    expect(detectRenames(draft(), null)).toEqual([]);
  });

  it('ignoriert eine Zeile, deren Name geleert wurde (halbfertige Eingabe)', () => {
    const loaded = draftFromSchema({ collection: 'c', fields: [{ name: 'titel', type: 'text' }] });
    const cleared = {
      ...loaded,
      fields: patchField(loaded.fields, loaded.fields[0]!.rowId, { name: '  ' }),
    };

    expect(detectRenames(cleared, loaded)).toEqual([]);
  });
});

describe('isDraftDirty', () => {
  it('ist bei einem leeren neuen Entwurf sauber', () => {
    expect(isDraftDirty(emptyDraft(), null)).toBe(false);
  });

  it('erkennt eine begonnene Neuanlage', () => {
    expect(isDraftDirty(draft(), null)).toBe(true);
  });

  it('vergleicht gegen den geladenen Stand, nicht gegen die Zeilen-Ids', () => {
    const loaded = draftFromSchema({ collection: 'c', fields: [{ name: 'a', type: 'text' }] });
    const same = draftFromSchema({ collection: 'c', fields: [{ name: 'a', type: 'text' }] });
    expect(isDraftDirty(same, loaded)).toBe(false);
    expect(
      isDraftDirty(
        { ...same, fields: patchField(same.fields, same.fields[0]!.rowId, { name: 'b' }) },
        loaded
      )
    ).toBe(true);
  });
});

/**
 * ADR 0245 — the meaning travels through the draft. Without the lines in `draftToPayload` every
 * save in the editor would silently take it away again (the same trap as with the index, ADR 0234).
 */
describe('Bedeutung im Entwurf', () => {
  it('gibt Feld- und Tabellen-Bedeutung in die Speicherform', () => {
    const d = draft({
      description: '  Rechnungen des Betriebs ',
      synonyms: ['Belege', ' ', 'Belege'],
      fields: [
        {
          rowId: 'f1',
          name: 'st',
          type: 'select',
          options: ['O', 'S'],
          origin: 'manual',
          description: 'Status der Rechnung',
          synonyms: ['Zustand', ''],
          valueMeanings: { O: 'offen', S: 'storniert', X: 'gibt es nicht mehr' },
          unit: '',
          sensitivity: 'confidential',
        },
      ],
    });
    expect(draftToPayload(d)).toEqual({
      description: 'Rechnungen des Betriebs',
      synonyms: ['Belege'],
      fields: [
        {
          name: 'st',
          type: 'select',
          options: ['O', 'S'],
          description: 'Status der Rechnung',
          synonyms: ['Zustand'],
          // A meaning for a value that no longer exists drops out.
          valueMeanings: { O: 'offen', S: 'storniert' },
          sensitivity: 'confidential',
        },
      ],
    });
  });

  it('lässt leere Angaben ganz weg', () => {
    expect(
      feldBedeutung({ name: 'x', type: 'text', description: '  ', valueMeanings: { A: ' ' } })
    ).toEqual({});
  });

  it('übernimmt die Bedeutung beim Laden und meldet ihre Änderung als ungespeichert', () => {
    const geladen = draftFromSchema({
      collection: 'r',
      description: 'alt',
      fields: [{ name: 'a', type: 'text', description: 'A' }],
    });
    expect(geladen.description).toBe('alt');
    expect(geladen.fields[0]?.description).toBe('A');
    const geaendert = {
      ...geladen,
      fields: patchField(geladen.fields, geladen.fields[0]!.rowId, { description: 'B' }),
    };
    expect(isDraftDirty(geaendert, geladen)).toBe(true);
    expect(isDraftDirty({ ...geladen, description: 'neu' }, geladen)).toBe(true);
  });
});

describe('KI-Vorschlag im Entwurf (ADR 0246/0247)', () => {
  const d = draft({
    fields: [
      { rowId: 'f1', name: 'st', type: 'select', options: ['S', 'L'], origin: 'existing' },
      { rowId: 'f2', name: 'name', type: 'text', origin: 'existing', description: 'von Hand' },
      { rowId: 'f3', name: 'ort', type: 'text', origin: 'existing' },
    ],
  });
  const vorschlag = {
    table: { description: 'Rechnungen' },
    fields: {
      st: { valueMeanings: { S: 'storniert', L: 'Lieferung' } },
      name: { description: 'KI', sensitivity: 'personal' as const },
      ort: { description: 'Wohnort' },
    },
    belegt: { st: ['S'] },
  };

  it('füllt Beschreibungen direkt, Wertebedeutung und Vertraulichkeit nur als offenen Vorschlag', () => {
    const r = applyBedeutungsVorschlag(d, vorschlag);
    expect(r.felder).toBe(1);
    expect(r.offen).toBe(3);
    expect(r.draft.description).toBe('Rechnungen');
    expect(r.draft.fields[2]).toMatchObject({ origin: 'inferred', description: 'Wohnort' });
    // None of it is in the field — and none of it would be saved.
    expect(r.draft.fields[0]?.valueMeanings).toBeUndefined();
    expect(r.draft.fields[0]?.origin).toBe('existing');
    expect(r.draft.fields[1]).toMatchObject({ origin: 'existing', description: 'von Hand' });
    expect(r.draft.fields[1]?.sensitivity).toBeUndefined();
    expect(JSON.stringify(draftToPayload(r.draft))).not.toMatch(/storniert|personal|vorschlag/);
    expect(offeneVorschlaege(r.draft.fields)).toEqual({ offen: 3, belegt: 1 });
  });

  it('nimmt einzeln an oder verwirft, bis nichts mehr offen ist', () => {
    let fields = applyBedeutungsVorschlag(d, vorschlag).draft.fields;
    fields = entscheideVorschlag(fields, 'f1', { wert: 'L' }, false);
    fields = entscheideVorschlag(fields, 'f2', 'sensitivity', true);
    expect(fields[0]).toMatchObject({
      vorschlag: { valueMeanings: { S: { bedeutung: 'storniert', belegt: true } } },
    });
    expect(fields[0]?.valueMeanings).toBeUndefined();
    expect(fields[1]).toMatchObject({ sensitivity: 'personal', origin: 'manual' });
    expect(fields[1]?.vorschlag).toBeUndefined();

    fields = nimmBelegteAn(fields);
    expect(fields[0]).toMatchObject({ valueMeanings: { S: 'storniert' }, origin: 'manual' });
    expect(fields[0]?.vorschlag).toBeUndefined();
    expect(offeneVorschlaege(fields)).toEqual({ offen: 0, belegt: 0 });
  });

  it('ersetzt beim nächsten Vorschlag die alten offenen', () => {
    const erst = applyBedeutungsVorschlag(d, vorschlag).draft;
    const dann = applyBedeutungsVorschlag(erst, { table: {}, fields: {} });
    expect(offeneVorschlaege(dann.draft.fields).offen).toBe(0);
  });
});

describe('Regeln und Statusketten im Entwurf (ADR 0405/0406)', () => {
  const GESPEICHERT = {
    collection: 'messung',
    fields: [
      { name: 'temperatur', type: 'number' as const },
      { name: 'grenzwert', type: 'number' as const },
      { name: 'massnahme', type: 'text' as const },
      { name: 'status', type: 'select' as const, options: ['offen', 'geprueft', 'abgelegt'] },
    ],
    appendOnly: true,
    rules: [
      {
        name: 'massnahme_noetig',
        when: 'temperatur > grenzwert',
        check: 'NOT(ISBLANK(massnahme))',
        fields: ['massnahme'],
        message: 'Maßnahme fehlt.',
      },
    ],
    transitions: { status: { '': ['offen'], offen: ['geprueft'], geprueft: ['abgelegt'] } },
  };

  it('kommt unverändert wieder heraus, wie es gespeichert war', () => {
    const p = draftToPayload(draftFromSchema(GESPEICHERT));
    expect(p.appendOnly).toBe(true);
    expect(p.rules).toEqual(GESPEICHERT.rules);
    expect(p.transitions).toEqual(GESPEICHERT.transitions);
    const d = draftFromSchema(GESPEICHERT);
    expect(isDraftDirty(d, draftFromSchema(GESPEICHERT))).toBe(false);
  });

  it('Umbenennen zieht Formeln, Meldungsfeld und Kette mit', () => {
    const d = draftFromSchema(GESPEICHERT);
    const id = (n: string) => d.fields.find((f) => f.name === n)!.rowId;
    const um = {
      ...d,
      fields: d.fields.map((f) =>
        f.rowId === id('massnahme')
          ? { ...f, name: 'korrektur' }
          : f.rowId === id('status')
            ? { ...f, name: 'zustand' }
            : f
      ),
    };
    const p = draftToPayload(um);
    expect(p.rules?.[0]).toMatchObject({ check: 'NOT(ISBLANK(korrektur))', fields: ['korrektur'] });
    expect(Object.keys(p.transitions ?? {})).toEqual(['zustand']);
    // A half-typed name that briefly looks like another field destroys nothing: derived, not
    // rewritten.
    const kurz = {
      ...um,
      fields: um.fields.map((f) => (f.rowId === id('massnahme') ? { ...f, name: 'grenzwert' } : f)),
    };
    const zurueck = {
      ...kurz,
      fields: kurz.fields.map((f) =>
        f.rowId === id('massnahme') ? { ...f, name: 'massnahme' } : f
      ),
    };
    expect(regelTexte(zurueck.fields, zurueck.rules[0]!).check).toBe('NOT(ISBLANK(massnahme))');
  });

  it('wer nach dem Umbenennen tippt, schreibt mit den neuen Namen', () => {
    const d = draftFromSchema(GESPEICHERT);
    const fields = d.fields.map((f) => (f.name === 'massnahme' ? { ...f, name: 'korrektur' } : f));
    const rules = patchRule({ fields, rules: d.rules }, d.rules[0]!.rowId, {
      when: 'temperatur >= grenzwert',
    });
    expect(rules[0]).toMatchObject({
      when: 'temperatur >= grenzwert',
      check: 'NOT(ISBLANK(korrektur))',
    });
    expect(regelTexte(fields, rules[0]!).check).toBe('NOT(ISBLANK(korrektur))');
  });

  it('beanstandet Formeln schon beim Tippen — Feld, Typ, wahr/falsch', () => {
    const d = draftFromSchema(GESPEICHERT);
    const mit = (check: string) =>
      collectDraftProblems({
        ...d,
        rules: [{ ...d.rules[0]!, when: '', check }],
      })
        .filter((p) => p.targetId === `rule:${d.rules[0]!.rowId}`)
        .map((p) => [p.messageKey, p.messageParams?.['field']]);
    expect(mit('NOT(ISBLANK(gibtsnicht))')).toEqual([
      ['schemaEditor.ruleFormula_unbekanntes_feld', 'gibtsnicht'],
    ]);
    expect(mit('massnahme > 3')).toEqual([['schemaEditor.ruleFormula_typ', '']]);
    expect(mit('temperatur + 1')).toEqual([['schemaEditor.ruleFormula_kein_wahrheitswert', '']]);
    expect(mit('temperatur <= grenzwert')).toEqual([]);
  });

  it('eine frisch angelegte, leere Regel reist nicht mit; eine halbe wird beanstandet', () => {
    const d = draftFromSchema(GESPEICHERT);
    const neu = newRule(d);
    expect(neu.name).toBe('regel_2');
    expect(draftToPayload({ ...d, rules: [...d.rules, neu] }).rules).toHaveLength(1);
    const halb = { ...neu, check: 'temperatur < 10' };
    expect(collectDraftProblems({ ...d, rules: [halb] }).map((p) => p.messageKey)).toEqual([
      'schemaEditor.ruleProblemMessage',
    ]);
  });

  it('bei einer bestehenden Tabelle geht auch das Leere mit — sonst bliebe die letzte Regel', () => {
    const d = draftFromSchema(GESPEICHERT);
    const p = draftToPayload({ ...d, rules: [], transitions: {}, appendOnly: false });
    expect(p).toMatchObject({ rules: [], transitions: {}, appendOnly: false });
    // A new table stays terse.
    expect(draftToPayload(draft())).not.toHaveProperty('rules');
  });

  it('Kette: gerade vorbelegt, Schritte umschaltbar, fremde Werte fallen heraus', () => {
    const d = draftFromSchema({ ...GESPEICHERT, transitions: {} });
    const status = d.fields.find((f) => f.name === 'status')!;
    let t = ketteEinschalten(d.transitions, status);
    expect(t[status.rowId]).toEqual({ '': ['offen'], offen: ['geprueft'], geprueft: ['abgelegt'] });
    t = schrittUmschalten(t, status.rowId, 'offen', 'abgelegt');
    t = schrittUmschalten(t, status.rowId, '', 'offen');
    const ohneGeprueft = d.fields.map((f) =>
      f.rowId === status.rowId ? { ...f, options: ['offen', 'abgelegt'] } : f
    );
    expect(draftToPayload({ ...d, fields: ohneGeprueft, transitions: t }).transitions).toEqual({
      status: { offen: ['abgelegt'] },
    });
  });
});
