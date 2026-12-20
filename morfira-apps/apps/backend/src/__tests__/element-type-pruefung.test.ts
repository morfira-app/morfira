import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');

const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
const ctx = { appId: 203, username: 'admin' };

/** The built types as they come from `config_schema` + `element_type_manifest`. */
const BEKANNT = [{ typ: 'table' }, { typ: 'detail-card' }, { typ: 'dialog' }, { typ: 'image' }];

/**
 * ADR 0123 — finding B10: `add_element` only required that `elementType` is not empty. In twelve
 * runs that produced six elements with invented types (`api-card` ×5, `action`) which render at
 * runtime as “Unbekannter Typ” (unknown type) — without the agent ever getting feedback.
 */
describe('add_element prüft den Element-Typ', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: BEKANNT });
  });

  it('lehnt einen erfundenen Typ ab — genau den aus den Läufen', async () => {
    await expect(
      addElement.handler({ pageId: 1586, elementType: 'api-card' }, ctx)
    ).rejects.toThrow(/Unknown element type "api-card"/);
  });

  it('schlägt vor, was gemeint sein könnte', async () => {
    // A list of 60 types helps less than three matching ones.
    await expect(
      addElement.handler({ pageId: 1586, elementType: 'api-card' }, ctx)
    ).rejects.toThrow(/Did you mean: detail-card/);
  });

  it('verweist auf das Werkzeug statt auf Raten', async () => {
    await expect(addElement.handler({ pageId: 1586, elementType: 'zzz' }, ctx)).rejects.toThrow(
      /list_element_types/
    );
  });

  it('legt nichts an, wenn der Typ unbekannt ist', async () => {
    await expect(
      addElement.handler({ pageId: 1586, elementType: 'action' }, ctx)
    ).rejects.toThrow();
    // Only the type query may have run — no INSERT.
    const inserts = query.mock.calls.filter(([sql]) => String(sql).includes('INSERT'));
    expect(inserts).toHaveLength(0);
  });

  it('fragt beide Quellen ab: gebaute Typen UND Runtime-Manifeste', async () => {
    await expect(addElement.handler({ pageId: 1, elementType: 'x' }, ctx)).rejects.toThrow();
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('config_schema');
    expect(sql).toContain('element_type_manifest');
  });
});

/**
 * The second part of the finding: with B6 the check was only added where the error occurred. This
 * test records that **every** writing tool checks its typed input — so the same gap does not
 * show up a third time somewhere else.
 */
describe('Jedes schreibende Werkzeug prüft, was es entgegennimmt', () => {
  const tools = readFileSync(
    fileURLToPath(new URL('../services/ai/tools.ts', import.meta.url)),
    'utf-8'
  );
  const block = (name: string): string => {
    const start = tools.indexOf(`name: '${name}'`);
    expect(start, `${name} nicht gefunden`).toBeGreaterThan(-1);
    // Generous: between tool name and handler there is a long description.
    return tools.slice(start, start + 8000);
  };

  it('add_element prüft Element-Typ und Datenquelle', () => {
    expect(block('add_element')).toContain('assertValidElementType');
    expect(block('add_element')).toContain('assertValidDataSource');
  });

  it('update_element prüft die Datenquelle', () => {
    expect(block('update_element')).toContain('assertValidDataSource');
  });

  it('die Aktions- und Workflow-Werkzeuge prüfen ihren Graphen', () => {
    for (const name of ['create_action', 'update_action', 'create_workflow', 'update_workflow']) {
      expect(block(name), `${name} validiert seinen Graphen nicht`).toMatch(
        /(action|workflow)ConfigSchema\.safeParse/
      );
    }
  });

  it('keine eingetippte Typ-Liste — die Wahrheit steht in der Datenbank', () => {
    // A list in the source would be wrong as soon as a type is added.
    expect(tools).not.toMatch(/const .*ELEMENT_TYPES\s*=\s*\[/);
  });
});
