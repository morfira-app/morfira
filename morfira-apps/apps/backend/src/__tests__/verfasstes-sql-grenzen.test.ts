import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { PoolClient } from 'pg';

/**
 * GUARD for ADR 0204 — authored SQL reaches only what it should read (immediate measures for
 * findings I1–I5). Until per-app roles draw the boundary in the database, every
 * query runs as superuser; these tests pin down the places where that lay open until then:
 *
 * - I1: the AI context source `schema` read samples from the **whole** platform DB,
 * - I2: the platform DB's catalog was open to every editor,
 * - I3: server functions like `set_config(…, false)` got through the read check,
 * - I4: the action step `query` ran unchecked and writable,
 * - I5: the token catalog never got a field.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const introspectSchema = vi.fn();
vi.mock('../services/schema-introspect.js', () => ({ introspectSchema }));

const createChatMessage = vi.fn();
vi.mock('../services/ai/llm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createChatMessage,
  isAiConfigured: vi.fn().mockResolvedValue(true),
}));

const runDataSourceQuery = vi.fn();
vi.mock('../services/data-source.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runDataSourceQuery,
}));

const { assertReadOnly, findDeniedFunctionCall } = await import('../services/connectors/guards.js');
await import('../services/actions/steps.js'); // registers the handlers
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { runChat } = await import('../services/ai/chat.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const tokenFor = (isAdmin: boolean) =>
  signToken({
    userId: isAdmin ? 1 : 2,
    username: isAdmin ? 'admin' : 'editorin',
    displayName: isAdmin ? 'Admin' : 'Editorin',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

beforeEach(() => {
  queryMock.mockReset();
  introspectSchema.mockReset();
  createChatMessage.mockReset();
  runDataSourceQuery.mockReset();
  // RBAC: the editor has the role `editor` on the app; everything else stays empty.
  queryMock.mockImplementation((sql: string) => {
    if (/application_user_role/i.test(sql)) {
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('I3 — gesperrte Server-Funktionen in Leseabfragen', () => {
  it.each([
    ["SELECT set_config('role', 'postgres', false)", 'set_config'],
    ["SELECT pg_catalog.set_config('statement_timeout', '0', false)", 'set_config'],
    ["SELECT \"set_config\"('role', 'x', false)", 'set_config'],
    ["SELECT set_config /* getarnt */ ('role', 'x', false)", 'set_config'],
    ["SELECT pg_read_file('/etc/passwd')", 'pg_read_file'],
    ["SELECT * FROM pg_ls_dir('.')", 'pg_ls_dir'],
    ["SELECT query_to_xml('select 1', true, false, '')", 'query_to_xml'],
    ['SELECT PG_ADVISORY_LOCK(1)', 'pg_advisory_lock'],
    ["SELECT LOAD_FILE('/etc/passwd')", 'load_file'],
  ])('erkennt %s', (sql, fn) => {
    expect(findDeniedFunctionCall(sql)).toBe(fn);
    expect(() => assertReadOnly(sql)).toThrow(new RegExp(fn));
  });

  it.each([
    "SELECT * FROM t WHERE notiz = 'set_config(role)'",
    'SELECT set_config FROM einstellungen', // column, not a call
    '-- set_config(x)\nSELECT 1',
    "SELECT current_setting('search_path')",
    'SELECT k.name, SUM(a.betrag) FROM kunden k JOIN auftraege a ON a.kunde = k.id GROUP BY k.name',
  ])('lässt die legitime Abfrage %s durch', (sql) => {
    expect(findDeniedFunctionCall(sql)).toBeNull();
    expect(() => assertReadOnly(sql)).not.toThrow();
  });
});

describe('I4 — der Aktions-Schritt query liest nur', () => {
  const ctx = () => {
    const context = buildSystemContextTree({ appId: 7, username: 'tester' });
    const client = { query: vi.fn().mockResolvedValue({ rows: [{ n: 1 }] }) };
    return {
      client,
      step: {
        context,
        vars: {},
        isAdmin: true,
        dryRun: true,
        signal: new AbortController().signal,
        client: client as unknown as PoolClient,
        events: [],
        notifications: [],
        artifacts: [],
        invokeStack: [1],
      },
    };
  };

  it('weist Schreiben ab — auch im Probelauf, bevor die Datenbank es sieht', async () => {
    const { client, step } = ctx();
    const handler = getStepHandler('query')!;
    await expect(
      handler({ type: 'query', query: 'DELETE FROM app.application_record' } as never, step)
    ).rejects.toThrow(/Only SELECT\/WITH/);
    await expect(
      handler({ type: 'query', query: "SELECT set_config('role','x',false)" } as never, step)
    ).rejects.toThrow(/set_config/);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('führt eine Leseabfrage auf dem Lauf-Client aus', async () => {
    const { client, step } = ctx();
    const out = await getStepHandler('query')!(
      { type: 'query', query: 'SELECT 1 AS n' } as never,
      step
    );
    // Without per-app roles the step first queries the app's schema (search path, ADR 0497).
    expect(client.query).toHaveBeenLastCalledWith('SELECT 1 AS n', []);
    expect(out).toEqual({ output: [{ n: 1 }] });
  });
});

// ADR 0220: action queries — UPDATE/DELETE without WHERE (and TRUNCATE) only with explicit confirmation.
describe('write: alle Zeilen nur mit Bestätigung', () => {
  const step = (dryRun: boolean) => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 3 }) };
    return {
      client,
      ctx: {
        context: buildSystemContextTree({ appId: 7, username: 'tester' }),
        vars: {},
        isAdmin: true,
        dryRun,
        signal: new AbortController().signal,
        client: client as unknown as PoolClient,
        events: [],
        notifications: [],
        artifacts: [],
        invokeStack: [1],
      },
    };
  };

  it.each([true, false])('lehnt DELETE ohne WHERE ab (Probelauf: %s)', async (dryRun) => {
    const { client, ctx } = step(dryRun);
    await expect(
      getStepHandler('write')!({ type: 'write', query: 'DELETE FROM filme' } as never, ctx)
    ).rejects.toThrow(/ALL rows/);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('führt es mit allRows aus — und eine Anweisung mit Bedingung ohnehin', async () => {
    const a = step(false);
    await expect(
      getStepHandler('write')!(
        { type: 'write', query: 'UPDATE filme SET disk = 1', allRows: true } as never,
        a.ctx
      )
    ).resolves.toEqual({ output: 3 });
    const b = step(false);
    await expect(
      getStepHandler('write')!(
        { type: 'write', query: 'DELETE FROM filme WHERE nr = ${vars.nr}' } as never,
        b.ctx
      )
    ).resolves.toEqual({ output: 3 });
  });
});

