import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import {
  appendTurn,
  deleteConversation,
  getConversation,
  listConversations,
} from '../services/ai/conversations.js';

/**
 * Build and user threads share one table (migration 130). The tests pin down that `kind`
 * is on **every** query — without it an administrator would find their build threads in the user panel.
 */

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
});

describe('Faden-Trennung über kind', () => {
  it('listet nur Fäden der angefragten Art', async () => {
    await listConversations('erika', 7, 'assistant');
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('kind = $3');
    expect(params).toEqual(['erika', 7, 'assistant']);
  });

  it('bleibt ohne Angabe beim Bau-Faden — bestehende Aufrufer ändern ihr Verhalten nicht', async () => {
    await listConversations('erika', 7);
    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual(['erika', 7, 'builder']);
  });

  it('bindet die Art auch beim Einzelabruf und beim Löschen', async () => {
    await getConversation('erika', 3, 'assistant');
    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([3, 'erika', 'assistant']);
    query.mockReset();
    query.mockResolvedValue({ rows: [] });
    await deleteConversation('erika', 3, 'assistant');
    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([3, 'erika', 'assistant']);
  });

  it('legt einen neuen Faden mit seiner Art an', async () => {
    // Without `conversationId` the service does not even ask for an existing thread.
    query.mockResolvedValueOnce({ rows: [{ id: 12 }] });
    const id = await appendTurn(
      'erika',
      7,
      null,
      [{ role: 'user', content: 'Wie viele offene Rechnungen?' }],
      'assistant'
    );
    expect(id).toBe(12);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO app.ai_conversation');
    expect(params?.[4]).toBe('assistant');
  });

  it('hängt nur an einen Faden derselben Art an', async () => {
    query.mockResolvedValueOnce({ rows: [{ messages: [{ role: 'user', content: 'alt' }] }] });
    query.mockResolvedValueOnce({ rows: [] });
    await appendTurn('erika', 7, 5, [{ role: 'assistant', content: 'neu' }], 'assistant');
    const [selectSql, selectParams] = query.mock.calls[0] as [string, unknown[]];
    expect(selectSql).toContain('kind = $3');
    expect(selectParams).toEqual([5, 'erika', 'assistant', 7]);
    const [updateSql] = query.mock.calls[1] as [string, unknown[]];
    expect(updateSql).toContain('kind = $4');
  });

  it('speichert die Belege einer Antwort mit — sonst stünde nach dem Reload eine Zahl ohne Herkunft da', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await appendTurn(
      'erika',
      7,
      null,
      [
        {
          role: 'assistant',
          content: 'Es sind 12.',
          calls: [{ name: 'query_view', view: 'r.offene' }],
        },
      ],
      'assistant'
    );
    const gespeichert = JSON.parse(String((query.mock.calls[0] as [string, unknown[]])[1][3]));
    expect(gespeichert[0].calls[0]).toMatchObject({ view: 'r.offene' });
  });
});
