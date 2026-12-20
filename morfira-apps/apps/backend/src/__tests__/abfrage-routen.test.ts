import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Management of the polling trigger (ADR 0445) through the real routes: saving and turning on
 * validate the declaration (schema and references — an operation that does not read is not
 * saved), “poll now” only when turned on, “reset state” only with one of the two kinds,
 * and a change to the connector that would break the trigger names it as the place found.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
} as never);

const OPS = [
  {
    key: 'suche',
    label: 'Suche',
    effect: 'read',
    method: 'GET',
    path: '/search',
    params: [{ key: 'seit', in: 'query', type: 'datetime' }],
    resultPath: 'issues',
  },
  {
    key: 'anlegen',
    label: 'Anlegen',
    effect: 'write',
    method: 'POST',
    path: '/issue',
    params: [],
    resultPath: 'x',
  },
];
const CONNECTOR = {
  id: 4,
  app_id: null,
  name: 'jira',
  is_active: true,
  config: { baseUrl: 'https://93.184.216.34', operations: OPS },
};
const TRIGGER = {
  httpConnectorId: 4,
  operation: 'suche',
  state: { kind: 'timestamp', field: 'fields.updated', param: 'seit', idField: 'key' },
};
let workflow: Record<string, unknown> = {};
/** Fingerprint of the stored state — `null`: no state. */
let standAbdruck: string | null = null;
/** Pause the remote system asked for — `null`: none. */
let pauseBis: Date | null = null;

