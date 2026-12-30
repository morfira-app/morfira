import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0252 — the build assistant changes data.
 *
 * What is tested is the staging, not the record store (which has its own tests):
 *  - Without a run nothing is written — autonomous means reversible.
 *  - Creating/changing run immediately, deleting only with the human's code.
 *  - An action runs autonomously only with pure data steps; the code binds to its parameters.
 *  - The contract is checked; the AI can set the confirmation requirement, but not lift it.
 */

const queryMock = vi.fn();
const clientQuery = vi.fn();
const release = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: clientQuery, release })),
    on: vi.fn(),
  },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const runActionMock = vi.fn();
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));
vi.mock('../services/monitoring-service.js', () => ({
  getRunDetail: vi.fn(async () => ({ steps: [] })),
}));
vi.mock('../services/app-variables.js', () => ({ applyAppVariables: vi.fn() }));
const auditMock = vi.fn();
vi.mock('../services/audit-service.js', () => ({ audit: auditMock }));

const TABELLE = {
  appId: 7,
  collection: 'rechnungen',
  dbSchema: 'app_x',
  ident: '"app_x"."rechnungen"',
  schema: {
    collection: 'rechnungen',
    keyField: 'nr',
    fields: [
      { name: 'nr', type: 'text', unique: true },
      { name: 'status', type: 'text' },
      { name: 'betrag', type: 'number' },
    ],
  },
};
vi.mock('../services/records/collection-table.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/collection-table.js')>()),
  requireCollectionTable: vi.fn(async () => TABELLE),
}));
const upsertMock = vi.fn(
  async (
    _c: unknown,
    _a: unknown,
    _col: unknown,
    key: string | undefined,
    _data?: Record<string, unknown>,
    _by?: string | null
  ) => ({
    recordKey: key ?? 'neu-1',
  })
);
const deleteMock = vi.fn(async () => 1);
vi.mock('../services/records/record-store.js', () => ({
  upsertRecord: upsertMock,
  deleteRecord: deleteMock,
  assertUnique: vi.fn(),
}));

const { DATEN_TOOLS } = await import('../services/ai/tools-daten.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { runInDatenLauf } = await import('../services/records/daten-lauf.js');
const { bestaetigungsCode } = await import('../services/ai/bestaetigung.js');
const { bestaetigungsHinweis } = await import('../services/ai/bestaetigung.js');

const tool = (name: string) =>
  [...DATEN_TOOLS, ...AGENT_TOOLS].find((t) => t.definition.name === name)!;

type Ctx = Parameters<(typeof DATEN_TOOLS)[number]['handler']>[1];
const basis = (): Ctx => ({ appId: 7, username: 'a', runId: 41, confirmations: [] });

/** Execute within run 41 — as the chat route does it. */
const imLauf = <T>(fn: () => Promise<T>) => runInDatenLauf(41, fn);

/** Existing keys of the table for the existence check. */
function vorhanden(keys: string[]) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes('record_key = ANY')) return { rows: keys.map((k) => ({ record_key: k })) };
    return { rows: [] };
  });
}

/** Actions of the app, as `aktionsUebersicht` reads them. */
function aktionen(rows: Array<{ id: number; name: string; config: unknown }>) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM app.application_action WHERE app_id')) {
      return { rows: rows.map((r) => ({ ...r, description: null, is_active: true })) };
    }
    return { rows: [] };
  });
}

function graph(steps: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return {
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      ...steps.map((s, i) => ({ ...s, id: `n${i}`, position: { x: 0, y: i } })),
    ],
    edges: [],
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clientQuery.mockResolvedValue({ rows: [] });
  runActionMock.mockResolvedValue({
    runId: 900,
    status: 'success',
    vars: {},
    events: [],
    artifacts: [],
  });
});

