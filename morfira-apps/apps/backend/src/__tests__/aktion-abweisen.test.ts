import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

/**
 * ADR 0387 — the `reject` step says “no” in business terms.
 *
 * Without it two build assistants (Sonnet and Opus) independently invented
 * `SELECT '…'::int` as an abort; the user read “invalid input syntax for type integer”
 * (demo findings L5/A6). With `notify(error)` and a regular end, the form instead reported a green
 * “gespeichert” (saved) and emptied the fields, although nothing was saved.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const sendMock = vi.fn();
vi.mock('../services/sse-manager.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/sse-manager.js')>();
  return { ...mod, sendToUser: (...a: unknown[]) => sendMock(...a) };
});

const { runAction } = await import('../services/actions/engine.js');

function kontext(): ContextTree {
  return {
    sys: {},
    user: { USERNAME: 'inhaberin', IS_ADMIN: false },
    app: { APP_ID: 1, APP_NAME: 'Laden' },
    page: { PAGE_ID: 5, elements: {} },
    params: { temperatur: '9.5' },
    flow: {},
  } as unknown as ContextTree;
}

function schritte(steps: unknown[]) {
  let id = 100;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.application_action/.test(text)) {
      return { rows: [{ config: { steps } }], rowCount: 1 };
    }
    if (/INSERT INTO app\.application_action_run_step/.test(text)) {
      return { rows: [{ id: ++id }], rowCount: 1 };
    }
    if (/INSERT INTO app\.application_action_run\b/.test(text)) {
      return { rows: [{ id: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });
}

const lauf = (dryRun = false) =>
  runAction(1, 7, {
    context: kontext(),
    isAdmin: false,
    username: 'inhaberin',
    input: {},
    dryRun,
  });

const lauzustand = () =>
  queryMock.mock.calls.find((c) =>
    /UPDATE app\.application_action_run SET/.test(String(c[0]))
  )?.[1];
const transaktion = () =>
  clientQueryMock.mock.calls
    .map((c) => String(c[0]).trim())
    .filter((q) => /^(COMMIT|ROLLBACK)/.test(q));

beforeEach(() => {
  sendMock.mockReset();
  clientQueryMock.mockReset();
  clientQueryMock.mockImplementation(async () => ({ rows: [{ n: 1 }], rowCount: 1 }));
});

describe('Schritt reject (ADR 0387)', () => {
  it('beendet den Lauf mit `rejected`, der aufgelösten Meldung und dem Feld — und rollt zurück', async () => {
    schritte([
      { type: 'write', query: 'UPDATE laden.kuehl SET x = 1 WHERE id = 1' },
      {
        type: 'reject',
        message: 'Über dem Grenzwert (${params.temperatur} °C): Bitte eine Maßnahme eintragen.',
        field: 'massnahme',
      },
    ]);
    const r = await lauf();
    expect(r.status).toBe('rejected');
    expect(r.error).toBe('Über dem Grenzwert (9.5 °C): Bitte eine Maßnahme eintragen.');
    expect(r.field).toBe('massnahme');
    expect(transaktion()).toContain('ROLLBACK');
    expect(transaktion()).not.toContain('COMMIT');
    expect(lauzustand()?.[0]).toBe('rejected');
  });

  it('meldet sich als Absage, nicht als Fehlschlag — mit Meldung und Feld', async () => {
    schritte([{ type: 'reject', message: 'Entwurf schon vorhanden.', field: 'projekt' }]);
    await lauf();
    const failed = sendMock.mock.calls.find((c) => c[1] === 'action:failed')!;
    expect(failed[0]).toBe('inhaberin');
    expect(failed[2]).toEqual({
      runId: 1,
      status: 'rejected',
      error: 'Entwurf schon vorhanden.',
      field: 'projekt',
    });
  });

  it('lässt sich nicht überspringen — onError: skip hebt die Regel nicht auf', async () => {
    schritte([
      { type: 'reject', message: 'Nein.', onError: 'skip' },
      { type: 'set_variable', key: 'danach', value: 'ja' },
    ]);
    const r = await lauf();
    expect(r.status).toBe('rejected');
    expect(r.vars['danach']).toBeUndefined();
  });

  it('wird nicht wiederholt — onError: retry ändert an einem „nein“ nichts', async () => {
    schritte([{ type: 'reject', message: 'Nein.', onError: 'retry', retryMax: 3 }]);
    const begonnen = Date.now();
    const r = await lauf();
    expect(r.status).toBe('rejected');
    // Three attempts would have cost at least 100 + 200 ms of pause.
    expect(Date.now() - begonnen).toBeLessThan(250);
  });

  it('weist auch im Probelauf ab — still, ohne Toast', async () => {
    schritte([{ type: 'reject', message: 'Nein.' }]);
    const r = await lauf(true);
    expect(r.status).toBe('rejected');
    expect(sendMock).not.toHaveBeenCalled();
  });
});
