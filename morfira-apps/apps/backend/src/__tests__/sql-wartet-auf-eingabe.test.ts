import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const poolQuery = vi.fn();
const queryReadOnly = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => poolQuery(...a), on: vi.fn() },
  queryReadOnly: (...a: unknown[]) => queryReadOnly(...a),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { runDataSourceQuery } = await import('../services/data-source.js');

/**
 * ADR 0498 (follow-up App appearance E5): a SQL source whose token means an **input** of the page
 * (selection of a list, parameter of the address) does not query without this input — it waits. Before,
 * the token stayed as text in the SQL: `/dach/auftraege` showed `syntax error at or near "$"`
 * under four detail tables as long as no job was selected.
 */

function kontext(elements: Record<string, unknown> = {}, params: Record<string, string> = {}) {
  return {
    params,
    page: { PAGE_SLUG: 'auftraege', elements },
    user: { USERNAME: 'admin' },
    app: { APP_ID: '447', APP_SLUG: 'dach' },
    flow: {},
    sys: {},
  } as unknown as ContextTree;
}

const detail = {
  type: 'sql',
  query:
    'SELECT pos_nr FROM dach.positionen WHERE auftrag = ${page.elements.liste.value.record_key} ORDER BY pos_nr',
};

beforeEach(() => {
  poolQuery.mockReset().mockResolvedValue({ rows: [{ pos_nr: 1 }] });
  queryReadOnly.mockReset().mockResolvedValue({ rows: [{ pos_nr: 1 }] });
});

describe('SQL-Quelle ohne Eingabe (ADR 0498)', () => {
  it('fragt ohne Auswahl nicht und meldet „wartet“ — kein SQL mit ${…} als Text', async () => {
    const r = await runDataSourceQuery(detail, kontext(), false);
    expect(r).toEqual({ rows: null, wartet: true });
    expect(queryReadOnly).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('läuft mit Auswahl, der Wert als gebundener Parameter', async () => {
    const r = await runDataSourceQuery(
      detail,
      kontext({ liste: { value: { record_key: 'A-17' } } }),
      false
    );
    expect(r.rows).toEqual([{ pos_nr: 1 }]);
    expect(r.wartet).toBeUndefined();
    const [text, values] = queryReadOnly.mock.calls[0] as [string, unknown[]];
    expect(text).toContain('auftrag = $1');
    expect(text).not.toContain('${');
    expect(values).toEqual(['A-17']);
  });

  it('wartet auch auf einen fehlenden Parameter der Adresse', async () => {
    const r = await runDataSourceQuery(
      { type: 'sql', query: "SELECT * FROM dach.zeiten WHERE mitarbeiter = '${params.ma}'" },
      kontext(),
      false
    );
    expect(r.wartet).toBe(true);
    expect(queryReadOnly).not.toHaveBeenCalled();
  });

  it('im Probelauf (Debug-Weg) wartend ohne Fehler — der Editor sagt „fehlt noch eine Eingabe“', async () => {
    const r = await runDataSourceQuery(detail, kontext(), true, true);
    expect(r.rows).toBeNull();
    expect(r.wartet).toBe(true);
    expect(r.debug?.error).toBeUndefined();
  });

  it('ein Ersatzwert gilt weiter: `${page.elements.liste.value.record_key|0}` fragt mit 0', async () => {
    await runDataSourceQuery(
      {
        type: 'sql',
        query:
          'SELECT 1 FROM dach.positionen WHERE auftrag = ${page.elements.liste.value.record_key|0}',
      },
      kontext(),
      false
    );
    expect(queryReadOnly).toHaveBeenCalledTimes(1);
    expect((queryReadOnly.mock.calls[0] as [string, unknown[]])[1]).toEqual(['0']);
  });

  it('ein Tippfehler in einem festen Scope bleibt ein sichtbarer Fehler (läuft wie bisher)', async () => {
    queryReadOnly.mockRejectedValueOnce(new Error('syntax error at or near "$"'));
    await expect(
      runDataSourceQuery(
        { type: 'sql', query: 'SELECT * FROM dach.kunden WHERE ort = ${app.ORTT}' },
        kontext(),
        false
      )
    ).rejects.toThrow(/syntax error/);
    expect((queryReadOnly.mock.calls[0] as [string])[0]).toContain('${app.ORTT}');
  });

  it('fehlt neben der Auswahl auch ein fester Wert, wartet sie nicht — der Fehler bleibt sichtbar', async () => {
    queryReadOnly.mockRejectedValueOnce(new Error('syntax error at or near "$"'));
    await expect(
      runDataSourceQuery(
        {
          type: 'sql',
          query:
            'SELECT * FROM dach.positionen WHERE auftrag = ${page.elements.liste.value.record_key} AND art = ${app.ARTT}',
        },
        kontext(),
        false
      )
    ).rejects.toThrow(/syntax error/);
  });
});