describe('write_record — die Standard-Aktionen jeder Tabelle', () => {
  it('schreibt nichts außerhalb eines Laufs', async () => {
    vorhanden(['R-1']);
    await expect(
      tool('write_record').handler(
        {
          collection: 'rechnungen',
          operation: 'update',
          records: [{ recordKey: 'R-1', data: { status: 'bezahlt' } }],
        },
        basis()
      )
    ).rejects.toThrow(/logged assistant run/);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('ändert sofort, als Patch, in einer Transaktion — und meldet die Rücknahme', async () => {
    vorhanden(['R-1']);
    const out = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(
          {
            collection: 'rechnungen',
            operation: 'update',
            records: [{ recordKey: 'R-1', data: { status: 'bezahlt' } }],
          },
          basis()
        )
      )
    );
    expect(out).toMatchObject({ executed: true, count: 1, recordKeys: ['R-1'], reversible: true });
    expect(upsertMock).toHaveBeenCalledWith(
      expect.anything(),
      7,
      'rechnungen',
      'R-1',
      { status: 'bezahlt' },
      'a'
    );
    expect(clientQuery.mock.calls.map((c) => c[0])).toEqual(['BEGIN', 'COMMIT']);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'update', objectType: 'record', runId: 41 })
    );
  });

  it('weist erfundene Felder, fehlende und doppelte Schlüssel ab', async () => {
    vorhanden(['R-1']);
    const h = tool('write_record').handler;
    await expect(
      imLauf(() =>
        h(
          {
            collection: 'rechnungen',
            operation: 'update',
            records: [{ recordKey: 'R-1', data: { bezahlt: true } }],
          },
          basis()
        )
      )
    ).rejects.toThrow(/unknown field\(s\) bezahlt — the table has: nr, status, betrag/);
    await expect(
      imLauf(() =>
        h(
          {
            collection: 'rechnungen',
            operation: 'update',
            records: [{ recordKey: 'R-9', data: { status: 'x' } }],
          },
          basis()
        )
      )
    ).rejects.toThrow(/no record with recordKey R-9/);
    await expect(
      imLauf(() =>
        h(
          {
            collection: 'rechnungen',
            operation: 'create',
            records: [{ data: { nr: 'R-1', betrag: 5 } }],
          },
          basis()
        )
      )
    ).rejects.toThrow(/already exists: R-1/);
    await expect(
      imLauf(() =>
        h(
          { collection: 'app_y.kunden', operation: 'create', records: [{ data: { a: 1 } }] },
          basis()
        )
      )
    ).rejects.toThrow(/without schema prefix/);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('legt an und wandelt Werte nach dem Schema', async () => {
    vorhanden([]);
    const out = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(
          {
            collection: 'rechnungen',
            operation: 'create',
            records: [{ data: { nr: 'R-5', betrag: '12.50' } }],
          },
          basis()
        )
      )
    );
    expect(out.recordKeys).toEqual(['R-5']);
    expect(upsertMock.mock.calls[0]![3]).toBe('R-5');
    expect(upsertMock.mock.calls[0]![4]).toMatchObject({ nr: 'R-5', betrag: 12.5 });
  });

  it('löscht nur mit dem Code des Menschen — der Code bindet an genau diese Datensätze', async () => {
    vorhanden(['R-1', 'R-2']);
    const eingabe = {
      collection: 'rechnungen',
      operation: 'delete',
      records: [{ recordKey: 'R-2' }, { recordKey: 'R-1' }],
    };
    const ctx = basis();
    const erst = JSON.parse(await imLauf(() => tool('write_record').handler(eingabe, ctx)));
    expect(erst).toMatchObject({ executed: false, confirmationRequired: true });
    expect(deleteMock).not.toHaveBeenCalled();
    expect(ctx.confirmations![0]!.beschreibung).toBe(
      '2 Datensätze aus „rechnungen“ löschen: R-1, R-2'
    );
    expect(bestaetigungsHinweis(ctx.confirmations!, 'de')).toContain(
      `LÖSCHEN ${ctx.confirmations![0]!.code}`
    );
    // The person reads the request in their language; only the code is checked (AP9).
    expect(bestaetigungsHinweis(ctx.confirmations!, 'en')).toContain(
      `reply with: DELETE ${ctx.confirmations![0]!.code}`
    );

    // A code for other records does not hold.
    const fremd = bestaetigungsCode({ username: 'a' }, 7, 'write_record', 'rechnungen\nR-1');
    const nein = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(eingabe, { ...basis(), humanMessage: `LÖSCHEN ${fremd}` })
      )
    );
    expect(nein.executed).toBe(false);

    const code = bestaetigungsCode({ username: 'a' }, 7, 'write_record', 'rechnungen\nR-1\nR-2');
    const ja = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(eingabe, { ...basis(), humanMessage: `LÖSCHEN ${code}` })
      )
    );
    expect(ja).toMatchObject({ executed: true, count: 2 });
    expect(deleteMock).toHaveBeenCalledTimes(2);
  });
});

