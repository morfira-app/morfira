import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The assistant's graph builder (`buildStepGraph`, `create_workflow`/`create_action`) and the
 * branching steps with several outputs: `switch` (cases + fallback) and in actions `try`
 * (`success`/`error`). The engine follows only the reported output for them (`graph-run.ts`); if the
 * next step hung on `out`, it never ran — reproduced on 2026-11-13 (hint from the review of the
 * parallel strand on ADR 0443/0444, directed here). Checked with the real graph run.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn(),
}));
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { walkGraph } = await import('../services/graph-run.js');

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) =>
    /INSERT INTO app\.(workflow|application_action) /.test(sql)
      ? { rows: [{ id: 1 }] }
      : { rows: [], rowCount: 0 }
  );
});

/** Read the stored graph from the INSERT. */
function gespeichert(tabelle: 'workflow' | 'application_action') {
  const call = queryMock.mock.calls.find(([s]) =>
    new RegExp(`INSERT INTO app\\.${tabelle} `).test(String(s))
  )!;
  const roh = (call[1] as unknown[]).find((x) => typeof x === 'string' && x.includes('"nodes"'));
  return JSON.parse(String(roh)) as {
    nodes: Array<{ id: string; type: string }>;
    edges: Array<{ source: string; target: string; sourceHandle?: string }>;
  };
}

async function laufMit(
  config: ReturnType<typeof gespeichert>,
  ausgang: Record<string, string>
): Promise<string[]> {
  const gelaufen: string[] = [];
  await walkGraph(config as never, async (n: { type: string; id: string }) => {
    gelaufen.push(n.type);
    const branch = ausgang[n.type];
    return branch ? { branch } : {};
  });
  return gelaufen;
}

describe('switch und try: der nächste Schritt läuft nach jedem Ausgang', () => {
  it('Workflow mit switch: nach Fall „a“, Fall „b“ und dem Rückfall', async () => {
    const tool = AGENT_TOOLS.find((t) => t.definition.name === 'create_workflow')!;
    await tool.handler(
      {
        name: 'w',
        steps: [
          {
            type: 'switch',
            field: '${vars.art}',
            cases: [
              { value: 'a', handle: 'a' },
              { value: 'b', handle: 'b' },
            ],
          },
          { type: 'log', message: 'nach dem switch' },
        ],
      },
      { appId: 1, username: 'admin' } as never
    );
    const config = gespeichert('workflow');
    expect(config.edges.some((e) => e.sourceHandle === 'out' && e.source !== 'start')).toBe(false);
    for (const handle of ['a', 'b', 'default']) {
      expect(await laufMit(config, { switch: handle }), handle).toEqual(['switch', 'log']);
    }
  });

  it('Aktion mit try: nach Erfolg und nach Fehler', async () => {
    const tool = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;
    await tool.handler(
      {
        name: 'a',
        steps: [
          { type: 'try', actionId: 2, errorKey: 'f' },
          { type: 'log', message: 'nach dem try' },
        ],
      },
      { appId: 1, username: 'admin' } as never
    );
    const config = gespeichert('application_action');
    for (const handle of ['success', 'error']) {
      expect(await laufMit(config, { try: handle }), handle).toEqual(['try', 'log']);
    }
  });
});
