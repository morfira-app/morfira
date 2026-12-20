import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * GUARD for ADR 0269 — renaming an app. Paths move only where they point at the app; the
 * schema moves as a qualifier through configuration and SQL; and the writes do not
 * overwrite each other when an element carries both (found in the test run: the path search wrote from the
 * old state and restored the old SQL).
 */

interface Element {
  id: number;
  app_id: number;
  element_type: string;
  ref_name: string;
  config: unknown;
  data_source: unknown;
}

const db = {
  element: null as Element | null,
  log: [] as string[],
};

const fakeClient = {
  release: vi.fn(),
  query: vi.fn(async (sql: string, params: unknown[] = []) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    db.log.push(text.slice(0, 60));
    if (text.includes('FOR UPDATE')) return { rows: [{ slug: 'kino', db_schema: 'kino' }] };
    if (text.startsWith('SELECT EXISTS')) return { rows: [{ taken: false }] };
    if (text === 'SELECT id, name FROM app.application') {
      return {
        rows: [
          { id: 1, name: 'Kino' },
          { id: 2, name: 'Stamm' },
        ],
      };
    }
    if (text.includes('FROM app.application_page_element') && db.element) {
      return { rows: [{ ...db.element, page_id: 1, page_name: 'Übersicht', name: 'filmliste' }] };
    }
    if (text.startsWith('UPDATE app.application_page_element') && db.element) {
      db.element = {
        ...db.element,
        config: JSON.parse(params[1] as string),
        data_source: params[2] == null ? null : JSON.parse(params[2] as string),
      };
    }
    return { rows: [], rowCount: 0 };
  }),
};

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(async () => fakeClient), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  forgetAppSchema: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../db/app-pools.js', () => ({
  appRolesEnabled: () => false,
  appRoleName: (s: string, k: string) => `${s}__${k}`,
  appRolePassword: () => 'pw',
  closeAppPools: vi.fn(async () => undefined),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));

const { renameApp, rewritePaths } = await import('../services/app-rename.js');
const { rewriteCollectionName } = await import('../services/records/collection-rename.js');

describe('Feste Pfade auf die App', () => {
  it.each([
    ['/kino', '/lichtspiel'],
    ['/kino/film?id=${row.id}', '/lichtspiel/film?id=${row.id}'],
    ['/kino#oben', '/lichtspiel#oben'],
    ['Siehe [Kino](/kino/start).', 'Siehe [Kino](/lichtspiel/start).'],
  ])('%s', (from, to) => {
    expect(rewritePaths({ to: from }, 'kino', 'lichtspiel')).toEqual({
      value: { to },
      hits: 1,
      vorher: [from],
    });
  });

  it.each(['/kinoabend', 'kino/film', 'https://example.org/kino/film', 'Das /kino ist zu'])(
    'lässt %s stehen',
    (value) => {
      expect(rewritePaths({ to: value }, 'kino', 'lichtspiel').hits).toBe(0);
    }
  );
});

describe('Schema als Qualifizierer in der Konfiguration', () => {
  const t = { kind: 'schema' as const, appId: 1, from: 'kino', to: 'lichtspiel' };

  it('Collection-Namen, Suchlisten, Verweise und Abfrage-Designer', () => {
    const config = {
      collection: 'kino.filme',
      collections: 'notizen, kino.filme',
      fields: [{ name: 'film', reference: { collection: 'kino.filme' } }],
      model: { from: { schema: 'kino', table: 'filme' }, joins: [{ schema: 'stamm', table: 'x' }] },
    };
    const res = rewriteCollectionName(config, t, { ownerAppId: 2, elementType: 'search' });
    expect(res.value.collections).toBe('notizen, lichtspiel.filme');
    expect(res.value.fields[0]!.reference.collection).toBe('lichtspiel.filme');

    const form = rewriteCollectionName({ collection: 'kino.filme' }, t, {
      ownerAppId: 2,
      elementType: 'record-form',
    });
    expect(form.value.collection).toBe('lichtspiel.filme');

    const builder = rewriteCollectionName({ model: config.model }, t, {
      ownerAppId: 2,
      elementType: 'sql-builder',
    });
    expect(builder.value.model).toEqual({
      from: { schema: 'lichtspiel', table: 'filme' },
      joins: [{ schema: 'stamm', table: 'x' }],
    });
  });

  it('unqualifizierte Namen bleiben — sie meinen die eigene Tabelle über den Suchpfad', () => {
    const res = rewriteCollectionName({ type: 'record', collection: 'filme' }, t, {
      ownerAppId: 1,
    });
    expect(res.changed).toBe(false);
  });
});

describe('renameApp', () => {
  beforeEach(() => {
    db.log = [];
    db.element = {
      id: 7,
      app_id: 2,
      element_type: 'table',
      ref_name: 'filmliste',
      config: { rowActions: [{ action: { type: 'navigate', to: '/kino/film' } }] },
      data_source: { type: 'sql', query: 'SELECT f.titel FROM kino.filme f' },
    };
  });

  it('der Plan führt Schema- und Pfad-Fund desselben Elements zusammen', async () => {
    const plan = await renameApp(
      1,
      { slug: 'lichtspiel', dbSchema: 'lichtspiel', dryRun: true },
      { username: 'admin' }
    );
    expect(plan.usages).toHaveLength(1);
    expect(plan.usages[0]!.findings.map((f) => f.path)).toEqual(['data_source.query', 'path']);
    expect(db.log).toContain('ROLLBACK');
    expect(db.element!.data_source).toEqual({
      type: 'sql',
      query: 'SELECT f.titel FROM kino.filme f',
    });
  });

  it('schreibt beides — der Pfad überdeckt das umgeschriebene SQL nicht', async () => {
    await renameApp(1, { slug: 'lichtspiel', dbSchema: 'lichtspiel' }, { username: 'admin' });
    expect(db.element!.data_source).toEqual({
      type: 'sql',
      query: 'SELECT f.titel FROM lichtspiel.filme f',
    });
    expect(db.element!.config).toEqual({
      rowActions: [{ action: { type: 'navigate', to: '/lichtspiel/film' } }],
    });
    const rename = db.log.findIndex((l) => l.startsWith('ALTER SCHEMA "kino" RENAME'));
    const slug = db.log.findIndex((l) => l.startsWith('UPDATE app.application SET slug'));
    expect(rename).toBeGreaterThan(-1);
    expect(slug).toBeGreaterThan(rename);
    expect(db.log.at(-1)).toBe('COMMIT');
  });

  it('nichts zu tun ist ein Fehler, kein stiller Erfolg', async () => {
    await expect(
      renameApp(1, { slug: 'kino', dbSchema: 'kino' }, { username: 'admin' })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
