import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Connecting agents, part 1 (ADR 0425):
 *
 * - **B7:** a person's agent searches the company's knowledge through the app's Knowledge connector —
 *   **with the person's identity** (`X-End-User`), so that Core decides the permissions (ADR 0159,
 *   ADR-018). Without a configured knowledge search a clear refusal; a project's access does not get
 *   the tool. The question is not in the log.
 * - **B8:** the agent reads a view with the context the person would have in their session —
 *   app variables, roles, person record (`applyAppVariables`).
 */

let rolle: string | null = 'viewer';
let appVars: Record<string, string> = {};
const auditInserts: unknown[][] = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.application_user_role')) return { rows: rolle ? [{ role: rolle }] : [] };
  if (s.includes('FROM app.application WHERE slug')) return { rows: [{ id: 1 }] };
  if (s.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: 'true' }] };
  if (s.includes('INSERT INTO app.audit_log')) {
    auditInserts.push(params ?? []);
    return { rows: [] };
  }
  return { rows: [] };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The app variables as `applyAppVariables` puts them into the context — here without a database.
vi.mock('../services/app-variables.js', async (orig) => ({
  ...(await orig<object>()),
  applyAppVariables: vi.fn(
    async (context: { app: Record<string, unknown>; user: Record<string, unknown> }) => {
      Object.assign(context.app, appVars, { APP_SLUG: 'elektro' });
      context.user['APP_ROLES'] = ['buero'];
    }
  ),
}));

// The fetch from Core: what goes along, who is asking?
const abrufe: Array<{ pfad: string; kopf: Record<string, string> }> = [];
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<object>()),
  connectorIdByName: vi.fn(async () => 9),
  fetchHttpConnectorJson: vi.fn(
    async (_app: number, _id: number, pfad: string, kopf: Record<string, string>) => {
      abrufe.push({ pfad, kopf });
      return [{ id: 'n1', title: 'Regiestunden abrechnen', snippet: 'Regie wird …' }];
    }
  ),
}));

const ansichtAufrufe: Array<{
  context: { app: Record<string, unknown>; user: Record<string, unknown> };
}> = [];
vi.mock('../services/assistant/query-view.js', async (orig) => ({
  ...(await orig<object>()),
  queryView: vi.fn(async (_a: number, args: { view: string }, context: never) => {
    ansichtAufrufe.push({ context });
    return { view: args.view, page: { slug: 's' }, total: 0, rows: [], truncated: false };
  }),
}));
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<object>()),
  sichtbareSeiten: vi.fn(async () => 'alle'),
}));

const { searchKnowledgeTool, queryViewTool } = await import('../mcp/view-tools.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');

const PERSON = {
  id: 21,
  name: 'copilot',
  scopes: ['sources:read', 'records:read', 'actions:invoke'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'erika',
  person: 'erika',
};
const PROJEKT = { ...PERSON, person: null, verantwortlich: 'admin' };

beforeEach(() => {
  rolle = 'viewer';
  appVars = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'firma' };
  auditInserts.length = 0;
  abrufe.length = 0;
  ansichtAufrufe.length = 0;
});

describe('B7: Wissen über MCP, mit der Identität der Person', () => {
  it('fragt Core über den Wissens-Connector der App — als die Person', async () => {
    const res = await searchKnowledgeTool({ app: 'elektro', query: 'Regiestunden' }, PERSON);
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(res.content[0]!.text).hits[0].title).toBe('Regiestunden abrechnen');
    expect(abrufe.length).toBeGreaterThan(0);
    for (const a of abrufe) {
      expect(a.kopf['X-End-User']).toBe('erika');
      expect(a.pfad).toContain('collection=firma');
    }
  });

  it('die Frage steht nicht im Protokoll, nur Kennzahlen', async () => {
    await searchKnowledgeTool({ app: 'elektro', query: 'geheime Gehaltsfrage' }, PERSON);
    expect(auditInserts.length).toBeGreaterThan(0);
    expect(JSON.stringify(auditInserts)).not.toContain('Gehaltsfrage');
  });

  it('ohne eingerichtete Wissens-Suche eine klare Absage, kein Abruf', async () => {
    appVars = {};
    const res = await searchKnowledgeTool({ app: 'elektro', query: 'x' }, PERSON);
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('no knowledge search');
    expect(abrufe).toHaveLength(0);
  });

  it('ohne Rolle der Person in der App nichts', async () => {
    rolle = null;
    const res = await searchKnowledgeTool({ app: 'elektro', query: 'x' }, PERSON);
    expect(res.isError).toBe(true);
    expect(abrufe).toHaveLength(0);
  });

  it('der Zugang eines Projekts bekommt das Werkzeug nicht', async () => {
    const tools = (buildAppsMcpServer(PROJEKT) as unknown as { _registeredTools: object })
      ._registeredTools;
    expect(Object.keys(tools)).not.toContain('apps_search_knowledge');
    const res = await searchKnowledgeTool({ app: 'elektro', query: 'x' }, PROJEKT);
    expect(res.isError).toBe(true);
    expect(abrufe).toHaveLength(0);
  });
});

describe('B8: Ansichten mit dem Kontext ihrer Sitzung', () => {
  it('App-Variablen und Fachrollen der Person sind im Kontext der Ansicht', async () => {
    appVars = { MANDANT: 'nord' };
    await queryViewTool({ app: 'elektro', view: 'auftraege' }, PERSON);
    const ctx = ansichtAufrufe[0]!.context;
    expect(ctx.app['MANDANT']).toBe('nord');
    expect(ctx.user['APP_ROLES']).toEqual(['buero']);
    expect(ctx.user['USERNAME']).toBe('erika');
  });
});
