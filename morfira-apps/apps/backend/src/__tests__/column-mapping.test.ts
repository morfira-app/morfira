import { describe, it, expect } from 'vitest';
import type { RecordField } from '@morfira/zod-schemas';

import {
  applyColumnMapping,
  checkColumnMapping,
  normalizeColumnName,
  suggestColumnMapping,
} from '../services/records/column-mapping.js';

/**
 * The column mapping — the part that resolves a real failure.
 *
 * An Excel list with the header row `Nr,Titel,Kategorie` met a schema with `nr`, `titel`,
 * `kategorie`. Reading went flawlessly (838 rows); nothing was written, because every value sat under
 * an unknown key and the required field `nr` stayed empty. These cases are the reason
 * for every stage of the prefill.
 */

const FIELDS: RecordField[] = [
  { name: 'nr', type: 'number', label: 'Nr', required: true },
  { name: 'titel', type: 'text', label: 'Titel' },
  { name: 'sortierbezeichnung', type: 'text', label: 'Sortierbezeichnung' },
  { name: 'kategorie', type: 'select', label: 'Kategorie', options: ['Kinder'] },
];

describe('suggestColumnMapping', () => {
  it('trifft die Kopfzeile einer Excel-Liste über die Beschriftung (der echte Fall)', () => {
    const mapping = suggestColumnMapping(
      ['Nr', 'Titel', 'Sortierbezeichnung', 'Kategorie'],
      FIELDS
    );
    expect(mapping).toEqual({
      Nr: 'nr',
      Titel: 'titel',
      Sortierbezeichnung: 'sortierbezeichnung',
      Kategorie: 'kategorie',
    });
  });

  it('nimmt den exakten Feldnamen, wo es ihn gibt', () => {
    expect(suggestColumnMapping(['nr', 'titel'], FIELDS)).toEqual({ nr: 'nr', titel: 'titel' });
  });

  it('kommt mit Schreibweise, Leerzeichen, Bindestrichen und Umlauten zurecht', () => {
    const fields: RecordField[] = [{ name: 'kunden_nr', type: 'text', label: 'Kunden-Nr.' }];
    expect(suggestColumnMapping([' Kunden-Nr. '], fields)).toEqual({ ' Kunden-Nr. ': 'kunden_nr' });
    const umlaut: RecordField[] = [{ name: 'groesse', type: 'text' }];
    expect(suggestColumnMapping(['Größe'], umlaut)).toEqual({ Größe: 'groesse' });
  });

  it('vergibt jedes Ziel nur einmal — die zweite Spalte bleibt offen statt zu überschreiben', () => {
    const mapping = suggestColumnMapping(['Nr', 'nr'], FIELDS);
    expect(mapping['Nr']).toBe('nr');
    expect(mapping['nr']).toBe('');
  });

  it('lässt unbekannte Spalten leer, statt sie irgendwohin zu legen', () => {
    expect(suggestColumnMapping(['Bemerkung'], FIELDS)).toEqual({ Bemerkung: '' });
  });

  it('ohne Schema gibt es nichts zuzuordnen', () => {
    expect(suggestColumnMapping(['Nr'], [])).toEqual({ Nr: '' });
  });
});

describe('normalizeColumnName', () => {
  it('räumt Schreibweise, Trennzeichen und Umlaute aus', () => {
    expect(normalizeColumnName(' Kunden-Nr. ')).toBe('kunden_nr');
    expect(normalizeColumnName('Größe/Höhe')).toBe('groesse_hoehe');
    expect(normalizeColumnName('__x__')).toBe('x');
  });
});

describe('applyColumnMapping', () => {
  const records = [{ data: { Nr: '1', Titel: 'Ada', Bemerkung: 'egal' } }];

  it('schreibt die Werte unter die Feldnamen des Datenmodells', () => {
    const out = applyColumnMapping(records, { Nr: 'nr', Titel: 'titel', Bemerkung: '' });
    expect(out[0]!.data).toEqual({ nr: '1', titel: 'Ada' });
  });

  it('eine Spalte ohne Eintrag reist unverändert mit (der Store ist additiv)', () => {
    const out = applyColumnMapping(records, { Nr: 'nr' });
    expect(out[0]!.data).toEqual({ nr: '1', Titel: 'Ada', Bemerkung: 'egal' });
  });

  it('behält den Datensatz-Schlüssel', () => {
    const out = applyColumnMapping([{ recordKey: 'k1', data: { Nr: '1' } }], { Nr: 'nr' });
    expect(out[0]).toEqual({ recordKey: 'k1', data: { nr: '1' } });
  });

  it('ohne Zuordnung bleibt alles, wie es war', () => {
    expect(applyColumnMapping(records, {})).toBe(records);
  });
});

describe('checkColumnMapping', () => {
  it('nennt Pflichtfelder ohne Quelle — sonst scheitert JEDER Datensatz beim Schreiben', () => {
    const check = checkColumnMapping(['Titel'], { Titel: 'titel' }, FIELDS);
    expect(check.missingRequired).toEqual(['nr']);
  });

  it('nennt Spalten, die nicht importiert werden', () => {
    const check = checkColumnMapping(['Nr', 'Bemerkung'], { Nr: 'nr', Bemerkung: '' }, FIELDS);
    expect(check.unmapped).toEqual(['Bemerkung']);
  });

  it('ein Pflichtfeld mit Standardwert braucht keine Spalte', () => {
    const fields: RecordField[] = [
      { name: 'status', type: 'text', required: true, default: 'neu' },
    ];
    expect(checkColumnMapping([], {}, fields).missingRequired).toEqual([]);
  });

  it('vollständige Zuordnung: nichts zu beanstanden', () => {
    const check = checkColumnMapping(['Nr', 'Titel'], { Nr: 'nr', Titel: 'titel' }, FIELDS);
    expect(check).toEqual({ unmapped: [], missingRequired: [] });
  });
});
