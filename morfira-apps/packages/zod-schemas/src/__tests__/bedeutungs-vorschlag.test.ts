import { describe, it, expect } from 'vitest';
import { belegteWerte, mergeBedeutungsVorschlag, readBedeutungsVorschlag } from '../bedeutung.js';

/**
 * ADR 0246 — an AI suggestion fills only what is empty. This rule is the promise to the human who has
 * already maintained something: no click on "Bedeutung vorschlagen" (suggest meaning) overwrites their work.
 */
describe('readBedeutungsVorschlag liest nachsichtig', () => {
  it('nimmt, was passt, und lässt den Rest fallen', () => {
    const v = readBedeutungsVorschlag({
      table: { description: 'Aufträge', synonyms: 'kein Array' },
      fields: {
        status: { valueMeanings: { X: 'storniert' }, unit: 'x'.repeat(80), farbe: 'rot' },
        leer: {},
        kaputt: 'nein',
      },
    });
    expect(v).toEqual({
      table: { description: 'Aufträge' },
      fields: { status: { valueMeanings: { X: 'storniert' } } },
    });
  });

  it('übersteht Unrat', () => {
    expect(readBedeutungsVorschlag(null)).toEqual({ table: {}, fields: {} });
    expect(readBedeutungsVorschlag('text')).toEqual({ table: {}, fields: {} });
  });
});

describe('mergeBedeutungsVorschlag füllt nur Leeres', () => {
  const schema = {
    description: 'von Hand',
    fields: [
      {
        name: 'status',
        type: 'select' as const,
        options: ['A', 'X'],
        valueMeanings: { A: 'Angebot (von Hand)' },
      },
      { name: 'betrag', type: 'number' as const },
    ],
  };

  it('überschreibt keine Angabe eines Menschen und meldet, was neu ist', () => {
    const r = mergeBedeutungsVorschlag(schema, {
      table: { description: 'KI', synonyms: ['Einsätze'] },
      fields: {
        status: { valueMeanings: { A: 'Angebot (KI)', X: 'storniert', Q: 'erfunden' } },
        betrag: { unit: 'EUR netto', description: 'Nettobetrag' },
        gibtsnicht: { description: 'x' },
      },
    });
    expect(r.schema.description).toBe('von Hand');
    expect(r.schema.synonyms).toEqual(['Einsätze']);
    expect(r.schema.fields[1]).toMatchObject({ unit: 'EUR netto', description: 'Nettobetrag' });
    expect(r.felder).toEqual(['betrag']);
    expect(r.tabelle).toBe(true);
    expect(r.schema.fields).toHaveLength(2);
  });

  it('meldet nichts, wenn nichts Leeres gefüllt wurde', () => {
    const r = mergeBedeutungsVorschlag(schema, {
      table: { description: 'KI' },
      fields: { status: { valueMeanings: { A: 'anders' } } },
    });
    expect(r.felder).toEqual([]);
    expect(r.tabelle).toBe(false);
    expect(r.offen).toEqual({});
  });
});

/**
 * ADR 0247 — spike V2: unchecked adopted value meanings were invented by the standard model
 * (`L = Lieferung`), and the assistant confidently calculated wrongly with them. Value meaning and
 * confidentiality therefore apply only once a human confirms them individually.
 */
describe('mergeBedeutungsVorschlag übernimmt Wertebedeutung und Vertraulichkeit nie', () => {
  const schema = {
    fields: [
      {
        name: 'status',
        type: 'select' as const,
        options: ['A', 'L', 'X', 'Neubau'],
        valueMeanings: { A: 'Angebot (von Hand)' },
      },
      { name: 'name', type: 'text' as const },
      { name: 'geheim', type: 'text' as const, sensitivity: 'confidential' as const },
    ],
  };

  it('legt sie als offen ab — mit Beleg, ohne erfundene Werte und Wiederholungen', () => {
    const r = mergeBedeutungsVorschlag(schema, {
      table: {},
      fields: {
        status: {
          valueMeanings: {
            A: 'Aktiv',
            L: 'Lieferung',
            X: 'storniert',
            Q: 'erfunden',
            Neubau: 'Neubau',
          },
        },
        name: { sensitivity: 'personal' },
        geheim: { sensitivity: 'personal' },
      },
      belegt: { status: ['X'] },
    });
    expect(r.schema.fields).toEqual(schema.fields);
    expect(r.felder).toEqual([]);
    expect(r.offen).toEqual({
      status: {
        valueMeanings: {
          L: { bedeutung: 'Lieferung', belegt: false },
          X: { bedeutung: 'storniert', belegt: true },
        },
      },
      name: { sensitivity: 'personal' },
    });
  });
});

describe('belegteWerte — belegt heißt: Wert und Bedeutung in derselben Zeile zum Feld', () => {
  const app = [
    'Kundentyp (kunden.typ): P = Privatkunde, G = Gewerbekunde, O = öffentlicher Auftraggeber.',
    'Rechnungsstatus (rechnungen.st): O = offen, B = bezahlt, M = gemahnt, S = storniert.',
    'Offene Posten = Summe der Bruttobeträge aller Rechnungen mit Status O oder M.',
  ].join('\n');

  it('erkennt Kürzel, die die App-Beschreibung für genau dieses Feld erklärt', () => {
    expect(
      belegteWerte(
        { name: 'st' },
        { O: 'offen', S: 'storniert', M: 'gemahnt', B: 'Buchung' },
        { collection: 'rechnungen', appDescription: app }
      )
    ).toEqual(['O', 'S', 'M']);
    expect(
      belegteWerte(
        { name: 'typ' },
        { O: 'Öffentlicher Auftraggeber' },
        { collection: 'kunden', appDescription: app }
      )
    ).toEqual(['O']);
  });

  it('belegt nichts über eine Zeile, die ein anderes Feld meint', () => {
    // "Status O" is in the app description — but for rechnungen.st, not for auftraege.status.
    expect(
      belegteWerte(
        { name: 'status' },
        { O: 'offen', L: 'Lieferung' },
        { collection: 'auftraege', appDescription: app }
      )
    ).toEqual([]);
  });

  it('nimmt Beschriftung, Feldbeschreibung und Tabellenbeschreibung mit Feldnamen', () => {
    expect(
      belegteWerte(
        { name: 'status', description: 'L = laufend, E = erledigt' },
        { L: 'laufend', E: 'Entwurf' },
        { collection: 'auftraege' }
      )
    ).toEqual(['L']);
    expect(
      belegteWerte(
        { name: 'status' },
        { X: 'storniert', A: 'Angebot' },
        {
          collection: 'auftraege',
          tableDescription: 'Ein Auftrag je Zeile.\nstatus: X = storniert\nA = Angebot',
        }
      )
    ).toEqual(['X']);
  });

  it('trifft Kürzel nur als eigenes Wort', () => {
    expect(
      belegteWerte({ name: 'f', label: 'Ort offen' }, { O: 'offen' }, { collection: 't' })
    ).toEqual([]);
  });
});
