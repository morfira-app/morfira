import { describe, expect, it, vi } from 'vitest';
import { collectionSchemaIssues, type CollectionSchemaInput } from '@morfira/zod-schemas';

import {
  ALL_ROWS,
  namesProtectedSchema,
  rowScopeSql,
  runWithRowScope,
  setProtectedSchemas,
  withApp,
  withRowScope,
} from '../db/row-scope.js';
import {
  collectionMetaJson,
  collectionRowAccess,
  keepRowAccess,
} from '../services/records/collection-meta.js';

/**
 * Row rules (ADR 0625) — what can be checked without a database: the statement that tells the
 * database who is asking, the connection that sends it at `BEGIN`, and the rule in the schema row.
 * Whether Postgres then shows the right rows is `zeilenregeln-pg.test.ts`.
 */

describe('rowScopeSql', () => {
  it('sets every setting a rule reads — empty where the scope has nothing (C3)', () => {
    const sql = rowScopeSql(undefined);
    expect(sql).toContain("set_config('morfira.zeile_alle', '', true)");
    expect(sql).toContain("set_config('morfira.zeile_login', '', true)");
    expect(sql).toMatch(/^SET LOCAL jit = off; SELECT /);
  });

  it('names the app in each per-app setting and lowers the login', () => {
    const sql = rowScopeSql(
      withApp({ all: false, login: ' Anna ', apps: new Map() }, 7, {
        all: false,
        self: 'm-anna',
        roles: ['geselle', 'buero'],
      })
    );
    expect(sql).toContain("set_config('morfira.zeile_login', 'anna', true)");
    expect(sql).toContain("set_config('morfira.zeile_ich_7', 'm-anna', true)");
    expect(sql).toContain("set_config('morfira.zeile_rollen_7', 'geselle,buero', true)");
    expect(sql).toContain("set_config('morfira.zeile_alle_7', '', true)");
  });

  it('sees everything for the instance admin and runs without a human', () => {
    expect(rowScopeSql(ALL_ROWS)).toContain("set_config('morfira.zeile_alle', '1', true)");
  });

  it('keeps data out of the statement text: quotes are escaped, odd role names dropped', () => {
    const sql = rowScopeSql(
      withApp(undefined, 3, {
        all: false,
        self: "x', true), set_config('morfira.zeile_alle', '1",
        roles: ['a,b', 'ok'],
      })
    );
    expect(sql).not.toContain("set_config('morfira.zeile_alle', '1', true)");
    expect(sql).toContain("set_config('morfira.zeile_rollen_3', 'ok', true)");
  });
});

describe('withRowScope', () => {
  const client = () => {
    const query = vi.fn(async (..._args: unknown[]) => ({ rows: [] }));
    const release = vi.fn();
    return { query, release, c: { query, release } as never };
  };

  it('sends the scope with BEGIN in the same round trip, once a schema is protected', async () => {
    setProtectedSchemas(['crm']);
    const { query, c } = client();
    const k = withRowScope(c) as unknown as { query: (t: string) => Promise<unknown> };
    await runWithRowScope(withApp(undefined, 5, { all: true, roles: [] }), () => k.query('BEGIN'));
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]![0])).toMatch(
      /^BEGIN; SET LOCAL jit = off; SELECT .*zeile_alle_5', '1'/
    );
    await k.query('SELECT 1');
    expect(query.mock.calls[1]![0]).toBe('SELECT 1');
  });

  it('leaves the connection as it was on release', async () => {
    setProtectedSchemas(['crm']);
    const { query, release, c } = client();
    const k = withRowScope(c) as unknown as { query: unknown; release: () => void };
    k.release();
    expect(release).toHaveBeenCalledOnce();
    expect(k.query).toBe(query);
  });

  it('changes nothing while no table carries a rule', async () => {
    setProtectedSchemas([]);
    const { query, c } = client();
    await (withRowScope(c) as unknown as { query: (t: string) => Promise<unknown> }).query('BEGIN');
    expect(query.mock.calls[0]![0]).toBe('BEGIN');
  });

  it('recognises a statement on a protected schema by its quoted name', () => {
    setProtectedSchemas(['crm']);
    expect(namesProtectedSchema('SELECT * FROM "crm"."kunden"')).toBe(true);
    expect(namesProtectedSchema('SELECT * FROM "crm2"."kunden"')).toBe(false);
    expect(namesProtectedSchema('SELECT * FROM app.application')).toBe(false);
  });
});

