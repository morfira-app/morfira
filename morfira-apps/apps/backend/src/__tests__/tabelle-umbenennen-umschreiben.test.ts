import { describe, it, expect, vi } from 'vitest';

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { renameTableInSql } = await import('../services/records/sql-table-rename.js');
const { rewriteCollectionName, renameInBundle } =
  await import('../services/records/collection-rename.js');
const { translateRenamedCollections } = await import('../services/app-transfer.js');

/**
 * GUARD for ADR 0235 — when a table is renamed, the name travels through SQL and configuration.
 * SQL: **replace, then prove** — what cannot be provably rewritten is blocked, never
 * guessed (E5b-2). Configuration: the name recognized by its form, only in the app it belongs to.
 */

const kino = { schema: 'kino', from: 'filme', to: 'kinofilme' };

describe('SQL: ersetzen, dann beweisen', () => {
  it.each([
    [
      'SELECT f.titel FROM filme f JOIN ausleihen a ON a.film = f.record_key',
      'SELECT f.titel FROM kinofilme f JOIN ausleihen a ON a.film = f.record_key',
    ],
    ['SELECT filme.titel FROM filme', 'SELECT kinofilme.titel FROM kinofilme'],
    ['SELECT * FROM FILME', 'SELECT * FROM kinofilme'],
    ['SELECT * FROM (SELECT * FROM "filme") t', 'SELECT * FROM (SELECT * FROM "kinofilme") t'],
    ['SELECT kino.filme.titel FROM kino.filme', 'SELECT kino.kinofilme.titel FROM kino.kinofilme'],
    ["INSERT INTO filme (titel) VALUES ('x')", "INSERT INTO kinofilme (titel) VALUES ('x')"],
  ])('%s', (sql, expected) => {
    expect(renameTableInSql(sql, kino)).toEqual({ status: 'rewritten', sql: expected });
  });

  it('Zeichenketten, Kommentare und Tokens bleiben, die Form bleibt', () => {
    const sql =
      "SELECT *\n  FROM filme -- alle filme\n WHERE genre = 'filme' AND x = $$filme$$ AND nr = ${params.nr}";
    expect(renameTableInSql(sql, kino)).toEqual({
      status: 'rewritten',
      sql: "SELECT *\n  FROM kinofilme -- alle filme\n WHERE genre = 'filme' AND x = $$filme$$ AND nr = ${params.nr}",
    });
  });

  it('fremde Tabelle gleichen Namens und Spalte dieses Namens bleiben', () => {
    expect(renameTableInSql('SELECT x.filme FROM andere x', kino)).toEqual({ status: 'unchanged' });
    expect(renameTableInSql('SELECT filme.titel FROM stamm.filme', kino)).toEqual({
      status: 'unchanged',
    });
    expect(renameTableInSql('SELECT * FROM filme_alt', kino)).toEqual({ status: 'unchanged' });
  });

  it.each([
    'SELECT filme FROM filme',
    'SELECT * FROM andere AS filme',
    'WITH filme AS (SELECT 1) SELECT * FROM filme',
    'SELECT filme.titel FROM kino.filme JOIN andere AS filme ON true',
  ])('nicht beweisbar ⇒ blockiert: %s', (sql) => {
    expect(renameTableInSql(sql, kino)).toEqual({ status: 'blocked', reason: 'ambiguous' });
  });

  it('nicht lesbar ⇒ blockiert', () => {
    expect(renameTableInSql('SELEKT * FROM filme', kino)).toEqual({
      status: 'blocked',
      reason: 'parse',
    });
  });

  it('SQL einer anderen App: nur der qualifizierte Verweis', () => {
    const q = { ...kino, qualifiedOnly: true };
    expect(renameTableInSql('SELECT * FROM kino.filme JOIN filme ON true', q)).toEqual({
      status: 'rewritten',
      sql: 'SELECT * FROM kino.kinofilme JOIN filme ON true',
    });
    expect(renameTableInSql('SELECT filme.titel FROM kino.filme', q)).toEqual({
      status: 'rewritten',
      sql: 'SELECT kinofilme.titel FROM kino.kinofilme',
    });
    expect(renameTableInSql('SELECT * FROM filme', q)).toEqual({ status: 'unchanged' });
  });

  it('SQL einer anderen App ohne `schema.tabelle`: unverändert, auch wenn es nicht lesbar ist', () => {
    const q = { ...kino, qualifiedOnly: true };
    // A table of the same name in another schema — deleting `kino` must not report it.
    expect(renameTableInSql('SELEKT * FROM stamm.filme f WHERE f.nr = ${params.nr}', q)).toEqual({
      status: 'unchanged',
    });
    expect(renameTableInSql('SELEKT filme.titel FROM filme', q)).toEqual({ status: 'unchanged' });
    // If it names `kino.filme`, unreadable SQL stays blocked.
    expect(renameTableInSql('SELEKT * FROM kino . "filme"', q)).toEqual({
      status: 'blocked',
      reason: 'parse',
    });
    // Own SQL also means the unqualified `filme` — there it stays with blocking.
    expect(renameTableInSql('SELEKT * FROM stamm.filme', kino)).toEqual({
      status: 'blocked',
      reason: 'parse',
    });
  });
});

