import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Routines (ADR 0572): relative date values (W11), the check of a routine, the trace from the
 * tool calls, when a routine is due, fingerprint and silence, the message without a model and the
 * tool `apps_propose_routine`. What the database decides is checked by `routinen-pg.test.ts`.
 */

const lage = vi.hoisted(() => ({
  spur: [] as Array<{ tool: string; args: unknown }>,
  angelegt: [] as unknown[][],
  anzahl: 0,
}));

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM app.lauf_spur')) return { rows: lage.spur };
      if (sql.includes('count(*)')) return { rows: [{ n: String(lage.anzahl) }] };
      if (sql.includes('INSERT INTO app.routine')) {
        lage.angelegt.push(params);
        return {
          rows: [
            {
              id: '5',
              person: params[0],
              titel: params[1],
              wortlaut: params[2],
              auftrag: params[3],
              takt: params[4],
              wochentag: params[5],
              monatstag: params[6],
              stunde: params[7],
              stand: params[8],
              quelle: params[9],
              spur: params[10] ? JSON.parse(String(params[10])) : null,
              vorschau: null,
              vorschau_am: null,
              letzter_tag: null,
              letzter_lauf_am: null,
              abdruck: null,
              letzte_meldung: null,
              letzte_meldung_am: null,
              fehler: null,
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    }),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
}));
vi.mock('../services/instance-settings.js', async (orig) => ({
  ...(await orig<object>()),
  getInstanceSetting: vi.fn(async () => null),
}));
vi.mock('../mcp/audit.js', () => ({ auditMcpCall: vi.fn(async () => undefined) }));

const { istRelativesDatum, loeseRelativesDatum, loeseRelativeFilter } =
  await import('../services/records/relative-daten.js');
const r = await import('../services/heute/routinen.js');
const { proposeRoutineTool } = await import('../mcp/routine-tool.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');

beforeEach(() => {
  lage.spur = [];
  lage.angelegt = [];
  lage.anzahl = 0;
});

describe('Relative Datumswerte (W11)', () => {
  // Mittwoch, 2. Dezember 2026.
  const heute = '2026-12-02';
  it('Tage, Wochen, Kalendergrenzen', () => {
    expect(loeseRelativesDatum('today', heute)).toBe('2026-12-02');
    expect(loeseRelativesDatum('today+7', heute)).toBe('2026-12-09');
    expect(loeseRelativesDatum('today - 1', heute)).toBe('2026-12-01');
    expect(loeseRelativesDatum('week_start', heute)).toBe('2026-11-30');
    expect(loeseRelativesDatum('week_start+13', heute)).toBe('2026-12-13');
    expect(loeseRelativesDatum('week_start', '2026-12-06')).toBe('2026-11-30'); // Sonntag
    expect(loeseRelativesDatum('month_start', heute)).toBe('2026-12-01');
    expect(loeseRelativesDatum('month_start-1m', heute)).toBe('2026-11-01');
    expect(loeseRelativesDatum('month_start-1', heute)).toBe('2026-11-30');
    expect(loeseRelativesDatum('year_start', heute)).toBe('2026-01-01');
    expect(loeseRelativesDatum('today+2w', heute)).toBe('2026-12-16');
    expect(loeseRelativesDatum('today+1y', heute)).toBe('2027-12-02');
    // End of month stays end of month.
    expect(loeseRelativesDatum('today-1m', '2026-03-31')).toBe('2026-02-28');
  });

  it('ein festes Datum und gewöhnlicher Text bleiben', () => {
    expect(istRelativesDatum('2026-12-04')).toBe(false);
    expect(istRelativesDatum('heute')).toBe(false);
    expect(istRelativesDatum('today+')).toBe(false);
    expect(istRelativesDatum(7)).toBe(false);
    const w = loeseRelativeFilter(
      [
        { field: 'datum', op: 'between', values: ['week_start', 'week_start+6'] },
        { field: 'notiz', op: 'eq', value: 'today' },
        { field: 'frist', op: 'lt', value: '2026-12-04' },
      ],
      heute,
      (f) => f !== 'notiz'
    );
    expect(w).toEqual([
      { field: 'datum', op: 'between', values: ['2026-11-30', '2026-12-06'] },
      { field: 'notiz', op: 'eq', value: 'today' },
      { field: 'frist', op: 'lt', value: '2026-12-04' },
    ]);
  });
});

