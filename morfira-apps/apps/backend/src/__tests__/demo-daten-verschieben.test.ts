import { describe, expect, it, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

/**
 * Shifting demo data to today (demo finding L12, ADR 0390) — the pure part: the number of days from
 * the request and the UPDATE statement per table. Whether the statement holds in Postgres is checked by
 * `demo-daten-verschieben-pg.test.ts`.
 */
const { verschiebeAnweisung, verschiebeTage } = await import('../services/records/demo-daten.js');
const { SYSTEM_PROMPT } = await import('../services/ai/system-prompt.js');
const { DATEN_TOOLS } = await import('../services/ai/tools-daten.js');
type Bestaetigungsanfrage = import('../services/ai/bestaetigung.js').Bestaetigungsanfrage;

const tabelle = (fields: Array<{ name: string; type: string }>, lock?: unknown) =>
  ({
    appId: 1,
    collection: 'chargen',
    dbSchema: 'laden',
    ident: '"laden"."chargen"',
    schema: { collection: 'chargen', fields, ...(lock ? { lock } : {}) },
  }) as never;

describe('verschiebeTage', () => {
  it('nimmt Tage oder rechnet vom Bautag bis heute', () => {
    expect(verschiebeTage({ days: -3 }, '2026-11-11')).toBe(-3);
    expect(verschiebeTage({ builtOn: '2026-11-04' }, '2026-11-11')).toBe(7);
    // Across the clock change (Oct 25): calendar days, not 24-hour blocks.
    expect(verschiebeTage({ builtOn: '2026-10-20' }, '2026-11-04')).toBe(15);
  });

  it('lehnt ab, was kein Auftrag ist', () => {
    expect(() => verschiebeTage({}, '2026-11-11')).toThrow(/exactly one/);
    expect(() => verschiebeTage({ days: 1, builtOn: '2026-11-01' }, '2026-11-11')).toThrow(
      /exactly one/
    );
    expect(() => verschiebeTage({ days: 1.5 }, '2026-11-11')).toThrow(/whole number/);
    expect(() => verschiebeTage({ days: 0 }, '2026-11-11')).toThrow(/0 days/);
    expect(() => verschiebeTage({ builtOn: '2026-11-11' }, '2026-11-11')).toThrow(/0 days/);
    expect(() => verschiebeTage({ builtOn: '4.11.2026' }, '2026-11-11')).toThrow(/YYYY-MM-DD/);
    expect(() => verschiebeTage({ days: 5000 }, '2026-11-11')).toThrow(/at most/);
  });
});

describe('verschiebeAnweisung', () => {
  it('schiebt date mit + Tage und datetime mit einem Intervall', () => {
    const a = verschiebeAnweisung(
      tabelle([
        { name: 'artikel', type: 'text' },
        { name: 'mhd', type: 'date' },
        { name: 'geliefert', type: 'datetime' },
      ]),
      7
    );
    expect(a?.sql).toBe(
      'UPDATE "laden"."chargen" SET "mhd" = "mhd" + $1::int, ' +
        '"geliefert" = "geliefert" + make_interval(days => $1::int)'
    );
    expect(a?.params).toEqual([7]);
  });

  it('lässt festgeschriebene Zeilen aus — Zeilen ohne Status zählen als offen', () => {
    const a = verschiebeAnweisung(
      tabelle([{ name: 'datum', type: 'date' }], { field: 'status', values: ['gestellt'] }),
      -2
    );
    expect(a?.sql).toContain(`WHERE ("status" IS NULL OR NOT ("status"::text = ANY($2::text[])))`);
    expect(a?.params).toEqual([-2, ['gestellt']]);
    // Row by row: the key comes after the parameters, the lock still applies.
    expect(a?.sqlZeile).toContain('WHERE record_key = $3 AND ("status" IS NULL');
  });

  it('zeilenweise beginnt es dort, wo das Ziel frei ist — vorwärts beim spätesten Datum', () => {
    const felder = [{ name: 'datum', type: 'date' }];
    expect(verschiebeAnweisung(tabelle(felder), 7)?.sqlSchluessel).toBe(
      'SELECT record_key FROM "laden"."chargen" ORDER BY "datum" DESC NULLS LAST'
    );
    expect(verschiebeAnweisung(tabelle(felder), -7)?.sqlSchluessel).toBe(
      'SELECT record_key FROM "laden"."chargen" ORDER BY "datum" ASC NULLS LAST'
    );
  });

  it('übergeht eine Tabelle ohne Datumsfeld', () => {
    expect(verschiebeAnweisung(tabelle([{ name: 'text', type: 'text' }]), 3)).toBeNull();
  });
});

describe('shift_demo_dates und die Auftragsgrenze', () => {
  it('verschiebt nur mit der Zustimmung des Menschen', async () => {
    const tool = DATEN_TOOLS.find((t) => t.definition.name === 'shift_demo_dates')!;
    const confirmations: Bestaetigungsanfrage[] = [];
    const { runInDatenLauf } = await import('../services/records/daten-lauf.js');
    const antwort = JSON.parse(
      await runInDatenLauf(5, () =>
        tool.handler({ appId: 1, days: 7 }, { appId: 1, username: 'admin', confirmations })
      )
    ) as { executed: boolean };
    expect(antwort.executed).toBe(false);
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]?.beschreibung).toContain('+7 Tage');
    expect(confirmations[0]?.wort).toBe('VERSCHIEBEN');
  });

  it('der Systemprompt verbietet Änderungen am Rand des Auftrags und erklärt `by`', () => {
    expect(SYSTEM_PROMPT).toContain('Change only what the request asks for');
    expect(SYSTEM_PROMPT).toContain('YOU (this run)');
  });
});
