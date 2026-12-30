import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Row rules against a **real** Postgres with the logins of operation (ADR 0625): the record store as
 * `app_rt`, structure as `app_owner`, authored SQL as the app's own role. Nothing of the database
 * layer is mocked — the point is that the read and write functions as they are reach a protected
 * table only with a scope, and that a path without one sees nothing (not everything).
 *
 * Runs only with `TEST_PG_URL` (`scripts/pg-tests.mjs`: a throwaway database built like operation,
 * roles with the password `wegwerf`).
 */

const URL_ADMIN = process.env['TEST_PG_URL'];
const PASSWORD = process.env['TEST_PG_ROLE_PASSWORD'] ?? 'wegwerf';

function urlAs(user: string): string {
  const u = new URL(URL_ADMIN!);
  u.username = user;
  u.password = PASSWORD;
  return u.toString();
}

if (URL_ADMIN) {
  process.env['DATABASE_URL'] = urlAs('app_rt');
  process.env['READ_DATABASE_URL'] = urlAs('app_reader');
  process.env['DDL_DATABASE_URL'] = urlAs('app_owner');
  process.env['BACKUP_DATABASE_URL'] = urlAs('morfira_backup');
  process.env['APP_DB_ROLE_SECRET'] = 'row-rules-test-secret-0123456789abcdef';
}

