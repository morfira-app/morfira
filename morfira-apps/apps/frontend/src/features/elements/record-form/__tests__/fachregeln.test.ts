// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { CollectionRule } from '@morfira/zod-schemas';

import { erlaubteWerte, regelPflicht, regelVerstoesse, regelWerte } from '../fachregeln.js';

/**
 * Rules and status chains in the form (ADR 0405/0406): calculated ahead of time the way the database
 * holds them — violated only on an explicit FALSE, empty violates nothing.
 */

const FELDER = [
  { name: 'temperatur', type: 'number' },
  { name: 'grenzwert', type: 'number' },
  { name: 'massnahme', type: 'text' },
  { name: 'beginn', type: 'date' },
  { name: 'ende', type: 'date' },
];
const MASSNAHME: CollectionRule = {
  name: 'massnahme',
  when: 'temperatur > grenzwert',
  check: 'NICHT(ISTLEER(massnahme))',
  message: 'Über dem Grenzwert gehört eine Maßnahme dazu.',
};
const REIHENFOLGE: CollectionRule = {
  name: 'reihenfolge',
  check: 'ende >= beginn',
  message: 'Das Ende liegt vor dem Beginn.',
};

describe('regelWerte', () => {
  it('liest leer als leer und Zahlen als Zahl — auch mit Komma', () => {
    expect(regelWerte(FELDER, { temperatur: '7,5', massnahme: '', beginn: '2026-11-01' })).toEqual({
      temperatur: 7.5,
      grenzwert: null,
      massnahme: null,
      beginn: '2026-11-01',
      ende: null,
    });
  });
});

describe('regelPflicht', () => {
  it('macht ein Feld zur Pflicht, sobald die Bedingung zutrifft', () => {
    const w = (t: string) => regelWerte(FELDER, { temperatur: t, grenzwert: '7' });
    expect(regelPflicht([MASSNAHME], w('9'))).toEqual(new Set(['massnahme']));
    expect(regelPflicht([MASSNAHME], w('5'))).toEqual(new Set());
    // Unknown (empty) is not true — no asterisk as long as nothing has been measured.
    expect(regelPflicht([MASSNAHME], w(''))).toEqual(new Set());
  });

  it('nimmt nur die Pflicht-Form, keine anderen Prüfungen', () => {
    expect(regelPflicht([REIHENFOLGE], regelWerte(FELDER, {}))).toEqual(new Set());
  });
});

describe('regelVerstoesse', () => {
  it('meldet nur ausdrücklich FALSCH — ein leerer Vergleich verletzt nichts', () => {
    const regeln = [MASSNAHME, REIHENFOLGE];
    const v = (werte: Record<string, unknown>) =>
      regelVerstoesse(regeln, regelWerte(FELDER, werte)).map((r) => r.name);
    expect(v({ temperatur: '9', grenzwert: '7' })).toEqual(['massnahme']);
    expect(v({ temperatur: '9', grenzwert: '7', massnahme: 'umgelagert' })).toEqual([]);
    expect(v({ beginn: '2026-11-05', ende: '2026-11-01' })).toEqual(['reihenfolge']);
    expect(v({ beginn: '2026-11-05' })).toEqual([]);
  });
});

describe('erlaubteWerte', () => {
  const feld = { name: 'status', options: ['offen', 'bestellt', 'abgeholt', 'storniert'] };
  const kette = {
    status: { '': ['offen'], offen: ['bestellt', 'storniert'], bestellt: ['abgeholt'] },
  };

  it('bietet den bisherigen Wert und seine nächsten Schritte an', () => {
    expect(erlaubteWerte(feld, kette, 'offen')).toEqual(['offen', 'bestellt', 'storniert']);
    expect(erlaubteWerte(feld, kette, 'abgeholt')).toEqual(['abgeholt']);
  });

  it('beim Anlegen die Anfangswerte — ohne `""` alle', () => {
    expect(erlaubteWerte(feld, kette, undefined)).toEqual(['offen']);
    expect(erlaubteWerte(feld, { status: { offen: ['bestellt'] } }, '')).toEqual(feld.options);
  });

  it('ohne Kette alle Werte', () => {
    expect(erlaubteWerte(feld, undefined, 'offen')).toEqual(feld.options);
  });
});
