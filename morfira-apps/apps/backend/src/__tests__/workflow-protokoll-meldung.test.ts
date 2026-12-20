import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Engine side of ADR 0416: a step's log line is stored
 * resolved, a justification lands in the log and under `commentKey`, and an assigned wait point
 * notifies the person or the members of the role.
 */

const sendToUserMock = vi.fn();
let resumeState: unknown = null;
const knoten = {
  id: 'n1',
  type: 'approval',
  name: 'Angebot freigeben',
  message: 'Angebot ${vars.nr} prüfen',
  assignTo: { kind: 'group', value: 'meister' },
  pageSlug: 'freigaben',
  commentKey: 'grund',
  logText: 'Angebot ${vars.nr} liegt zur Freigabe',
};

const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (/SELECT config FROM app\.workflow/.test(sql)) {
    return {
      rows: [
        {
          config: {
            nodes: [
              { id: 'start', type: 'start', position: { x: 0, y: 0 } },
              { ...knoten, position: { x: 0, y: 100 } },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'n1' }],
          },
        },
      ],
      rowCount: 1,
    };
  }
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return { rows: [{ id: 8 }], rowCount: 1 };
  if (/SET status = 'waiting', resume_state = \$1/.test(sql)) {
    resumeState = JSON.parse(String(params[0]));
    return { rows: [], rowCount: 1 };
  }
  if (
    /SELECT workflow_id, status, resume_state, started_by(, verantwortlich)? FROM app\.workflow_run/.test(
      sql
    )
  ) {
    return {
      rows: [{ workflow_id: 1, status: 'waiting', resume_state: resumeState, started_by: 'buero' }],
      rowCount: 1,
    };
  }
  if (/SELECT DISTINCT a\.id, a\.slug/.test(sql)) {
    return { rows: [{ id: 3, slug: 'dach' }], rowCount: 1 };
  }
  if (/FROM app\.app_role r\s+JOIN app\.app_role_member m/.test(sql)) {
    return { rows: [{ principal: 'mia' }, { principal: 'tom' }], rowCount: 2 };
  }
  if (/INSERT INTO app\.application_notification/.test(sql)) {
    return { rows: [{ id: 50, created_at: new Date('2026-11-07T10:00:00Z') }], rowCount: 1 };
  }
  return { rows: [], rowCount: 1 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: sendToUserMock }));

const { startWorkflow, resumeWorkflowRun } = await import('../services/workflows/engine.js');

const aufrufe = (muster: RegExp) =>
  queryMock.mock.calls.filter(([sql]) => muster.test(String(sql))).map(([, p]) => p as unknown[]);

beforeEach(() => {
  queryMock.mockClear();
  sendToUserMock.mockReset();
  resumeState = null;
});

describe('Protokollzeile, Begründung, Meldung (ADR 0416)', () => {
  it('meldet die Aufgabe den Mitgliedern der Fachrolle — mit Absprung auf die Seite', async () => {
    const r = await startWorkflow(1, { startedBy: 'buero', initialVars: { nr: 'A-17' } });
    expect(r.status).toBe('waiting');
    await vi.waitFor(() => expect(sendToUserMock).toHaveBeenCalledTimes(2));
    const meldungen = aufrufe(/INSERT INTO app\.application_notification/);
    expect(meldungen.map((p) => p[1])).toEqual(['mia', 'tom']);
    expect(meldungen[0]).toEqual([
      3,
      'mia',
      'Neue Aufgabe: Angebot freigeben',
      'Angebot A-17 prüfen',
      JSON.stringify({ runId: 8, url: '/dach/freigaben?runId=8' }),
      'info',
    ]);
    expect(sendToUserMock.mock.calls[0]![2]).toMatchObject({ url: '/dach/freigaben?runId=8' });
  });

  it('löst die Protokollzeile auf, schreibt die Begründung ins Protokoll und in die Variable', async () => {
    await startWorkflow(1, { startedBy: 'buero', initialVars: { nr: 'A-17' } });
    const pause = aufrufe(/UPDATE app\.workflow_run_step SET status = \$1/);
    expect(pause[0]![5]).toBe('Angebot A-17 liegt zur Freigabe');

    const weiter = await resumeWorkflowRun(8, 'rejected', 'mia', undefined, 'Rabatt zu hoch');
    expect(weiter.vars['grund']).toBe('Rabatt zu hoch');
    const entschieden = aufrufe(/jsonb_build_object\('decision'/);
    expect(entschieden[0]![4]).toBe('Rabatt zu hoch');
  });
});
