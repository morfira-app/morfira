import { describe, it, expect } from 'vitest';
import {
  formelAlsSql,
  formelFelder,
  formelPflichtFeld,
  formelUmbenennen,
  FormelSqlFehler,
  pruefeFormel,
  type FormelFeld,
  type SqlBausteine,
} from '../formel-sql.js';
import { rechneFormel } from '../formel.js';

/**
 * Type checking and translation of the formula language to SQL (ADR 0405). Whether browser and
 * database calculate the same is checked by the corpus against a real Postgres
 * (`formel-sql-korpus-pg.test.ts` in the backend); here are the rules of the check and the shape of
 * the SQL.
 */

const FELDER: FormelFeld[] = [
  { name: 'temperatur', typ: 'zahl' },
  { name: 'massnahme', typ: 'text' },
  { name: 'status', typ: 'text' },
  { name: 'stunden', typ: 'zahl' },
  { name: 'bezahlt', typ: 'wahrheit' },
  { name: 'beginn', typ: 'datum' },
  { name: 'ende', typ: 'datum' },
  { name: 'angerufen', typ: 'zeitpunkt' },
];

const B: SqlBausteine = {
  spalte: (n) => `"${n}"`,
  text: (v) => `'${v.replace(/'/g, "''")}'`,
};

describe('pruefeFormel', () => {
  it('nimmt eine bedingte Pflicht an und nennt die gelesenen Felder', () => {
    const r = pruefeFormel('WENN(temperatur > 7; NICHT(ISTLEER(massnahme)); WAHR)', FELDER);
    expect(r).toEqual({ ok: true, typ: 'wahrheit', felder: ['temperatur', 'massnahme'] });
  });

  it('meldet ein unbekanntes Feld mit Namen', () => {
    const r = pruefeFormel('temperatur > grenzwert', FELDER);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.befunde[0]).toMatchObject({ code: 'unbekanntes_feld', feld: 'grenzwert' });
  });

  it('meldet einen Schreibfehler mit Stelle', () => {
    const r = pruefeFormel('temperatur > (7', FELDER);
    expect(!r.ok && r.befunde[0]).toMatchObject({ code: 'syntax' });
  });

  it('lehnt Text gegen Zahl ab — der Browser würde umwandeln, die Datenbank nicht', () => {
    const r = pruefeFormel('massnahme > 7', FELDER);
    expect(!r.ok && r.befunde[0]?.code).toBe('typ');
  });

  // ADR 0411 (Physio demo PH6): “first treatment within 28 days” needed a helper field `frist_bis`.
  it('rechnet mit einem Datum in ganzen Tagen — Datum ± Zahl, Datum − Datum', () => {
    expect(pruefeFormel('ende <= beginn + 28', FELDER)).toMatchObject({
      ok: true,
      typ: 'wahrheit',
    });
    expect(pruefeFormel('beginn - 14', FELDER)).toMatchObject({ ok: true, typ: 'datum' });
    expect(pruefeFormel('14 + beginn', FELDER)).toMatchObject({ ok: true, typ: 'datum' });
    expect(pruefeFormel('ende - beginn', FELDER)).toMatchObject({ ok: true, typ: 'zahl' });
    expect(pruefeFormel('ende - beginn > 3', FELDER).ok).toBe(true);
  });

  it('lehnt ab, was keine Datumsrechnung ist — und sagt, was geht', () => {
    for (const f of [
      'beginn + ende',
      '14 - beginn',
      'beginn * 2',
      'angerufen + 1',
      '"2026-01-01" + 1',
    ]) {
      const r = pruefeFormel(f, FELDER);
      expect(r.ok, f).toBe(false);
    }
    const r = pruefeFormel('beginn + ende', FELDER);
    expect(!r.ok && r.befunde[0]?.meldung).toMatch(/date \+ days, date - days, date - date/);
  });

  it('erlaubt Datum gegen Datum und gegen „JJJJ-MM-TT“, nicht gegen beliebigen Text', () => {
    expect(pruefeFormel('ende >= beginn', FELDER).ok).toBe(true);
    expect(pruefeFormel('beginn >= "2026-01-01"', FELDER).ok).toBe(true);
    expect(pruefeFormel('beginn >= "Januar"', FELDER).ok).toBe(false);
  });

  it('lehnt Funktionen ab, die die Datenbank nicht gleich rechnet', () => {
    const r = pruefeFormel('MAX(temperatur; 3) > 2', FELDER);
    expect(!r.ok && r.befunde[0]).toMatchObject({ code: 'funktion', funktion: 'MAX' });
  });

  it('verlangt bei RUNDEN eine ausgeschriebene Stellenzahl', () => {
    expect(pruefeFormel('RUNDEN(stunden; 2) = stunden', FELDER).ok).toBe(true);
    expect(pruefeFormel('RUNDEN(stunden; stunden) = stunden', FELDER).ok).toBe(false);
  });

  it('meldet ein Feld, das eine Regel nicht lesen kann', () => {
    const m = new Map<string, 'zahl' | null>([
      ['tags', null],
      ['menge', 'zahl'],
    ]);
    const r = pruefeFormel('ISTLEER(tags)', m);
    expect(!r.ok && r.befunde[0]).toMatchObject({ code: 'feldtyp', feld: 'tags' });
  });
});

