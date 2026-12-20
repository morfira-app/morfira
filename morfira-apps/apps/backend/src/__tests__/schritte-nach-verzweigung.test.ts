import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { walkGraph } = await import('../services/graph-run.js');
const createAction = AGENT_TOOLS.find((t) => t.definition.name === 'create_action')!;

type Node = { id: string; type: string; key?: string; title?: string; left?: string };
type Config = {
  nodes: Node[];
  edges: Array<{ id: string; source: string; target: string; sourceHandle: string }>;
};

async function baue(steps: unknown[]): Promise<Config> {
  query.mockReset();
  query.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }).mockResolvedValue({ rows: [] });
  await createAction.handler({ name: 'x', steps }, { appId: 1, username: 'admin' });
  return JSON.parse((query.mock.calls[0]![1] as unknown[])[3] as string) as Config;
}

/** Runs through the graph; `entscheide` gives the branch per condition. Returns the steps in order. */
async function lauf(config: Config, entscheide: (n: Node) => boolean): Promise<string[]> {
  const spur: string[] = [];
  await walkGraph(config, async (node) => {
    spur.push(node.key ?? node.title ?? node.type);
    return node.type === 'condition' ? { branch: entscheide(node) ? 'true' : 'false' } : {};
  });
  return spur;
}

/**
 * The load action of the page “Bücher” (books), as the assistant sent it in run 876: fetch, a
 * nested check of whether the hit's ISBN matches — and **afterwards** the takeover or the
 * error message. Until 2026-10-30 everything after the first branch dropped away silently.
 */
const lauf876 = [
  {
    type: 'http_request',
    method: 'GET',
    url: '/volumes?q=isbn:${params.isbn}',
    resultKey: 'lookup',
  },
  {
    type: 'condition',
    left: 'treffer',
    operator: '>',
    right: '0',
    then: [
      {
        type: 'condition',
        left: 'isbn0',
        operator: '==',
        right: '${params.isbn}',
        then: [{ type: 'set_variable', key: 'match_ok', value: '1' }],
        else: [
          {
            type: 'condition',
            left: 'isbn1',
            operator: '==',
            right: '${params.isbn}',
            then: [{ type: 'set_variable', key: 'match_ok', value: '1' }],
            else: [{ type: 'set_variable', key: 'match_ok', value: '0' }],
          },
        ],
      },
    ],
    else: [{ type: 'set_variable', key: 'match_ok', value: '0' }],
  },
  {
    type: 'condition',
    left: 'match',
    operator: '==',
    right: '1',
    then: [
      { type: 'set_variable', key: 'titel', value: 't' },
      { type: 'set_variable', key: 'autor', value: 'a' },
    ],
    else: [{ type: 'notify', level: 'error', title: 'Buch nicht gefunden' }],
  },
];

beforeEach(() => query.mockReset());

describe('Schritte nach einer Verzweigung laufen weiter (Seite „Bücher", Lauf 876)', () => {
  it('verliert keinen Schritt mehr', async () => {
    const config = await baue(lauf876);
    const titel = config.nodes.filter(
      (n) => n.key === 'titel' || n.title === 'Buch nicht gefunden'
    );
    expect(titel).toHaveLength(2);
  });

  it('nimmt den Zweig des Treffers und übernimmt danach die Daten', async () => {
    const config = await baue(lauf876);
    const spur = await lauf(config, (n) => n.left !== 'isbn0'); // ISBN steht an zweiter Stelle
    expect(spur).toEqual([
      'http_request',
      'condition',
      'condition',
      'condition',
      'match_ok',
      'condition',
      'titel',
      'autor',
    ]);
  });

  it('meldet „Buch nicht gefunden", wenn nichts passt', async () => {
    const config = await baue(lauf876);
    const spur = await lauf(config, (n) => n.left === 'treffer');
    expect(spur.slice(-2)).toEqual(['condition', 'Buch nicht gefunden']);
    expect(spur).not.toContain('titel');
  });

  it('ein Zweig ohne Schritte geht direkt weiter; onFalse "stop" ohne else endet', async () => {
    const weiter = await baue([
      {
        type: 'condition',
        left: 'a',
        operator: '==',
        right: '1',
        then: [{ type: 'set_variable', key: 'x', value: '1' }],
      },
      { type: 'set_variable', key: 'danach', value: '1' },
    ]);
    expect(await lauf(weiter, () => false)).toEqual(['condition', 'danach']);

    const stopp = await baue([
      {
        type: 'condition',
        left: 'a',
        operator: '==',
        right: '1',
        onFalse: 'stop',
        then: [{ type: 'set_variable', key: 'x', value: '1' }],
      },
      { type: 'set_variable', key: 'danach', value: '1' },
    ]);
    expect(await lauf(stopp, () => false)).toEqual(['condition']);
    expect(await lauf(stopp, () => true)).toEqual(['condition', 'x', 'danach']);
  });
});