function db(sql: string): { rows: unknown[]; rowCount: number } {
  if (/SELECT pause_bis FROM app\.workflow_abfrage_stand/.test(sql))
    return { rows: [{ pause_bis: pauseBis }], rowCount: 1 };
  if (/SELECT abdruck FROM app\.workflow_abfrage_stand/.test(sql))
    return standAbdruck === null
      ? { rows: [], rowCount: 0 }
      : { rows: [{ abdruck: standAbdruck }], rowCount: 1 };
  if (/INSERT INTO app\.workflow_abfrage_stand/.test(sql)) return { rows: [], rowCount: 1 };
  if (/UPDATE app\.workflow SET/.test(sql))
    return { rows: [{ id: 9, name: 'x', trigger_type: 'poll', is_active: false }], rowCount: 1 };
  if (/FROM app\.workflow_version/.test(sql))
    return {
      rows: [
        {
          version: 1,
          snapshot: {
            name: 'x',
            triggerType: 'poll',
            triggerConfig: { ...TRIGGER, operation: 'anders' },
            config: { nodes: [], edges: [] },
            isActive: true,
          },
        },
      ],
      rowCount: 1,
    };
  if (/FROM app\.application_http_connector WHERE id = \$1/.test(sql))
    return { rows: [CONNECTOR], rowCount: 1 };
  if (
    /SELECT name, trigger_config, is_active FROM app\.workflow\s+WHERE trigger_type = 'poll'/.test(
      sql
    )
  )
    return { rows: [{ name: 'Tickets', trigger_config: TRIGGER, is_active: false }], rowCount: 1 };
  if (/FROM app\.workflow WHERE id = \$1/.test(sql)) return { rows: [workflow], rowCount: 1 };
  if (/INSERT INTO app\.workflow \(/.test(sql))
    return { rows: [{ id: 9, name: 'x', is_active: false }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}

beforeEach(() => {
  workflow = { trigger_type: 'poll', trigger_config: TRIGGER, is_active: false, config: {} };
  standAbdruck = null;
  pauseBis = null;
  poolQuery.mockReset().mockImplementation(async (sql: string) => db(sql));
  clientQuery.mockReset().mockImplementation(async (sql: string) => db(sql));
});

const post = (url: string, body: object) =>
  request(app).post(url).set('Authorization', `Bearer ${admin}`).send(body);

describe('Abfrage-Trigger in der Verwaltung', () => {
  it('Anlegen: eine Abfrage ohne Deklaration oder mit schreibender Operation wird nicht gespeichert', async () => {
    const leer = await post('/api/admin/workflows', {
      name: 'a',
      triggerType: 'poll',
      triggerConfig: {},
      config: { nodes: [], edges: [] },
    });
    expect(leer.status).toBe(400);
    const schreibt = await post('/api/admin/workflows', {
      name: 'a',
      triggerType: 'poll',
      triggerConfig: {
        ...TRIGGER,
        operation: 'anlegen',
        state: { kind: 'seen_ids', idField: 'id' },
      },
      config: { nodes: [], edges: [] },
    });
    expect(schreibt.status).toBe(400);
    expect(schreibt.body.message).toMatch(/only reads/);
    const ok = await post('/api/admin/workflows', {
      name: 'a',
      triggerType: 'poll',
      triggerConfig: TRIGGER,
      config: { nodes: [], edges: [] },
      isActive: false,
    });
    expect(ok.status).toBe(201);
    const insert = poolQuery.mock.calls.find(([s]) =>
      /INSERT INTO app\.workflow \(/.test(s as string)
    );
    // $7 = is_active, $8 = eingeschaltet (ADR 0448).
    expect((insert?.[1] as unknown[])[6]).toBe(false);
    expect((insert?.[1] as unknown[])[7]).toBeNull();
  });

  it('ohne isActive entsteht ein Workflow mit Auslöser ohne Menschen am Server ausgeschaltet (ADR 0448)', async () => {
    const aktivBeim = async (triggerType: string, triggerConfig?: unknown, isActive?: boolean) => {
      poolQuery.mockClear();
      const r = await post('/api/admin/workflows', {
        name: `w-${triggerType}`,
        triggerType,
        ...(triggerConfig ? { triggerConfig } : {}),
        config: { nodes: [], edges: [] },
        ...(isActive !== undefined ? { isActive } : {}),
      });
      expect(r.status).toBe(201);
      const insert = poolQuery.mock.calls.find(([s]) =>
        /INSERT INTO app\.workflow \(/.test(s as string)
      );
      const aktiv = (insert?.[1] as unknown[])[6];
      // Turned off because isActive was missing: the response says so clearly (correction round, minor 1).
      expect(Boolean(r.body.hinweis)).toBe(isActive === undefined && aktiv === false);
      return aktiv;
    };
    expect(await aktivBeim('poll', TRIGGER)).toBe(false);
    expect(await aktivBeim('event')).toBe(false);
    expect(await aktivBeim('cron', { cronExpression: '0 * * * *' })).toBe(false);
    expect(await aktivBeim('manual')).toBe(true);
    // A human explicitly turns it on — still possible and validated (declaration, references).
    expect(await aktivBeim('event', undefined, true)).toBe(true);
  });

  it('Einschalten prüft die gespeicherte Deklaration', async () => {
    workflow = { ...workflow, trigger_config: { ...TRIGGER, operation: 'weg' } };
    const r = await request(app)
      .put('/api/admin/workflows/9')
      .set('Authorization', `Bearer ${admin}`)
      .send({ isActive: true });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/has no operation "weg"/);
  });

  it('„jetzt abrufen“ nur eingeschaltet; „zurücksetzen“ nur mit einer der beiden Arten', async () => {
    expect((await post('/api/admin/workflows/9/abfrage/jetzt', {})).status).toBe(409);
    expect((await post('/api/admin/workflows/9/abfrage/zuruecksetzen', {})).status).toBe(400);
    workflow = { ...workflow, trigger_type: 'cron' };
    expect((await post('/api/admin/workflows/9/abfrage/jetzt', {})).status).toBe(400);
  });

  it('ein Speichern, das den Stand entwertet, nie still (M2): 409, mit Angabe zurück „ab jetzt“', async () => {
    standAbdruck = 'ein-anderer-abdruck';
    const put = (body: object) =>
      request(app).put('/api/admin/workflows/9').set('Authorization', `Bearer ${admin}`).send(body);
    const ohne = await put({ triggerType: 'poll', triggerConfig: { ...TRIGGER, firstRun: 'all' } });
    expect(ohne.status).toBe(409);
    expect(ohne.body.code).toBe('POLL_STATE_RESET_REQUIRED');
    const mit = await put({
      triggerType: 'poll',
      triggerConfig: { ...TRIGGER, firstRun: 'all' },
      resetPollState: true,
    });
    expect(mit.status).toBe(200);
    // Reset means “from now on” — even if the declaration says “everything”.
    const reset = clientQuery.mock.calls.find(([q]) =>
      /INSERT INTO app\.workflow_abfrage_stand/.test(String(q))
    );
    expect((reset?.[1] as unknown[])[2]).toBe('ab_jetzt');
  });

  it('Takt, Überlappung, Grenzen ändern den Stand nicht — kein Nachfragen', async () => {
    const { deklarationsAbdruck } = await import('../services/workflows/abfrage/kern.js');
    const { workflowPollTriggerSchema } = await import('@morfira/zod-schemas');
    standAbdruck = deklarationsAbdruck(workflowPollTriggerSchema.parse(TRIGGER));
    const r = await request(app)
      .put('/api/admin/workflows/9')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        triggerType: 'poll',
        triggerConfig: {
          ...TRIGGER,
          intervalSeconds: 900,
          maxItems: 3,
          state: { ...TRIGGER.state, overlapSeconds: 90 },
        },
      });
    expect(r.status).toBe(200);
  });

  it('Zurückholen einer Fassung ändert „eingeschaltet“ nie (K2) und fragt beim Stand nach', async () => {
    standAbdruck = 'alt';
    const ohne = await post('/api/admin/workflows/9/versions/1/restore', {});
    expect(ohne.status).toBe(409);
    expect(ohne.body.code).toBe('POLL_STATE_RESET_REQUIRED');
    const mit = await post('/api/admin/workflows/9/versions/1/restore', { resetPollState: true });
    expect(mit.status).toBe(200);
    const update = clientQuery.mock.calls.find(([q]) =>
      /UPDATE app\.workflow SET name = \$1/.test(String(q))
    );
    expect(String(update?.[0])).not.toMatch(/is_active/);
  });

  it('Löschen verwirft angelegte Läufe und den Stand (M5)', async () => {
    const r = await request(app)
      .delete('/api/admin/workflows/9')
      .set('Authorization', `Bearer ${admin}`);
    expect(r.status).toBe(200);
    const sql = poolQuery.mock.calls.map(([q]) => String(q));
    // Created runs discarded, their items deleted, the workflow noted as deleted (N3).
    expect(
      sql.some((q) => /SET status = 'aborted'[\s\S]*DELETE FROM app\.workflow_run_start/.test(q))
    ).toBe(true);
    expect(sql.some((q) => /is_active = false, geloescht_am = now\(\)/.test(q))).toBe(true);
    expect(
      sql.some((q) => /UPDATE app\.workflow_abfrage_stand[\s\S]*gesehen = '\[\]'/.test(q))
    ).toBe(true);
  });

  it('„Jetzt abrufen“ während einer verlangten Pause fragt ausdrücklich nach (K-a)', async () => {
    workflow = { ...workflow, is_active: true };
    pauseBis = new Date(Date.now() + 3_600_000);
    const ohne = await post('/api/admin/workflows/9/abfrage/jetzt', {});
    expect(ohne.status).toBe(409);
    expect(ohne.body.details).toEqual({ grund: 'pause', pauseBis: pauseBis.toISOString() });
    // With the confirmation it gets past the pause — here up to the lock (the stand-in holds it).
    const mit = await post('/api/admin/workflows/9/abfrage/jetzt', { trotzPause: true });
    expect(mit.body.details?.grund).toBe('abfrage_laeuft');
    // An expired pause does not stop it.
    pauseBis = new Date(Date.now() - 1000);
    const abgelaufen = await post('/api/admin/workflows/9/abfrage/jetzt', {});
    expect(abgelaufen.body.details?.grund).toBe('abfrage_laeuft');
  });

  it('Zurücksetzen lässt eine verlangte Pause stehen (K-a)', async () => {
    const r = await post('/api/admin/workflows/9/abfrage/zuruecksetzen', { firstRun: 'from_now' });
    expect(r.status).toBe(200);
    const sql = poolQuery.mock.calls.map(([q]) => String(q));
    const reset = sql.find((q) => /ON CONFLICT \(workflow_id\) DO UPDATE/.test(q));
    expect(reset).toBeDefined();
    expect(reset).not.toMatch(/pause_bis/);
  });

  it('Einschalten holt einen gelöschten Workflow zurück (N3)', async () => {
    const r = await request(app)
      .put('/api/admin/workflows/9')
      .set('Authorization', `Bearer ${admin}`)
      .send({ isActive: true });
    expect(r.status).toBe(200);
    const update = clientQuery.mock.calls
      .map(([q, v]) => ({ q: String(q), v: v as unknown[] }))
      .find(({ q }) => /UPDATE app\.workflow SET is_active/.test(q));
    expect(update?.q).toMatch(/geloescht_am = NULL/);
    // The parameters stay numbered correctly: the WHERE's `$n` is the identifier.
    const wo = /WHERE id = \$(\d+)/.exec(update!.q)!;
    expect(update!.v[Number(wo[1]) - 1]).toBe(9);
    // Whoever turns “off” into “on” appears as “turned on by” (ADR 0448) — with the right number.
    const ein =
      /eingeschaltet = CASE WHEN is_active THEN eingeschaltet ELSE \$(\d+)::jsonb END/.exec(
        update!.q
      );
    expect(ein).not.toBeNull();
    expect(JSON.parse(update!.v[Number(ein![1]) - 1] as string)).toMatchObject({
      von: 'admin',
      art: 'mensch',
    });
  });

  it('ein zweimal abgebrochener Lauf ohne Element: erneut zustellen/verwerfen sagt es (N5)', async () => {
    const erneut = await post('/api/admin/workflows/9/abfrage/laeufe/5/erneut', {});
    expect(erneut.status).toBe(409);
    expect(erneut.body.details).toEqual({ grund: 'kein_element' });
    const weg = await post('/api/admin/workflows/9/abfrage/laeufe/5/verwerfen', {});
    expect(weg.status).toBe(409);
    expect(weg.body.details).toEqual({ grund: 'kein_element' });
  });

  it('409 nennen ihren Grund für die Oberfläche (K4)', async () => {
    const r = await post('/api/admin/workflows/9/abfrage/jetzt', {});
    expect(r.status).toBe(409);
    expect(r.body.details).toEqual({ grund: 'workflow_aus' });
  });

  it('eine Änderung am Connector, die den Trigger bräche, nennt ihn (OPERATION_IN_USE)', async () => {
    const r = await request(app)
      .put('/api/admin/http-connectors/4')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        config: {
          baseUrl: 'https://93.184.216.34',
          operations: [{ ...OPS[0], effect: 'write' }, OPS[1]],
        },
      });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('OPERATION_IN_USE');
    expect(r.body.details.operationUsages).toContainEqual(
      expect.objectContaining({ art: 'trigger', name: 'Tickets', problem: 'problems.pollNotRead' })
    );
  });
});
