import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

/**
 * ADR 0227 — a quiet run does not report progress and success live. Occasion: the notebook editor's
 * autosave produced an “Aktion abgeschlossen” (action completed) every few seconds, although the
 * editor shows its own state. A failure must still arrive.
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

const wfMock = vi.fn();
vi.mock('../services/workflows/event-bus.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/workflows/event-bus.js')>();
  return { ...mod, emitWorkflowEvent: (...a: unknown[]) => wfMock(...a) };
});

const { runAction } = await import('../services/actions/engine.js');

function kontext(): ContextTree {
  return {
    sys: {},
    user: { USERNAME: 'admin', IS_ADMIN: true },
    app: { APP_ID: 1, APP_NAME: 'Demo' },
    page: { PAGE_ID: 5, elements: {} },
    params: {},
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

const lauf = (quiet?: boolean) =>
  runAction(1, 7, {
    context: kontext(),
    isAdmin: true,
    username: 'admin',
    input: quiet === undefined ? {} : { quiet },
  });

const gemeldet = () => sendMock.mock.calls.map((c) => c[1] as string);

beforeEach(() => {
  sendMock.mockReset();
  wfMock.mockReset();
  clientQueryMock.mockReset();
  clientQueryMock.mockImplementation(async (text: string) => {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(text)) return { rows: [], rowCount: 0 };
    return { rows: [{ n: 1 }], rowCount: 1 };
  });
});

describe('stiller Aktionslauf (ADR 0227)', () => {
  it('meldet ohne quiet Fortschritt und Erfolg wie bisher', async () => {
    schritte([{ type: 'set_variable', key: 'X', value: '1' }]);
    expect((await lauf()).status).toBe('success');
    expect(gemeldet()).toEqual(['action:progress', 'action:completed']);
  });

  it('meldet mit quiet weder Fortschritt noch Erfolg', async () => {
    schritte([{ type: 'set_variable', key: 'X', value: '1' }]);
    expect((await lauf(true)).status).toBe('success');
    expect(gemeldet()).toEqual([]);
  });

  it('meldet einen Fehlschlag auch mit quiet', async () => {
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(text)) return { rows: [], rowCount: 0 };
      throw new Error('boom');
    });
    schritte([{ type: 'query', query: 'SELECT 1', resultKey: 'r', onError: 'abort' }]);
    expect((await lauf(true)).status).toBe('error');
    expect(gemeldet()).toEqual(['action:failed']);
  });
});

describe('Die Meldung des Ablaufs ersetzt die Pauschale (Seite „Bücher")', () => {
  // A flow that reports “book not found” as an error has technically succeeded. The toast
  // still showed a green “Aktion abgeschlossen”, the answer was only under “Benachrichtigungen” (notifications).
  beforeEach(() => {
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(text)) return { rows: [], rowCount: 0 };
      if (/INSERT INTO app\.application_notification/.test(text)) {
        return { rows: [{ id: 9, created_at: new Date() }], rowCount: 1 };
      }
      return { rows: [{ n: 1 }], rowCount: 1 };
    });
  });

  const abschluss = () => sendMock.mock.calls.find((c) => c[1] === 'action:completed')?.[2];

  it('trägt die letzte Meldung an den Auslöser im action:completed', async () => {
    schritte([
      { type: 'notify', level: 'info', title: 'Suche läuft' },
      { type: 'notify', level: 'error', title: 'Buch nicht gefunden', body: 'ISBN 123' },
    ]);
    expect((await lauf()).status).toBe('success');
    expect(abschluss()).toEqual({
      runId: 1,
      status: 'success',
      notice: { level: 'error', title: 'Buch nicht gefunden', body: 'ISBN 123' },
    });
  });

  it('übergeht Meldungen an andere Empfänger', async () => {
    schritte([{ type: 'notify', level: 'warning', title: 'Für Nadine', recipient: 'nadine' }]);
    await lauf();
    expect(abschluss()).toEqual({ runId: 1, status: 'success' });
  });
});

describe('Probelauf (Demo-Befund L4)', () => {
  const probe = () =>
    runAction(1, 7, {
      context: kontext(),
      isAdmin: true,
      username: 'admin',
      input: {},
      dryRun: true,
    });

  it('meldet einen gescheiterten Probelauf nicht als Toast und löst keinen Workflow aus', async () => {
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(text)) return { rows: [], rowCount: 0 };
      throw new Error('absichtlich');
    });
    schritte([{ type: 'query', query: 'SELECT 1', resultKey: 'r', onError: 'abort' }]);
    expect((await probe()).status).toBe('error');
    expect(gemeldet()).toEqual([]);
    expect(wfMock).not.toHaveBeenCalled();
  });

  it('meldet auch einen gelungenen Probelauf nicht und löst keinen Workflow aus', async () => {
    schritte([{ type: 'set_variable', key: 'X', value: '1' }]);
    expect((await probe()).status).toBe('success');
    expect(gemeldet()).toEqual([]);
    expect(wfMock).not.toHaveBeenCalled();
  });

  it('markiert die Lauf-Zeile als Probelauf — ein echter Lauf bleibt unmarkiert', async () => {
    schritte([{ type: 'set_variable', key: 'X', value: '1' }]);
    await probe();
    const insert = () =>
      queryMock.mock.calls.find((c) =>
        /INSERT INTO app\.application_action_run\b/.test(String(c[0]))
      )!;
    // Without a request the run gets its own identifier (ADR 0466).
    const KENNUNG = expect.stringMatching(/^[0-9a-f-]{36}$/);
    expect(insert()[1]).toEqual([7, 1, 'admin', KENNUNG, true]);
    schritte([{ type: 'set_variable', key: 'X', value: '1' }]);
    await lauf();
    expect(insert()[1]).toEqual([7, 1, 'admin', KENNUNG, false]);
    expect(wfMock).toHaveBeenCalledOnce();
  });
});
