import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The polling trigger (ADR 0445) against a **real** Postgres with migration 263: lock and fencing
 * (`sperren`/`abschliessen`), “runs and state in one transaction” (a crash in between leaves
 * both unchanged), created runs (`pending` + item in `workflow_run_start`) and their atomic
 * start, reset
 * only without a running poll, the capped log, due polls — and once the whole path with
 * an in-process HTTP server. A mocked pool would check neither columns nor transactions.
 *
 * Runs only with `TEST_PG_URL` (via `pnpm test:pg`, which creates a migrated database per file).
 */

const URL_PG = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])),
    connect: () => (halter.db as pg.Pool).connect(),
  },
}));

const {
  pgSpeicher,
  standZuruecksetzen,
  standVerwerfen,
  angelegteVerwerfen,
  abfrageZustand,
  abgebrochenErneutZustellen,
  abgebrochenVerwerfen,
  PROTOKOLL_ZEILEN,
} = await import('../services/workflows/abfrage/speicher.js');
const { getWorkflowStepHandler, registerWorkflowStep } =
  await import('../services/workflows/registry.js');
const { PROZESS_KENNUNG } = await import('../services/prozess.js');
const { abfrageAusfuehren, angelegteLaeufeStarten } =
  await import('../services/workflows/abfrage/poller.js');
const { starteAngelegtenLauf } = await import('../services/workflows/engine.js');
const { findPollTriggerUsages, pollTriggerProblems } =
  await import('../services/workflows/abfrage/verweise.js');
const { gestoerteAbfragen } = await import('../services/ops/status.js');

const T0 = new Date('2026-11-12T10:00:00Z');
const plus = (ms: number) => new Date(T0.getTime() + ms);

let server: Server;
let basis = '';
let liste: Array<{ id: string }> = [];