describe('run_action — gebaute Aktionen mit Vertrag und Stufe', () => {
  const genehmigen = {
    id: 3,
    name: 'Genehmigen',
    config: graph(
      [
        {
          type: 'upsert_record',
          collection: 'antraege',
          recordKey: '${params.recordKey}',
          data: { status: 'ok' },
        },
      ],
      {
        params: [
          { key: 'recordKey', required: true },
          { key: 'betrag', type: 'number' },
        ],
      }
    ),
  };
  const mitMail = {
    id: 4,
    name: 'Mahnen',
    config: graph([
      {
        type: 'upsert_record',
        collection: 'r',
        recordKey: '${params.nr}',
        data: { gemahnt: 'ja' },
      },
      { type: 'send_email', to: 'k@x.de', subject: 'Mahnung', body: '…' },
    ]),
  };

  it('eine reine Datenaktion läuft sofort, mit Parametern als Text', async () => {
    aktionen([genehmigen]);
    const out = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler(
          { actionId: 3, params: { recordKey: 'A-1', betrag: 900 } },
          basis()
        )
      )
    );
    expect(out).toMatchObject({ executed: true, status: 'success', actionRunId: 900 });
    expect(runActionMock).toHaveBeenCalledWith(
      7,
      3,
      expect.objectContaining({ input: { params: { recordKey: 'A-1', betrag: '900' } } })
    );
    // Not a dry run: this tool executes.
    expect(runActionMock.mock.calls[0]![2]).not.toHaveProperty('dryRun');
  });

  it('weist Aufrufe ab, die den Vertrag verletzen', async () => {
    aktionen([genehmigen]);
    await expect(
      imLauf(() => tool('run_action').handler({ actionId: 3, params: { key: 'A-1' } }, basis()))
    ).rejects.toThrow(/unknown parameter "key".*parameter "recordKey" is required/);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('ohne Vertrag verlangt sie die Parameter, die die Schritte lesen', async () => {
    aktionen([mitMail]);
    await expect(
      imLauf(() => tool('run_action').handler({ actionId: 4 }, basis()))
    ).rejects.toThrow(/reads params nr/);
  });

  it('eine Aktion mit Seiteneffekt fragt nach — der Code gilt nur für dieselben Parameter', async () => {
    aktionen([mitMail]);
    const ctx = basis();
    const erst = JSON.parse(
      await imLauf(() => tool('run_action').handler({ actionId: 4, params: { nr: 'R-1' } }, ctx))
    );
    expect(erst).toMatchObject({ executed: false, confirmationRequired: true });
    expect(ctx.confirmations![0]).toMatchObject({
      wort: 'AUSFÜHREN',
      beschreibung: 'Aktion „Mahnen“ ausführen mit nr=R-1 — wirkt nach außen (send_email)',
    });
    expect(bestaetigungsHinweis(ctx.confirmations!, 'de')).toMatch(
      /AUSFÜHREN [0-9A-F]{6}\nOhne diese Antwort geschieht nichts\./
    );
    expect(bestaetigungsHinweis(ctx.confirmations!, 'en')).toMatch(
      /RUN [0-9A-F]{6}\nWithout this reply nothing happens\./
    );
    const code = ctx.confirmations![0]!.code;

    const andere = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler(
          { actionId: 4, params: { nr: 'R-2' } },
          { ...basis(), humanMessage: `AUSFÜHREN ${code}` }
        )
      )
    );
    expect(andere.executed).toBe(false);
    expect(runActionMock).not.toHaveBeenCalled();

    const ja = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler(
          { actionId: 4, params: { nr: 'R-1' } },
          { ...basis(), humanMessage: `AUSFÜHREN ${code}` }
        )
      )
    );
    expect(ja.executed).toBe(true);
    expect(ja.reversible).toMatch(/outside the records/);
  });

  it('die Markierung des Admins macht auch eine Datenaktion bestätigungspflichtig', async () => {
    aktionen([{ ...genehmigen, config: { ...genehmigen.config, requireConfirmation: true } }]);
    const out = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler({ actionId: 3, params: { recordKey: 'A-1' } }, basis())
      )
    );
    expect(out.confirmationRequired).toBe(true);
  });

  it('list_actions zeigt Vertrag und Stufe', async () => {
    aktionen([genehmigen, mitMail]);
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM app.application_action WHERE app_id')) {
        return {
          rows: [genehmigen, mitMail].map((r) => ({
            ...r,
            description: null,
            is_active: true,
            webhook: false,
          })),
        };
      }
      return { rows: [] };
    });
    const liste = JSON.parse(await tool('list_actions').handler({}, basis())) as Array<
      Record<string, unknown>
    >;
    expect(liste[0]).toMatchObject({
      name: 'Genehmigen',
      params: [
        { key: 'recordKey', required: true, type: 'text' },
        { key: 'betrag', type: 'number' },
      ],
      risk: { level: 'autonomous', reasons: [] },
    });
    expect(liste[1]).toMatchObject({
      name: 'Mahnen',
      paramsUsed: ['nr'],
      risk: { level: 'confirm', reasons: [{ kind: 'side_effect', stepType: 'send_email' }] },
    });
  });
});

