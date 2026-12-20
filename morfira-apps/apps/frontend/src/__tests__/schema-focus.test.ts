// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { draftFromSchema } from '../features/admin/schema-editor/schema-draft.js';
import {
  applySchemaFocusStep,
  parseSchemaFocus,
  schemaFocusGuide,
  type SchemaFocus,
} from '../features/admin/schema-editor/schema-focus.js';

/**
 * Guard for the guidance in the data model editor (ADR 0258): Whoever comes from a finding of the
 * creation check gets the steps for **their** occasion — and none that leads them into the next trap
 * (a fixed default value on a key collides on the second entry).
 */

const draft = draftFromSchema({
  collection: 'rechnungen',
  keyField: 'nummer',
  fields: [
    { name: 'nummer', label: 'Nr', type: 'number', required: true },
    { name: 'datum', type: 'date', required: true },
    { name: 'status', type: 'select', options: ['offen'], required: true },
    { name: 'ust_id', type: 'text', unique: true },
  ],
});

const focus = (field: string, reason: SchemaFocus['reason']): SchemaFocus => ({ field, reason });

describe('parseSchemaFocus', () => {
  it('liest Feld und bekannten Anlass', () => {
    expect(parseSchemaFocus('nummer', 'key')).toEqual({ field: 'nummer', reason: 'key' });
  });

  it('öffnet bei Unbekanntem stumm keine Anleitung', () => {
    expect(parseSchemaFocus('nummer', 'loeschen')).toBeNull();
    expect(parseSchemaFocus('', 'key')).toBeNull();
    expect(parseSchemaFocus(undefined, 'key')).toBeNull();
    expect(parseSchemaFocus('nummer', 3)).toBeNull();
  });
});

describe('schemaFocusGuide', () => {
  it('bietet beim Pflichtfeld Standardwert, Pflicht aufheben und Erfassen an', () => {
    const guide = schemaFocusGuide(draft, focus('datum', 'required'));
    expect(guide.steps).toEqual(['setDefault', 'dropRequired', 'capture']);
    expect(guide.resolved).toBe(false);
  });

  it('bietet keinen Standardwert, wo der Editor keinen kennt (Auswahl)', () => {
    expect(schemaFocusGuide(draft, focus('status', 'required')).steps).toEqual([
      'dropRequired',
      'capture',
    ]);
  });

  it('bietet beim Schlüssel keinen Standardwert — zuerst den Auto-Wert, dann das Lösen der Zusagen', () => {
    expect(schemaFocusGuide(draft, focus('nummer', 'key')).steps).toEqual([
      'autoValue',
      'dropKey',
      'dropRequired',
      'capture',
    ]);
  });

  it('kennt die Eindeutigkeit und den festen Wert', () => {
    expect(schemaFocusGuide(draft, focus('ust_id', 'unique')).steps).toEqual([
      'autoValue',
      'dropUnique',
      'capture',
    ]);
    expect(schemaFocusGuide(draft, focus('nummer', 'constant')).steps).toEqual([
      'autoValue',
      'dropKey',
      'capture',
    ]);
  });

  it('meldet ein Feld, das es nicht gibt', () => {
    const guide = schemaFocusGuide(draft, focus('weg', 'required'));
    expect(guide.field).toBeNull();
    expect(guide.steps).toEqual([]);
  });

  it('gilt als gelöst, sobald der Entwurf den Anlass nicht mehr trägt', () => {
    const f = focus('datum', 'required');
    const ohnePflicht = applySchemaFocusStep(draft, f, 'dropRequired');
    expect(schemaFocusGuide(ohnePflicht, f).resolved).toBe(true);

    const mitStandard = {
      ...draft,
      fields: draft.fields.map((x) => (x.name === 'datum' ? { ...x, default: '2026-01-01' } : x)),
    };
    expect(schemaFocusGuide(mitStandard, f).resolved).toBe(true);
  });

  it('löst den Schlüssel erst, wenn auch die Pflicht weg ist', () => {
    const f = focus('nummer', 'key');
    const ohneSchluessel = applySchemaFocusStep(draft, f, 'dropKey');
    expect(ohneSchluessel.keyField).toBe('');
    expect(schemaFocusGuide(ohneSchluessel, f).resolved).toBe(false);
    const ganz = applySchemaFocusStep(ohneSchluessel, f, 'dropRequired');
    expect(schemaFocusGuide(ganz, f).resolved).toBe(true);
  });
});

describe('Auto-Wert als Weg (ADR 0259)', () => {
  it('löst Pflicht, Schlüssel und Eindeutigkeit — und wird danach nicht mehr angeboten', () => {
    for (const [feld, anlass] of [
      ['nummer', 'key'],
      ['nummer', 'required'],
      ['ust_id', 'unique'],
    ] as const) {
      const f = focus(feld, anlass);
      const auto = applySchemaFocusStep(draft, f, 'autoValue');
      const guide = schemaFocusGuide(auto, f);
      expect(guide.resolved).toBe(true);
      expect(guide.steps).not.toContain('autoValue');
    }
  });

  it('löst den festen Wert der Seite nicht allein — die Seite muss ihn lassen', () => {
    const f = focus('nummer', 'constant');
    expect(schemaFocusGuide(applySchemaFocusStep(draft, f, 'autoValue'), f).resolved).toBe(false);
  });

  it('nimmt einen Standardwert weg und bietet ihn neben dem Auto-Wert nicht an', () => {
    const mitStandard = {
      ...draft,
      fields: draft.fields.map((x) =>
        x.name === 'ust_id' ? { ...x, unique: false, required: true, default: 'x' } : x
      ),
    };
    const auto = applySchemaFocusStep(mitStandard, focus('ust_id', 'required'), 'autoValue');
    const ust = auto.fields.find((x) => x.name === 'ust_id');
    expect(ust?.auto).toEqual({ kind: 'sequence' });
    expect(ust?.default).toBeUndefined();
  });

  it('bietet ihn nicht für Datum, Auswahl oder Verweis an', () => {
    expect(schemaFocusGuide(draft, focus('datum', 'required')).steps).not.toContain('autoValue');
    expect(schemaFocusGuide(draft, focus('status', 'required')).steps).not.toContain('autoValue');
  });
});

describe('applySchemaFocusStep', () => {
  it('ändert nur das Feld des Anlasses und markiert es als geprüft', () => {
    const next = applySchemaFocusStep(draft, focus('ust_id', 'unique'), 'dropUnique');
    const ust = next.fields.find((f) => f.name === 'ust_id');
    expect(ust?.unique).toBe(false);
    expect(ust?.origin).toBe('manual');
    expect(next.fields.find((f) => f.name === 'nummer')).toEqual(
      draft.fields.find((f) => f.name === 'nummer')
    );
  });

  it('ändert bei Standardwert und Erfassen nichts — das sind Sprung und Hinweis', () => {
    expect(applySchemaFocusStep(draft, focus('datum', 'required'), 'setDefault')).toBe(draft);
    expect(applySchemaFocusStep(draft, focus('datum', 'required'), 'capture')).toBe(draft);
  });
});