const WORKFLOW_KONFIG = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 } },
    { id: 'n0', type: 'log', message: 'Element ${vars.item.id}', position: { x: 0, y: 100 } },
  ],
  edges: [{ id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' }],
};

function trigger(connectorId: number) {
  return {
    httpConnectorId: connectorId,
    operation: 'alle',
    intervalSeconds: 60,
    firstRun: 'all',
    state: { kind: 'seen_ids', idField: 'id' },
  };
}

async function neuerWorkflow(name: string, triggerConfig: unknown, aktiv = true): Promise<number> {
  const r = await halter.db!.query<{ id: number }>(
    `INSERT INTO app.workflow (name, trigger_type, trigger_config, config, is_active, verantwortlich)
     VALUES ($1, 'poll', $2, $3, $4, 'chefin') RETURNING id`,
    [name, JSON.stringify(triggerConfig), JSON.stringify(WORKFLOW_KONFIG), aktiv]
  );
  return r.rows[0]!.id;
}

const stand = async (wf: number) =>
  (await halter.db!.query('SELECT * FROM app.workflow_abfrage_stand WHERE workflow_id = $1', [wf]))
    .rows[0];
const laeufe = async (wf: number) =>
  (
    await halter.db!.query(
      `SELECT r.id, r.status, s.start_vars, r.verantwortlich, r.started_by, r.error,
              r.error_info->>'art' AS art
         FROM app.workflow_run r LEFT JOIN app.workflow_run_start s ON s.run_id = r.id
        WHERE r.workflow_id = $1 ORDER BY r.id`,
      [wf]
    )
  ).rows;

/** Create a run from the polling trigger together with its item (`workflow_run_start`). */
async function laufMitElement(
  wf: number,
  status: string,
  startVars: Record<string, unknown>,
  {
    prozess = null,
    startedBy = 'system:poll',
    versuch = 1,
    alterTage = 0,
  }: { prozess?: string | null; startedBy?: string; versuch?: number; alterTage?: number } = {}
): Promise<number> {
  const r = await halter.db!.query<{ id: number }>(
    `INSERT INTO app.workflow_run (workflow_id, status, started_by, verantwortlich, prozess, versuch,
                                   started_at)
     VALUES ($1, $2, $3, 'chefin', $4, $5, now() - make_interval(days => $6::int)) RETURNING id`,
    [wf, status, startedBy, prozess, versuch, alterTage]
  );
  const id = r.rows[0]!.id;
  await halter.db!.query(
    'INSERT INTO app.workflow_run_start (run_id, start_vars) VALUES ($1, $2)',
    [id, JSON.stringify(startVars)]
  );
  return id;
}

const standNeu = (extra: Record<string, unknown> = {}) => ({
  abdruck: 'abc',
  einrichtung: null,
  marke: null,
  folge: null,
  folgeArt: null,
  gesehen: [{ k: 'a' }],
  letzterAbruf: T0,
  naechsterAbruf: plus(60_000),
  letzterErfolg: T0,
  fehlerArt: null,
  fehler: null,
  fehlerGegenstelle: null,
  fehlerInFolge: 0,
  pauseBis: null,
  hinweis: null,
  zugestellt: 1,
  ...extra,
});
const protokoll = {
  begonnen: T0,
  dauerMs: 5,
  connectorId: null,
  connector: null,
  operation: 'alle',
  seiten: 1,
  elemente: 1,
  neu: 1,
  laeufe: 1,
  ergebnis: 'ok' as const,
  fehlerArt: null,
  fehler: null,
  fehlerGegenstelle: null,
  hinweis: null,
  ausloeser: 'takt' as const,
};

describe.skipIf(!URL_PG)('Abfrage-Trigger (Postgres)', () => {
  let connectorId = 0;

  beforeAll(async () => {
    halter.db = new pg.Pool({ connectionString: URL_PG });
    const name = (await halter.db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!
      .n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    server = createServer((req, res) => {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ items: liste }));
      void req;
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // An instance-wide connector (no app, no approval needed) with a reading operation.
    const c = await halter.db.query<{ id: number }>(
      `INSERT INTO app.application_http_connector (app_id, name, config, is_active)
       VALUES (NULL, 'liste', $1, true) RETURNING id`,
      [
        JSON.stringify({
          baseUrl: `${basis}/liste`,
          allowPrivateHosts: ['127.0.0.1'],
          auth: { kind: 'none' },
          operations: [
            {
              key: 'alle',
              label: 'Alle',
              effect: 'read',
              method: 'GET',
              path: '/items',
              resultPath: 'items',
            },
          ],
        }),
      ]
    );
    connectorId = c.rows[0]!.id;
  });
  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    await halter.db?.end();
  });
  beforeEach(() => {
    liste = [];
  });

  it('Sperre: ein zweiter Abruf bekommt die Zeile nicht, nach Ablauf schon; fremdes Zeichen schreibt nichts', async () => {
    const wf = await neuerWorkflow('sperre', trigger(connectorId));
    const neu = { abdruck: 'abc', einrichtung: 'ab_jetzt' as const };
    // Process “one” is alive (heartbeat) — otherwise its lock would be orphaned and free (K5).
    await pgSpeicher.aufraeumen('eins', T0);
    expect(await pgSpeicher.sperren(wf, 'eins', T0, plus(300_000), neu)).not.toBeNull();
    expect(await pgSpeicher.sperren(wf, 'zwei', plus(1000), plus(301_000), neu)).toBeNull();
    // Fencing: whoever does not hold the lock writes nothing — no runs, no state.
    const r = await pgSpeicher.abschliessen(wf, 'zwei', {
      laeufe: [{ item: { id: 'x' } }],
      verantwortlich: 'chefin',
      stand: standNeu(),
      protokoll,
    });
    expect(r).toBeNull();
    expect(await laeufe(wf)).toHaveLength(0);
    // After expiry the next one takes over; the old one can no longer write afterwards.
    expect(await pgSpeicher.sperren(wf, 'drei', plus(400_000), plus(700_000), neu)).not.toBeNull();
    expect(
      await pgSpeicher.abschliessen(wf, 'eins', {
        laeufe: [],
        verantwortlich: null,
        stand: standNeu(),
        protokoll,
      })
    ).toBeNull();
  });

  it('Absturz zwischen Lauf-Anlage und Stand-Vorrücken: beides bleibt, wie es war', async () => {
    const wf = await neuerWorkflow('absturz', trigger(connectorId));
    await pgSpeicher.sperren(wf, 'tok', T0, plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    await expect(
      pgSpeicher.abschliessen(wf, 'tok', {
        laeufe: [{ item: { id: 'a' } }, { item: { id: 'b' } }],
        verantwortlich: 'chefin',
        stand: standNeu(),
        protokoll,
        haken: (p) => {
          if (p === 'nach_laeufen') throw new Error('Absturz');
        },
      })
    ).rejects.toThrow('Absturz');
    expect(await laeufe(wf)).toHaveLength(0);
    const s = await stand(wf);
    expect(s).toMatchObject({ gesehen: [], zugestellt: '0', sperre: 'tok', einrichtung: 'alles' });
    expect((await abfrageZustand(wf)).abrufe).toHaveLength(0);
  });

  it('Abschluss: Läufe angelegt (pending, Start-Variablen, verantwortlich), Stand vorgerückt, Sperre frei', async () => {
    const wf = await neuerWorkflow('abschluss', trigger(connectorId));
    await pgSpeicher.sperren(wf, 'tok', T0, plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    const ids = await pgSpeicher.abschliessen(wf, 'tok', {
      laeufe: [{ item: { id: 'a' } }],
      verantwortlich: 'chefin',
      stand: standNeu(),
      protokoll,
    });
    expect(ids).toHaveLength(1);
    expect(await laeufe(wf)).toEqual([
      expect.objectContaining({
        status: 'pending',
        start_vars: { item: { id: 'a' } },
        verantwortlich: 'chefin',
        started_by: 'system:poll',
      }),
    ]);
    expect(await stand(wf)).toMatchObject({
      sperre: null,
      gesperrt_bis: null,
      gesehen: [{ k: 'a' }],
      zugestellt: '1',
      abrufe: '1',
    });
    expect(await pgSpeicher.angelegteLaeufe(wf)).toBe(1);
    expect(await pgSpeicher.mitAngelegtenLaeufen()).toContain(wf);
  });

  it('Start eines angelegten Laufs: genau einmal, mit den Start-Variablen; ausgeschaltet bleibt er liegen', async () => {
    const wf = await neuerWorkflow('start', trigger(connectorId), false);
    await pgSpeicher.sperren(wf, 'tok', T0, plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    const [id] = (await pgSpeicher.abschliessen(wf, 'tok', {
      laeufe: [{ item: { id: 'S-1' } }],
      verantwortlich: 'chefin',
      stand: standNeu(),
      protokoll,
    }))!;
    // Turned off: not picked up, the run waits.
    expect(await starteAngelegtenLauf(id!)).toBeNull();
    expect((await laeufe(wf))[0]).toMatchObject({ status: 'pending' });
    await halter.db!.query('UPDATE app.workflow SET is_active = true WHERE id = $1', [wf]);
    // Two at the same time: only one runs.
    const [a, b] = await Promise.all([starteAngelegtenLauf(id!), starteAngelegtenLauf(id!)]);
    expect([a, b].filter((x) => x !== null)).toHaveLength(1);
    const lauf = (await laeufe(wf))[0];
    expect(lauf).toMatchObject({ status: 'success', start_vars: null, verantwortlich: 'chefin' });
    const schritt = await halter.db!.query(
      "SELECT output FROM app.workflow_run_step WHERE run_id = $1 AND step_type = 'log'",
      [id]
    );
    expect(schritt.rows[0]?.output).toMatchObject({ message: 'Element S-1' });
  });

  it('Zurücksetzen nur ohne laufenden Abruf; Zähler bleiben', async () => {
    const wf = await neuerWorkflow('zurueck', trigger(connectorId));
    await pgSpeicher.sperren(wf, 'tok', T0, plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    await pgSpeicher.abschliessen(wf, 'tok', {
      laeufe: [],
      verantwortlich: null,
      stand: standNeu({ marke: '2026-11-12T10:00:00.000Z', zugestellt: 3 }),
      protokoll,
    });
    await pgSpeicher.sperren(wf, 'tok2', plus(1000), plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    expect(await standZuruecksetzen(halter.db!, wf, 'neu', 'ab_jetzt', plus(2000))).toBe(false);
    // After the lock has expired it works.
    expect(await standZuruecksetzen(halter.db!, wf, 'neu', 'ab_jetzt', plus(400_000))).toBe(true);
    expect(await stand(wf)).toMatchObject({
      abdruck: 'neu',
      einrichtung: 'ab_jetzt',
      marke: null,
      gesehen: [],
      naechster_abruf: null,
      zugestellt: '3',
    });
  });

  it('Protokoll: je Workflow höchstens die jüngsten Zeilen', async () => {
    const wf = await neuerWorkflow('protokoll', trigger(connectorId));
    for (let i = 0; i < PROTOKOLL_ZEILEN + 3; i++) {
      await pgSpeicher.sperren(wf, `t${i}`, plus(i * 1000), plus(i * 1000 + 500), {
        abdruck: 'abc',
        einrichtung: 'alles',
      });
      await pgSpeicher.abschliessen(wf, `t${i}`, {
        laeufe: [],
        verantwortlich: null,
        stand: standNeu(),
        protokoll: { ...protokoll, dauerMs: i },
      });
    }
    const n = await halter.db!.query(
      'SELECT COUNT(*)::int AS n, MIN(dauer_ms) AS ab FROM app.workflow_abfrage_protokoll WHERE workflow_id = $1',
      [wf]
    );
    expect(n.rows[0]).toEqual({ n: PROTOKOLL_ZEILEN, ab: 3 });
  });

  it('fällig: eingeschaltet, Zeit erreicht, nicht gesperrt', async () => {
    const wf = await neuerWorkflow('faellig', trigger(connectorId));
    const aus = await neuerWorkflow('faellig-aus', trigger(connectorId), false);
    let f = (await pgSpeicher.faellige(T0)).map((x) => x.workflowId);
    expect(f).toContain(wf);
    expect(f).not.toContain(aus);
    // A live process holds the lock (heartbeat at time T0) — otherwise it would be free (K-b).
    await halter.db!.query(
      `INSERT INTO app.backend_prozess (kennung, gestartet, lebenszeichen) VALUES ('lebt', $1, $1)
       ON CONFLICT (kennung) DO UPDATE SET lebenszeichen = EXCLUDED.lebenszeichen`,
      [T0]
    );
    await pgSpeicher.sperren(wf, 'lebt#tok', T0, plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    expect((await pgSpeicher.faellige(T0)).map((x) => x.workflowId)).not.toContain(wf);
    await pgSpeicher.abschliessen(wf, 'lebt#tok', {
      laeufe: [],
      verantwortlich: null,
      stand: standNeu({ naechsterAbruf: plus(60_000) }),
      protokoll,
    });
    f = (await pgSpeicher.faellige(plus(30_000))).map((x) => x.workflowId);
    expect(f).not.toContain(wf);
    f = (await pgSpeicher.faellige(plus(60_000))).map((x) => x.workflowId);
    expect(f).toContain(wf);
  });

  it('der ganze Weg: Abruf über den echten Connector, Läufe angelegt und gestartet, Störung im Betriebs-Status', async () => {
    const wf = await neuerWorkflow('ganz', trigger(connectorId));
    liste = [{ id: 'e1' }, { id: 'e2' }];
    const r = await abfrageAusfuehren(wf, trigger(connectorId), 'hand');
    expect(r).toMatchObject({ ergebnis: 'ok', neu: 2 });
    // Starting happens in the background — wait here (a second worker returns immediately).
    await angelegteLaeufeStarten(wf);
    for (let i = 0; i < 100; i++) {
      if ((await laeufe(wf)).every((x) => x.status === 'success')) break;
      await new Promise((res) => setTimeout(res, 20));
    }
    const l = await laeufe(wf);
    expect(l.map((x) => x.status)).toEqual(['success', 'success']);
    const z = await abfrageZustand(wf);
    expect(z.stand).toMatchObject({ zugestellt: 2, fehlerInFolge: 0 });
    expect(z.abrufe[0]).toMatchObject({ ergebnis: 'ok', neu: 2, laeufe: 2, ausloeser: 'hand' });

    // Connector turned off: halted — and a fault in the operations status.
    await halter.db!.query(
      'UPDATE app.application_http_connector SET is_active = false WHERE id = $1',
      [connectorId]
    );
    const r2 = await abfrageAusfuehren(wf, trigger(connectorId), 'hand');
    expect(r2).toMatchObject({ ergebnis: 'angehalten', fehlerArt: 'connector_aus' });
    expect((await gestoerteAbfragen()).map((g) => g.workflowId)).toContain(wf);
    await halter.db!.query(
      'UPDATE app.application_http_connector SET is_active = true WHERE id = $1',
      [connectorId]
    );
  });

  it('verwaiste Läufe (M4): einmal neu angelegt, beim zweiten Tod fehlgeschlagen und eine Störung', async () => {
    const wf = await neuerWorkflow('verwaist', trigger(connectorId));
    const jetzt = new Date();
    // A live process (fresh heartbeat) and one without.
    await pgSpeicher.aufraeumen('lebend', jetzt);
    const lauf = async (prozess: string | null, startedBy = 'system:poll') =>
      laufMitElement(wf, 'running', { item: { id: 'R' } }, { prozess, startedBy });
    const tot = await lauf('tot-1');
    const lebt = await lauf('lebend');
    const fremd = await lauf(null, 'alice');
    const r1 = await pgSpeicher.aufraeumen('ich', jetzt);
    expect(r1.geborgen).toBe(1);
    const zeilen = async () =>
      (
        await halter.db!.query(
          `SELECT r.id, r.status, r.versuch, r.wiederholung_von, s.start_vars, r.error,
                  r.error_info->>'art' AS art, r.error_info->'teile' AS teile
             FROM app.workflow_run r LEFT JOIN app.workflow_run_start s ON s.run_id = r.id
            WHERE r.workflow_id = $1 ORDER BY r.id`,
          [wf]
        )
      ).rows;
    const z1 = await zeilen();
    expect(z1.find((z) => z.id === tot)).toMatchObject({
      status: 'aborted',
      art: 'lauf_abgebrochen',
      start_vars: null,
    });
    expect(z1.find((z) => z.id === lebt)).toMatchObject({ status: 'running' });
    expect(z1.find((z) => z.id === fremd)).toMatchObject({ status: 'running' });
    const neu = z1.find((z) => z.wiederholung_von === tot)!;
    expect(neu).toMatchObject({ status: 'pending', versuch: 2, start_vars: { item: { id: 'R' } } });
    // The second attempt dies too: failed, no third, fault.
    await halter.db!.query(
      "UPDATE app.workflow_run SET status = 'running', prozess = 'tot-2' WHERE id = $1",
      [neu.id]
    );
    await pgSpeicher.aufraeumen('ich', jetzt);
    const z2 = await zeilen();
    // N5: The item stays (until the runs' retention) — the admin decides.
    expect(z2.find((z) => z.id === neu.id)).toMatchObject({
      status: 'error',
      art: 'lauf_abgebrochen',
      start_vars: { item: { id: 'R' } },
      error: expect.stringContaining('auch beim 2. Versuch'),
    });
    expect(z2.filter((z) => z.wiederholung_von === neu.id)).toHaveLength(0);
    expect(await gestoerteAbfragen()).toContainEqual(
      expect.objectContaining({ workflowId: wf, art: 'lauf_abgebrochen' })
    );
    expect((await abfrageZustand(wf)).abgebrochen).toEqual([
      expect.objectContaining({ runId: neu.id, versuch: 2 }),
    ]);
    // Deliver again: a new created run with the same item; the item moves along.
    const dritter = await abgebrochenErneutZustellen(wf, neu.id);
    expect(dritter).not.toBeNull();
    const z3 = await zeilen();
    expect(z3.find((z) => z.id === dritter)).toMatchObject({
      status: 'pending',
      versuch: 3,
      wiederholung_von: neu.id,
      start_vars: { item: { id: 'R' } },
    });
    expect(z3.find((z) => z.id === neu.id)).toMatchObject({ start_vars: null });
    expect(z3.find((z) => z.id === neu.id)?.teile).toMatchObject({ erneut: dritter });
    expect(await abgebrochenErneutZustellen(wf, neu.id)).toBeNull();
    expect((await abfrageZustand(wf)).abgebrochen).toEqual([]);
    expect((await gestoerteAbfragen()).filter((g) => g.workflowId === wf)).toEqual([]);
    // The third dies too: again no automatic attempt; this time discard.
    await halter.db!.query(
      "UPDATE app.workflow_run SET status = 'running', prozess = 'tot-3' WHERE id = $1",
      [dritter]
    );
    await pgSpeicher.aufraeumen('ich', jetzt);
    // The message names the attempt — before, it said “for the second time” here as well (existing finding).
    expect((await zeilen()).find((z) => z.id === dritter)).toMatchObject({
      status: 'error',
      start_vars: { item: { id: 'R' } },
      error: expect.stringContaining('auch beim 3. Versuch'),
    });
    expect(await abgebrochenVerwerfen(halter.db!, wf, dritter!)).toBe(true);
    expect((await zeilen()).find((z) => z.id === dritter)).toMatchObject({
      start_vars: null,
      teile: expect.objectContaining({ verworfen: true }),
    });
    expect(await abgebrochenVerwerfen(halter.db!, wf, dritter!)).toBe(false);
    expect((await gestoerteAbfragen()).filter((g) => g.workflowId === wf)).toEqual([]);
  });

  it('verwaiste Läufe anderer Auslöser: erkennbar abgebrochen, nicht neu angelegt', async () => {
    const wf = await neuerWorkflow('verwaist-andere', trigger(connectorId));
    const jetzt = new Date();
    await pgSpeicher.aufraeumen('lebend', jetzt);
    const lauf = async (prozess: string | null, startedBy: string) =>
      (
        await halter.db!.query<{ id: number }>(
          `INSERT INTO app.workflow_run (workflow_id, status, started_by, prozess)
           VALUES ($1, 'running', $2, $3) RETURNING id`,
          [wf, startedBy, prozess]
        )
      ).rows[0]!.id;
    const ereignis = await lauf('tot-e', 'system:event:probe');
    const vonHand = await lauf('tot-h', 'alice');
    const lebt = await lauf('lebend', 'system:cron');
    const alt = await lauf(null, 'bob'); // before 2026-12 runs carried no process
    const r = await pgSpeicher.aufraeumen('ich', jetzt);
    expect(r.geborgen).toBe(2);
    const zeilen = (
      await halter.db!.query<{ id: number; status: string; error: string | null }>(
        'SELECT id, status, error FROM app.workflow_run WHERE workflow_id = $1 ORDER BY id',
        [wf]
      )
    ).rows;
    for (const id of [ereignis, vonHand]) {
      const z = zeilen.find((x) => x.id === id)!;
      expect(z.status).toBe('aborted');
      expect(z.error).toMatch(/Nicht erneut gestartet/);
    }
    expect(zeilen.find((x) => x.id === lebt)!.status).toBe('running');
    expect(zeilen.find((x) => x.id === alt)!.status).toBe('running');
    // Nothing created anew — no item to deliver.
    expect(zeilen).toHaveLength(4);
  });

  it('verwaister Lauf eines gelöschten Workflows (N3): nicht neu angelegt, Element verworfen, keine Störung', async () => {
    const wf = await neuerWorkflow('verwaist-geloescht', trigger(connectorId));
    const jetzt = new Date();
    const tot = await laufMitElement(wf, 'running', { item: { id: 'G' } }, { prozess: 'tot-g' });
    // A run canceled twice with a waiting item — this one is deleted as well.
    const alt = await laufMitElement(wf, 'error', { item: { id: 'H' } }, { versuch: 2 });
    await halter.db!.query(
      `UPDATE app.workflow_run SET error_info = '{"art":"lauf_abgebrochen","teile":{"versuch":2}}'
        WHERE id = $1`,
      [alt]
    );
    expect(await gestoerteAbfragen()).toContainEqual(
      expect.objectContaining({ workflowId: wf, art: 'lauf_abgebrochen' })
    );
    // Delete like the route does: turn off, note, discard created runs.
    await halter.db!.query(
      'UPDATE app.workflow SET is_active = false, geloescht_am = now() WHERE id = $1',
      [wf]
    );
    await angelegteVerwerfen(halter.db!, wf, 'workflow_geloescht');
    await pgSpeicher.aufraeumen('ich', jetzt);
    const l = await laeufe(wf);
    expect(l).toHaveLength(2);
    expect(l.find((x) => x.id === tot)).toMatchObject({
      status: 'aborted',
      start_vars: null,
      art: 'lauf_verworfen',
    });
    expect(l.find((x) => x.id === alt)).toMatchObject({ start_vars: null });
    expect((await gestoerteAbfragen()).filter((g) => g.workflowId === wf)).toEqual([]);
    // Only turned off (not deleted): created anew as usual — expiry applies.
    const wf2 = await neuerWorkflow('verwaist-aus', trigger(connectorId), false);
    await laufMitElement(wf2, 'running', { item: { id: 'A' } }, { prozess: 'tot-a' });
    await pgSpeicher.aufraeumen('ich', jetzt);
    expect((await laeufe(wf2)).map((x) => x.status)).toEqual(['aborted', 'pending']);
  });

  it('ein Lauf, der diesem Prozess entzogen wurde, schreibt nichts mehr und hört auf (N2)', async () => {
    const konfig = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        { id: 'n0', type: 'log', message: 'entziehen', position: { x: 0, y: 100 } },
        { id: 'n1', type: 'log', message: 'danach', position: { x: 0, y: 200 } },
      ],
      edges: [
        { id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' },
        { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'out' },
      ],
    };
    const wf = await neuerWorkflow('entzogen', trigger(connectorId));
    await halter.db!.query('UPDATE app.workflow SET config = $2 WHERE id = $1', [
      wf,
      JSON.stringify(konfig),
    ]);
    const id = await laufMitElement(wf, 'pending', { item: { id: 'E' } });
    const log = getWorkflowStepHandler('log')!;
    // During the first step another process declares the run orphaned (as
    // `verwaisteLaeufeBergen` would, if this process gave no heartbeat anymore).
    registerWorkflowStep('log', async (step, ctx) => {
      if ((step as { message?: string }).message === 'entziehen') {
        await halter.db!.query(
          `UPDATE app.workflow_run SET status = 'aborted', finished_at = now(),
                  error = 'Vermerk des anderen Prozesses',
                  error_info = '{"art":"lauf_abgebrochen","teile":{"versuch":1}}'
            WHERE id = $1`,
          [ctx.runId]
        );
      }
      return log(step, ctx);
    });
    try {
      const r = await starteAngelegtenLauf(id);
      expect(r?.status).not.toBe('success');
    } finally {
      registerWorkflowStep('log', log);
    }
    const [lauf] = await laeufe(wf);
    // The other's note stays; the second step never ran; the item is still there (the other
    // process would have taken it along to the new run).
    expect(lauf).toMatchObject({
      status: 'aborted',
      error: 'Vermerk des anderen Prozesses',
      art: 'lauf_abgebrochen',
      start_vars: { item: { id: 'E' } },
    });
    const schritte = await halter.db!.query(
      "SELECT output->>'message' AS m FROM app.workflow_run_step WHERE run_id = $1 AND step_type = 'log'",
      [id]
    );
    expect(schritte.rows.map((x) => x.m)).toEqual(['entziehen']);
  });

  it('ein Lauf, der diesem Prozess gehört, beendet sich wie gewohnt; sein Element geht mit dem Ende (N2)', async () => {
    const wf = await neuerWorkflow('ohne-prozess', trigger(connectorId));
    const id = await laufMitElement(wf, 'pending', { item: { id: 'O' } });
    expect((await starteAngelegtenLauf(id))?.status).toBe('success');
    expect((await laeufe(wf))[0]).toMatchObject({ status: 'success', start_vars: null });
    // The run was carried by this process — and was allowed to finish.
    const p = await halter.db!.query('SELECT prozess FROM app.workflow_run WHERE id = $1', [id]);
    expect(p.rows[0]?.prozess).toBe(PROZESS_KENNUNG);
  });

  it('angelegte Läufe (M5): verfallen nach der Frist, verwerfen von Hand, Löschen verwirft den Stand', async () => {
    const wf = await neuerWorkflow('verfall', trigger(connectorId), false);
    await laufMitElement(wf, 'pending', { item: { name: 'Erika', tel: '0151' } }, { alterTage: 8 });
    await laufMitElement(wf, 'pending', { item: { name: 'Max' } }, { alterTage: 1 });
    const z = await abfrageZustand(wf);
    expect(z.angelegt).toBe(2);
    expect(z.angelegtVerfaelltAm).not.toBeNull();
    await pgSpeicher.aufraeumen('ich', new Date());
    const nach = await laeufe(wf);
    expect(nach[0]).toMatchObject({ status: 'aborted', start_vars: null, art: 'lauf_verfallen' });
    expect(nach[1]).toMatchObject({ status: 'pending', start_vars: { item: { name: 'Max' } } });
    expect(await angelegteVerwerfen(halter.db!, wf, 'verworfen')).toBe(1);
    expect((await laeufe(wf))[1]).toMatchObject({ status: 'aborted', start_vars: null });
    expect((await abfrageZustand(wf)).angelegt).toBe(0);
    // State with seen list and running lock: deleting discards both.
    await pgSpeicher.sperren(wf, 'x#1', T0, plus(300_000), {
      abdruck: 'abc',
      einrichtung: 'alles',
    });
    await halter.db!.query(
      `UPDATE app.workflow_abfrage_stand SET gesehen = '[{"k":"a"}]', fehler_gegenstelle = 'Text' WHERE workflow_id = $1`,
      [wf]
    );
    await standVerwerfen(halter.db!, wf);
    expect(await stand(wf)).toMatchObject({
      gesehen: [],
      fehler_gegenstelle: null,
      sperre: null,
      einrichtung: 'ab_jetzt',
    });
  });

  it('eingeschaltet verfällt nichts still (N4): alter Rückstau wird als Störung gemeldet', async () => {
    const wf = await neuerWorkflow('rueckstau', trigger(connectorId));
    await laufMitElement(wf, 'pending', { item: { id: 'alt' } }, { alterTage: 8 });
    const r = await pgSpeicher.aufraeumen('ich', new Date());
    expect(r.verfallen).toBe(0);
    expect((await laeufe(wf))[0]).toMatchObject({
      status: 'pending',
      start_vars: { item: { id: 'alt' } },
    });
    expect(await gestoerteAbfragen()).toContainEqual(
      expect.objectContaining({ workflowId: wf, art: 'rueckstau_alt', fehlerInFolge: 1 })
    );
    // Turned off: then it expires.
    await halter.db!.query('UPDATE app.workflow SET is_active = false WHERE id = $1', [wf]);
    expect((await pgSpeicher.aufraeumen('ich', new Date())).verfallen).toBe(1);
    expect((await laeufe(wf))[0]).toMatchObject({ status: 'aborted', start_vars: null });
  });

  it('fällig trotz Sperre eines toten Prozesses (K-b)', async () => {
    const wf = await neuerWorkflow('faellig-tot', trigger(connectorId));
    const jetzt = new Date();
    await pgSpeicher.aufraeumen('lebt-noch', jetzt);
    await pgSpeicher.sperren(wf, 'lebt-noch#1', jetzt, new Date(jetzt.getTime() + 300_000), {
      abdruck: 'abc',
      einrichtung: 'ab_jetzt',
    });
    const faellig = async () => (await pgSpeicher.faellige(jetzt)).map((f) => f.workflowId);
    // A live process holds the lock: not due.
    expect(await faellig()).not.toContain(wf);
    // Its process gives no heartbeat anymore: due (the status says “the next tick takes over”).
    await halter.db!.query(
      "UPDATE app.workflow_abfrage_stand SET sperre = 'gestorben#1' WHERE workflow_id = $1",
      [wf]
    );
    expect(await faellig()).toContain(wf);
  });

  it('eine verlangte Pause hält auf — auch nach dem Zurücksetzen, das sie stehen lässt (K-a)', async () => {
    const wf = await neuerWorkflow('pause', trigger(connectorId));
    const jetzt = new Date();
    const faellig = async () => (await pgSpeicher.faellige(jetzt)).map((f) => f.workflowId);
    expect(await faellig()).toContain(wf);
    await standZuruecksetzen(halter.db!, wf, 'abc', 'ab_jetzt', jetzt);
    await halter.db!.query(
      'UPDATE app.workflow_abfrage_stand SET pause_bis = $2 WHERE workflow_id = $1',
      [wf, new Date(jetzt.getTime() + 600_000)]
    );
    expect(await faellig()).not.toContain(wf);
    expect(await standZuruecksetzen(halter.db!, wf, 'abc', 'ab_jetzt', jetzt)).toBe(true);
    expect((await stand(wf)).pause_bis).not.toBeNull();
    expect(await faellig()).not.toContain(wf);
  });

  it('Sperre eines Prozesses ohne Lebenszeichen ist frei (K5); der Zustand nennt sie verwaist', async () => {
    const wf = await neuerWorkflow('sperre-tot', trigger(connectorId));
    const jetzt = new Date();
    await pgSpeicher.aufraeumen('lebt-noch', jetzt);
    const neu = { abdruck: 'abc', einrichtung: 'ab_jetzt' as const };
    const bis = new Date(jetzt.getTime() + 300_000);
    expect(await pgSpeicher.sperren(wf, 'lebt-noch#1', jetzt, bis, neu)).not.toBeNull();
    expect(await pgSpeicher.sperren(wf, 'anderer#2', jetzt, bis, neu)).toBeNull();
    await halter.db!.query(
      "UPDATE app.workflow_abfrage_stand SET sperre = 'gestorben#1' WHERE workflow_id = $1",
      [wf]
    );
    expect((await abfrageZustand(wf, {}, jetzt)).stand?.sperreVerwaist).toBe(true);
    expect(await pgSpeicher.sperren(wf, 'anderer#2', jetzt, bis, neu)).not.toBeNull();
  });

  it('der Zustand zeigt die Merkliste nur als Zahl und Beispiele (K6) — ganz auf Anfrage', async () => {
    const wf = await neuerWorkflow('merkliste', trigger(connectorId));
    await pgSpeicher.sperren(wf, 'x#1', T0, plus(1000), { abdruck: 'abc', einrichtung: 'alles' });
    const gesehen = Array.from({ length: 40 }, (_, i) => ({ k: `k${i}` }));
    await pgSpeicher.abschliessen(wf, 'x#1', {
      laeufe: [],
      verantwortlich: null,
      stand: standNeu({ gesehen }),
      protokoll,
    });
    const knapp = (await abfrageZustand(wf)).stand!;
    expect(knapp.gesehenAnzahl).toBe(40);
    expect(knapp.gesehen).toHaveLength(5);
    expect((await abfrageZustand(wf, { alleGesehen: true })).stand!.gesehen).toHaveLength(40);
  });

  it('Verweise: Fundstelle bei einer Operation, die nicht mehr liest; Prüfung gegen den Bestand', async () => {
    await neuerWorkflow('verweis', trigger(connectorId), false);
    const c = await halter.db!.query<{ app_id: number | null; name: string; config: unknown }>(
      'SELECT app_id, name, config FROM app.application_http_connector WHERE id = $1',
      [connectorId]
    );
    const alt = c.rows[0]!;
    const ops = (alt.config as { operations: Array<Record<string, unknown>> }).operations;
    const funde = await findPollTriggerUsages({ id: connectorId, ...alt }, [
      { ...ops[0], effect: 'write' },
    ]);
    expect(funde).toContainEqual(
      expect.objectContaining({
        art: 'trigger',
        name: 'verweis',
        active: false,
        problem: 'problems.pollNotRead',
      })
    );
    expect(await pollTriggerProblems(trigger(connectorId))).toEqual([]);
    expect((await pollTriggerProblems(trigger(999_999))).map((p) => p.messageKey)).toEqual([
      'problems.pollUnknownConnector',
    ]);
  });
});