describe('Konfiguration: der Name an seiner Form', () => {
  const target = { appId: 1, ...kino };

  it('Datenquelle, Lookups, Feldverweise, Schreibziel — auch tief verschachtelt', () => {
    const config = {
      fields: [{ name: 'film', options: { source: { type: 'record', collection: 'filme' } } }],
      options: { editing: { targetCollection: 'filme' } },
    };
    const ds = {
      type: 'record',
      collection: 'ausleihen',
      lookups: [{ field: 'film', collection: 'filme', as: 'f' }],
    };
    const c = rewriteCollectionName(config, target, { ownerAppId: 1, elementType: 'table' });
    expect(c.value).toEqual({
      fields: [{ name: 'film', options: { source: { type: 'record', collection: 'kinofilme' } } }],
      options: { editing: { targetCollection: 'kinofilme' } },
    });
    expect(c.findings.map((f) => f.path)).toEqual([
      'fields[0].options.source.collection',
      'options.editing.targetCollection',
    ]);
    const d = rewriteCollectionName(ds, target, { ownerAppId: 1, path: 'data_source' });
    expect(d.value.lookups[0]?.collection).toBe('kinofilme');
    expect(d.value.collection).toBe('ausleihen');
  });

  it('ein `collection`-Schlüssel ohne passende Form bleibt (z. B. Wissens-Sammlung eines KI-Schritts)', () => {
    const step = { type: 'ai_generate', collection: 'filme' };
    expect(rewriteCollectionName(step, target, { ownerAppId: 1 }).changed).toBe(false);
  });

  it('Elemente: record-form, Suche (Komma-Liste), SQL; Fragment-Elemente erkennt der Lauf selbst', () => {
    const fragment = {
      elements: [
        {
          element_type: 'record-form',
          config: { collection: 'filme', fields: [{ reference: { collection: 'filme' } }] },
          data_source: null,
        },
        { element_type: 'search', config: { collections: 'ausleihen, filme' } },
        { element_type: 'sql-editor', config: { query: 'SELECT * FROM filme' } },
        { element_type: 'sql-editor', config: { query: 'SELECT * FROM filme', connectorId: 3 } },
      ],
    };
    const r = rewriteCollectionName(fragment, target, { ownerAppId: 1 });
    expect(r.value.elements[0]?.config).toEqual({
      collection: 'kinofilme',
      fields: [{ reference: { collection: 'kinofilme' } }],
    });
    expect(r.value.elements[1]?.config).toEqual({ collections: 'ausleihen, kinofilme' });
    expect(r.value.elements[2]?.config).toEqual({ query: 'SELECT * FROM kinofilme' });
    // External connection: its table `filme` is a different one.
    expect(r.value.elements[3]?.config.query).toBe('SELECT * FROM filme');
  });

  it('Abfrage-Designer: alter Name wird Alias — Ausdrücke bleiben gültig', () => {
    const config = {
      model: {
        from: { table: 'filme' },
        joins: [
          {
            type: 'inner',
            table: 'ausleihen',
            on: [{ left: 'filme.record_key', right: 'ausleihen.film' }],
          },
        ],
        columns: [{ expr: 'filme.titel' }],
        layout: { filme: { x: 0, y: 0 } },
      },
      query: 'SELECT filme.titel FROM filme JOIN ausleihen ON filme.record_key = ausleihen.film',
    };
    const r = rewriteCollectionName(config, target, { ownerAppId: 1, elementType: 'sql-builder' });
    expect(r.value.model.from).toEqual({ table: 'kinofilme', alias: 'filme' });
    expect(r.value.model.columns).toEqual([{ expr: 'filme.titel' }]);
    expect(r.value.query).toBe(
      'SELECT kinofilme.titel FROM kinofilme JOIN ausleihen ON kinofilme.record_key = ausleihen.film'
    );
  });

  it('Aktionen: verschachtelte Schritte, Tokens gemeldet, nicht beweisbares SQL blockiert', () => {
    const action = {
      steps: [
        {
          type: 'for_each',
          steps: [
            { type: 'upsert_record', collection: 'filme', data: {} },
            { type: 'query_records', collection: '${vars.ziel}', resultKey: 'r' },
            { type: 'write', query: 'UPDATE filme SET filme = 1' },
            { type: 'query', query: 'SELECT * FROM filme', connectorId: 2, resultKey: 'x' },
          ],
        },
      ],
    };
    const r = rewriteCollectionName(action, target, { ownerAppId: 1, path: 'config' });
    expect(r.findings).toEqual([
      { path: 'config.steps[0].steps[0].collection', kind: 'rewritten' },
      { path: 'config.steps[0].steps[1].collection', kind: 'token' },
      {
        path: 'config.steps[0].steps[2].query',
        kind: 'blocked',
        reason: 'ambiguous',
        sql: true,
      },
    ]);
  });

  it('Workflow: nur Schritte mit dieser Ziel-App; in fremdem SQL nur qualifiziert', () => {
    const wf = {
      steps: [
        { type: 'upsert_record', targetAppId: 1, collection: 'filme', data: {} },
        { type: 'upsert_record', targetAppId: 2, collection: 'filme', data: {} },
        {
          type: 'query',
          targetAppId: 2,
          query: 'SELECT * FROM filme JOIN kino.filme k ON true',
          resultKey: 'r',
        },
      ],
    };
    const r = rewriteCollectionName(wf, target, { ownerAppId: null });
    expect(r.value.steps.map((s) => s.collection ?? s.query)).toEqual([
      'kinofilme',
      'filme',
      'SELECT * FROM filme JOIN kino.kinofilme k ON true',
    ]);
  });

  it('qualifizierter Name (Freigabe, ADR 0236) wandert in jeder App mit', () => {
    const fremd = {
      data_source: { type: 'record', collection: 'kino.filme' },
      config: { options: { editing: { targetCollection: 'kino.filme' } } },
    };
    const r = rewriteCollectionName(fremd, target, { ownerAppId: 2 });
    expect(r.value).toEqual({
      data_source: { type: 'record', collection: 'kino.kinofilme' },
      config: { options: { editing: { targetCollection: 'kino.kinofilme' } } },
    });
    // Another schema with the same table name stays.
    const anders = { type: 'record', collection: 'stamm.filme' };
    expect(rewriteCollectionName(anders, target, { ownerAppId: 2 }).changed).toBe(false);
  });

  it('nichts gefunden ⇒ dasselbe Objekt, unverändert', () => {
    const config = { collection: 'andere' };
    const r = rewriteCollectionName(config, target, { ownerAppId: 1, elementType: 'record-form' });
    expect(r).toEqual({ value: config, changed: false, findings: [] });
    expect(r.value).toBe(config);
  });
});

