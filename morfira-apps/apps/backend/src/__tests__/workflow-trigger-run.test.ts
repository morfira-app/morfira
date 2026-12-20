import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * `POST /api/apps/:appId/workflows/:workflowId/run` — the start from the `workflow-trigger`.
 *
 * Guard for ADR 0185: what the page sends are **values**. A `${app.X}` in `vars` or `params`
 * (typed or slipped in via a link) reaches the run literally, even if the app variable exists. The
 * response names only run and state — the run's final `vars` (outputs of SQL, HTTP, AI steps)
 * stay on the server.
 */

// Mock DB pool before importing app
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const startMock = vi.fn();
vi.mock('../services/workflows/engine.js', () => ({
  startWorkflow: startMock,
  resumeWorkflowRun: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  // The app variable exists: if the server resolved, it would find it.
  queryMock.mockReset().mockImplementation((sql: string) =>
    Promise.resolve(
      String(sql).includes('application_variable')
        ? { rows: [{ key: 'MANDANT', value: 'mandant-wert' }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    )
  );
  startMock.mockReset().mockResolvedValue({
    runId: 9,
    status: 'success',
    vars: { ERGEBNIS: 'zeile-aus-sql', ANTWORT: 'ki-ausgabe' },
  });
});

const starten = (body: Record<string, unknown>) =>
  request(app)
    .post('/api/apps/1/workflows/5/run')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(body);

const startVars = () =>
  (startMock.mock.calls[0]![1] as { initialVars: Record<string, unknown> }).initialVars;

describe('POST /api/apps/:appId/workflows/:workflowId/run (workflow-trigger)', () => {
  it('verlangt eine Anmeldung', async () => {
    const res = await request(app).post('/api/apps/1/workflows/5/run').send({});
    expect(res.status).toBe(401);
  });

  it('ein `${app.MANDANT}` in vars erreicht den Lauf wörtlich — nicht als App-Variable', async () => {
    const res = await starten({ vars: { NOTIZ: '${app.MANDANT}', ANZAHL: 42 } });

    expect(res.status).toBe(200);
    expect(startVars()).toEqual({ NOTIZ: '${app.MANDANT}', ANZAHL: 42 });
  });

  it('ein `${app.MANDANT}` in den URL-Parametern ebenso', async () => {
    await starten({ params: { MONAT: '${app.MANDANT}' } });
    expect(startVars()).toEqual({ MONAT: '${app.MANDANT}' });
  });

  it('Seiten-Snapshot eines alten Browserstands wird angenommen, aber nicht ausgewertet', async () => {
    const res = await starten({
      vars: { NOTIZ: 'Kunde: ${page.elements.kunde.value}', SCHRITT: '${flow.SCHRITT}' },
      params: { MONAT: '2026-07' },
      elements: { kunde: { value: 'ACME' } },
      flow: { SCHRITT: '2' },
    });

    expect(res.status).toBe(200);
    expect(startVars()).toEqual({
      MONAT: '2026-07',
      NOTIZ: 'Kunde: ${page.elements.kunde.value}',
      SCHRITT: '${flow.SCHRITT}',
    });
  });

  it('die Antwort nennt runId und status, aber keine vars des Laufs', async () => {
    const res = await starten({ vars: { A: '1' } });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ runId: 9, status: 'success' });
    expect(JSON.stringify(res.body)).not.toContain('zeile-aus-sql');
  });

  it('ein Fehler des Laufs reist mit', async () => {
    startMock.mockResolvedValueOnce({
      runId: 10,
      status: 'error',
      error: 'Schritt 2 fehlgeschlagen',
      vars: { ERGEBNIS: 'zeile-aus-sql' },
    });
    const res = await starten({});

    expect(res.body.data).toEqual({
      runId: 10,
      status: 'error',
      error: 'Schritt 2 fehlgeschlagen',
    });
  });

  it('läuft ohne die optionalen Felder (Werte unverändert zusammengeführt)', async () => {
    const res = await starten({ vars: { A: '1' }, params: { B: '2' } });

    expect(res.status).toBe(200);
    expect(startVars()).toEqual({ A: '1', B: '2' });
  });
});
