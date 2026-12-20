import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Notifications from one hand (ADR 0465) against a **real**, fully migrated Postgres: the
 * table from migration 273, `ON CONFLICT` on the Core ID, debouncing via the table (that is,
 * across a restart), the delivery deadline and the takeover of the old alarm address into the list
 * — only the database checks that, the stub accepts any SQL.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));

const CORE = {
  id: 0,
  appId: null,
  name: 'Umgebung (.env)',
  slug: 'env',
  provider: 'openai-compatible',
  config: { baseUrl: 'http://core.test/v1', forwardEndUser: true },
  secretRef: null,
  isActive: true,
};
vi.mock('../services/ai/llm-connections.js', () => ({
  AI_DEFAULT_CONNECTION_KEY: 'ai.default_connection',
  listLlmConnections: vi.fn(async () => [CORE]),
  buildProviderConfig: vi.fn(async () => ({ baseUrl: 'http://core.test/v1', apiKey: 'apps-key' })),
}));

const { ereignisseAnlegen, holeCoreEreignisse, offeneZustellen, resetCoreEreignisStand } =
  await import('../services/ops/core-ereignisse.js');
const { leseAlarmEmpfaenger } = await import('../services/ops/alarm-empfaenger.js');

const vor = (ms: number) => new Date(Date.now() - ms).toISOString();