describe('formelAlsSql', () => {
  it('übersetzt eine bedingte Pflicht', () => {
    expect(
      formelAlsSql('WENN(temperatur > 7; NICHT(ISTLEER(massnahme)); WAHR)', FELDER, B, 'wahrheit')
    ).toBe(
      `(CASE WHEN ("temperatur" > 7::numeric) THEN (NOT (NULLIF("massnahme", '') IS NULL)) ELSE TRUE END)`
    );
  });

  it('vergleicht Text ohne Groß/klein in fester Reihenfolge', () => {
    expect(formelAlsSql('status = "Erledigt"', FELDER, B)).toBe(
      `(lower(NULLIF("status", '')) COLLATE "C" = lower('Erledigt') COLLATE "C")`
    );
  });

  it('teilt durch 0 zu leer und liest ein Datums-Literal als Datum', () => {
    expect(formelAlsSql('stunden / temperatur > 1', FELDER, B)).toBe(
      `(("stunden" / NULLIF("temperatur", 0)) > 1::numeric)`
    );
    expect(formelAlsSql('beginn >= "2026-01-01"', FELDER, B)).toBe(
      `("beginn" >= '2026-01-01'::date)`
    );
  });

  it('Datum ± ganze Tage und Datum − Datum als Tage (ADR 0411)', () => {
    expect(formelAlsSql('ende <= beginn + 28', FELDER, B, 'wahrheit')).toBe(
      `("ende" <= ("beginn" + trunc(28::numeric)::integer))`
    );
    expect(formelAlsSql('14 + beginn', FELDER, B)).toBe(`("beginn" + trunc(14::numeric)::integer)`);
    expect(formelAlsSql('ende - beginn', FELDER, B)).toBe(`(("ende" - "beginn")::numeric)`);
  });

  it('Viertelstunden: REST rechnet wie Excel', () => {
    expect(formelAlsSql('REST(stunden * 4; 1) = 0', FELDER, B)).toBe(
      `((("stunden" * 4::numeric) - 1::numeric * floor(("stunden" * 4::numeric) / NULLIF(1::numeric, 0))) = 0::numeric)`
    );
  });

  it('wirft mit Befunden, wenn die Prüfung etwas findet oder der Typ nicht passt', () => {
    expect(() => formelAlsSql('grenzwert > 1', FELDER, B)).toThrow(FormelSqlFehler);
    expect(() => formelAlsSql('temperatur + 1', FELDER, B, 'wahrheit')).toThrow(/must give/);
  });

  it('setzt Text nur über den Baustein ein', () => {
    const sql = formelAlsSql(`massnahme = "O'Brien"`, FELDER, B);
    expect(sql).toContain(`'O''Brien'`);
  });
});

