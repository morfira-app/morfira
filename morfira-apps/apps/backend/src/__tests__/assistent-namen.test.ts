import { describe, it, expect, vi } from 'vitest';

/**
 * The names of the other accounts for the memory's content rule (ADR 0555; Core ADR-101).
 * Only what looks like a name is sent along — in the same form that Core accepts —,
 * nothing that is more likely a term, and never the names of the person themselves.
 */

let zeilen: Array<{ login: string; display_name: string | null }> = [];
let scheitert = false;
const queryMock = vi.fn(async (sql: unknown) => {
  if (scheitert) throw new Error('db weg');
  expect(String(sql)).toContain("kind IS DISTINCT FROM 'geraet'");
  return { rows: zeilen };
});
vi.mock('../db/pool.js', () => ({ pool: { query: queryMock, on: vi.fn() } }));

const { namenAus, namenAusAnmeldung, namenDerAnderen, NAMEN_HOECHSTENS } =
  await import('../services/assistent-namen.js');

describe('namenAus', () => {
  it('nimmt die Teile eines Anzeigenamens, die wie ein Name aussehen', () => {
    expect(namenAus('Tom Krause')).toEqual(['Tom', 'Krause']);
    expect(namenAus('Anne-Marie Schulze-Lüdenscheidt')).toEqual([
      'Anne-Marie',
      'Schulze-Lüdenscheidt',
    ]);
    expect(namenAus('Krause, Tom (Werkstatt)')).toEqual(['Krause', 'Tom']);
  });

  it('lässt Begriffe, Kürzel und Zahlen weg', () => {
    expect(namenAus('Admin')).toEqual([]);
    expect(namenAus('Lager Tablet 2')).toEqual([]);
    expect(namenAus('Meister Jörg')).toEqual(['Jörg']);
    expect(namenAus('Al Bo TK')).toEqual([]);
    expect(namenAus('tom krause')).toEqual([]);
    expect(namenAus(null)).toEqual([]);
  });
});

describe('namenAusAnmeldung', () => {
  it('macht aus den Teilen einer Anmeldung Namen', () => {
    expect(namenAusAnmeldung('t.mueller')).toEqual(['Mueller']);
    expect(namenAusAnmeldung('anna_berger')).toEqual(['Anna', 'Berger']);
    expect(namenAusAnmeldung('admin')).toEqual([]);
    expect(namenAusAnmeldung('kasse2@laden')).toEqual(['Laden']);
  });
});

describe('namenDerAnderen', () => {
  it('nennt die anderen, nicht die eigenen — auch nicht, wenn ein anderer genauso heißt', async () => {
    zeilen = [
      { login: 'anna', display_name: 'Anna Berger' },
      { login: 'tom', display_name: 'Tom Krause' },
      { login: 'anna.s', display_name: 'Anna Schmidt' },
    ];
    expect(await namenDerAnderen('ANNA')).toEqual(['Krause', 'Schmidt', 'Tom']);
  });

  it('ohne Datenbank geht der Lauf ohne Namen weiter', async () => {
    scheitert = true;
    expect(await namenDerAnderen('anna')).toEqual([]);
    scheitert = false;
  });

  it('höchstens so viele, wie der Core nimmt', async () => {
    const buchstabe = (i: number) => String.fromCharCode(97 + (i % 26));
    zeilen = Array.from({ length: 1500 }, (_, i) => ({
      login: `k${i}`,
      display_name: `Na${buchstabe(i)}${buchstabe(i / 26)}${buchstabe(i / 676)}`,
    }));
    expect((await namenDerAnderen('anna')).length).toBeLessThanOrEqual(NAMEN_HOECHSTENS);
  });
});
