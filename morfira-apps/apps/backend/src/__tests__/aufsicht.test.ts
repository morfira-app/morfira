import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Shared oversight (ADR 0424). The view **collects** across the paths
 * that already decide today what someone sees — it extends nothing:
 *
 * 1. Only apps in which the person has a role (an admin: all); per app the existing functions
 *    with their view. A task that is in two apps appears once.
 * 2. Tasks assigned by name even without an app (S6) — but never computed as admin, otherwise an
 *    admin would see every task of the instance; a group assignment is not enough for that.
 * 3. “In meinem Namen” (on my behalf) asks for the responsible person; “all” only for admins.
 * 4. Undoing only by whoever vouches for it (an admin: any); deciding without an app only by those assigned by name,
 *    with the same rules as at the app's route.
 */

let apps: Array<{ id: number; slug: string; name: string }> = [];
let laufRow: Record<string, unknown> | undefined;
let erlaubt = true;
const abfragen: Array<{ sql: string; params: unknown[] }> = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  abfragen.push({ sql: s, params: params ?? [] });
  if (/FROM app\.application\b/.test(s) && /ORDER BY (a\.)?name/.test(s)) return { rows: apps };
  if (s.includes('FROM app.ai_run r') && s.includes('LEFT JOIN app.application a')) {
    return { rows: [] };
  }
  if (s.includes('SELECT 1 FROM app.ai_run WHERE id = $1')) return { rows: erlaubt ? [{}] : [] };
  if (s.includes('FROM app.workflow_run r JOIN app.workflow w')) {
    return { rows: laufRow ? [laufRow] : [] };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The existing paths — their boundaries are guards of their own; what counts here is that the view uses them.
const vorlagenJeApp = new Map<number, unknown[]>();
vi.mock('../services/vorlagen.js', async (orig) => ({
  ...(await orig<object>()),
  offeneVorlagen: vi.fn(async (appId: number) => vorlagenJeApp.get(appId) ?? []),
}));
const aufgabenJeAufruf: Array<{ ids: number[] | null; user: { isAdmin: boolean } }> = [];
let aufgabenJeApp = new Map<string, unknown[]>();
vi.mock('../services/workflows/meine-aufgaben.js', async (orig) => ({
  ...(await orig<object>()),
  actingUserInApp: vi.fn(async (auth: { username: string; isAdmin: boolean }) => ({
    username: auth.username,
    roles: [],
    isAdmin: auth.isAdmin,
  })),
  meineAufgaben: vi.fn(async (ids: number[] | null, user: { isAdmin: boolean }) => {
    aufgabenJeAufruf.push({ ids, user });
    return aufgabenJeApp.get(JSON.stringify(ids)) ?? [];
  }),
}));
vi.mock('../services/app-scope.js', async (orig) => ({
  ...(await orig<object>()),
  appWorkflowIds: vi.fn(async (appId: number) => [appId * 10]),
}));
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<object>()),
  sichtbareSeiten: vi.fn(async () => 'alle'),
}));
const resume = vi.fn(async () => ({ status: 'success' }));
vi.mock('../services/workflows/engine.js', async (orig) => ({
  ...(await orig<object>()),
  resumeWorkflowRun: (...a: unknown[]) => resume(...(a as [])),
}));
const ruecknahme = vi.fn(async () => [{ ergebnis: 'wiederherstellen' }]);
vi.mock('../services/records/lauf-ruecknahme.js', async (orig) => ({
  ...(await orig<object>()),
  laufRuecknehmen: (...a: unknown[]) => ruecknahme(...(a as [])),
}));