describe('the rule in the schema row', () => {
  const regel = { see: { own: { field: 'mitarbeiter' }, roles: ['buero'] } };

  it('is stored only when it restricts something — `see: {}` removes it', () => {
    expect(JSON.parse(collectionMetaJson({ rowAccess: regel }))).toEqual({ rowAccess: regel });
    expect(JSON.parse(collectionMetaJson({ rowAccess: { see: {} } }))).toEqual({});
    expect(collectionRowAccess({ rowAccess: { see: {} } })).toBeUndefined();
    expect(collectionRowAccess({ rowAccess: regel })).toEqual(regel);
  });

  it('stays when a path does not name it, and follows a renamed field', () => {
    const ohne: CollectionSchemaInput = { fields: [] };
    const entfernt: CollectionSchemaInput = { fields: [], rowAccess: { see: {} } };
    expect(keepRowAccess(regel, ohne, [{ from: 'mitarbeiter', to: 'person' }]).rowAccess).toEqual({
      see: { own: { field: 'person' }, roles: ['buero'] },
    });
    expect(keepRowAccess(regel, entfernt).rowAccess).toEqual({
      see: {},
    });
  });

  it('names a field that exists and can name a person', () => {
    const codes = (rowAccess: unknown, type = 'number') =>
      collectionSchemaIssues({ fields: [{ name: 'x', type } as never], rowAccess } as never).map(
        (i) => i.code
      );
    expect(codes({ see: { own: { field: 'y' } } })).toContain('row_access_unknown_field');
    expect(codes({ see: { own: { field: 'x' } } })).toContain('row_access_field_type');
    expect(codes({ see: { own: { field: 'x' } } }, 'text')).toEqual([]);
    expect(codes({ see: { roles: ['a', 'a'] } }, 'text')).toContain('row_access_duplicate_role');
  });

  it('keeps both places and the inherited field, and follows renames in each (ADR 0628)', () => {
    const beide = {
      see: { inherit: { field: 'projekt' } },
      change: { own: { field: 'mitarbeiter' }, roles: ['leitung'] },
    };
    expect(JSON.parse(collectionMetaJson({ rowAccess: beide }))).toEqual({ rowAccess: beide });
    // A `change` place that restricts nothing is not stored.
    expect(
      JSON.parse(collectionMetaJson({ rowAccess: { see: { roles: ['a'] }, change: {} } }))
    ).toEqual({ rowAccess: { see: { roles: ['a'] } } });
    // `change` alone is a rule: everyone sees, only some change.
    expect(collectionRowAccess({ rowAccess: { see: {}, change: { roles: ['a'] } } })).toEqual({
      see: {},
      change: { roles: ['a'] },
    });
    expect(
      keepRowAccess(beide, { fields: [] } as CollectionSchemaInput, [
        { from: 'projekt', to: 'vorhaben' },
        { from: 'mitarbeiter', to: 'person' },
      ]).rowAccess
    ).toEqual({
      see: { inherit: { field: 'vorhaben' } },
      change: { own: { field: 'person' }, roles: ['leitung'] },
    });
  });

  it('inherits only through a reference, and checks the change field like the own one', () => {
    const codes = (rowAccess: unknown, type = 'number') =>
      collectionSchemaIssues({ fields: [{ name: 'x', type } as never], rowAccess } as never).map(
        (i) => i.code
      );
    expect(codes({ see: { inherit: { field: 'x' } } }, 'text')).toContain(
      'row_access_inherit_type'
    );
    expect(codes({ see: { inherit: { field: 'y' } } }, 'reference')).toContain(
      'row_access_unknown_field'
    );
    expect(codes({ see: {}, change: { own: { field: 'x' } } })).toContain('row_access_field_type');
    expect(codes({ see: {}, change: { roles: ['a', 'a'] } })).toContain(
      'row_access_duplicate_role'
    );
  });
});