describe.skipIf(!URL_ADMIN)('row rules against Postgres (ADR 0625)', () => {
  let appId = 0;
  let schema = '';
  let su: pg.Pool;
  let pools: typeof import('../db/pool.js');
  let scope: typeof import('../db/row-scope.js');
  let ddl: typeof import('../services/records/ddl.js');
  let store: typeof import('../services/records/record-store.js');
  let page: typeof import('../services/records/record-page.js');
  let search: typeof import('../services/records/record-search.js');
  let history: typeof import('../services/records/record-history.js');
  let sources: typeof import('../services/data-source.js');
  let context: typeof import('../services/context.js');
  let sicht: typeof import('../services/zeilen-sicht.js');
  let bearer: typeof import('../services/ai/cost-bearer.js');
  let engine: typeof import('../services/actions/engine.js');

  const actor = { username: 'admin', via: 'admin' as const };
  const person = (username: string) =>
    ({
      userId: 1,
      username,
      displayName: username,
      domain: 'konten',
      roles: [],
      isAdmin: false,
    }) as never;
  /** The scope `requireAuth` + `requireRole` give a person in this app. */
  const als = async <T>(username: string, fn: () => Promise<T>): Promise<T> => {
    const app = await sicht.appZeilensicht(appId, person(username));
    const s = scope.withApp({ all: false, login: username, apps: new Map() }, appId, app!);
    return scope.runWithRowScope(s, fn);
  };
  const keys = (rows: Array<{ record_key?: unknown; recordKey?: unknown }>) =>
    rows.map((r) => String(r.record_key ?? r.recordKey)).sort();
  const zeiten = () => store.queryRecords(appId, 'zeiten', {});

  const zeitenSchema = {
    fields: [
      {
        name: 'mitarbeiter',
        type: 'reference' as const,
        reference: { collection: 'mitarbeitende' },
      },
      { name: 'stunden', type: 'number' as const },
      { name: 'notiz', type: 'text' as const },
    ],
    rowAccess: { see: { own: { field: 'mitarbeiter' }, roles: ['buero'] } },
  };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL_ADMIN ?? ''))
      throw new Error('TEST_PG_URL must point at a throwaway database');
    su = new pg.Pool({ connectionString: URL_ADMIN, max: 2 });
    pools = await import('../db/pool.js');
    scope = await import('../db/row-scope.js');
    ddl = await import('../services/records/ddl.js');
    store = await import('../services/records/record-store.js');
    page = await import('../services/records/record-page.js');
    search = await import('../services/records/record-search.js');
    history = await import('../services/records/record-history.js');
    sources = await import('../services/data-source.js');
    context = await import('../services/context.js');
    sicht = await import('../services/zeilen-sicht.js');
    bearer = await import('../services/ai/cost-bearer.js');
    engine = await import('../services/actions/engine.js');
    const { ensureAppSchema } = await import('../services/app-schema.js');

    schema = `zr_${Date.now()}`;
    appId = (
      await pools.ddlPool.query<{ id: number }>(
        `INSERT INTO app.application (slug, name, meta, db_schema)
         VALUES ($1, 'Rows', '{"persons":{"collection":"mitarbeitende","loginField":"benutzer"}}', $2)
         RETURNING id`,
        [schema.replace('_', '-'), schema]
      )
    ).rows[0]!.id;
    await ensureAppSchema(schema);
    await su.query(
      `INSERT INTO app.app_role (app_id, name, level, builtin, created_by) VALUES ($1, 'buero', 'viewer', false, 'test')`,
      [appId]
    );
    for (const [rolle, wer] of [
      ['viewer', 'anna'],
      ['viewer', 'ben'],
      ['buero', 'bea'],
      ['admin', 'chef'],
    ]) {
      await su.query(
        `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
         SELECT id, 'person', $3, 'test' FROM app.app_role WHERE app_id = $1 AND name = $2`,
        [appId, rolle, wer]
      );
    }
    await ddl.applyCollectionSchema(
      appId,
      'mitarbeitende',
      { fields: [{ name: 'benutzer', type: 'text', unique: true }] },
      { actor }
    );
    await ddl.applyCollectionSchema(appId, 'zeiten', zeitenSchema, { actor });
    await scope.runWithRowScope(scope.ALL_ROWS, async () => {
      for (const [key, login] of [
        ['m-anna', 'anna'],
        ['m-ben', 'Ben'],
        ['m-bea', 'bea'],
      ] as const) {
        await store.writeRecord(appId, 'mitarbeitende', key, { benutzer: login }, 'admin');
      }
      await store.writeRecord(
        appId,
        'zeiten',
        'z-1',
        { mitarbeiter: 'm-anna', stunden: 8, notiz: 'geheim anna' },
        'admin'
      );
      await store.writeRecord(
        appId,
        'zeiten',
        'z-2',
        { mitarbeiter: 'm-ben', stunden: 7, notiz: 'geheim ben' },
        'admin'
      );
    });
  });

  afterAll(async () => {
    await su?.end().catch(() => undefined);
    await pools?.pool.end().catch(() => undefined);
    if (pools && pools.readPool !== pools.pool) await pools.readPool.end().catch(() => undefined);
    if (pools && pools.ddlPool !== pools.pool) await pools.ddlPool.end().catch(() => undefined);
  });

  it('runs as roles that row security applies to, and the backup login reads past it', async () => {
    const r = await pools.pool.query<{ u: string; s: boolean; b: boolean }>(
      'SELECT current_user AS u, rolsuper AS s, rolbypassrls AS b FROM pg_roles WHERE rolname = current_user'
    );
    expect(r.rows[0]).toEqual({ u: 'app_rt', s: false, b: false });
    const b = await su.query<{ b: boolean }>(
      "SELECT rolbypassrls AS b FROM pg_roles WHERE rolname = 'morfira_backup'"
    );
    expect(b.rows[0]!.b).toBe(true);
  });

  it('shows nothing without a scope — store, paging, search, authored SQL', async () => {
    expect(await zeiten()).toEqual([]);
    expect(
      await page.queryRecordPage(appId, 'zeiten', {
        allowedFields: ['notiz'],
        limit: 50,
        offset: 0,
      })
    ).toMatchObject({
      rows: [],
      total: 0,
    });
    expect(await search.searchRecords(appId, 'geheim')).toEqual([]);
    const ctx = context.buildSystemContextTree({ appId, username: 'anna', isAdmin: false });
    const r = await sources.runDataSourceQuery(
      { type: 'sql', query: 'SELECT record_key FROM zeiten' },
      ctx,
      false
    );
    expect(r.rows).toEqual([]);
    // A table without a rule is untouched.
    expect((await store.queryRecords(appId, 'mitarbeitende', {})).length).toBe(3);
  });

  it('shows a person only the own rows, also in counts, sums, search and authored SQL', async () => {
    await als('anna', async () => {
      expect(keys(await zeiten())).toEqual(['z-1']);
      const p = await page.queryRecordPage(appId, 'zeiten', {
        allowedFields: ['notiz', 'stunden'],
        limit: 50,
        offset: 0,
        aggregates: [{ field: 'stunden', kind: 'sum' }],
      });
      expect(p.total).toBe(1);
      expect(p.aggregates).toEqual({ 'stunden:sum': 8 });
      expect(keys(await search.searchRecords(appId, 'geheim'))).toEqual(['z-1']);
      const ctx = context.buildSystemContextTree({ appId, username: 'anna', isAdmin: false });
      const r = await sources.runDataSourceQuery(
        { type: 'sql', query: 'SELECT record_key FROM zeiten' },
        ctx,
        false
      );
      expect(keys(r.rows as never)).toEqual(['z-1']);
    });
    // The people table matches the login without regard to case ("Ben").
    await als('ben', async () => expect(keys(await zeiten())).toEqual(['z-2']));
  });

  it('shows every row to a named role, the manager, and runs without a human', async () => {
    await als('bea', async () => expect(keys(await zeiten())).toEqual(['z-1', 'z-2']));
    await als('chef', async () => expect(keys(await zeiten())).toEqual(['z-1', 'z-2']));
    await bearer.runWithCostBearer({ bearer: 'system:test', ausfuehrend: 'system' }, async () =>
      expect(keys(await zeiten())).toEqual(['z-1', 'z-2'])
    );
    await bearer.runWithCostBearer({ bearer: 'system:cron', ausfuehrend: 'workflow' }, async () =>
      expect(keys(await zeiten())).toEqual(['z-1', 'z-2'])
    );
  });

  it('shows the past of a record only to whoever sees the record now', async () => {
    await als('anna', async () => {
      expect((await history.getRecordHistory(appId, 'zeiten', 'z-1')).length).toBeGreaterThan(0);
      expect(await history.getRecordHistory(appId, 'zeiten', 'z-2')).toEqual([]);
    });
  });

  it('keeps a person from changing, deleting or creating rows of others', async () => {
    await als('anna', async () => {
      // The key of a row one does not see: said as what it is (ADR 0627), not “must be unique”.
      await expect(
        store.writeRecord(appId, 'zeiten', 'z-2', { stunden: 1 }, 'anna')
      ).rejects.toMatchObject({ statusCode: 403, message: /not one of the rows you may change/ });
      expect(await store.removeRecord(appId, 'zeiten', 'z-2', 'anna')).toBe(0);
      await expect(
        store.writeRecord(appId, 'zeiten', undefined, { mitarbeiter: 'm-ben', stunden: 3 }, 'anna')
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        store.writeRecord(appId, 'zeiten', 'z-1', { mitarbeiter: 'm-ben' }, 'anna')
      ).rejects.toMatchObject({
        statusCode: 403,
      });
      expect(
        (await store.writeRecord(appId, 'zeiten', 'z-1', { stunden: 9 }, 'anna')).recordKey
      ).toBe('z-1');
    });
    await scope.runWithRowScope(scope.ALL_ROWS, async () => {
      const alle = await zeiten();
      expect(keys(alle)).toEqual(['z-1', 'z-2']);
      expect(alle.find((r) => r['record_key'] === 'z-2')?.['stunden']).toBe(7);
    });
  });

  it('never hands a scope on to the next user of a pooled connection', async () => {
    await scope.runWithRowScope(scope.ALL_ROWS, async () => {
      for (let i = 0; i < 20; i++) await zeiten();
    });
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? als('anna', zeiten) : zeiten()))
    );
    results.forEach((rows, i) => expect(keys(rows)).toEqual(i % 2 === 0 ? ['z-1'] : []));
  });

  it('acts in a person’s name across apps — their agent never as manager (ADR 0627)', async () => {
    const mitAlsVerwalter = await sicht.personenZeilensicht('chef', { verwalterSiehtAlles: true });
    await scope.runWithRowScope(mitAlsVerwalter, async () =>
      expect(keys(await zeiten())).toEqual(['z-1', 'z-2'])
    );
    // The agent of the manager: no own row, no role the rule names — nothing.
    const agent = await sicht.personenZeilensicht('chef', { verwalterSiehtAlles: false });
    await scope.runWithRowScope(agent, async () => expect(await zeiten()).toEqual([]));
    const nur = { verwalterSiehtAlles: false };
    await sicht.alsPerson('anna', nur, async () => expect(keys(await zeiten())).toEqual(['z-1']));
    await sicht.alsPerson('bea', nur, async () =>
      expect(keys(await zeiten())).toEqual(['z-1', 'z-2'])
    );
    // Without a level in the app: nothing — and a surrounding job that sees everything (E5) does
    // not leak into the person's run.
    await scope.runWithRowScope(scope.ALL_ROWS, () =>
      sicht.alsPerson('fremd', nur, async () => expect(await zeiten()).toEqual([]))
    );
  });

  it('shows an access without a person nothing, unless it carries all rows (E9)', async () => {
    await scope.runWithRowScope(scope.ALL_ROWS, () =>
      sicht.zugangsZeilensicht({ person: null }, async () => expect(await zeiten()).toEqual([]))
    );
    await sicht.zugangsZeilensicht({ person: null, alleZeilen: true }, async () =>
      expect(keys(await zeiten())).toEqual(['z-1', 'z-2'])
    );
    // A person's access ignores the flag: their rows apply.
    await sicht.zugangsZeilensicht({ person: 'anna', alleZeilen: true }, async () =>
      expect(keys(await zeiten())).toEqual(['z-1'])
    );
  });

  it('names the person of a new row itself, and never on a change', async () => {
    await als('anna', async () => {
      const { recordKey } = await store.writeRecord(
        appId,
        'zeiten',
        undefined,
        { stunden: 2 },
        'anna'
      );
      const neu = (await zeiten()).find((r) => r['record_key'] === recordKey);
      expect(neu?.['mitarbeiter']).toBe('m-anna');
      // The action path (upsert) as well.
      const client = await pools.pool.connect();
      try {
        await client.query('BEGIN');
        const r = await store.upsertRecord(
          client,
          appId,
          'zeiten',
          'z-neu',
          { stunden: 1 },
          'anna'
        );
        await client.query('COMMIT');
        expect(r.recordKey).toBe('z-neu');
      } finally {
        client.release();
      }
      expect(keys(await zeiten())).toEqual(['z-1', 'z-neu', recordKey].sort());
      // A change that leaves the field out keeps it.
      await store.writeRecord(appId, 'zeiten', 'z-1', { notiz: 'geheim anna' }, 'anna');
      expect((await zeiten()).find((r) => r['record_key'] === 'z-1')?.['mitarbeiter']).toBe(
        'm-anna'
      );
      expect(await store.removeRecord(appId, 'zeiten', recordKey, 'anna')).toBe(1);
      expect(await store.removeRecord(appId, 'zeiten', 'z-neu', 'anna')).toBe(1);
    });
  });

  it('lets an action with system view see every row of its own app', async () => {
    const [mit, ohne] = await Promise.all(
      [
        ['mit', { nodes: [], edges: [], systemView: true }],
        ['ohne', { nodes: [], edges: [] }],
      ].map(
        async ([name, config]) =>
          (
            await su.query<{ id: number }>(
              `INSERT INTO app.application_action (app_id, name, config) VALUES ($1, $2, $3) RETURNING id`,
              [appId, name, JSON.stringify(config)]
            )
          ).rows[0]!.id
      )
    );
    await als('anna', () =>
      engine.mitSystemsicht(appId, mit!, async () =>
        expect(keys(await zeiten())).toEqual(['z-1', 'z-2'])
      )
    );
    await als('anna', () =>
      engine.mitSystemsicht(appId, ohne!, async () => expect(keys(await zeiten())).toEqual(['z-1']))
    );
  });

  it('previews a role as one of its members, with their own rows (ADR 0629)', async () => {
    const vorschau = async (wer?: string) => {
      const auth = {
        ...(person('chef') as object),
        ansicht: { appId, rolle: 'viewer', stufe: 'viewer', ...(wer ? { person: wer } : {}) },
      } as never;
      const app = await sicht.appZeilensicht(appId, auth);
      return scope.withApp({ all: false, login: wer, apps: new Map() }, appId, app!);
    };
    // As the role only: nobody's own rows.
    await scope.runWithRowScope(await vorschau(), async () => expect(await zeiten()).toEqual([]));
    await scope.runWithRowScope(await vorschau('anna'), async () =>
      expect(keys(await zeiten())).toEqual(['z-1'])
    );
  });

  it('names a workflow on a protected table and lists the rule in the overview (ADR 0629)', async () => {
    const hinweise = await import('../services/seitenrecht/zeilen-hinweise.js');
    await su.query(`INSERT INTO app.workflow (name, config) VALUES ($1, $2)`, [
      `abschluss-${appId}`,
      JSON.stringify({
        nodes: [
          { id: 'n1', type: 'query', targetAppId: appId, query: 'SELECT sum(stunden) FROM zeiten' },
        ],
        edges: [],
      }),
    ]);
    const h = await hinweise.zeilenHinweiseDerApp(appId);
    expect(h).toContainEqual({
      code: 'ablauf-liest-geschuetzt',
      severity: 'info',
      workflow: `abschluss-${appId}`,
      collection: 'zeiten',
    });
    expect(await hinweise.zeilenRechte(appId)).toContainEqual({
      collection: 'zeiten',
      rowAccess: { see: { own: { field: 'mitarbeiter' }, roles: ['buero'] } },
    });
  });

  it('keeps the rule when a path does not name it, and lets it follow a renamed field', async () => {
    const { rowAccess: _ohne, ...ohneRegel } = zeitenSchema;
    void _ohne;
    await ddl.applyCollectionSchema(
      appId,
      'zeiten',
      {
        ...ohneRegel,
        fields: [
          { name: 'person', type: 'reference', reference: { collection: 'mitarbeitende' } },
          ...ohneRegel.fields.slice(1),
          { name: 'ort', type: 'text' },
        ],
      },
      { actor, renames: [{ from: 'mitarbeiter', to: 'person' }] }
    );
    const s = await store.loadCollectionSchema(pools.pool, appId, 'zeiten');
    expect(s?.rowAccess).toEqual({ see: { own: { field: 'person' }, roles: ['buero'] } });
    await als('anna', async () => expect(keys(await zeiten())).toEqual(['z-1']));
  });

  it('refuses to remove the field the rule names', async () => {
    await expect(
      ddl.applyCollectionSchema(
        appId,
        'zeiten',
        {
          fields: [
            { name: 'stunden', type: 'number' },
            { name: 'notiz', type: 'text' },
            { name: 'ort', type: 'text' },
          ],
        },
        { actor, confirmLoss: true }
      )
    ).rejects.toThrow(/rowAccess/);
  });

  it('refuses a reference that does not point at the people table', async () => {
    await expect(
      ddl.applyCollectionSchema(
        appId,
        'notizen',
        {
          fields: [{ name: 'ueber', type: 'reference', reference: { collection: 'zeiten' } }],
          rowAccess: { see: { own: { field: 'ueber' } } },
        },
        { actor }
      )
    ).rejects.toThrow(/people table/);
  });

  it('works with a text field holding the login', async () => {
    await ddl.applyCollectionSchema(
      appId,
      'urlaub',
      {
        fields: [
          { name: 'wer', type: 'text' },
          { name: 'tage', type: 'number' },
        ],
        rowAccess: { see: { own: { field: 'wer' } } },
      },
      { actor }
    );
    await scope.runWithRowScope(scope.ALL_ROWS, async () => {
      await store.writeRecord(appId, 'urlaub', 'u-1', { wer: ' Anna ', tage: 3 }, 'admin');
      await store.writeRecord(appId, 'urlaub', 'u-2', { wer: 'ben', tage: 5 }, 'admin');
    });
    await als('anna', async () =>
      expect(keys(await store.queryRecords(appId, 'urlaub', {}))).toEqual(['u-1'])
    );
    // A new row without the person: the server writes the login (ADR 0627).
    await als('anna', async () => {
      const { recordKey } = await store.writeRecord(
        appId,
        'urlaub',
        undefined,
        { tage: 1 },
        'anna'
      );
      const neu = (await store.queryRecords(appId, 'urlaub', {})).find(
        (r) => r['record_key'] === recordKey
      );
      expect(neu?.['wer']).toBe('anna');
      expect(await store.removeRecord(appId, 'urlaub', recordKey, 'anna')).toBe(1);
    });
  });

  it('says which entry is there twice, although Postgres withholds the detail (ADR 0641)', async () => {
    const { explainAuthoredError } = await import('../services/actions/authored-error.js');
    const { schrittFehlerInfo } = await import('../services/schritt-fehler-sicht.js');
    await ddl.applyCollectionSchema(
      appId,
      'buchungen',
      {
        fields: [
          { name: 'wer', label: 'Person', type: 'text', required: true },
          { name: 'tag', label: 'Tag', type: 'text' },
        ],
        uniqueGroups: [{ fields: ['wer', 'tag'] }],
        rowAccess: { see: { own: { field: 'wer' } } },
      },
      { actor }
    );
    const twice = { code: 'unique_combination', bound: 'Person, Tag' };
    await als('anna', async () => {
      // The form: without the person — the server enters the writer.
      await store.writeRecord(appId, 'buchungen', undefined, { tag: 'Mo' }, 'anna');
      await expect(
        store.writeRecord(appId, 'buchungen', undefined, { tag: 'Mo' }, 'anna')
      ).rejects.toMatchObject({ issues: [twice] });
      // The authored statement of an action, on the connection of the app's own role.
      const sql = `INSERT INTO buchungen (record_key, wer, tag) VALUES ('b-2', 'anna', 'Mo')`;
      const writer = (await pools.connectAppWriter(appId))!;
      await writer.query('BEGIN'); // carries the row scope, as in a run
      const err: unknown = await writer.query(sql).then(
        () => null,
        (e: unknown) => e
      );
      writer.release(true);
      expect(err).toMatchObject({ code: '23505' });
      expect((err as { detail?: string }).detail).toBeUndefined();
      expect(schrittFehlerInfo(await explainAuthoredError(err, sql, appId))).toMatchObject({
        issues: [twice],
      });
    });
  });

  it('gives a copy the rule of its original, and keeps search hits closed after rename and drop', async () => {
    await ddl.duplicateCollection(appId, 'zeiten', 'zeiten_kopie', { withData: true, actor });
    await als('anna', async () =>
      expect(keys(await store.queryRecords(appId, 'zeiten_kopie', {}))).toEqual(['z-1'])
    );
    await ddl.renameCollection(appId, 'zeiten_kopie', 'stunden', { actor });
    await als('anna', async () => {
      expect(keys(await store.queryRecords(appId, 'stunden', {}))).toEqual(['z-1']);
      const treffer = await search.searchRecords(appId, 'geheim');
      expect(treffer.every((t) => t.recordKey === 'z-1')).toBe(true);
    });
    await ddl.dropCollection(appId, 'stunden', { actor });
    await als('anna', async () => {
      const treffer = await search.searchRecords(appId, 'geheim');
      expect(treffer.map((t) => t.recordKey)).toEqual(['z-1']);
    });
  });

  it('writes the rules anew at startup when someone took them off by hand', async () => {
    await su.query(`DROP POLICY morfira_zeilen ON "${schema}"."zeiten"`);
    await su.query(`ALTER TABLE "${schema}"."zeiten" DISABLE ROW LEVEL SECURITY`);
    expect((await zeiten()).length).toBe(2);
    expect(await ddl.zeilenregelnAbgleichen()).toBeGreaterThan(0);
    expect(await zeiten()).toEqual([]);
    await als('anna', async () => expect(keys(await zeiten())).toEqual(['z-1']));
  });

  it('refuses a new rule while the backup would stop at it', async () => {
    await su.query('ALTER ROLE morfira_backup NOBYPASSRLS');
    try {
      await expect(
        ddl.applyCollectionSchema(
          appId,
          'spesen',
          {
            fields: [{ name: 'wer', type: 'text' }],
            rowAccess: { see: { own: { field: 'wer' } } },
          },
          { actor }
        )
      ).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      await su.query('ALTER ROLE morfira_backup BYPASSRLS');
    }
  });

  it('removes a rule only when told so, and then every row is open again', async () => {
    await ddl.applyCollectionSchema(
      appId,
      'urlaub',
      {
        fields: [
          { name: 'wer', type: 'text' },
          { name: 'tage', type: 'number' },
        ],
        rowAccess: { see: {} },
      },
      { actor }
    );
    expect((await store.queryRecords(appId, 'urlaub', {})).length).toBe(2);
  });

  describe('inheriting and changing apart from seeing (ADR 0628)', () => {
    const verweis = (collection: string) => ({
      type: 'reference' as const,
      reference: { collection },
    });

    beforeAll(async () => {
      await ddl.applyCollectionSchema(
        appId,
        'projekte',
        {
          fields: [
            { name: 'leiter', ...verweis('mitarbeitende') },
            { name: 'name', type: 'text' },
          ],
          rowAccess: { see: { own: { field: 'leiter' } } },
        },
        { actor }
      );
      await ddl.applyCollectionSchema(
        appId,
        'aufgaben',
        {
          fields: [
            { name: 'projekt', ...verweis('projekte') },
            { name: 'titel', type: 'text' },
          ],
          rowAccess: { see: { inherit: { field: 'projekt' } } },
        },
        { actor }
      );
      await ddl.applyCollectionSchema(
        appId,
        'plan',
        {
          fields: [
            { name: 'wer', ...verweis('mitarbeitende') },
            { name: 'tag', type: 'text' },
          ],
          rowAccess: { see: {}, change: { own: { field: 'wer' }, roles: ['buero'] } },
        },
        { actor }
      );
      await scope.runWithRowScope(scope.ALL_ROWS, async () => {
        await store.writeRecord(
          appId,
          'projekte',
          'p-anna',
          { leiter: 'm-anna', name: 'Dach' },
          'admin'
        );
        await store.writeRecord(
          appId,
          'projekte',
          'p-ben',
          { leiter: 'm-ben', name: 'Keller' },
          'admin'
        );
        await store.writeRecord(
          appId,
          'aufgaben',
          'a-1',
          { projekt: 'p-anna', titel: 'aufgabe dach' },
          'admin'
        );
        await store.writeRecord(
          appId,
          'aufgaben',
          'a-2',
          { projekt: 'p-ben', titel: 'aufgabe keller' },
          'admin'
        );
        await store.writeRecord(appId, 'plan', 'pl-anna', { wer: 'm-anna', tag: 'Mo' }, 'admin');
        await store.writeRecord(appId, 'plan', 'pl-ben', { wer: 'm-ben', tag: 'Di' }, 'admin');
      });
    });

    const aufgaben = () => store.queryRecords(appId, 'aufgaben', {});
    const plan = () => store.queryRecords(appId, 'plan', {});

    it('shows a row when the row it points at is visible — in lists and search', async () => {
      expect(await aufgaben()).toEqual([]);
      await als('anna', async () => {
        expect(keys(await aufgaben())).toEqual(['a-1']);
        const treffer = await search.searchRecords(appId, 'aufgabe');
        expect(treffer.map((t) => t.recordKey)).toEqual(['a-1']);
      });
      await als('chef', async () => expect(keys(await aufgaben())).toEqual(['a-1', 'a-2']));
      // A role that sees every time sheet sees no project — and so no task of one.
      await als('bea', async () => expect(await aufgaben()).toEqual([]));
    });

    it('lets a person attach rows only to what they see', async () => {
      await als('anna', async () => {
        await expect(
          store.writeRecord(appId, 'aufgaben', undefined, { projekt: 'p-ben', titel: 'x' }, 'anna')
        ).rejects.toMatchObject({ statusCode: 403 });
        const { recordKey } = await store.writeRecord(
          appId,
          'aufgaben',
          undefined,
          { projekt: 'p-anna', titel: 'neu' },
          'anna'
        );
        expect(await store.removeRecord(appId, 'aufgaben', recordKey, 'anna')).toBe(1);
      });
    });

    it('refuses inheriting from a table without a rule, a cycle, and taking the rule away', async () => {
      await expect(
        ddl.applyCollectionSchema(
          appId,
          'notizen2',
          {
            fields: [{ name: 'zu', ...verweis('mitarbeitende') }],
            rowAccess: { see: { inherit: { field: 'zu' } } },
          },
          { actor }
        )
      ).rejects.toThrow(/has no row rule/);
      await expect(
        ddl.applyCollectionSchema(
          appId,
          'projekte',
          {
            fields: [
              { name: 'leiter', ...verweis('mitarbeitende') },
              { name: 'name', type: 'text' },
              { name: 'haupt', ...verweis('aufgaben') },
            ],
            rowAccess: { see: { own: { field: 'leiter' }, inherit: { field: 'haupt' } } },
          },
          { actor }
        )
      ).rejects.toThrow(/leads back/);
      await expect(
        ddl.applyCollectionSchema(
          appId,
          'projekte',
          {
            fields: [
              { name: 'leiter', ...verweis('mitarbeitende') },
              { name: 'name', type: 'text' },
            ],
            rowAccess: { see: {} },
          },
          { actor }
        )
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(ddl.dropCollection(appId, 'projekte', { actor })).rejects.toMatchObject({
        statusCode: 409,
      });
      await als('anna', async () => expect(keys(await aufgaben())).toEqual(['a-1']));
    });

    it('lets everyone see the plan and only the own entries change', async () => {
      await als('anna', async () => {
        expect(keys(await plan())).toEqual(['pl-anna', 'pl-ben']);
        await expect(
          store.writeRecord(appId, 'plan', 'pl-ben', { tag: 'Fr' }, 'anna')
        ).rejects.toMatchObject({ statusCode: 403, message: /may change/ });
        expect(await store.removeRecord(appId, 'plan', 'pl-ben', 'anna')).toBe(0);
        await store.writeRecord(appId, 'plan', 'pl-anna', { tag: 'Mi' }, 'anna');
        await expect(
          store.writeRecord(appId, 'plan', undefined, { wer: 'm-ben', tag: 'Sa' }, 'anna')
        ).rejects.toMatchObject({ statusCode: 403 });
        const { recordKey } = await store.writeRecord(
          appId,
          'plan',
          undefined,
          { tag: 'So' },
          'anna'
        );
        const neu = (await plan()).find((r) => r['record_key'] === recordKey);
        expect(neu?.['wer']).toBe('m-anna');
        expect(await store.removeRecord(appId, 'plan', recordKey, 'anna')).toBe(1);
      });
      // The office changes every entry.
      await als('bea', async () => {
        await store.writeRecord(appId, 'plan', 'pl-ben', { tag: 'Do' }, 'bea');
      });
      await scope.runWithRowScope(scope.ALL_ROWS, async () => {
        const zeilen = await plan();
        expect(zeilen.find((r) => r['record_key'] === 'pl-ben')?.['tag']).toBe('Do');
        expect(zeilen.find((r) => r['record_key'] === 'pl-anna')?.['tag']).toBe('Mi');
      });
    });
  });
});