describe('I2 — der Katalog der Plattform-DB ist Administratoren vorbehalten', () => {
  it('verweigert ihn einer Editorin ohne Connector', async () => {
    const res = await request(app)
      .get('/api/apps/7/schema')
      .set('Authorization', `Bearer ${tokenFor(false)}`);
    expect(res.status).toBe(403);
    expect(introspectSchema).not.toHaveBeenCalled();
  });

  it('liefert ihn einer Editorin für einen Connector der App — über ihr SQL-Element (ADR 0279)', async () => {
    introspectSchema.mockResolvedValueOnce({ tables: [], foreignKeys: [] });
    queryMock.mockImplementation((sql: string) => {
      if (/application_user_role/i.test(sql)) {
        return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
      }
      if (/application_page_element/i.test(sql)) {
        const el = { id: 9, element_type: 'sql-editor', config: { connectorId: 3 }, ref_name: 's' };
        return Promise.resolve({ rows: [el], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .get('/api/apps/7/schema?connectorId=3&pageId=4&elementId=9')
      .set('Authorization', `Bearer ${tokenFor(false)}`);
    expect(res.status).toBe(200);
    expect(introspectSchema).toHaveBeenCalledWith(7, 3);
  });

  it('liefert ihn dem Administrator lokal', async () => {
    introspectSchema.mockResolvedValueOnce({ tables: [], foreignKeys: [] });
    const res = await request(app)
      .get('/api/apps/7/schema')
      .set('Authorization', `Bearer ${tokenFor(true)}`);
    expect(res.status).toBe(200);
  });
});

describe('I1 — die KI-Kontextquelle schema liest nur die Tabellen der eigenen App', () => {
  it('nimmt Felder und Beispielzeilen aus dem Record-Store, nie aus dem Katalog', async () => {
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      // Resolution of the collection table (ADR 0211): schema row including the own app's schema.
      if (/JOIN app\.application_record_schema/i.test(sql)) {
        expect(params[0]).toBe(7);
        return Promise.resolve({
          rows: [
            {
              db_schema: 'kino',
              collection: 'filme',
              fields: [{ name: 'titel', type: 'text' }],
              key_field: null,
            },
          ],
        });
      }
      if (/FROM app\.application_record_schema/i.test(sql)) {
        expect(params[0]).toBe(7);
        return Promise.resolve({
          rows: [
            {
              collection: 'filme',
              fields: [{ name: 'titel', type: 'text' }],
              key_field: null,
            },
          ],
        });
      }
      // The rows come from the table in this app's schema — never from the catalog.
      if (/FROM "kino"\."filme"/i.test(sql)) {
        return Promise.resolve({
          rows: [
            {
              record_key: 'f1',
              data: { titel: 'Metropolis' },
              created_at: '2026-01-01',
              updated_at: '2026-01-01',
            },
          ],
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    createChatMessage.mockResolvedValueOnce({ text: 'ok' });

    await runChat({
      contextSources: [{ type: 'schema', label: 'Daten', maxRows: 2 }],
      messages: [{ role: 'user', content: 'Was gibt es?' }],
      context: buildSystemContextTree({ appId: 7, username: 'betrachter' }),
    });

    const system = (createChatMessage.mock.calls[0]?.[0] as { system: string }).system;
    expect(system).toContain('**filme**: titel (text)');
    expect(system).toContain('Metropolis');
    expect(introspectSchema).not.toHaveBeenCalled();
    expect(runDataSourceQuery).not.toHaveBeenCalled();
  });
});

describe('I5 — der Token-Katalog liefert die Felder der Tabellen', () => {
  it('nennt die Schema-Felder je Collection', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (/FROM app\.application_record_schema/i.test(sql)) {
        return Promise.resolve({
          rows: [
            {
              collection: 'filme',
              fields: [
                { name: 'titel', type: 'text' },
                { name: 'nr', type: 'number' },
              ],
              key_field: 'nr',
            },
          ],
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .get('/api/admin/apps/7/token-catalog')
      .set('Authorization', `Bearer ${tokenFor(true)}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('titel');
    expect(JSON.stringify(res.body)).toContain('"nr"');
  });
});
