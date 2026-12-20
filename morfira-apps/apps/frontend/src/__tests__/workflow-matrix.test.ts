// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  visibleSteps,
  cellState,
  decisionKey,
  runOutcome,
  type WfStatusRun,
  type WfStatusStep,
} from '../features/elements/workflow-status/workflow-matrix.js';

const steps: WfStatusStep[] = [
  { nodeId: 'a', type: 'invoke_action', label: 'A' },
  { nodeId: 'b', type: 'approval', label: 'B' },
];

const baseRun = (o: Partial<WfStatusRun> = {}): WfStatusRun => ({
  id: 1,
  status: 'running',
  startedBy: null,
  error: null,
  startedAt: '',
  finishedAt: null,
  cells: {},
  ...o,
});

describe('visibleSteps', () => {
  it('returns all steps when there is no selection', () => {
    expect(visibleSteps(steps, undefined)).toHaveLength(2);
    expect(visibleSteps(steps, [])).toHaveLength(2);
  });
  it('filters to the selected nodeIds', () => {
    expect(visibleSteps(steps, ['b']).map((s) => s.nodeId)).toEqual(['b']);
  });
});

describe('cellState', () => {
  it('reads the per-node status from the run cells', () => {
    const run = baseRun({ cells: { a: { status: 'success', error: null } } });
    expect(cellState(run, steps[0]!)).toMatchObject({ status: 'success', interactive: false });
  });

  it('empty cell → null status, not interactive', () => {
    expect(cellState(baseRun(), steps[0]!)).toMatchObject({ status: null, interactive: false });
  });

  it('waiting + canAct on this node → interactive with message', () => {
    const run = baseRun({
      status: 'waiting',
      waiting: { nodeId: 'b', message: 'please approve', canAct: true },
    });
    expect(cellState(run, steps[1]!)).toMatchObject({
      status: 'waiting',
      interactive: true,
      message: 'please approve',
    });
  });

  it('waiting but not canAct (assigned to someone else) → not interactive', () => {
    const run = baseRun({
      status: 'waiting',
      waiting: { nodeId: 'b', message: null, canAct: false },
    });
    expect(cellState(run, steps[1]!).interactive).toBe(false);
  });

  it('a different node than the waiting one is not interactive', () => {
    const run = baseRun({
      status: 'waiting',
      waiting: { nodeId: 'b', message: null, canAct: true },
    });
    expect(cellState(run, steps[0]!).interactive).toBe(false);
  });
});

describe('Entscheidung statt „success“', () => {
  const mitAufgabe: WfStatusStep[] = [
    ...steps,
    { nodeId: 'c', type: 'user_interaction', label: 'C' },
  ];

  it('decisionKey: abgelehnte Aufgabe heißt „zurückgegeben“, abgelehnte Freigabe „abgelehnt“', () => {
    expect(decisionKey('rejected', 'user_interaction')).toBe('returned');
    expect(decisionKey('rejected', 'approval')).toBe('rejected');
    expect(decisionKey('released', 'user_interaction')).toBe('released');
    expect(decisionKey('overdue', 'user_interaction')).toBe('overdue');
  });

  it('cellState trägt die Entscheidung des entschiedenen Wartepunkts', () => {
    const run = baseRun({
      status: 'success',
      cells: {
        a: { status: 'success', error: null },
        c: { status: 'success', error: null, decision: 'rejected' },
      },
    });
    expect(cellState(run, mitAufgabe[2]!)).toMatchObject({
      status: 'success',
      decision: 'returned',
    });
    expect(cellState(run, mitAufgabe[0]!).decision).toBeNull();
  });

  it('runOutcome: erfolgreicher Lauf mit Entscheidung zeigt die Entscheidung', () => {
    const run = baseRun({ status: 'success', decision: { nodeId: 'c', value: 'rejected' } });
    expect(runOutcome(run, mitAufgabe)).toEqual({ kind: 'decision', key: 'returned' });
    const frei = baseRun({ status: 'success', decision: { nodeId: 'b', value: 'approved' } });
    expect(runOutcome(frei, mitAufgabe)).toEqual({ kind: 'decision', key: 'approved' });
  });

  it('runOutcome: ohne Entscheidung oder bei Fehler bleibt der Laufstatus', () => {
    expect(runOutcome(baseRun({ status: 'success' }), mitAufgabe)).toEqual({
      kind: 'status',
      key: 'success',
    });
    // A run that fails at the mail step after the approval is an error — not an approval.
    const kaputt = baseRun({ status: 'error', decision: { nodeId: 'b', value: 'approved' } });
    expect(runOutcome(kaputt, mitAufgabe)).toEqual({ kind: 'status', key: 'error' });
  });
});