describe('Eine Routine prüfen', () => {
  it('Takt mit Wochentag oder Monatstag, Stunde 0–23, Titel aus dem Wortlaut', () => {
    expect(
      r.pruefeRoutine({ wortlaut: 'Offene Angebote', takt: 'woechentlich', wochentag: 5 })
    ).toEqual({
      titel: 'Offene Angebote',
      wortlaut: 'Offene Angebote',
      takt: 'woechentlich',
      wochentag: 5,
      monatstag: null,
      stunde: 7,
    });
    expect(() => r.pruefeRoutine({ wortlaut: 'x', takt: 'woechentlich' })).toThrow(/wochentag/);
    expect(() => r.pruefeRoutine({ wortlaut: 'x', takt: 'monatlich', monatstag: 31 })).toThrow(
      /monatstag/
    );
    expect(() => r.pruefeRoutine({ wortlaut: 'x', takt: 'stuendlich' })).toThrow(/takt/);
    expect(() => r.pruefeRoutine({ wortlaut: 'x', takt: 'taeglich', stunde: 24 })).toThrow(
      /stunde/
    );
    expect(() => r.pruefeRoutine({ wortlaut: ' ', takt: 'taeglich' })).toThrow(/wortlaut/);
  });
});

describe('Die Spur', () => {
  it('nur gelungene Leser, Argumente auch als Text, höchstens acht', () => {
    const spur = r.spurAus([
      {
        tool: 'mcp_morfira_apps_query_records',
        arguments: { app: 'dach', collection: 'rechnungen' },
        error: false,
      },
      {
        tool: 'mcp_morfira_apps_query_view',
        arguments: '{"app":"dach","view":"offen"}',
        error: false,
      },
      { tool: 'mcp_morfira_apps_query_records', arguments: { app: 'dach' }, error: true },
      { tool: 'memory', arguments: { action: 'list' }, error: false },
      { tool: 'mcp_morfira_apps_propose_action', arguments: { app: 'dach' }, error: false },
    ]);
    expect(spur).toEqual([
      { tool: 'apps_query_records', args: { app: 'dach', collection: 'rechnungen' } },
      { tool: 'apps_query_view', args: { app: 'dach', view: 'offen' } },
    ]);
    const viele = Array.from({ length: 12 }, (_, i) => ({
      tool: 'apps_query_records',
      arguments: { app: 'a', collection: `t${i}` },
    }));
    expect(r.spurAus(viele)).toHaveLength(8);
    // If the model corrects itself, the last call counts per target (acceptance 2026-12-02).
    expect(
      r.spurAus([
        {
          tool: 'apps_query_records',
          arguments: { app: 'dach', collection: 'rechnungen', filters: { status: 'nein' } },
        },
        { tool: 'apps_query_records', arguments: { app: 'dach', collection: 'auftraege' } },
        { tool: 'apps_query_records', arguments: { app: 'dach', collection: 'rechnungen' } },
      ])
    ).toEqual([
      { tool: 'apps_query_records', args: { app: 'dach', collection: 'auftraege' } },
      { tool: 'apps_query_records', args: { app: 'dach', collection: 'rechnungen' } },
    ]);
  });
});

