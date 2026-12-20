import { describe, it, expect } from 'vitest';
import {
  aktuellerDatenLauf,
  laufSetzenSql,
  runInDatenLauf,
} from '../services/records/daten-lauf.js';
import {
  laufAenderungen,
  plane,
  wiederherstellenSql,
  type LaufEintrag,
} from '../services/records/lauf-ruecknahme.js';

/**
 * Rollback per AI run (ADR 0251, spike V5): the rules without a database. The interplay with the
 * trigger and a real table is tested by `lauf-ruecknahme-pg.test.ts` (only with `TEST_PG_URL`).
 */

const eintrag = (over: Partial<LaufEintrag> = {}): LaufEintrag => ({
  app_id: 1,
  collection: 'auftraege',
  record_key: 'A',
  erste_aktion: 'update',
  vorher: { kunde: 'Meier', status: 'A' },
  fremd: false,
  zurueck: false,
  ...over,
});

const SPALTEN = ['kunde', 'status', 'betrag'];

describe('plane — was mit einem Datensatz geschieht', () => {
  it('stellt den Stand vorher her', () => {
    expect(plane(eintrag(), SPALTEN).ergebnis).toBe('wiederherstellen');
  });

  it('löscht, was der Lauf angelegt hat', () => {
    expect(plane(eintrag({ erste_aktion: 'create', vorher: null }), SPALTEN).ergebnis).toBe(
      'loeschen'
    );
  });

  it('lässt die spätere Änderung eines anderen stehen — Konflikt vor allem anderen', () => {
    const p = plane(eintrag({ fremd: true, zurueck: true }), SPALTEN);
    expect(p.ergebnis).toBe('konflikt');
    expect(p.grund).toContain('jemand anderem');
  });

  it('erkennt eine schon erfolgte Rücknahme', () => {
    expect(plane(eintrag({ zurueck: true }), SPALTEN).ergebnis).toBe('bereits');
  });

  it('löscht nichts, dessen Stand vorher unbekannt ist', () => {
    // Without `vorher` (before) the spike would have deleted existing data instead of restoring it.
    expect(plane(eintrag({ vorher: null }), SPALTEN).ergebnis).toBe('unbekannt');
  });

  it('verliert keine Werte still, wenn eine Spalte inzwischen fehlt', () => {
    const p = plane(eintrag({ vorher: { kunde: 'x', alt_feld: 'y' } }), SPALTEN);
    expect(p.ergebnis).toBe('schema-geaendert');
    expect(p.grund).toContain('alt_feld');
  });

  it('meldet eine verschwundene Tabelle als Fehler', () => {
    expect(plane(eintrag(), null).ergebnis).toBe('fehler');
  });
});

describe('wiederherstellenSql', () => {
  it('schreibt alle Spalten aus dem Stand vorher — auch einen gelöschten Datensatz', () => {
    expect(wiederherstellenSql('"elektro"."auftraege"', ['kunde', 'status'])).toBe(
      'INSERT INTO "elektro"."auftraege" (record_key, "kunde", "status") ' +
        'SELECT $1, x."kunde", x."status" FROM jsonb_populate_record(NULL::"elektro"."auftraege", $2::jsonb) x ' +
        'ON CONFLICT (record_key) DO UPDATE SET "kunde" = EXCLUDED."kunde", "status" = EXCLUDED."status"'
    );
  });
});

describe('Datenlauf — die Kennung für die Historie', () => {
  it('setzt die Kennung im Lauf und leert sie außerhalb ausdrücklich', () => {
    expect(laufSetzenSql()).toBe(
      "set_config('morfira.run', '', true) || set_config('morfira.workflow_run', '', true)"
    );
    runInDatenLauf(42, () => {
      expect(aktuellerDatenLauf()).toBe(42);
      expect(laufSetzenSql()).toBe(
        "set_config('morfira.run', '42', true) || set_config('morfira.workflow_run', '', true)"
      );
    });
    expect(aktuellerDatenLauf()).toBeUndefined();
  });

  it('reicht durch asynchrone Aufrufe hindurch', async () => {
    await runInDatenLauf(7, async () => {
      await new Promise((r) => setTimeout(r, 1));
      expect(aktuellerDatenLauf()).toBe(7);
    });
  });

  it('nimmt nur gültige Kennungen — sie steht inline im SQL', () => {
    for (const falsch of [null, undefined, 0, -1, 1.5, Number.NaN]) {
      runInDatenLauf(falsch as number, () => expect(aktuellerDatenLauf()).toBeUndefined());
    }
  });
});

describe('Datenbilanz eines Laufs (ADR 0252)', () => {
  const db = (rows: Array<{ collection: string; n: string }>) =>
    ({ query: async () => ({ rows }) }) as unknown as Parameters<typeof laufAenderungen>[1];

  it('zählt die berührten Datensätze je Tabelle', async () => {
    expect(
      await laufAenderungen(
        9,
        db([
          { collection: 'kunden', n: '1' },
          { collection: 'rechnungen', n: '3' },
        ])
      )
    ).toEqual({
      datensaetze: 4,
      tabellen: [
        { collection: 'kunden', datensaetze: 1 },
        { collection: 'rechnungen', datensaetze: 3 },
      ],
    });
  });

  it('ohne Änderung gibt es nichts zurückzunehmen — und keinen Knopf', async () => {
    expect(await laufAenderungen(9, db([]))).toBeNull();
  });
});