const { wartetAufMich, inMeinemNamen, zugewieseneFreigabeEntscheiden } =
  await import('../services/aufsicht.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const ERIKA = { username: 'erika', roles: ['user'], isAdmin: false };
const ADMIN = { username: 'admin', roles: [], isAdmin: true };

const aufgabe = (runId: number, assignTo: unknown = null) => ({
  runId,
  assignTo,
  type: 'approval',
});

const token = (extra: Record<string, unknown> = {}) =>
  `Bearer ${signToken({
    userId: 7,
    username: 'erika',
    displayName: 'Erika',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  })}`;

beforeEach(() => {
  apps = [];
  laufRow = undefined;
  erlaubt = true;
  abfragen.length = 0;
  vorlagenJeApp.clear();
  aufgabenJeAufruf.length = 0;
  aufgabenJeApp = new Map();
  resume.mockClear();
  ruecknahme.mockClear();
  queryMock.mockClear();
});

describe('Wartet auf mich', () => {
  it('fragt nur die Apps mit Rolle der Person, und je App die vorhandenen Wege', async () => {
    apps = [
      { id: 1, slug: 'a', name: 'A' },
      { id: 2, slug: 'b', name: 'B' },
    ];
    vorlagenJeApp.set(1, [{ id: 5 }]);
    aufgabenJeApp.set('[20]', [aufgabe(100)]);
    const w = await wartetAufMich(ERIKA);
    const appsAbfrage = abfragen.find((a) => /ORDER BY (a\.)?name/.test(a.sql));
    expect(appsAbfrage?.sql).toContain('application_user_role');
    expect(appsAbfrage?.params).toEqual(['erika']);
    expect(w.apps.map((a) => a.appId)).toEqual([1, 2]);
    expect(w.anzahl).toBe(2);
  });

  it('ein globaler Admin sieht jede App (wie roleAllows)', async () => {
    apps = [{ id: 1, slug: 'a', name: 'A' }];
    await wartetAufMich(ADMIN);
    const appsAbfrage = abfragen.find((a) => /ORDER BY (a\.)?name/.test(a.sql));
    expect(appsAbfrage?.sql).not.toContain('application_user_role');
  });

  it('eine Aufgabe, die in zwei Apps steckt, steht einmal da', async () => {
    apps = [
      { id: 1, slug: 'a', name: 'A' },
      { id: 2, slug: 'b', name: 'B' },
    ];
    aufgabenJeApp.set('[10]', [aufgabe(100)]);
    aufgabenJeApp.set('[20]', [aufgabe(100), aufgabe(101)]);
    const w = await wartetAufMich(ERIKA);
    expect(w.apps.flatMap((a) => a.aufgaben.map((x) => (x as { runId: number }).runId))).toEqual([
      100, 101,
    ]);
  });

  it('S6: namentlich Zugewiesenes ohne App — nie als Admin gerechnet, keine Gruppe', async () => {
    aufgabenJeApp.set('null', [
      aufgabe(200, { kind: 'user', value: 'admin' }),
      aufgabe(201, { kind: 'group', value: 'buero' }),
      aufgabe(202, null),
      aufgabe(203, { kind: 'user', value: 'jemand' }),
    ]);
    const w = await wartetAufMich(ADMIN);
    expect(w.zugewiesen.map((a) => a.runId)).toEqual([200]);
    const s6 = aufgabenJeAufruf.find((a) => a.ids === null);
    expect(s6?.user.isAdmin).toBe(false);
  });
});

describe('In meinem Namen', () => {
  it('fragt nach dem Verantwortlichen; „alle“ gilt nur für Admins', async () => {
    await inMeinemNamen(ERIKA, { alle: true });
    expect(abfragen.at(-1)?.params[0]).toBe('erika');
    await inMeinemNamen(ADMIN, { alle: true });
    expect(abfragen.at(-1)?.params[0]).toBeNull();
    await inMeinemNamen(ADMIN);
    expect(abfragen.at(-1)?.params[0]).toBe('admin');
  });

  it('der Zeitraum bleibt zwischen 1 und 30 Tagen', async () => {
    await inMeinemNamen(ERIKA, { tage: 400 });
    expect(abfragen.at(-1)?.params[1]).toBe(30);
    await inMeinemNamen(ERIKA, { tage: 0 });
    expect(abfragen.at(-1)?.params[1]).toBe(1);
  });
});

describe('Entscheiden ohne App (S6)', () => {
  const lauf = (node: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    status: 'waiting',
    started_by: 'chef',
    resume_state: { pausedNodeId: 'n1', pausedNodeType: 'approval' },
    config: { nodes: [{ id: 'n1', type: 'approval', ...node }] },
    ...extra,
  });

  it('entscheidet eine mir namentlich zugewiesene Freigabe über resumeWorkflowRun', async () => {
    laufRow = lauf({ assignTo: { kind: 'user', value: 'erika' } });
    await zugewieseneFreigabeEntscheiden(7, ERIKA, 'approved', '');
    expect(resume).toHaveBeenCalledWith(7, 'approved', 'erika', undefined, undefined);
  });

  it('nicht für Gruppen, andere Personen, Aufgaben mit Eingaben oder ohne Zuweisung', async () => {
    for (const fall of [
      lauf({ assignTo: { kind: 'group', value: 'user' } }),
      lauf({ assignTo: { kind: 'user', value: 'jemand' } }),
      lauf({}),
      lauf(
        { assignTo: { kind: 'user', value: 'erika' } },
        { resume_state: { pausedNodeId: 'n1', pausedNodeType: 'user_interaction' } }
      ),
    ]) {
      laufRow = fall;
      await expect(zugewieseneFreigabeEntscheiden(7, ERIKA, 'approved', '')).rejects.toMatchObject({
        statusCode: 404,
      });
    }
    // Even an admin here decides only what is assigned to them by name.
    laufRow = lauf({ assignTo: { kind: 'user', value: 'erika' } });
    await expect(zugewieseneFreigabeEntscheiden(7, ADMIN, 'approved', '')).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(resume).not.toHaveBeenCalled();
  });

  it('Vier-Augen-Regel, Übernahme und Begründungspflicht wie an der Route der App', async () => {
    laufRow = lauf(
      { assignTo: { kind: 'user', value: 'erika' }, notStarter: true },
      { started_by: 'erika' }
    );
    await expect(zugewieseneFreigabeEntscheiden(7, ERIKA, 'approved', '')).rejects.toMatchObject({
      statusCode: 403,
    });
    laufRow = lauf(
      { assignTo: { kind: 'user', value: 'erika' } },
      {
        resume_state: { pausedNodeId: 'n1', pausedNodeType: 'approval', claim: { by: 'jan' } },
      }
    );
    await expect(zugewieseneFreigabeEntscheiden(7, ERIKA, 'approved', '')).rejects.toMatchObject({
      statusCode: 409,
    });
    laufRow = lauf({ assignTo: { kind: 'user', value: 'erika' }, requireComment: 'reject' });
    await expect(zugewieseneFreigabeEntscheiden(7, ERIKA, 'rejected', '')).rejects.toMatchObject({
      statusCode: 400,
    });
    await zugewieseneFreigabeEntscheiden(7, ERIKA, 'rejected', 'passt nicht');
    expect(resume).toHaveBeenCalledTimes(1);
  });
});