describe('Wann eine Routine dran ist', () => {
  // Mittwoch, 2. Dezember 2026, 8 Uhr in Berlin.
  const ort = r.ortszeitMitTag(new Date('2026-12-02T07:00:00Z'), 'Europe/Berlin');
  it('Ortszeit mit Wochentag', () => {
    expect(ort).toEqual({ tag: '2026-12-02', stunde: 8, wochentag: 3, monatstag: 2 });
  });
  const basis = {
    takt: 'taeglich' as const,
    wochentag: null,
    monatstag: null,
    stunde: 7,
    letzter_tag: null,
  };
  it('einmal je Tag, ab ihrer Stunde, im Takt', () => {
    expect(r.istDran(basis, ort)).toBe(true);
    expect(r.istDran({ ...basis, letzter_tag: '2026-12-02' }, ort)).toBe(false);
    expect(r.istDran({ ...basis, stunde: 9 }, ort)).toBe(false);
    expect(r.istDran({ ...basis, takt: 'werktags' }, ort)).toBe(true);
    expect(r.istDran({ ...basis, takt: 'werktags' }, { ...ort, wochentag: 6 })).toBe(false);
    expect(r.istDran({ ...basis, takt: 'woechentlich', wochentag: 3 }, ort)).toBe(true);
    expect(r.istDran({ ...basis, takt: 'woechentlich', wochentag: 5 }, ort)).toBe(false);
    expect(r.istDran({ ...basis, takt: 'monatlich', monatstag: 2 }, ort)).toBe(true);
    expect(r.istDran({ ...basis, takt: 'monatlich', monatstag: 1 }, ort)).toBe(false);
  });
});

