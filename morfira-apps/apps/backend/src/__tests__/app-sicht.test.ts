import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  queryReadOnly: vi.fn(),
}));

const { feldSicht, gekuerzt } = await import('../services/ai/app-sicht.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const werkzeug = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;
const ctx = { appId: 7, username: 'admin' };

/**
 * ADR 0244 — the baseline (ADR 0243) failed on meanings that were maintained and did not reach the
 * assistant. These tests pin down that they reach it now.
 */
describe('Die volle Feldsicht', () => {
  const felder = [
    { name: 'kd_nr', label: 'Kundennummer', type: 'text', required: true, unique: true },
    { name: 'typ', label: 'Kundentyp', type: 'select', options: ['P', 'G', 'O'] },
    {
      name: 'kd',
      label: 'Kunde',
      type: 'reference',
      reference: { collection: 'kunden', display: 'name', enforce: true },
    },
    { name: 'name', label: 'name', type: 'text' },
  ];

  it('behält Beschriftung, Auswahlwerte und Verweisziel — schemaFieldList warf sie weg', () => {
    expect(feldSicht(felder)).toEqual([
      { name: 'kd_nr', type: 'text', label: 'Kundennummer', required: true, unique: true },
      { name: 'typ', type: 'select', label: 'Kundentyp', options: ['P', 'G', 'O'] },
      {
        name: 'kd',
        type: 'reference',
        label: 'Kunde',
        reference: { collection: 'kunden', display: 'name' },
      },
      // A label that only repeats the name costs tokens and says nothing.
      { name: 'name', type: 'text' },
    ]);
  });

  it('gibt Speicher-Interna wie enforce/onDelete nicht aus', () => {
    expect(JSON.stringify(feldSicht(felder))).not.toContain('enforce');
  });

  it('übersteht Unrat', () => {
    expect(feldSicht(null)).toEqual([]);
  });

  it('zeigt die Wertgrenzen — sonst nähme ein Neu-Definieren über define_collection sie still weg', () => {
    expect(
      feldSicht([
        { name: 'stunden', type: 'number', min: 0, max: 24 },
        { name: 'notiz', type: 'text', maxLength: 50 },
      ])
    ).toEqual([
      { name: 'stunden', type: 'number', min: 0, max: 24 },
      { name: 'notiz', type: 'text', maxLength: 50 },
    ]);
    expect(feldSicht([{ type: 'text' }, 'x'])).toEqual([]);
  });

  it('kürzt lange Texte sichtbar, lässt kurze in Ruhe', () => {
    expect(gekuerzt('  kurz  ', 10)).toBe('kurz');
    expect(gekuerzt('', 10)).toBeUndefined();
    expect(gekuerzt('x'.repeat(20), 10)).toMatch(/^x{10} … \[truncated, 20 characters\]$/);
  });
});

describe('get_app_overview zeigt, was die Grundlinie vermisste', () => {
  beforeEach(() => query.mockReset());

  it('liest App-Beschreibung, Seitenhilfe, Workflow-Beschreibung und gespeicherte Abfragen', async () => {
    query.mockResolvedValue({ rows: [] });
    await werkzeug('get_app_overview')
      .handler({}, ctx)
      .catch(() => undefined);
    const sql = query.mock.calls.map(([q]) => String(q)).join('\n');
    expect(sql).toContain("meta->>'description' AS description FROM app.application WHERE");
    expect(sql).toContain("meta->'help' AS help");
    expect(sql).toMatch(/SELECT id, name, description, trigger_type, config FROM app\.workflow/);
    expect(sql).toContain('FROM app.application_saved_query WHERE app_id = $1');
  });

  it('die Werkzeugbeschreibung weist auf Beschreibung und gespeicherte Abfragen hin', () => {
    // Without the hint the agent reads across both — that is what happened in D06 and D15.
    const d = werkzeug('get_app_overview').definition.description;
    expect(d).toContain('app description');
    expect(d).toContain('savedQueries');
  });
});

describe('Die neuen Lesewerkzeuge', () => {
  beforeEach(() => query.mockReset());

  it('list_saved_queries liefert Name, Beschreibung und SQL', async () => {
    query.mockResolvedValueOnce({
      rows: [{ name: 'umsatz_monat', beschreibung: 'Netto ohne Storno', sql: 'SELECT 1' }],
    });
    const out = JSON.parse(await werkzeug('list_saved_queries').handler({}, ctx));
    expect(out).toEqual([
      { name: 'umsatz_monat', beschreibung: 'Netto ohne Storno', sql: 'SELECT 1' },
    ]);
    expect(query.mock.calls[0]?.[1]).toEqual([7]);
  });

  it('get_action liest nur Aktionen der eigenen App', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      werkzeug('get_action').handler({ actionId: 5 }, { ...ctx, lockedAppId: 7 })
    ).rejects.toThrow(/not found in this app/);
    expect(String(query.mock.calls[0]?.[0])).toContain('WHERE id = $1 AND app_id = $2');
    expect(query.mock.calls[0]?.[1]).toEqual([5, 7]);
  });

  it('get_action gibt den ganzen Graphen zurück', async () => {
    const config = { nodes: [{ id: 'n1', type: 'write' }], edges: [] };
    query.mockResolvedValueOnce({
      rows: [{ id: 5, name: 'Buchen', description: 'd', is_active: true, config }],
    });
    const out = JSON.parse(await werkzeug('get_action').handler({ actionId: 5 }, ctx));
    expect(out.config).toEqual(config);
  });

  it('get_workflow gibt Beschreibung, Ereignisse und Graph zurück', async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ id: 3, name: 'Mahnlauf', description: 'mahnt', trigger_type: 'cron', config: {} }],
      })
      .mockResolvedValueOnce({ rows: [{ event_pattern: 'record:*' }] });
    const out = JSON.parse(await werkzeug('get_workflow').handler({ workflowId: 3 }, ctx));
    expect(out).toMatchObject({ name: 'Mahnlauf', description: 'mahnt', events: ['record:*'] });
  });

  it('keines der drei schreibt', async () => {
    for (const name of ['list_saved_queries', 'get_action', 'get_workflow']) {
      query.mockReset();
      query.mockResolvedValue({ rows: [] });
      await werkzeug(name)
        .handler({ actionId: 1, workflowId: 1 }, ctx)
        .catch(() => undefined);
      for (const [q] of query.mock.calls) expect(String(q).trimStart()).toMatch(/^SELECT/);
    }
  });
});