describe('Routen', () => {
  it('zurücknehmen nur, wer einsteht — ein fremder Lauf antwortet wie ein nicht vorhandener', async () => {
    const app = createApp();
    erlaubt = false;
    const fremd = await request(app)
      .post('/api/apps/aufsicht/laeufe/42/ruecknahme')
      .set('Authorization', token());
    expect(fremd.status).toBe(404);
    expect(ruecknahme).not.toHaveBeenCalled();
    const pruefung = abfragen.find((a) => a.sql.includes('SELECT 1 FROM app.ai_run WHERE id = $1'));
    expect(pruefung?.params).toEqual([42, 'erika']);

    erlaubt = true;
    const eigen = await request(app)
      .post('/api/apps/aufsicht/laeufe/42/ruecknahme')
      .set('Authorization', token());
    expect(eigen.status).toBe(200);
    expect(ruecknahme).toHaveBeenCalledWith(42, { ausfuehren: true, username: 'erika' });
  });

  it('ein Admin darf jeden Lauf zurücknehmen (keine Bedingung auf den Verantwortlichen)', async () => {
    await request(createApp())
      .get('/api/apps/aufsicht/laeufe/42/ruecknahme')
      .set('Authorization', token({ username: 'admin', isAdmin: true }));
    const pruefung = abfragen.find((a) => a.sql.includes('SELECT 1 FROM app.ai_run WHERE id = $1'));
    expect(pruefung?.params).toEqual([42, null]);
  });

  it('ohne Anmeldung nichts', async () => {
    const res = await request(createApp()).get('/api/apps/aufsicht');
    expect(res.status).toBe(401);
  });
});
