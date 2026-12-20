import { describe, it, expect, vi, beforeEach } from 'vitest';

import type { AgentToolContext } from '../services/ai/tools.js';

/**
 * Build assistant tools for connector templates (ADR 0447): list and create — factory only,
 * always **inactive**, secrets by name only. If a value is missing, the tool creates nothing and names
 * what the model should ask the human for. Over MCP only listing (build assortment).
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(async () => ({ query, release: vi.fn() })), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { BAU_SORTIMENT, BAU_AUSGESCHLOSSEN } = await import('../mcp/build-tools.js');

const werkzeug = (name: string) => {
  const t = AGENT_TOOLS.find((x) => x.definition.name === name);
  if (!t) throw new Error(`kein Werkzeug ${name}`);
  return t;
};
const ctx = (): AgentToolContext =>
  ({ appId: 5, username: 'admin', runId: 31 }) as AgentToolContext;
const inserts = () =>
  query.mock.calls.filter((c) => /INSERT INTO app\.application_http_connector/.test(String(c[0])));

beforeEach(() => {
  query.mockReset();
  query.mockImplementation((sql: string) =>
    /INSERT INTO app\.application_http_connector/.test(sql)
      ? Promise.resolve({ rows: [{ id: 81 }], rowCount: 1 })
      : Promise.resolve({ rows: [], rowCount: 0 })
  );
});

describe('list_connector_templates', () => {
  it('nennt Vorlagen, Prüfstand, Varianten und Platzhalter — ohne Deskriptor', async () => {
    const out = JSON.parse(await werkzeug('list_connector_templates').handler({}, ctx())) as Array<
      Record<string, unknown>
    >;
    expect(out.map((t) => t['key']).sort()).toEqual(['jira-cloud', 'microsoft-graph']);
    const graph = out.find((t) => t['key'] === 'microsoft-graph')!;
    expect(graph['verification']).toBe('unverified');
    expect((graph['variants'] as unknown[]).length).toBe(2);
    expect(JSON.stringify(out)).not.toContain('baseUrl');
  });
});

describe('create_connector_from_template', () => {
  it('fehlende Werte: legt nichts an, nennt sie mit Bezeichnung', async () => {
    const out = JSON.parse(
      await werkzeug('create_connector_from_template').handler(
        { template: 'jira-cloud', values: { site: 'firma' } },
        ctx()
      )
    ) as { created: boolean; missing: Array<{ key: string; label: string; kind: string }> };
    expect(out.created).toBe(false);
    expect(out.missing.map((m) => m.key)).toEqual(['email', 'api_token']);
    expect(out.missing[1]).toMatchObject({ kind: 'secret' });
    expect(inserts()).toHaveLength(0);
  });

  it('ohne Variante bei Graph: nennt die Varianten', async () => {
    const out = JSON.parse(
      await werkzeug('create_connector_from_template').handler(
        { template: 'microsoft-graph' },
        ctx()
      )
    ) as { created: boolean; variants?: unknown[] };
    expect(out.created).toBe(false);
    expect(out.variants).toHaveLength(2);
  });

  it('legt inaktiv an, Geheimnis als Verweis, Audit mit Lauf', async () => {
    const out = JSON.parse(
      await werkzeug('create_connector_from_template').handler(
        {
          template: 'jira-cloud',
          values: { site: 'firma', email: 'jira@firma.de', api_token: 'JIRA_API_TOKEN' },
        },
        ctx()
      )
    ) as { created: boolean; isActive: boolean; id: number };
    expect(out).toMatchObject({ created: true, isActive: false, id: 81 });
    const [sql, params] = inserts()[0]! as [string, unknown[]];
    expect(sql).toMatch(/NULL, false, \$4/);
    expect(String(params[2])).toContain('${secret:db:JIRA_API_TOKEN}');
    const audit = query.mock.calls.find((c) => /INSERT INTO app\.audit_log/.test(String(c[0])));
    expect(JSON.stringify(audit?.[1])).toContain('assistant');
  });

  it('ein Geheimnis-Wert statt eines Namens wird abgelehnt', async () => {
    const out = JSON.parse(
      await werkzeug('create_connector_from_template').handler(
        {
          template: 'jira-cloud',
          values: { site: 'firma', email: 'jira@firma.de', api_token: 'ATATT3x FFF geheim' },
        },
        ctx()
      )
    ) as { created: boolean; rejected: Array<{ code: string }> };
    expect(out.created).toBe(false);
    expect(out.rejected[0]?.code).toBe('valueSecret');
    expect(inserts()).toHaveLength(0);
  });
});

describe('MCP (Bauen von außen)', () => {
  it('Auflisten gehört zum Bau-Sortiment, Anlegen nicht', () => {
    expect(BAU_SORTIMENT['list_connector_templates']).toBe('lesen');
    expect(BAU_AUSGESCHLOSSEN['create_connector_from_template']).toMatch(/network/);
  });
});
