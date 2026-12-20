import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { linkAiRunConversation } = await import('../services/ai/ai-runs.js');
const { runDataSourceQuery } = await import('../services/data-source.js');
const { budgetHinweis } = await import('../services/ai/agent.js');

/**
 * ADR 0122 — the four findings of the first complete cycle.
 */
describe('B8 — die Urteile finden ihren Faden', () => {
  beforeEach(() => query.mockReset());

  it('trägt den Faden nach', async () => {
    query.mockResolvedValue({ rowCount: 1 });
    await linkAiRunConversation(3, 17);
    const [sql, werte] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('conversation_id = $2');
    expect(werte).toEqual([3, 17]);
  });

  it('tut nichts, wenn eine der beiden Kennungen fehlt', async () => {
    await linkAiRunConversation(null, 17);
    await linkAiRunConversation(3, null);
    expect(query).not.toHaveBeenCalled();
  });

  it('wird nach dem Speichern des Fadens gerufen — vorher gibt es die Kennung nicht', () => {
    const ops = readFileSync(
      fileURLToPath(new URL('../routes/admin/ops.ts', import.meta.url)),
      'utf-8'
    );
    const persist = ops.indexOf('await persistTurn(');
    const link = ops.indexOf('await linkAiRunConversation(');
    expect(persist).toBeGreaterThan(-1);
    expect(link).toBeGreaterThan(persist);
    // Both paths (stream and non-stream) link up.
    expect(ops.match(/await linkAiRunConversation\(/g)).toHaveLength(2);
  });
});

describe('B7 — ein unbekannter Quelltyp ist sichtbar, nicht stumm', () => {
  const ctx = {
    sys: {},
    user: {},
    app: { APP_ID: 1 },
    page: { PAGE_ID: 0, elements: {} },
    params: {},
    flow: {},
  } as never;

  it('wirft und nennt die bekannten Typen', async () => {
    // Exactly the case from run 3: the agent invented `connector`.
    await expect(
      runDataSourceQuery({ type: 'connector', endpoint: 'x' }, ctx, true)
    ).rejects.toThrow(/Unknown data source type "connector"/);
    await expect(runDataSourceQuery({ type: 'connector' }, ctx, true)).rejects.toThrow(/record/);
  });

  it('im Debug-Weg wird der Fehler gefangen — der Probelauf soll ihn zeigen', async () => {
    const res = await runDataSourceQuery({ type: 'connector' }, ctx, true, true);
    expect(res.rows).toBeNull();
    expect(res.debug?.error).toContain('Unknown data source type');
  });

  it('ohne `type` bleibt es still — das ist eine gültige, nicht ausführbare Konfiguration', async () => {
    expect(await runDataSourceQuery({}, ctx, true)).toEqual({ rows: null });
    expect(await runDataSourceQuery({ type: '' }, ctx, true)).toEqual({ rows: null });
    expect(await runDataSourceQuery(null, ctx, true)).toEqual({ rows: null });
  });
});

describe('B6 — der Agent kann keine erfundene Datenquelle mehr speichern', () => {
  const tools = readFileSync(
    fileURLToPath(new URL('../services/ai/tools.ts', import.meta.url)),
    'utf-8'
  );

  it('beide schreibenden Werkzeuge prüfen', () => {
    expect(tools.match(/assertValidDataSource\(/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('die Prüfung nennt die Typen aus der Registry, nicht aus zweiter Hand', () => {
    // A hard-typed list would be wrong as soon as a source type is added.
    expect(tools).toContain('registeredDataSourceTypes()');
    expect(tools).toContain('dataSourceSchema.safeParse');
  });

  it('update_element prüft nur, was der Aufruf setzt', () => {
    // An existing element with an old, invalid source must stay repairable. Since ADR 0128
    // **two** checks hang on this condition (structure and connector existence), hence a
    // block instead of one line — the binding to `'dataSource' in input` is what counts.
    expect(tools).toMatch(
      /if \('dataSource' in input\) \{\s*assertValidDataSource\(nextDataSource/
    );
  });
});

describe('B9 — der Budget-Hinweis kommt zur Laufzeit an', () => {
  it('zur Hälfte: entscheide, was du fertig bekommst', () => {
    const t = budgetHinweis(7, false);
    expect(t).toContain('7');
    expect(t).toMatch(/ONE part completely/);
  });

  it('am Ende: nichts Neues anfangen, sondern übergeben', () => {
    const t = budgetHinweis(2, true);
    expect(t).toMatch(/Do not start anything new/);
    expect(t).toMatch(/what you built, what is missing/);
  });

  it('am Ende ohne Änderung: sag es, statt anzufangen', () => {
    expect(budgetHinweis(2, false)).toMatch(/changed nothing yet/);
  });

  it('der Hinweis steht im Lauf, nicht nur im Systemprompt', () => {
    const agent = readFileSync(
      fileURLToPath(new URL('../services/ai/agent.ts', import.meta.url)),
      'utf-8'
    );
    // It must be played into the loop — in the prompt alone it had no effect.

    expect(agent).toMatch(/convo\.push\(\{ role: 'user', text: budgetHinweis\(/);
  });
});

