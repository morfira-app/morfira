import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Deadlines at wait points (ADR 0417): the engine sets `due_at`
 * from `dueHours`; after expiry the watcher follows the edge `overdue` or reminds **once**.
 * Plus the step `set_subject`, which binds the run to a record.
 */

const queryMock = vi.fn();
const resumeMock = vi.fn();
const meldenMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

describe('Fristen-Wächter', () => {
  beforeEach(() => {
    vi.resetModules();
    queryMock.mockReset();
    resumeMock.mockReset().mockResolvedValue({ runId: 1, status: 'success', vars: {} });
    meldenMock.mockReset().mockResolvedValue(1);
    vi.doMock('../services/workflows/engine.js', () => ({ resumeWorkflowRun: resumeMock }));
    vi.doMock('../services/workflows/aufgaben-meldung.js', () => ({ aufgabeMelden: meldenMock }));
  });

  const faellig = (id: number, mitKante: boolean) => ({
    id,
    workflow_id: 10,
    node_id: 'n1',
    vars: { nr: 'A-17' },
    config: {
      nodes: [
        { id: 'n1', type: 'approval', name: 'Freigabe', assignTo: { kind: 'user', value: 'mia' } },
      ],
      edges: mitKante ? [{ source: 'n1', target: 'n2', sourceHandle: 'overdue' }] : [],
    },
  });

  it('folgt der Kante overdue, wenn es eine gibt', async () => {
    queryMock.mockResolvedValueOnce({ rows: [faellig(1, true)] });
    const { fristenPruefen } = await import('../services/workflows/fristen.js');
    expect(await fristenPruefen()).toEqual({ eskaliert: 1, erinnert: 0 });
    expect(resumeMock).toHaveBeenCalledWith(1, 'overdue', 'system:frist');
    expect(meldenMock).not.toHaveBeenCalled();
  });

  it('ohne Kante: einmal erinnern, erst vermerken, dann melden', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [faellig(2, false)] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // reminded_at gesetzt
    const { fristenPruefen } = await import('../services/workflows/fristen.js');
    expect(await fristenPruefen()).toEqual({ eskaliert: 0, erinnert: 1 });
    expect(String(queryMock.mock.calls[1]![0])).toContain('reminded_at IS NULL');
    expect(meldenMock).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 2, ueberfaellig: true })
    );
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('wer schon erinnert wurde (anderer Durchgang war schneller), wird nicht noch einmal gemeldet', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [faellig(3, false)] })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const { fristenPruefen } = await import('../services/workflows/fristen.js');
    expect(await fristenPruefen()).toEqual({ eskaliert: 0, erinnert: 0 });
    expect(meldenMock).not.toHaveBeenCalled();
  });

  it('liest nur wartende Läufe mit abgelaufener Frist, die noch nicht erinnert sind', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    const { fristenPruefen } = await import('../services/workflows/fristen.js');
    await fristenPruefen();
    const sql = String(queryMock.mock.calls[0]![0]);
    expect(sql).toContain("r.status = 'waiting'");
    expect(sql).toContain('r.due_at <= now()');
    expect(sql).toContain('r.reminded_at IS NULL');
  });
});

// Each test re-imports the engine after `vi.resetModules()` — under full load (whole suite in
// parallel) that took over 5 s and broke the default timeout; alone it runs in under one.
describe('Engine: Frist beim Pausieren, set_subject', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('../services/workflows/engine.js');
    vi.doUnmock('../services/workflows/aufgaben-meldung.js');
    queryMock.mockReset();
  });

  function prime(nodes: Array<Record<string, unknown>>) {
    queryMock.mockImplementation(async (sql: string) => {
      if (/SELECT config FROM app\.workflow/.test(sql)) {
        const mitPos: Array<Record<string, unknown>> = nodes.map((n, i) => ({
          ...n,
          position: { x: 0, y: i * 100 },
        }));
        const edges = mitPos.slice(1).map((n, i) => ({
          id: `e${i}`,
          source: String(mitPos[i]!['id']),
          target: String(n['id']),
          sourceHandle: 'out',
        }));
        return { rows: [{ config: { nodes: mitPos, edges } }], rowCount: 1 };
      }
      if (/INSERT INTO app\.workflow_run_step/.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
      if (/INSERT INTO app\.workflow_run\b/.test(sql)) return { rows: [{ id: 4 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
  }

  it('setzt due_at aus dueHours', async () => {
    prime([
      { id: 'start', type: 'start' },
      { id: 'n1', type: 'approval', dueHours: 48 },
    ]);
    const { startWorkflow } = await import('../services/workflows/engine.js');
    expect((await startWorkflow(1, { startedBy: 'buero' })).status).toBe('waiting');
    const pause = queryMock.mock.calls.find(([sql]) => /due_at = CASE/.test(String(sql)));
    expect((pause![1] as unknown[])[3]).toBe(48);
  });

  it('set_subject bindet den Lauf an den aufgelösten Datensatz', async () => {
    prime([
      { id: 'start', type: 'start' },
      {
        id: 'n1',
        type: 'set_subject',
        targetAppId: 3,
        collection: 'angebote',
        recordKey: '${vars.nr}',
      },
    ]);
    const { startWorkflow } = await import('../services/workflows/engine.js');
    const r = await startWorkflow(1, { startedBy: 'buero', initialVars: { nr: 'A-17' } });
    expect(r.status).toBe('success');
    const bezug = queryMock.mock.calls.find(([sql]) =>
      /SET subject_app_id = \$2/.test(String(sql))
    );
    expect(bezug![1]).toEqual([4, 3, 'angebote', 'A-17']);
  });
});
