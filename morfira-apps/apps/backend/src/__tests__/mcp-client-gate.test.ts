import { describe, it, expect, vi } from 'vitest';

/**
 * GUARD of the access layer: **no** tool releases data without checking the account.
 *
 * The rule “every MCP tool checks scope and logs” is easy to follow per tool and just as easy to
 * forget for the next one added. That is why this test does not check a list that somebody would
 * have to maintain, but **the registry itself**: it builds a server for an account without any
 * scope and calls every registered tool. Whoever answers instead of refusing gets noticed.
 *
 * The model is `engine-dispatch.test.ts`, which asks the same completeness question of the step
 * registry. Without such a guard the rule erodes with the first new tool.
 */

const queryMock = vi.fn(async () => ({ rows: [], rowCount: 0 }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { buildAppsMcpServer } = await import('../mcp/server.js');
const { ALL_SCOPES } = await import('../mcp/client.js');

/**
 * Tools that deliberately get by **without** a scope; every entry needs a justification.
 *
 * `apps_help` delivers the building-block documentation of the platform (ADR 0060), no customer
 * data: the same information is in the online help. A scope in front of it would force accounts to
 * ask for more than they need, and whoever may do little should still be able to learn how to
 * operate the tools.
 */
const SCOPE_FREE = new Set(['apps_help']);

interface RegisteredTool {
  handler: (args: unknown, extra: unknown) => Promise<{ isError?: boolean }>;
}

function toolsOf(client: { id: number; name: string; scopes: string[]; appIds: number[] }) {
  const server = buildAppsMcpServer({
    ...client,
    fachrolle: null,
    verantwortlich: null,
    person: null,
  });
  return (server as unknown as { _registeredTools: Record<string, RegisteredTool> })
    ._registeredTools;
}

/** Covers the inputs of all tools; the schema validation sits before the handler. */
const ANY_ARGS = { app: 'demo', collection: 'x', connector: 'y', sql: 'SELECT 1', topic: 'z' };

describe('WÄCHTER: kein MCP-Werkzeug ohne Zugangsprüfung', () => {
  it('weist jedes datenliefernde Werkzeug ab, wenn der Zugang keinen Scope hat', async () => {
    const tools = toolsOf({ id: 1, name: 'ohne-rechte', scopes: [], appIds: [] });
    const checked: string[] = [];
    for (const [name, tool] of Object.entries(tools)) {
      if (SCOPE_FREE.has(name)) continue;
      const res = await tool.handler(ANY_ARGS, {});
      expect(res.isError, `${name} antwortet ohne Zugangsprüfung`).toBe(true);
      checked.push(name);
    }
    // The guard is only worth as much as its coverage: if the server had registered no tools, the loop
    // would run through empty and report green.
    expect(checked.length).toBeGreaterThan(0);
  });

  it('registriert für einen Zugang ohne Scopes kein schreibendes Werkzeug', async () => {
    const tools = toolsOf({ id: 1, name: 'ohne-rechte', scopes: [], appIds: [] });
    expect(Object.keys(tools)).not.toContain('apps_create_record');
  });

  it('deckt mit allen Scopes das vollständige Werkzeug-Sortiment ab', async () => {
    // Counter-check: the first test must not be green merely because nothing is registered anyway.
    // With all scopes the full assortment must be present.
    const tools = toolsOf({ id: 1, name: 'voll', scopes: [...ALL_SCOPES], appIds: [] });
    expect(Object.keys(tools).sort()).toEqual([
      'apps_call_http_connector',
      'apps_create_record',
      'apps_help',
      'apps_list_data_sources',
      'apps_query_connector',
      'apps_query_records',
    ]);
  });

  it('nimmt die Aktions-Werkzeuge erst mit ausdrücklichen Apps dazu (ADR 0254)', async () => {
    const tools = toolsOf({ id: 1, name: 'voll', scopes: [...ALL_SCOPES], appIds: [3] });
    expect(Object.keys(tools).sort()).toEqual([
      'apps_call_http_connector',
      'apps_create_record',
      'apps_get_proposal',
      'apps_help',
      'apps_list_actions',
      'apps_list_data_sources',
      'apps_list_proposals',
      'apps_propose_action',
      'apps_query_connector',
      'apps_query_records',
      'apps_rollback_run',
      'apps_run_action',
    ]);
  });

  /**
   * The agent of a person (ADR 0423): views instead of connectors, actions without explicit apps; its
   * limit is the person's roles. The tools it does not have do not appear in the list; the ones it
   * has check the person on every call.
   */
  it('gibt dem Agenten einer Person sein Sortiment — ohne Connectoren und ohne Schreiben', async () => {
    const server = buildAppsMcpServer({
      id: 9,
      name: 'copilot',
      scopes: ['sources:read', 'records:read', 'actions:invoke'],
      appIds: [],
      fachrolle: null,
      verantwortlich: 'erika',
      person: 'erika',
    });
    const tools = (server as unknown as { _registeredTools: Record<string, RegisteredTool> })
      ._registeredTools;
    expect(Object.keys(tools).sort()).toEqual([
      'apps_get_proposal',
      'apps_help',
      'apps_list_actions',
      'apps_list_data_sources',
      'apps_list_proposals',
      'apps_list_views',
      'apps_propose_action',
      'apps_query_records',
      'apps_query_view',
      'apps_rollback_run',
      'apps_run_action',
      'apps_search_knowledge',
    ]);
    // Without the person's role (the database knows none here) none of them returns anything.
    for (const [name, tool] of Object.entries(tools)) {
      if (SCOPE_FREE.has(name)) continue;
      const res = await tool.handler(
        { ...ANY_ARGS, view: 'v', actionId: 1, runId: 1, proposalId: 1 },
        {}
      );
      expect(res.isError, `${name} antwortet ohne Rolle der Person`).toBe(true);
    }
  });
});
