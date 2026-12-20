import { describe, it, expect, vi } from 'vitest';

/**
 * What the assistant builds as a step list continues after a wait point
 * (ADR 0418).
 *
 * `create_workflow`/`update_workflow` knew only `condition` and `approval` as branching, and
 * even those only with `then`/`else`. A `user_interaction` — or an approval without branches —
 * attached the next step to the output `out`; but at a wait point the engine follows only the
 * decision (`approved`/`released`/`rejected`). The run ended silently after the decision, and
 * the steps after it never ran. The same class as ADR 0357, one level deeper.
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { walkGraph, resumeGraph } = await import('../services/graph-run.js');
const createWorkflow = AGENT_TOOLS.find((t) => t.definition.name === 'create_workflow')!;

type Node = { id: string; type: string; key?: string };
type Config = {
  nodes: Node[];
  edges: Array<{ id: string; source: string; target: string; sourceHandle: string }>;
};

async function baue(steps: unknown[]): Promise<Config> {
  query.mockReset();
  query.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }).mockResolvedValue({ rows: [] });
  await createWorkflow.handler({ name: 'x', steps }, { appId: 1, username: 'admin' });
  return JSON.parse((query.mock.calls[0]![1] as unknown[])[4] as string) as Config;
}

/** Runs to the wait point, decides there and returns the steps that ran afterwards. */

async function nachEntscheidung(config: Config, entscheidung: string): Promise<string[]> {
  const run = async (node: Node) =>
    node.type === 'approval' || node.type === 'user_interaction' ? { pause: true } : {};
  const erst = await walkGraph(config, run);
  expect(erst.paused).toBe(true);
  const danach: string[] = [];
  const pausiert = config.nodes.find((n) => n.id === erst.state!.pausedNodeId)!;
  await resumeGraph(config, erst.state!, entscheidung, pausiert.type, async (node: Node) => {
    danach.push(node.key ?? node.type);
    return {};
  });
  return danach;
}

const weiter = { type: 'set_variable', key: 'weiter', value: '1' };
const aufgabe = {
  type: 'user_interaction',
  message: 'Angebot prüfen',
  fields: [{ key: 'rabatt', mode: 'fill', type: 'number' }],
};

describe('Schrittliste mit Wartepunkt (create_workflow)', () => {
  it('nach einer Aufgabe ohne Zweige läuft der nächste Schritt bei „freigegeben“', async () => {
    const config = await baue([aufgabe, weiter]);
    expect(await nachEntscheidung(config, 'released')).toEqual(['weiter']);
  });

  it('… und endet bei „zurückgegeben“', async () => {
    const config = await baue([aufgabe, weiter]);
    expect(await nachEntscheidung(config, 'rejected')).toEqual([]);
  });

  it('nach einer Freigabe ohne Zweige: weiter bei „approved“, Ende bei „rejected“', async () => {
    const config = await baue([{ type: 'approval', message: 'ok?' }, weiter]);
    expect(await nachEntscheidung(config, 'approved')).toEqual(['weiter']);
    expect(await nachEntscheidung(config, 'rejected')).toEqual([]);
  });

  it('eine Aufgabe mit then/else verzweigt über released/rejected', async () => {
    const config = await baue([
      {
        ...aufgabe,
        then: [{ type: 'set_variable', key: 'versenden', value: '1' }],
        else: [{ type: 'set_variable', key: 'nachbessern', value: '1' }],
      },
      weiter,
    ]);
    expect(await nachEntscheidung(config, 'released')).toEqual(['versenden', 'weiter']);
    expect(await nachEntscheidung(config, 'rejected')).toEqual(['nachbessern', 'weiter']);
  });

  it('eine Freigabe mit then und ohne else verhält sich wie bisher (ADR 0357)', async () => {
    const config = await baue([
      { type: 'approval', message: 'ok?', then: [{ type: 'set_variable', key: 'ja', value: '1' }] },
      weiter,
    ]);
    expect(await nachEntscheidung(config, 'approved')).toEqual(['ja', 'weiter']);
    expect(await nachEntscheidung(config, 'rejected')).toEqual(['weiter']);
  });
});

describe('Bedingung ohne Zweige (create_action)', () => {
  const createAction = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;
  async function baueAktion(steps: unknown[]): Promise<Config> {
    query.mockReset();
    query.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }).mockResolvedValue({ rows: [] });
    await createAction.handler({ name: 'x', steps }, { appId: 1, username: 'admin' });
    return JSON.parse((query.mock.calls[0]![1] as unknown[])[3] as string) as Config;
  }
  async function lauf(config: Config, wahr: boolean): Promise<string[]> {
    const spur: string[] = [];
    await walkGraph(config, async (node: Node) => {
      spur.push(node.key ?? node.type);
      return node.type === 'condition' ? { branch: wahr ? 'true' : 'false' } : {};
    });
    return spur;
  }
  const waechter = { type: 'condition', left: '${params.x}', operator: '!=', right: '' };

  it('ein Wächter mit onFalse "stop": bei wahr geht es weiter, bei falsch endet es', async () => {
    const config = await baueAktion([{ ...waechter, onFalse: 'stop' }, weiter]);
    expect(await lauf(config, true)).toEqual(['condition', 'weiter']);
    expect(await lauf(config, false)).toEqual(['condition']);
  });

  it('ohne onFalse geht es in beiden Fällen weiter (wie ein leeres if)', async () => {
    const config = await baueAktion([waechter, weiter]);
    expect(await lauf(config, true)).toEqual(['condition', 'weiter']);
    expect(await lauf(config, false)).toEqual(['condition', 'weiter']);
  });
});
