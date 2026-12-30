import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { SYSTEM_PROMPT } = await import('../services/ai/system-prompt.js');
const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
const updateElement = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;
const ctx = { appId: 7, username: 'a' };

/** Actions of app 7 — twelve, so that the message has to cut the list. */
const AKTIONEN = Array.from({ length: 12 }, (_, i) => ({ id: 20 + i, name: `Aktion ${i + 1}` }));

beforeEach(() => {
  query.mockReset();
  query.mockImplementation((sql: unknown) => {
    const s = String(sql);
    if (s.includes('config_schema')) return Promise.resolve({ rows: [{ typ: 'table' }] });
    if (s.includes('FROM app.application_page WHERE id'))
      return Promise.resolve({ rows: [{ id: 1 }] });
    if (s.includes('FROM app.application_action')) return Promise.resolve({ rows: AKTIONEN });
    if (s.includes('INSERT INTO app.application_page_element')) {
      return Promise.resolve({ rows: [{ id: 99 }] });
    }
    if (s.includes('SELECT config, data_source, ref_name, page_id, element_type')) {
      return Promise.resolve({
        rows: [
          {
            config: { options: { rowActions: [{ type: 'run_action', actionId: 999 }] } },
            data_source: { type: 'record', collection: 'kunden' },
            ref_name: 'liste',
            page_id: 1,
            element_type: 'table',
          },
        ],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const gespeichert = (): boolean =>
  query.mock.calls.some((c) =>
    /INSERT INTO app.application_page_element|UPDATE app.application_page_element/.test(
      String(c[0])
    )
  );

const tabelle = (options: Record<string, unknown>) => ({
  pageId: 1,
  elementType: 'table',
  config: { options },
  dataSource: { type: 'record', collection: 'kunden', limit: 50 },
});

/**
 * BA19: the assistant invented a bulk-delete key for `headerActions`; the tool saved it and the
 * button never appeared. The tools now reject what the table cannot execute.
 */
describe('add_element prüft die Aktionen einer Tabelle', () => {
  it('nimmt gültige Standard-Aktionen und vorhandene Aktionen an', async () => {
    const out = JSON.parse(
      await addElement.handler(
        tabelle({
          rowActions: [
            { type: 'run_action', builtin: 'record_delete', iconOnly: true },
            { type: 'run_action', builtin: 'record_duplicate' },
            { type: 'run_action', actionId: 21, label: 'Freigeben', params: { id: '${row.id}' } },
            { type: 'navigate', url: '/kunde?id=${row.id}' },
          ],
          headerActions: [
            { type: 'run_action', builtin: 'record_delete_selected', bulk: true },
            { type: 'emit_event', eventName: 'neu' },
          ],
        }),
        ctx
      )
    ) as { created: boolean };
    expect(out.created).toBe(true);
  });

  it('weist eine erfundene Standard-Aktion ab und nennt die gültigen für diese Stelle', async () => {
    const fehler = addElement.handler(
      tabelle({
        headerActions: [{ type: 'run_action', builtin: 'record_delete_bulk', bulk: true }],
      }),
      ctx
    );
    await expect(fehler).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    await expect(fehler).rejects.toThrow(
      /record_delete_bulk.*Valid in headerActions: record_delete_selected/
    );
    expect(gespeichert()).toBe(false);
  });

  it('weist eine Standard-Aktion an der falschen Stelle ab', async () => {
    await expect(
      addElement.handler(
        tabelle({ headerActions: [{ type: 'run_action', builtin: 'record_delete' }] }),
        ctx
      )
    ).rejects.toThrow(/does not belong in headerActions.*record_delete_selected/);
    await expect(
      addElement.handler(
        tabelle({ rowActions: [{ type: 'run_action', builtin: 'record_delete_selected' }] }),
        ctx
      )
    ).rejects.toThrow(
      /does not belong in rowActions.*Valid in rowActions: record_delete, record_duplicate/
    );
    expect(gespeichert()).toBe(false);
  });

  it('weist eine unbekannte actionId ab und nennt höchstens zehn vorhandene Aktionen', async () => {
    const fehler = addElement.handler(
      tabelle({ rowActions: [{ type: 'run_action', actionId: 999 }] }),
      ctx
    );
    await expect(fehler).rejects.toThrow(/actionId 999 does not exist/);
    await expect(fehler).rejects.toThrow(
      /Aktion 1 \(20\).*Aktion 10 \(29\), …\. Call list_actions/
    );
    await expect(fehler).rejects.not.toThrow(/Aktion 11/);
    expect(gespeichert()).toBe(false);
  });

  it('weist eine actionId ab, die keine ganze Zahl ist', async () => {
    await expect(
      addElement.handler(tabelle({ rowActions: [{ type: 'run_action', actionId: '21' }] }), ctx)
    ).rejects.toThrow(/actionId must be the numeric id/);
  });

  it('prüft eine liegengebliebene actionId neben einer Standard-Aktion nicht', async () => {
    const out = JSON.parse(
      await addElement.handler(
        tabelle({ rowActions: [{ type: 'run_action', builtin: 'record_delete', actionId: 999 }] }),
        ctx
      )
    ) as { created: boolean };
    expect(out.created).toBe(true);
  });
});

describe('update_element prüft nur, was der Aufruf setzt', () => {
  it('lässt eine bestehende ungültige actionId unangetastet, wenn der Aufruf die Liste nicht setzt', async () => {
    const out = JSON.parse(
      await updateElement.handler({ elementId: 5, config: { options: { pageSize: 10 } } }, ctx)
    ) as { updated: boolean };
    expect(out.updated).toBe(true);
  });

  it('weist eine erfundene Standard-Aktion im Patch ab', async () => {
    await expect(
      updateElement.handler(
        {
          elementId: 5,
          config: { options: { headerActions: [{ type: 'run_action', builtin: 'bulk_delete' }] } },
        },
        ctx
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    expect(gespeichert()).toBe(false);
  });

  it('nimmt eine gültige Liste im Patch an', async () => {
    const out = JSON.parse(
      await updateElement.handler(
        {
          elementId: 5,
          config: {
            options: {
              rowActions: [{ type: 'run_action', actionId: 20 }],
              headerActions: [
                { type: 'run_action', builtin: 'record_delete_selected', bulk: true },
              ],
            },
          },
        },
        ctx
      )
    ) as { updated: boolean };
    expect(out.updated).toBe(true);
  });
});

describe('Der Systemprompt nennt das Sammel-Löschen', () => {
  it('führt record_delete_selected als Kopf-Aktion', () => {
    expect(SYSTEM_PROMPT).toMatch(/headerActions[^]*"builtin": "record_delete_selected"/);
  });
});