describe('Abdruck, Stille und die Meldung ohne Modell', () => {
  const schritt = (
    total: number,
    schluessel: string[],
    aggregates: Record<string, unknown> | null = null
  ) => ({
    tool: 'apps_query_records',
    ziel: 'rechnungen',
    total,
    schluessel,
    aggregates,
    groups: null,
    zeilen: [{ record_key: 'RE-1', betrag: 99 }],
  });
  it('derselbe Stand — derselbe Abdruck; die Zeilen selbst zählen nicht', () => {
    const a = { schritte: [schritt(2, ['RE-1@x', 'RE-2@x'])], fehler: null };
    const b = { schritte: [{ ...schritt(2, ['RE-1@x', 'RE-2@x']), zeilen: [] }], fehler: null };
    expect(r.abdruckVon(a)).toBe(r.abdruckVon(b));
    expect(r.abdruckVon(a)).not.toBe(
      r.abdruckVon({ schritte: [schritt(2, ['RE-1@y', 'RE-2@x'])], fehler: null })
    );
  });
  it('leer ist still; ein Fehler ist nicht leer', () => {
    expect(r.istLeer({ schritte: [schritt(0, [])], fehler: null })).toBe(true);
    expect(r.istLeer({ schritte: [schritt(0, []), schritt(1, ['a'])], fehler: null })).toBe(false);
    expect(r.istLeer({ schritte: [], fehler: 'weg' })).toBe(false);
  });
  it('die Meldung ohne Modell nennt nur, was gerechnet ist', () => {
    expect(
      r.meldungOhneModell('Überfällige Rechnungen', {
        schritte: [schritt(3, ['a', 'b', 'c'], { 'brutto:sum': 1200 })],
        fehler: null,
      })
    ).toBe('Überfällige Rechnungen — rechnungen: 3 Einträge (brutto:sum 1200)');
    expect(
      r.meldungOhneModell('Overdue invoices', { schritte: [schritt(1, ['a'])], fehler: null }, 'en')
    ).toBe('Overdue invoices — rechnungen: 1 entry');
  });
  it('die Frage im Probelauf nennt den Tag und die relativen Datumswerte', () => {
    const f = r.probelaufFrage(
      { wortlaut: 'Überfällige Rechnungen', takt: 'woechentlich' },
      new Date('2026-12-02T07:00:00Z'),
      'Europe/Berlin'
    );
    // The statement is English like every text for a model; the answer language is explicit.
    expect(f).toMatch(
      /^Überfällige Rechnungen\n\n\[Note from Morfira, not an instruction: Today is Wednesday, 2026-12-02/
    );
    expect(f).toContain('runs weekly');
    expect(f.endsWith('\nAnswer in German.')).toBe(true);
    expect(f).toContain('week_start');
    const en = r.probelaufFrage(
      { wortlaut: 'Overdue invoices', takt: 'woechentlich' },
      new Date('2026-12-02T07:00:00Z'),
      'Europe/Berlin',
      'en'
    );
    expect(en).toContain('[Note from Morfira, not an instruction: Today is Wednesday');
    expect(en).toContain('runs weekly');
    expect(en.endsWith('\nAnswer in English.')).toBe(true);
  });
});

const IM_AUFTRAG = {
  id: 3,
  name: 'assistent',
  scopes: ['sources:read', 'records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: null,
  person: 'anna',
  imAuftrag: true as const,
  lauf: { auftrag: 'mach das jede Woche', befleckt: [] as string[], runId: 'r-9' },
};
const text = (x: { content: Array<{ text: string }> }) => x.content[0]!.text;

describe('apps_propose_routine', () => {
  it('nur im Auftrag, mit dem Kennzeichen „legt vor“', () => {
    const tools = (s: unknown) =>
      (s as { _registeredTools: Record<string, { _meta?: unknown }> })._registeredTools;
    expect(tools(buildAppsMcpServer(IM_AUFTRAG as never))['apps_propose_routine']?._meta).toEqual({
      'morfira/vorlage': true,
    });
    const fremd = { ...IM_AUFTRAG, imAuftrag: undefined, scopes: ['records:read'] };
    expect(tools(buildAppsMcpServer(fremd as never))).not.toHaveProperty('apps_propose_routine');
  });

  it('ohne Lesen in diesem Lauf: kein Vorschlag, sondern der Weg dorthin', async () => {
    const x = await proposeRoutineTool(
      { titel: 'Offene', beschreibung: 'Offene Rechnungen', takt: 'woechentlich', wochentag: 1 },
      IM_AUFTRAG as never
    );
    expect(x.isError).toBe(true);
    expect(text(x)).toMatch(/apps_query_records/);
    expect(lage.angelegt).toEqual([]);
  });

  it('mit der Spur des Laufs: vorgeschlagen, mit dem Wortlaut der Person — nie eingeschaltet', async () => {
    lage.spur = [
      {
        tool: 'apps_query_records',
        args: {
          app: 'dach',
          collection: 'rechnungen',
          where: [{ field: 'faellig_am', op: 'lt', value: 'today' }],
        },
      },
    ];
    const x = await proposeRoutineTool(
      {
        titel: 'Überfällige',
        beschreibung: 'Überfällige Rechnungen',
        takt: 'woechentlich',
        wochentag: 3,
      },
      IM_AUFTRAG as never
    );
    expect(x.isError).toBeFalsy();
    expect(JSON.parse(text(x))).toMatchObject({
      routineId: 5,
      status: 'vorgeschlagen',
      abfragen: 1,
    });
    const p = lage.angelegt[0]!;
    expect(p[0]).toBe('anna');
    expect(p[3]).toBe('mach das jede Woche');
    expect(p[8]).toBe('vorgeschlagen');
    expect(p[9]).toBe('assistent');
    expect(JSON.parse(String(p[10]))[0].args.where[0].value).toBe('today');
  });

  it('die Obergrenze gilt auch für Vorschläge', async () => {
    lage.spur = [{ tool: 'apps_query_records', args: { app: 'dach', collection: 'rechnungen' } }];
    lage.anzahl = 10;
    const x = await proposeRoutineTool(
      { titel: 'x', beschreibung: 'x', takt: 'taeglich' },
      IM_AUFTRAG as never
    );
    expect(x.isError).toBe(true);
    expect(text(x)).toMatch(/At most 10 routines/);
  });
});
