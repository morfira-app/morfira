import { describe, it, expect, vi } from 'vitest';

/**
 * Guard for ADR 0567 (Core ADR-105): the four catalogs — actions, views, data sources, help — carry
 * `_meta["morfira/katalog"]`; they deliver texts written by the managers, not data. Tools with data
 * or texts from agents and humans (templates, records) never carry it.
 */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { buildAppsMcpServer } = await import('../mcp/server.js');

const KATALOGE = ['apps_list_actions', 'apps_list_views', 'apps_list_data_sources', 'apps_help'];

function werkzeuge(imAuftrag: boolean) {
  const server = buildAppsMcpServer({
    id: 7,
    name: 'zugang',
    scopes: ['sources:read', 'records:read', 'actions:invoke'],
    appIds: [1],
    fachrolle: null,
    verantwortlich: 'anna',
    person: imAuftrag ? 'anna' : null,
    ...(imAuftrag ? { imAuftrag: true as const } : {}),
  } as never);
  return (
    server as unknown as { _registeredTools: Record<string, { _meta?: Record<string, unknown> }> }
  )._registeredTools;
}

describe('Kataloge sind gekennzeichnet (ADR 0567)', () => {
  for (const imAuftrag of [true, false]) {
    it(`${imAuftrag ? 'im Auftrag' : 'gewöhnlicher Zugang'}: genau die Kataloge`, () => {
      const tools = werkzeuge(imAuftrag);
      for (const [name, tool] of Object.entries(tools)) {
        const katalog = tool._meta?.['morfira/katalog'] === true;
        expect(katalog, name).toBe(KATALOGE.includes(name));
      }
      for (const name of KATALOGE) {
        if (name in tools) expect(tools[name]!._meta?.['morfira/katalog'], name).toBe(true);
      }
    });
  }
});
