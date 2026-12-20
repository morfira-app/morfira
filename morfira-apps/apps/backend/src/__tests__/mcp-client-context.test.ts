import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Spike V1: the client-context end-to-end run.
 *
 * Proves the three promises that make the difference between “our agent reads” and “a third-party
 * project reads”: the account is resolved, it limits (scope + app allowlist), and every call leaves
 * a trace, without the data that was read ending up in the log.
 */

// SQL-text-based mock (more robust than call order); same pattern as mcp-read-tools.
let clientRow: Record<string, unknown> | undefined;
let optInValue = 'true';
const auditInserts: unknown[][] = [];
const touchCalls: unknown[][] = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.mcp_client')) return { rows: clientRow ? [clientRow] : [] };
  if (s.includes('UPDATE app.mcp_client')) {
    touchCalls.push(params ?? []);
    return { rows: [] };
  }
  if (s.includes('INSERT INTO app.audit_log')) {
    auditInserts.push(params ?? []);
    return { rows: [] };
  }
  if (s.includes('FROM app.application WHERE slug')) {
    const slug = params?.[0];
    return { rows: slug === 'missing' ? [] : [{ id: 1 }] };
  }
  if (s.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: optInValue }] };
  // Resolution of the collection table (ADR 0211) and reading from it.
  if (s.includes('JOIN app.application_record_schema')) {
    return {
      rows: [
        {
          db_schema: 'demo',
          collection: 'kontakte',
          fields: [{ name: 'email', type: 'text' }],
          key_field: null,
        },
      ],
    };
  }
  if (s.includes('FROM "demo"."kontakte"')) {
    return {
      rows: [
        {
          record_key: 'r1',
          data: { email: 'geheim@kunde.de' },
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    };
  }
  return { rows: [] };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { resolveMcpClient, hashToken, SCOPE_RECORDS_READ, SCOPE_CONNECTORS_READ } =
  await import('../mcp/client.js');
const { queryRecordsTool } = await import('../mcp/read-tools.js');
const { resolveOptInApp } = await import('../mcp/opt-in.js');

beforeEach(() => {
  clientRow = undefined;
  optInValue = 'true';
  auditInserts.length = 0;
  touchCalls.length = 0;
  queryMock.mockClear();
});

const CLIENT = {
  id: 7,
  name: 'crm-team',
  scopes: [SCOPE_RECORDS_READ],
  appIds: [],
  fachrolle: null,
  verantwortlich: null,
  person: null,
};

describe('resolveMcpClient', () => {
  it('löst ein gültiges Token zu einem benannten Zugang auf', async () => {
    clientRow = { id: 7, name: 'crm-team', scopes: [SCOPE_RECORDS_READ], app_ids: [] };
    const client = await resolveMcpClient('Bearer geheim');
    expect(client).toEqual({
      id: 7,
      name: 'crm-team',
      scopes: [SCOPE_RECORDS_READ],
      appIds: [],
      fachrolle: null,
      verantwortlich: null,
      person: null,
    });
  });

  it('ein an eine Fachrolle gebundener Zugang trägt nur actions:invoke (ADR 0331)', async () => {
    clientRow = {
      id: 8,
      name: 'baustelle',
      scopes: [SCOPE_RECORDS_READ, 'actions:invoke'],
      app_ids: [3],
      fachrolle: 'geselle',
    };
    const client = await resolveMcpClient('Bearer geheim');
    expect(client).toMatchObject({ scopes: ['actions:invoke'], fachrolle: 'geselle' });
  });

  it('sucht über den Hash, nie über das Klartext-Token', async () => {
    clientRow = { id: 7, name: 'crm-team', scopes: [], app_ids: [] };
    await resolveMcpClient('Bearer geheim');
    const lookup = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM app.mcp_client'));
    expect(lookup?.[1]).toEqual([hashToken('geheim')]);
    expect(JSON.stringify(lookup?.[1])).not.toContain('geheim');
  });

  it('weist ab, wenn kein Zugang passt (entzogen, abgelaufen, unbekannt)', async () => {
    clientRow = undefined;
    expect(await resolveMcpClient('Bearer weg')).toBeNull();
  });

  it('weist ohne und mit kaputtem Authorization-Header ab', async () => {
    expect(await resolveMcpClient(undefined)).toBeNull();
    expect(await resolveMcpClient('Basic abc')).toBeNull();
    expect(await resolveMcpClient('Bearer ')).toBeNull();
  });

  it('schreibt last_used_at fort — gedrosselt, nicht bei jedem Aufruf', async () => {
    clientRow = { id: 7, name: 'crm-team', scopes: [], app_ids: [] };
    await resolveMcpClient('Bearer geheim');
    const update = queryMock.mock.calls.find((c) => String(c[0]).includes('UPDATE app.mcp_client'));
    // The throttling sits in the WHERE condition, not in process state.
    expect(String(update?.[0])).toContain("interval '1 minute'");
  });
});

describe('App-Positivliste (Betreiber-Entscheidung zusätzlich zum App-Opt-in)', () => {
  it('lässt eine zugewiesene App durch', async () => {
    const r = await resolveOptInApp('demo', { ...CLIENT, appIds: [1] });
    expect(r).toEqual({ ok: true, id: 1 });
  });

  it('weist eine nicht zugewiesene App als forbidden ab — nicht als disabled', async () => {
    const r = await resolveOptInApp('demo', { ...CLIENT, appIds: [42] });
    expect(r).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('leere Positivliste heißt: alle Apps mit Opt-in', async () => {
    const r = await resolveOptInApp('demo', { ...CLIENT, appIds: [] });
    expect(r).toEqual({ ok: true, id: 1 });
  });

  it('das App-Opt-in bleibt die erste Hürde — auch für einen zugewiesenen Zugang', async () => {
    optInValue = 'false';
    const r = await resolveOptInApp('demo', { ...CLIENT, appIds: [1] });
    expect(r).toEqual({ ok: false, reason: 'disabled' });
  });
});

describe('queryRecordsTool mit Zugang', () => {
  it('verweigert ohne den passenden Scope', async () => {
    const out = await queryRecordsTool(
      { app: 'demo', collection: 'kontakte' },
      { ...CLIENT, scopes: [SCOPE_CONNECTORS_READ] }
    );
    expect(out.isError).toBe(true);
    expect(out.content[0]?.text).toContain(SCOPE_RECORDS_READ);
    // No scope ⇒ not read at all: neither the table resolved nor read from it.
    expect(
      queryMock.mock.calls.some((c) =>
        /application_record_schema|FROM "demo"\."kontakte"/.test(String(c[0]))
      )
    ).toBe(false);
  });

  it('liest mit Scope und protokolliert den Aufruf', async () => {
    const out = await queryRecordsTool({ app: 'demo', collection: 'kontakte' }, CLIENT);
    expect(out.isError).toBeUndefined();
    expect(auditInserts).toHaveLength(1);
    const params = auditInserts[0] as unknown[];
    // One notation for reading and action: name and identifier (ADR 0420, E9).
    expect(params).toContain('mcp:crm-team#7');
    expect(params).toContain('mcp_read');
    expect(params).toContain('apps_query_records');
  });

  it('schreibt Kennzahlen ins Protokoll, nicht die gelesenen Daten', async () => {
    await queryRecordsTool({ app: 'demo', collection: 'kontakte' }, CLIENT);
    const params = auditInserts[0] as unknown[];
    // `logAudit` stores `before`/`after` as JSON text (columns $6/$7).
    expect(params[5]).toBeNull();
    const after = JSON.parse(String(params[6])) as Record<string, unknown>;
    // Plus the identifier of the account; names are not unique (review MCP S-34).
    expect(after).toEqual({ rows: 1, ms: expect.any(Number), truncated: false, clientId: 7 });
    // The value that was read must appear nowhere in the entry, not even escaped.
    expect(JSON.stringify(params)).not.toContain('geheim@kunde.de');
  });

  it('ein Zugang ohne jeden Scope kann nichts — auch nicht lesen', async () => {
    // The transitional state from spike V1 (a call without an account was possible) is over: the
    // parameter is mandatory, and a call without it does not even compile. What remains is the account
    // to which the operator has assigned nothing, and that one has to run into nothing, not into the open.
    const out = await queryRecordsTool(
      { app: 'demo', collection: 'kontakte' },
      {
        ...CLIENT,
        scopes: [],
      }
    );
    expect(out.isError).toBe(true);
    expect(auditInserts).toHaveLength(0);
  });

  it('setzt die App-Positivliste auch im Werkzeug durch', async () => {
    const out = await queryRecordsTool(
      { app: 'demo', collection: 'kontakte' },
      {
        ...CLIENT,
        appIds: [42],
      }
    );
    expect(out.isError).toBe(true);
    expect(out.content[0]?.text).toContain('not released');
    expect(auditInserts).toHaveLength(0);
  });
});