describe('Rückgabe einer Version von vor dem Umbenennen (E5b-1)', () => {
  const target = { appId: 1, ...kino };
  const bundle = {
    recordSchemas: [
      { collection: 'filme', fields: [] },
      { collection: 'ausleihen', fields: [{ name: 'film', reference: { collection: 'filme' } }] },
    ],
    savedQueries: [{ name: 'krimis', sql: "SELECT * FROM filme WHERE genre = 'Krimi'" }],
    pages: [
      {
        elements: [
          {
            element_type: 'table',
            config: {},
            data_source: { type: 'record', collection: 'filme' },
          },
        ],
      },
    ],
  };

  it('übersetzt Schema, Verweise, gespeicherte Abfragen und Seiten', () => {
    const r = renameInBundle(bundle, target);
    expect(r.bundle.recordSchemas?.map((s) => s.collection)).toEqual(['kinofilme', 'ausleihen']);
    expect(r.bundle.recordSchemas?.[1]?.fields).toEqual([
      { name: 'film', reference: { collection: 'kinofilme' } },
    ]);
    expect(r.bundle.savedQueries?.[0]?.sql).toBe("SELECT * FROM kinofilme WHERE genre = 'Krimi'");
    expect(r.bundle.pages).toEqual([
      {
        elements: [
          {
            element_type: 'table',
            config: {},
            data_source: { type: 'record', collection: 'kinofilme' },
          },
        ],
      },
    ]);
  });
});

describe('Zuordnungen in ihrer Reihenfolge (translateRenamedCollections)', () => {
  const run = async (renames: Array<[string, string]>, names: string[]) => {
    poolQuery.mockResolvedValueOnce({
      rows: renames.map(([old_name, new_name]) => ({ old_name, new_name, db_schema: 'kino' })),
    });
    const out = await translateRenamedCollections(1, {
      recordSchemas: names.map((collection) => ({ collection, fields: [] })),
    } as never);
    return out.recordSchemas?.map((s) => s.collection);
  };

  it('Kette a → b → c', async () => {
    expect(
      await run(
        [
          ['filme', 'kinofilme'],
          ['kinofilme', 'filmarchiv'],
        ],
        ['filme']
      )
    ).toEqual(['filmarchiv']);
  });

  it('Tausch über einen Zwischennamen', async () => {
    expect(
      await run(
        [
          ['a', 'tmp'],
          ['b', 'a'],
          ['tmp', 'b'],
        ],
        ['a', 'b']
      )
    ).toEqual(['b', 'a']);
  });

  it('ein Stand von nach dem Umbenennen bleibt — auch mit neuer Tabelle unter dem alten Namen', async () => {
    expect(await run([['filme', 'kinofilme']], ['filme', 'kinofilme'])).toEqual([
      'filme',
      'kinofilme',
    ]);
  });
});
