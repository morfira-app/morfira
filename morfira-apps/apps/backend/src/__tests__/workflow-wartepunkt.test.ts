import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * A waiting run never silently loses its wait point (ADR 0309, spike V3).
 *
 * Before, `resumeGraph` found no targets at a removed or rebuilt step, and the run ended as
 * `success` without any step running after the approval. The pure check decides when a wait point
 * is broken; resuming then ends the run as `error` with a reason.
 * Against a real Postgres: `workflow-wartepunkt-pg.test.ts`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { ausgaengeVon, wartepunktBruch } = await import('../services/workflows/wartepunkte.js');
const { resumeWorkflowRun } = await import('../services/workflows/engine.js');

const e = (source: string, target: string, sourceHandle = 'out') => ({
  id: `${source}-${target}-${sourceHandle}`,
  source,
  target,
  sourceHandle,
});
const grundform = () => ({
  nodes: [
    { id: 'start', type: 'start' },
    { id: 'vor', type: 'set_variable' },
    { id: 'freigabe', type: 'approval' },
    { id: 'nachher', type: 'set_variable' },
    { id: 'abgelehnt', type: 'set_variable' },
  ],
  edges: [
    e('start', 'vor'),
    e('vor', 'freigabe'),
    e('freigabe', 'nachher', 'approved'),
    e('freigabe', 'abgelehnt', 'rejected'),
  ],
});
const wp = {
  pausedNodeId: 'freigabe',
  pausedNodeType: 'approval',
  pausedExits: ['approved', 'rejected'],
};

describe('wartepunktBruch', () => {
  it('liest die Ausgänge eines Knotens, die ein Ziel haben', () => {
    expect(ausgaengeVon(grundform(), 'freigabe')).toEqual(['approved', 'rejected']);
    expect(ausgaengeVon(grundform(), 'nachher')).toEqual([]);
  });

  it('lässt Änderungen an anderen Schritten durch (S2 — der Lauf nimmt die neue Fassung)', () => {
    const c = grundform();
    c.nodes = c.nodes.map((n) => (n.id === 'nachher' ? { ...n, type: 'notify' } : n));
    expect(wartepunktBruch(wp, c, wp.pausedExits)).toBeNull();
  });

  it('erkennt den entfernten Wartepunkt (S3) und den mit neuer Kennung ersetzten (S4)', () => {
    const c = grundform();
    c.nodes = c.nodes.filter((n) => n.id !== 'freigabe');
    expect(wartepunktBruch(wp, c, wp.pausedExits)).toEqual({ grund: 'entfernt' });
  });

  it('erkennt einen Wartepunkt, dessen Kennung jetzt einen anderen Schritt trägt', () => {
    // The build assistant renumbers the nodes when steps are new (`n0`, `n1` …).

    const c = grundform();
    c.nodes = c.nodes.map((n) => (n.id === 'freigabe' ? { ...n, type: 'set_variable' } : n));
    expect(wartepunktBruch(wp, c, wp.pausedExits)).toEqual({
      grund: 'typ_geaendert',
      vorher: 'approval',
      jetzt: 'set_variable',
    });
  });

  it('erkennt den entfernten Ausgang einer Entscheidung (S5) — beim Fortsetzen nur den gewählten', () => {
    const c = grundform();
    c.edges = c.edges.filter((x) => x.sourceHandle !== 'approved');
    expect(wartepunktBruch(wp, c, wp.pausedExits)).toEqual({
      grund: 'ausgang_entfernt',
      ausgang: 'approved',
    });
    expect(wartepunktBruch(wp, c, wp.pausedExits, 'approved')).toMatchObject({
      grund: 'ausgang_entfernt',
    });
    expect(wartepunktBruch(wp, c, wp.pausedExits, 'rejected')).toBeNull();
  });

  it('hält einen Ausgang, den es nie gab, nicht für entfernt (Freigabe ohne Ablehnungs-Weg)', () => {
    const c = grundform();
    c.edges = c.edges.filter((x) => x.sourceHandle !== 'rejected');
    const ohneAblehnung = { ...wp, pausedExits: ['approved'] };
    expect(wartepunktBruch(ohneAblehnung, c, ohneAblehnung.pausedExits, 'rejected')).toBeNull();
  });

  it('prüft ältere Läufe ohne gemerkte Ausgänge und ohne Typ nur auf den Knoten selbst', () => {
    const c = grundform();
    c.edges = [];
    expect(wartepunktBruch({ pausedNodeId: 'freigabe' }, c, undefined, 'approved')).toBeNull();
    expect(wartepunktBruch({ pausedNodeId: 'weg' }, c, undefined)).toEqual({ grund: 'entfernt' });
  });
});

describe('resumeWorkflowRun an einem gebrochenen Wartepunkt', () => {
  beforeEach(() => queryMock.mockReset());

  function db(config: unknown, beendet: number) {
    queryMock.mockImplementation((sql: string) => {
      if (
        /SELECT workflow_id, status, resume_state, started_by(, verantwortlich)? FROM app\.workflow_run/.test(
          sql
        )
      ) {
        return Promise.resolve({
          rows: [
            {
              workflow_id: 10,
              status: 'waiting',
              resume_state: { ...wp, stack: [], visited: [], index: 2, vars: {} },
            },
          ],
          rowCount: 1,
        });
      }
      if (/SELECT config FROM app\.workflow WHERE id/.test(sql)) {
        return Promise.resolve({ rows: [{ config }], rowCount: 1 });
      }
      if (/UPDATE app\.workflow_run SET status = \$2/.test(sql)) {
        return Promise.resolve({ rows: [], rowCount: beendet });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  }
  const positioniert = (c: ReturnType<typeof grundform>) => ({
    ...c,
    nodes: c.nodes.map((n) => ({
      ...n,
      position: { x: 0, y: 0 },
      message: 'x',
      key: 'k',
      value: 'v',
    })),
  });

  it('beendet den Lauf als error mit Grund, statt ihn als success durchzuwinken', async () => {
    const c = grundform();
    c.nodes = c.nodes.filter((n) => n.id !== 'freigabe');
    db(positioniert(c), 1);

    await expect(resumeWorkflowRun(7, 'approved', 'anna')).rejects.toMatchObject({
      statusCode: 409,
      code: 'WAIT_POINT_GONE',
    });
    const ende = queryMock.mock.calls.find(([sql]) =>
      /UPDATE app\.workflow_run SET status = \$2/.test(sql)
    );
    expect(ende?.[1]?.[1], 'der Lauf endet als error').toBe('error');
    expect(String(ende?.[1]?.[2])).toContain('wurde aus dem Workflow entfernt');
    expect(
      queryMock.mock.calls.some(([sql]) => /SET status = 'running'/.test(sql)),
      'kein Schritt läuft mehr'
    ).toBe(false);
  });

  it('meldet NOT_WAITING, wenn eine andere Entscheidung den Lauf schon beendet hat', async () => {
    const c = grundform();
    c.nodes = c.nodes.filter((n) => n.id !== 'freigabe');
    db(positioniert(c), 0);
    await expect(resumeWorkflowRun(7, 'approved', 'anna')).rejects.toMatchObject({
      code: 'NOT_WAITING',
    });
  });
});
