import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const overview = AGENT_TOOLS.find((t) => t.definition.name === 'get_app_overview')!;
const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
const ctx = { appId: 203, username: 'admin' };

/**
 * ADR 0125 — finding B12/B13 from run 21.
 *
 * After the rejection the agent dutifully corrected `params` → `queryParams` and `connector` →
 * `httpConnectorId` — and still failed on two things it could not have known: no tool showed it the
 * HTTP connectors (it set `httpConnectorId: "TMDb"`, the name from the task), and the type of an
 * HTTP source is `api`, not `http`.
 */
describe('get_app_overview zeigt die HTTP-Connectoren', () => {
  beforeEach(() => query.mockReset());

  it('fragt sie ab — mit id, Name und Basis-Adresse', async () => {
    query.mockResolvedValue({ rows: [] });
    await overview.handler({}, ctx).catch(() => undefined);
    const sql = query.mock.calls.map(([q]) => String(q)).join('\n');
    expect(sql).toContain('application_http_connector');
    expect(sql).toMatch(/SELECT id, name/);
  });

  it('nimmt die instanzweiten nur mit Freigabe für diese App mit (ADR 0222)', async () => {
    query.mockResolvedValue({ rows: [] });
    await overview.handler({}, ctx).catch(() => undefined);
    const sql = query.mock.calls.map(([q]) => String(q)).join('\n');
    // Previously they applied to every app — now the agent only offers what the runtime also allows.
    expect(sql).toMatch(/c\.app_id IS NULL AND EXISTS \(/);
    expect(sql).toMatch(/g\.app_id = \$1 AND g\.http_connector_id = c\.id/);
    expect(sql).not.toMatch(/app_id = \$1 OR app_id IS NULL\b/);
  });

  it('die Beschreibung nennt den Zweck der id', () => {
    // Without this hint the agent does not look for them — it did not know they exist.
    expect(overview.definition.description).toContain('httpConnectors');
    expect(overview.definition.description).toContain('httpConnectorId');
  });
});

describe('Der Weg zum richtigen Quelltyp', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ typ: 'detail-card' }] });
  });

  it('„http" führt zum Hinweis auf „api" — genau der Fall aus Lauf 21', async () => {
    // A similarity search does not help here: `http` is not similar to `api`.
    await expect(
      addElement.handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          dataSource: { type: 'http', rootPath: 'results.0' },
        },
        ctx
      )
    ).rejects.toThrow(/use type "api"/);
  });

  it('der Hinweis nennt beide Wege zur Adresse', async () => {
    await expect(
      addElement.handler(
        { pageId: 1, elementType: 'detail-card', dataSource: { type: 'http' } },
        ctx
      )
    ).rejects.toThrow(/httpConnectorId or endpoint/);
  });

  it('bei einem anderen Feldfehler bleibt der Hinweis weg', async () => {
    // It belongs to the type, not to every message — otherwise it becomes noise.
    await expect(
      addElement.handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          dataSource: { type: 'api', httpConnectorId: 'TMDb' },
        },
        ctx
      )
    ).rejects.toThrow(/httpConnectorId/);
    await expect(
      addElement.handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          dataSource: { type: 'api', httpConnectorId: 'TMDb' },
        },
        ctx
      )
    ).rejects.not.toThrow(/use type "api"/);
  });

  it('add_element zeigt ein Beispiel für eine HTTP-Quelle', () => {
    // The only example so far was `record` — for api the agent had to guess.
    expect(addElement.definition.description).toContain('httpConnectorId');
    expect(addElement.definition.description).toContain('queryParams');
  });
});
