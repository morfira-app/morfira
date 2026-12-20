// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ContextTree, ElementValue } from '@morfira/types';

import {
  datensatzAus,
  offenerDatensatz,
  registerDatensatzLeser,
} from '../offener-datensatz.js';

/**
 * The open record for the “Mein Assistent” (My assistant) bar (ADR 0557): only what is unambiguous.
 */

const tabelle = (zeilen: unknown[]): ElementValue => ({
  value: zeilen[0] ?? null,
  _type: 'table',
  selectedRows: zeilen,
});

const baum = (
  elements: Record<string, ElementValue>,
  params: Record<string, string> = {}
): Pick<ContextTree, 'page' | 'params'> =>
  ({ page: { elements }, params }) as unknown as Pick<ContextTree, 'page' | 'params'>;

const quellen = new Map([['liste', 'auftraege']]);

describe('Welcher Datensatz offen ist', () => {
  it('die eine ausgewählte Zeile einer Tabelle — mit der Tabelle, wenn sie Quelle des Elements ist', () => {
    expect(datensatzAus(baum({ liste: tabelle([{ record_key: 'A-17' }]) }), quellen)).toEqual({
      datensatz: 'A-17',
      tabelle: 'auftraege',
    });
    expect(datensatzAus(baum({ uebersicht: tabelle([{ record_key: 'A-17' }]) }), quellen)).toEqual(
      { datensatz: 'A-17' }
    );
  });

  it('keiner bei mehreren Zeilen, zwei Auswahlen oder einer Zeile ohne Schlüssel', () => {
    expect(
      datensatzAus(baum({ liste: tabelle([{ record_key: 'A-1' }, { record_key: 'A-2' }]) }), quellen)
    ).toBeNull();
    expect(
      datensatzAus(
        baum({
          liste: tabelle([{ record_key: 'A-1' }]),
          positionen: tabelle([{ record_key: 'P-3' }]),
        }),
        quellen
      )
    ).toBeNull();
    expect(datensatzAus(baum({ liste: tabelle([{ summe: 3 }]) }), quellen)).toBeNull();
    expect(datensatzAus(baum({ liste: tabelle([{ record_key: 'A\n1' }]) }), quellen)).toBeNull();
  });

  it('übergeht Elemente, die keine Auswahl sind, und nimmt sonst `record_key` der Adresse', () => {
    const daten: ElementValue = { value: { record_key: 'X-1' }, _type: 'data' };
    expect(datensatzAus(baum({ kpi: daten }), quellen)).toBeNull();
    expect(datensatzAus(baum({ kpi: daten }, { record_key: 'K-9' }), quellen)).toEqual({
      datensatz: 'K-9',
    });
    // An unambiguous selection takes precedence over the address.
    expect(
      datensatzAus(baum({ liste: tabelle([{ record_key: 'A-1' }]) }, { record_key: 'K-9' }), quellen)
    ).toMatchObject({ datensatz: 'A-1' });
  });

  it('gibt ihn nur für die Seite heraus, auf der der Leser angemeldet ist', () => {
    const ab = registerDatensatzLeser(() => ({ seite: 'auftraege', datensatz: 'A-1' }));
    try {
      expect(offenerDatensatz('auftraege')).toEqual({ seite: 'auftraege', datensatz: 'A-1' });
      expect(offenerDatensatz('kunden')).toBeNull();
      expect(offenerDatensatz(undefined)).toBeNull();
    } finally {
      ab();
    }
    expect(offenerDatensatz('auftraege')).toBeNull();
  });

  it('ein Leser, der scheitert, nimmt der Frage nichts', () => {
    const ab = registerDatensatzLeser(() => {
      throw new Error('kaputt');
    });
    try {
      expect(offenerDatensatz('auftraege')).toBeNull();
    } finally {
      ab();
    }
  });
});