describe('Vertrag und Bestätigungspflicht über create_action/update_action', () => {
  it('die KI kann die Pflicht setzen, aber nicht lösen', async () => {
    await expect(
      tool('update_action').handler({ actionId: 3, requireConfirmation: false }, basis())
    ).rejects.toThrow(/only be switched on by the assistant/);
  });

  it('update_action behält Zeitlimit und Mindestrolle, wenn nur der Vertrag kommt', async () => {
    const alt = graph([{ type: 'log', message: 'x' }], { timeoutMs: 5000, minRole: 'admin' });
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT name, description, config, is_active')) {
        return { rows: [{ name: 'A', description: null, config: alt, is_active: true }] };
      }
      return { rows: [] };
    });
    await tool('update_action').handler(
      { actionId: 3, params: [{ key: 'nr', required: true }], requireConfirmation: true },
      basis()
    );
    const update = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_action')
    )!;
    const gespeichert = JSON.parse(update[1][2] as string);
    expect(gespeichert).toMatchObject({
      timeoutMs: 5000,
      minRole: 'admin',
      requireConfirmation: true,
      params: [{ key: 'nr', required: true, type: 'text' }],
    });
    expect(gespeichert.nodes).toHaveLength(2);
  });

  it('update_action mit neuen Schritten behält den Vertrag', async () => {
    const alt = graph([{ type: 'log', message: 'x' }], { params: [{ key: 'nr', type: 'text' }] });
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT name, description, config, is_active')) {
        return { rows: [{ name: 'A', description: null, config: alt, is_active: true }] };
      }
      return { rows: [] };
    });
    await tool('update_action').handler(
      {
        actionId: 3,
        steps: [
          { type: 'log', message: 'y' },
          { type: 'log', message: 'z' },
        ],
      },
      basis()
    );
    const update = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_action')
    )!;
    const gespeichert = JSON.parse(update[1][2] as string);
    expect(gespeichert.params).toEqual([{ key: 'nr', type: 'text' }]);
    expect(gespeichert.nodes).toHaveLength(3);
  });
});

/**
 * ADR 0615 — the app asks before EVERY action (`assistant_always_confirm`). README limitation “the
 * assistant of an app executes simple actions immediately”: with the switch nothing runs at once any
 * more, neither an action that only touches data nor creating or changing records directly.
 */
