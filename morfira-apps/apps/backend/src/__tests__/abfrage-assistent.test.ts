import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The polling trigger (ADR 0445) in the build assistant's tools: turning it on through
 * `update_workflow` requires the consent of the **human** (code “AKTIVIEREN”, never from the model), and
 * `check_app` reports broken triggers — including those without an app (instance-wide connector, correction K6).
 */

const queryMock = vi.fn();
vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: vi.fn(),
  isAiConfigured: () => true,
}));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: queryMock, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/builder-validate.js', () => ({
  snapshotApp: vi.fn().mockResolvedValue(null),
  validateBuiltApp: vi.fn().mockResolvedValue([]),
  findBuildIssues: vi.fn().mockReturnValue([]),
  repairInstruction: vi.fn().mockReturnValue('repair'),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { bestaetigungsCode } = await import('../services/ai/bestaetigung.js');

const CONNECTOR = {
  id: 4,
  app_id: null,
  name: 'jira',
  is_active: true,
  config: {
    baseUrl: 'https://93.184.216.34',
    operations: [
      {
        key: 'suche',
        label: 'Suche',
        effect: 'read',
        method: 'GET',
        path: '/search',
        params: [],
        resultPath: 'issues',
      },
    ],
  },
};
const TRIGGER = {
  httpConnectorId: 4,
  operation: 'suche',
  state: { kind: 'seen_ids', idField: 'id' },
};
const tool = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;

let workflowZeile: Record<string, unknown>;
beforeEach(() => {
  workflowZeile = {
    name: 'Tickets',
    config: { nodes: [], edges: [] },
    is_active: false,
    trigger_type: 'poll',
    trigger_config: TRIGGER,
  };
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM app\.application_http_connector WHERE id = \$1/.test(sql))
      return { rows: [CONNECTOR], rowCount: 1 };
    if (/application_connector_grant/.test(sql)) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (/SELECT name, config, is_active, trigger_type, trigger_config FROM app\.workflow/.test(sql))
      return { rows: [workflowZeile], rowCount: 1 };
    if (/FROM app\.workflow\s+WHERE trigger_type = 'poll'/.test(sql))
      return {
        rows: [
          { id: 9, name: 'Mit App', trigger_config: { ...TRIGGER, appId: 7, operation: 'weg' } },
          { id: 10, name: 'Instanzweit', trigger_config: { ...TRIGGER, operation: 'weg' } },
        ],
        rowCount: 2,
      };
    return { rows: [], rowCount: 0 };
  });
});

const schreibt = () =>
  queryMock.mock.calls.filter(([sql]) => /UPDATE app\.workflow SET name/.test(String(sql)));

describe('update_workflow: Einschalten eines Abfrage-Workflows', () => {
  it('ohne den Code des Menschen nicht — mit ihm schon', async () => {
    const ctx = { appId: 7, username: 'admin', humanMessage: 'schalte ein', confirmations: [] };
    const erst = JSON.parse(
      await tool('update_workflow').handler({ workflowId: 9, isActive: true }, ctx as never)
    ) as { executed?: boolean; confirmationRequired?: boolean };
    expect(erst).toMatchObject({ executed: false, confirmationRequired: true });
    expect(schreibt()).toHaveLength(0);
    const anfrage = (ctx.confirmations as Array<{ wort?: string; beschreibung: string }>)[0]!;
    expect(anfrage.wort).toBe('AKTIVIEREN');
    expect(anfrage.beschreibung).toMatch(/Abfrage|Abruf im Takt/);

    const code = bestaetigungsCode(
      { username: 'admin' },
      7,
      'update_workflow',
      `9\n${JSON.stringify(TRIGGER)}\n${JSON.stringify(workflowZeile['config'])}`
    );
    const zweit = JSON.parse(
      await tool('update_workflow').handler({ workflowId: 9, isActive: true }, {
        ...ctx,
        humanMessage: `AKTIVIEREN ${code}`,
        confirmations: [],
      } as never)
    ) as { updated?: boolean };
    expect(zweit.updated).toBe(true);
    expect(schreibt()).toHaveLength(1);
  });

  it('ein Workflow ohne Abfrage schaltet ohne Rückfrage ein (Bestand)', async () => {
    workflowZeile = { ...workflowZeile, trigger_type: 'event', trigger_config: {} };
    const r = JSON.parse(
      await tool('update_workflow').handler({ workflowId: 9, isActive: true }, {
        appId: 7,
        username: 'admin',
        confirmations: [],
      } as never)
    ) as { updated?: boolean };
    expect(r.updated).toBe(true);
  });
});

describe('check_app: Abfrage-Trigger', () => {
  it('meldet kaputte Trigger der App und die ohne App (instanzweit)', async () => {
    const out = JSON.parse(
      await tool('check_app').handler({}, { appId: 7, username: 'admin' })
    ) as {
      pollTriggers?: Array<{
        name: string;
        instanzweit?: boolean;
        problems: Array<{ messageKey: string }>;
      }>;
      totalProblems: number;
    };
    expect(out.pollTriggers?.map((p) => [p.name, p.instanzweit ?? false])).toEqual([
      ['Mit App', false],
      ['Instanzweit', true],
    ]);
    expect(out.pollTriggers?.[0]?.problems[0]?.messageKey).toBe('problems.pollMissingOperation');
    expect(out.totalProblems).toBeGreaterThanOrEqual(2);
  });
});