describe('REST im Browser', () => {
  it('rechnet mit dem Vorzeichen des Teilers und lässt Teilen durch 0 leer', () => {
    expect(rechneFormel('REST(-1; 4)', {})).toEqual({ ok: true, wert: 3 });
    expect(rechneFormel('REST(5; 0)', {})).toEqual({ ok: true, wert: null });
    expect(rechneFormel('REST(x; 4)', { x: null })).toEqual({ ok: true, wert: null });
  });
});

describe('formelFelder und formelUmbenennen', () => {
  it('nennt die Felder einer Formel', () => {
    expect(formelFelder('ende >= beginn')).toEqual(['ende', 'beginn']);
    expect(formelFelder('(((')).toEqual([]);
  });

  it('benennt nur Felder um — nicht Teile anderer Namen', () => {
    expect(
      formelUmbenennen('WENN(menge > 0; NICHT(ISTLEER(mengeneinheit)); WAHR)', [
        { from: 'menge', to: 'anzahl' },
      ])
    ).toBe('WENN(anzahl > 0; NICHT(ISTLEER(mengeneinheit)); WAHR)');
  });

  it('lässt Sprache und Schreibweise des Admins stehen', () => {
    // Live finding 2026-11-06: renaming wrote `NICHT(ISTLEER(grund))` back as
    // `NOT(ISBLANK(begruendung))` — in the German tab the rule suddenly turned English.
    expect(formelUmbenennen('NICHT(ISTLEER(grund))', [{ from: 'grund', to: 'begruendung' }])).toBe(
      'NICHT(ISTLEER(begruendung))'
    );
    expect(formelUmbenennen('=ende>=beginn', [{ from: 'beginn', to: 'start' }])).toBe(
      '=ende>=start'
    );
    expect(formelUmbenennen('(a)  +  a', [{ from: 'a', to: 'xy' }])).toBe('(xy)  +  xy');
  });

  it('lässt Text, Funktionsnamen und WAHR/FALSCH stehen, auch wenn sie wie ein Feld heißen', () => {
    expect(
      formelUmbenennen('WENN(wahr; status = "status"; FALSCH)', [
        { from: 'status', to: 'zustand' },
        { from: 'wahr', to: 'x' },
        { from: 'WENN', to: 'y' },
      ])
    ).toBe('WENN(wahr; zustand = "status"; FALSCH)');
  });

  it('lässt eine Formel ohne betroffenes Feld und eine unlesbare Wort für Wort stehen', () => {
    const text = 'WENN(status = "erledigt"; NICHT(ISTLEER(ende)); WAHR)';
    expect(formelUmbenennen(text, [{ from: 'menge', to: 'anzahl' }])).toBe(text);
    expect(formelUmbenennen('menge > (', [{ from: 'menge', to: 'anzahl' }])).toBe('menge > (');
  });

  it('Umbenanntes rechnet wie das Original', () => {
    const werte = { a: 2, b: 3, c: 4 };
    for (const f of ['(a + b) * c - 2 ^ 3 ^ 2', '-(a - b) ^ 2', 'a - (b - c) / 2', 'a & "x""y"']) {
      const neu = formelUmbenennen(f, [{ from: 'a', to: 'z' }]);
      expect(rechneFormel(neu, { ...werte, z: 2 })).toEqual(rechneFormel(f, werte));
    }
  });
});

describe('formelPflichtFeld', () => {
  it('erkennt die Pflicht in jeder Schreibweise', () => {
    expect(formelPflichtFeld('NICHT(ISTLEER(massnahme))')).toBe('massnahme');
    expect(formelPflichtFeld('=not(isblank(massnahme))')).toBe('massnahme');
  });

  it('lässt alles andere aus', () => {
    expect(formelPflichtFeld('ISTLEER(massnahme)')).toBeNull();
    expect(formelPflichtFeld('NICHT(ISTLEER(a & b))')).toBeNull();
    expect(formelPflichtFeld('UND(NICHT(ISTLEER(a)); b > 1)')).toBeNull();
    expect(formelPflichtFeld('NICHT(')).toBeNull();
  });
});