describe('die App fragt vor jeder Aktion nach (ADR 0615)', () => {
  const zaehlen = {
    id: 3,
    name: 'Genehmigen',
    config: graph(
      [{ type: 'upsert_record', collection: 'a', recordKey: '${params.recordKey}', data: {} }],
      { params: [{ key: 'recordKey', required: true }] }
    ),
  };

  /** The app's actions and its switch, as `aktionsUebersicht` and `appFragtImmer` read them. */
  function app(fragtImmer: boolean, keys: string[] = []) {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('assistant_always_confirm')) return { rows: [{ fragt: fragtImmer }] };
      if (sql.includes('FROM app.application_action WHERE app_id')) {
        return { rows: [{ ...zaehlen, description: null, is_active: true, webhook: false }] };
      }
      if (sql.includes('record_key = ANY')) return { rows: keys.map((k) => ({ record_key: k })) };
      return { rows: [] };
    });
  }

  it('ohne den Schalter läuft eine reine Datenaktion sofort — wie bisher', async () => {
    app(false);
    const out = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler({ actionId: 3, params: { recordKey: 'A-1' } }, basis())
      )
    );
    expect(out.executed).toBe(true);
  });

  it('mit dem Schalter fragt auch eine reine Datenaktion nach und nennt den Grund', async () => {
    app(true);
    const ctx = basis();
    const erst = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler({ actionId: 3, params: { recordKey: 'A-1' } }, ctx)
      )
    );
    expect(erst).toMatchObject({ executed: false, confirmationRequired: true });
    expect(runActionMock).not.toHaveBeenCalled();
    expect(ctx.confirmations![0]!.beschreibung).toContain(
      'in dieser App fragt der Assistent vor jeder Aktion nach'
    );

    const ja = JSON.parse(
      await imLauf(() =>
        tool('run_action').handler(
          { actionId: 3, params: { recordKey: 'A-1' } },
          { ...basis(), humanMessage: `AUSFÜHREN ${ctx.confirmations![0]!.code}` }
        )
      )
    );
    expect(ja.executed).toBe(true);
    expect(runActionMock).toHaveBeenCalledTimes(1);
  });

  it('list_actions zeigt die Stufe mit dem Grund „app“', async () => {
    app(true);
    const liste = JSON.parse(await tool('list_actions').handler({}, basis())) as Array<
      Record<string, unknown>
    >;
    expect(liste[0]).toMatchObject({ risk: { level: 'confirm', reasons: [{ kind: 'app' }] } });
  });

  it('auch Ändern und Anlegen von Datensätzen fragen nach — der Code gilt für genau diese Daten', async () => {
    app(true, ['R-1']);
    const eingabe = {
      collection: 'rechnungen',
      operation: 'update',
      records: [{ recordKey: 'R-1', data: { status: 'bezahlt' } }],
    };
    const ctx = basis();
    const erst = JSON.parse(await imLauf(() => tool('write_record').handler(eingabe, ctx)));
    expect(erst).toMatchObject({ executed: false, confirmationRequired: true });
    expect(upsertMock).not.toHaveBeenCalled();
    expect(ctx.confirmations![0]).toMatchObject({
      wort: 'AUSFÜHREN',
      beschreibung: 'In „rechnungen“ ändern: 1 Datensatz/Datensätze',
    });
    const code = ctx.confirmations![0]!.code;

    // The same code does not cover other values: the human confirmed "bezahlt", not "storniert".
    const andere = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(
          { ...eingabe, records: [{ recordKey: 'R-1', data: { status: 'storniert' } }] },
          { ...basis(), humanMessage: `AUSFÜHREN ${code}` }
        )
      )
    );
    expect(andere.executed).toBe(false);
    expect(upsertMock).not.toHaveBeenCalled();

    const ja = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(eingabe, {
          ...basis(),
          humanMessage: `AUSFÜHREN ${code}`,
        })
      )
    );
    expect(ja).toMatchObject({ executed: true, count: 1 });
    expect(upsertMock).toHaveBeenCalledTimes(1);

    const anlegen = JSON.parse(
      await imLauf(() =>
        tool('write_record').handler(
          { collection: 'rechnungen', operation: 'create', records: [{ data: { nr: 'R-9' } }] },
          basis()
        )
      )
    );
    expect(anlegen).toMatchObject({ executed: false, confirmationRequired: true });
  });

  it('derselbe Datensatz in anderer Feldreihenfolge gilt als derselbe (ADR 0642)', async () => {
    app(true, []);
    const ruf = (data: Record<string, unknown>, ctx: Ctx) =>
      imLauf(() =>
        tool('write_record').handler(
          { collection: 'rechnungen', operation: 'create', records: [{ data }] },
          ctx
        )
      ).then((r) => JSON.parse(r) as Record<string, unknown>);
    const ctx = basis();
    await ruf({ status: 'offen', nr: 'R-9' }, ctx);
    const ja = { ...basis(), humanMessage: `AUSFÜHREN ${ctx.confirmations![0]!.code}` };
    // The run log gives the input back as `jsonb`: shorter keys first.
    expect(await ruf({ nr: 'R-9', status: 'offen' }, ja)).toMatchObject({ executed: true });
    expect(upsertMock).toHaveBeenCalledTimes(1);
  });
});
