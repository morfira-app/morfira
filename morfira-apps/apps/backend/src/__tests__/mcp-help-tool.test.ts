import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { helpTool } = await import('../mcp/help-tool.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');

beforeEach(() => {
  queryMock.mockReset();
});

describe('apps_help (MCP-Wissensquelle, ADR 0060)', () => {
  it('liefert ohne Argumente den nach Kategorien gruppierten Typ-Index', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          category: 'action_step',
          type_key: 'send_email',
          lang: 'de',
          title: 'E-Mail senden (send_email)',
        },
        { category: 'element', type_key: 'kpi', lang: 'de', title: 'KPI-Karte (kpi)' },
        { category: 'element', type_key: 'table', lang: 'de', title: 'Tabelle (table)' },
      ],
    });

    const res = await helpTool({});

    expect(res.isError).toBeUndefined();
    const index = JSON.parse(res.content[0]!.text) as Record<
      string,
      Array<{ type: string; lang: string }>
    >;
    expect(index['element']!.map((e) => e.type)).toEqual(['kpi', 'table']);
    expect(index['action_step']!.map((e) => e.type)).toEqual(['send_email']);
    expect(index['element']![0]!.lang).toBe('de');
    // Without `language` the instance language (`de` in the tests) is the only bound parameter.
    expect(queryMock.mock.calls[0]![1]).toEqual(['de']);
  });

  it('grenzt den Index auf eine Kategorie ein und liest in der verlangten Sprache (AP6)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        { category: 'action_step', type_key: 'send_email', lang: 'de', title: 'E-Mail senden' },
        { category: 'element', type_key: 'table', lang: 'en', title: 'Table' },
      ],
    });

    const res = await helpTool({ category: 'element', language: 'en' });

    const index = JSON.parse(res.content[0]!.text) as Record<string, unknown[]>;
    expect(Object.keys(index)).toEqual(['element']);
    expect(queryMock.mock.calls[0]![1]).toEqual(['en']);
  });

  it('liefert mit category+type das volle Markdown des Typs', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ content_md: '# KPI-Karte (`kpi`)\n…', lang: 'de' }],
    });

    const res = await helpTool({ category: 'element', type: 'kpi' });

    expect(res.isError).toBeUndefined();
    expect(res.content[0]!.text).toContain('# KPI-Karte');
    expect(queryMock.mock.calls[0]![1]).toEqual(['element', 'kpi', 'de']);
  });

  it('eine Sprache ohne Hilfe-Fassung liest Englisch (ADR 0592)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ content_md: '# KPI card', lang: 'en' }] });
    await helpTool({ category: 'element', type: 'kpi', language: 'fr' });
    expect(queryMock.mock.calls[0]![1]).toEqual(['element', 'kpi', 'en']);
  });

  it('meldet einen unbekannten Typ als MCP-Fehler statt Transport-Crash', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await helpTool({ category: 'element', type: 'nope' });

    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('element/nope');
  });

  it('ist am Apps-MCP-Server registriert (Discovery via tools/list)', () => {
    // The building-block help is platform documentation and is deliberately tied to no scope (ADR 0060);
    // an account with no scopes at all must therefore still see it.
    const server = buildAppsMcpServer({
      fachrolle: null,
      verantwortlich: null,
      person: null,
      id: 1,
      name: 'test',
      scopes: [],
      appIds: [],
    });
    // Internal registry of the SDK; only the existence of the tool name is the contract here.
    const tools = (server as unknown as { _registeredTools: Record<string, unknown> })
      ._registeredTools;
    expect(Object.keys(tools)).toContain('apps_help');
  });
});