describe.skipIf(!URL)('Ereignisse des Core gegen Postgres (ADR 0465)', () => {
  const abrufe: string[] = [];
  let ereignisse: Array<Record<string, unknown>> = [];
  /** A Core that, like `events_for_morfira`, delivers only what comes after the marker. */
  const fakeCore = (async (url: string) => {
    abrufe.push(url);
    const nach = Number(new globalThis.URL(url).searchParams.get('after') ?? '0');
    const neu = ereignisse.filter((e) => Number(e['id']) > nach);
    return new Response(
      JSON.stringify({
        events: neu,
        next: neu.length ? neu.at(-1)!['id'] : nach,
        more: false,
        latest: ereignisse.length ? ereignisse.at(-1)!['id'] : 0,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const alarme: Array<{ key: string; message: string }> = [];
  let meldungen: Array<{ title: string }> = [];
  let empfaengerDerMeldung = 2;
  const deps = {
    raise: (a: { key: string; message: string }) => void alarme.push(a),
    melde: async (m: { title: string }) => {
      meldungen.push(m);
      return empfaengerDerMeldung;
    },
    now: () => new Date(),
  };

  async function zustellungen(): Promise<Array<[string, string, string | null]>> {
    const { rows } = await halter.db!.query<{
      event: string;
      zustellung: string;
      alarm_key: string | null;
    }>('SELECT event, zustellung, alarm_key FROM app.core_ereignis ORDER BY core_id');
    return rows.map((r) => [r.event, r.zustellung, r.alarm_key]);
  }

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query(`SELECT to_regclass('app.core_ereignis') AS t`);
    if (!da.rows[0]?.t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  beforeEach(async () => {
    resetCoreEreignisStand();
    abrufe.length = 0;
    alarme.length = 0;
    meldungen = [];
    empfaengerDerMeldung = 2;
    await halter.db!.query('DELETE FROM app.core_ereignis');
    ereignisse = [
      {
        id: 11,
        event: 'approval.requested',
        payload: { approval_id: 'a1', requester: 'agent:buchhalter', action_type: 'email_send' },
        created_at: vor(60_000),
      },
      {
        id: 12,
        event: 'run.failed',
        payload: { agent: 'buchhalter', trigger: 'heartbeat', error: 'Zeitgrenze' },
        created_at: vor(50_000),
      },
      { id: 13, event: 'sync.completed', payload: { source: 'postfach' }, created_at: vor(40_000) },
      // Two days ago — the first fetch of an instance should wake nobody with old stuff.
      {
        id: 14,
        event: 'plugin.load_failed',
        payload: { plugin: 'ocr' },
        created_at: vor(2 * 86_400_000),
      },
      { id: 15, event: 'zukunft.neu', payload: {}, created_at: vor(30_000) },
    ];
  });

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.core_ereignis');
    await halter.db?.end();
  });

  it('holt ab, ordnet jedes Ereignis nach der Liste zu und legt jedes nur einmal an', async () => {
    const stand = await holeCoreEreignisse(fakeCore, deps);
    expect(stand).toMatchObject({ kind: 'ok', imported: 5, zugestellt: 2 });
    expect(abrufe[0]).toContain('/v1/morfira/events?limit=200&after=0');
    expect(await zustellungen()).toEqual([
      ['approval.requested', 'meldung', null],
      ['run.failed', 'alarm', 'core-lauf:buchhalter'],
      ['sync.completed', 'protokoll', null],
      ['plugin.load_failed', 'verspaetet', null],
      ['zukunft.neu', 'unbekannt', null],
    ]);
    expect(meldungen.map((m) => m.title)).toEqual(['Genehmigung angefragt: email_send']);
    expect(alarme.map((a) => a.key)).toEqual(['core-lauf:buchhalter']);

    // Second fetch: the marker is the highest ID, nothing new, nobody is woken a second time.
    const zweiter = await holeCoreEreignisse(fakeCore, deps);
    expect(zweiter).toMatchObject({ kind: 'ok', imported: 0, zugestellt: 0 });
    expect(abrufe[1]).toContain('after=15');
    expect(alarme).toHaveLength(1);
    expect(meldungen).toHaveLength(1);

    // Even if Core sent the same events once more: ON CONFLICT creates nothing.
    const nochmal = (async () =>
      new Response(JSON.stringify({ events: ereignisse, next: 15, more: false, latest: 15 }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await holeCoreEreignisse(nochmal, deps)).toMatchObject({ imported: 0 });
    // And directly on the table (the fetch already filters by the marker): creating the same ID a
    // second time creates nothing and does not throw.
    expect(
      await ereignisseAnlegen([
        { id: 12, event: 'run.failed', payload: {}, created_at: vor(1_000) },
        { id: 12, event: 'run.failed', payload: {}, created_at: vor(1_000) },
      ] as never)
    ).toBe(0);
  });

  it('entprellt über die Tabelle: derselbe Agent einmal in 24 Stunden, ein anderer sofort', async () => {
    await holeCoreEreignisse(fakeCore, deps);
    ereignisse.push(
      {
        id: 16,
        event: 'run.failed',
        payload: { agent: 'buchhalter', error: 'wieder' },
        created_at: vor(20_000),
      },
      {
        id: 17,
        event: 'run.failed',
        payload: { agent: 'mahner', error: 'neu' },
        created_at: vor(10_000),
      }
    );
    await holeCoreEreignisse(fakeCore, deps);
    expect((await zustellungen()).slice(5)).toEqual([
      ['run.failed', 'entprellt', 'core-lauf:buchhalter'],
      ['run.failed', 'alarm', 'core-lauf:mahner'],
    ]);
    expect(alarme.map((a) => a.key)).toEqual(['core-lauf:buchhalter', 'core-lauf:mahner']);

    // After 24 hours the same key may go again.
    await halter.db!.query(
      `UPDATE app.core_ereignis SET empfangen_am = NOW() - INTERVAL '25 hours' WHERE alarm_key = 'core-lauf:buchhalter'`
    );
    ereignisse.push({
      id: 18,
      event: 'run.failed',
      payload: { agent: 'buchhalter' },
      created_at: vor(5_000),
    });
    await holeCoreEreignisse(fakeCore, deps);
    expect(alarme.at(-1)?.key).toBe('core-lauf:buchhalter');
  });

  it('eine Genehmigung ohne benennbaren Empfänger geht als Alarm hinaus', async () => {
    empfaengerDerMeldung = 0;
    ereignisse = [ereignisse[0]!];
    await holeCoreEreignisse(fakeCore, deps);
    expect(await zustellungen()).toEqual([['approval.requested', 'alarm', 'core-genehmigung:a1']]);
    expect(alarme[0]?.message).toContain('Genehmigung angefragt');
  });

  it('eine offene Zeile (Neustart zwischen Anlegen und Zustellen) wird nachgeholt', async () => {
    await halter.db!.query(
      `INSERT INTO app.core_ereignis (core_id, event, payload, core_at)
       VALUES (99, 'budget.exhausted', '{"scope_type":"global","scope_ref":null}', NOW())`
    );
    expect(await offeneZustellen(deps)).toBe(1);
    expect(alarme.map((a) => a.key)).toEqual(['core-budget:global:-:erschoepft']);
    expect(alarme[0]!.message).toContain('nicht das KI-Kontingent von Morfira');
  });

  it('Mig. 273 übernimmt die eine Alarm-Adresse als ersten Eintrag der Liste', async () => {
    const sql = readFileSync(
      resolve(
        import.meta.dirname,
        '../../../../db/migrations/273_benachrichtigungen_aus_einer_hand.sql'
      ),
      'utf8'
    );
    const uebernahme =
      /INSERT INTO app\.instance_setting[\s\S]*?ON CONFLICT \(key\) DO NOTHING;/.exec(sql)?.[0];
    expect(uebernahme, 'Übernahme in der Migration gefunden').toBeDefined();
    await halter.db!.query(
      `DELETE FROM app.instance_setting WHERE key IN ('ops.alertEmail', 'ops.alertEmails')`
    );
    await halter.db!.query(
      `INSERT INTO app.instance_setting (key, value) VALUES ('ops.alertEmail', 'betrieb@example.org')`
    );
    await halter.db!.query(uebernahme!);
    const lies = async (key: string) =>
      (
        await halter.db!.query<{ value: string }>(
          'SELECT value FROM app.instance_setting WHERE key = $1',
          [key]
        )
      ).rows[0]?.value ?? null;
    expect(await lies('ops.alertEmails')).toBe('["betrieb@example.org"]');
    // A second run does not overwrite a list that has been maintained in the meantime.
    await halter.db!.query(
      `UPDATE app.instance_setting SET value = '["a@x.de","b@x.de"]' WHERE key = 'ops.alertEmails'`
    );
    await halter.db!.query(uebernahme!);
    expect(await leseAlarmEmpfaenger(lies)).toEqual(['a@x.de', 'b@x.de']);
    await halter.db!.query(
      `DELETE FROM app.instance_setting WHERE key IN ('ops.alertEmail', 'ops.alertEmails')`
    );
  });
});
