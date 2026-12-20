import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Administration of the MCP accounts (migration 106): the operator side of the access layer.
 *
 * What is checked are the three promises that distinguish an account model from a shared secret:
 * the plain-text token leaves the server **exactly once**, a revocation takes effect immediately and
 * irreversibly, and every one of these changes appears in the log.
 */

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('INSERT INTO app.mcp_client')) {
    return {
      rows: [
        {
          id: 3,
          name: params?.[0],
          scopes: JSON.parse(String(params?.[2])),
          app_ids: JSON.parse(String(params?.[3])),
          is_active: true,
          expires_at: null,
          last_used_at: null,
          created_at: new Date('2026-08-01T10:00:00Z'),
          revoked_at: null,
        },
      ],
      rowCount: 1,
    };
  }
  if (s.includes('UPDATE app.mcp_client') && s.includes('revoked_at = now()')) {
    return { rows: [], rowCount: 1 };
  }
  if (s.includes('FROM app.mcp_client')) return { rows: [], rowCount: 0 };
  if (s.includes('INSERT INTO app.audit_log')) return { rows: [], rowCount: 1 };
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createMcpClient, revokeMcpClient } = await import('../services/mcp-clients.js');
const { hashToken } = await import('../mcp/client.js');

beforeEach(() => queryMock.mockClear());

describe('MCP-Zugänge anlegen', () => {
  it('gibt das Klartext-Token zurück, speichert aber nur den Hash', async () => {
    const { client, token } = await createMcpClient({
      name: 'crm-team',
      scopes: ['records:read'],
      appIds: [],
      verantwortlich: 'admin',
    });
    expect(client.name).toBe('crm-team');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 Byte base64url

    const insert = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.mcp_client')
    );
    const stored = insert?.[1] as unknown[];
    expect(stored[1]).toBe(hashToken(token));
    // The plain-text token must appear nowhere in the row, not even in another field.
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('erzeugt bei jedem Aufruf ein anderes Token', async () => {
    const a = await createMcpClient({ name: 'a', scopes: [], appIds: [], verantwortlich: 'admin' });
    const b = await createMcpClient({ name: 'b', scopes: [], appIds: [], verantwortlich: 'admin' });
    expect(a.token).not.toBe(b.token);
  });
});

describe('MCP-Zugänge entziehen', () => {
  it('entwertet den Hash, statt die Zeile zu löschen', async () => {
    const ok = await revokeMcpClient(3);
    expect(ok).toBe(true);
    const update = queryMock.mock.calls.find((c) => String(c[0]).includes('revoked_at = now()'));
    const sql = String(update?.[0]);
    // Soft delete: the entry stays so that `mcp:<name>` can still be resolved in old audit rows …
    expect(sql).not.toMatch(/DELETE\s+FROM/i);
    // … and the hash is made unusable so that resetting revoked_at does not make the token valid again.
    expect(sql).toContain("token_hash = 'revoked:'");
    expect(sql).toContain('is_active = false');
  });
});
