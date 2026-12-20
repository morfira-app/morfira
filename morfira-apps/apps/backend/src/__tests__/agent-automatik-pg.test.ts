import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Automations that an agent builds** (ADR 0448; follow-up acceptance check for ADR 0446, finding N1) — against a
 * real, fully migrated Postgres, through the real MCP server with personal access and build approval,
 * with a remote system that records what it receives.
 *
 * The documented case: `build_create_workflow { triggerEvent: "action:completed", steps: [connector_call on
 * a writing operation] }` was turned on immediately; the next click of a human sent
 * `POST /items`. What is demonstrated here:
 *
 * - The workflow is created **turned off**, with a reason; turning it on through MCP does not work (the message
 *   says “only a human”), and no event starts it — nothing arrives at the remote system.
 * - An event workflow that only writes records is created turned on.
 * - New writing steps on a human's **turned-on** workflow: nothing changed.
 * - An action that a turned-on event workflow calls gets no writing steps.
 * - A webhook action with external effect is created turned off.
 * - Bound to an app: no workflow that writes into another app or listens to events of all apps.
 * - Correction round A: an agent never gets a webhook token; if a human created one, the
 *   action accepts no new steps as long as a follow-up workflow listens to it — and that workflow's calls show the
 *   triggering action with its origin (through the real webhook entry).
 * - Correction round B: bound only connectors that the app may see — no connector step without a
 *   target app, no instance-wide one without approval (workflow and action); reading without a human counts.
 * - If a human turns it on, every call from the run carries the origin: built by which agent
 *   (build run, when), turned on by whom — in the log and in the oversight view.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { resolveMcpClient } = await import('../mcp/client.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { startWorkflow } = await import('../services/workflows/engine.js');
const { initWorkflowTriggers, stopWorkflowTriggers } =
  await import('../services/workflows/triggers.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const app = createApp();
const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  // A domain without its own provider: the permissions are in the token (like workflow-status-entscheidung-pg).
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: false,
});
const { protokollGeschrieben } = await import('../services/http-connectors/aufruf-protokoll.js');
const { aufrufeFuerAufsicht, connectorUebersicht } =
  await import('../services/http-connectors/aufruf-sicht.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

const sha = (t: string) => createHash('sha256').update(t).digest('hex');

describe.skipIf(!URL)('Automatismen von Agenten (Postgres, MCP-Bauen)', () => {
  let appId = 0;
  let andereApp = 0;
  let connectorId = 0;
  let gegenstelle: Server;
  const eingang: Array<{ method: string; url: string }> = [];
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);

  async function mcp() {
    const token = randomBytes(24).toString('hex');
    await sql(
      `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, expires_at, verantwortlich, besitzer,
         bauen_bis)
       VALUES ('claude-code', $1, '[]', $2::jsonb, now() + interval '30 days', 'admin', 'admin',
         now() + interval '7 days')`,
      [sha(token), JSON.stringify([appId])]
    );
    const client = await resolveMcpClient(`Bearer ${token}`);
    if (!client) throw new Error('Zugang nicht aufgelöst');
    const server = buildAppsMcpServer(client);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'probe', version: '1' });
    await c.connect(b);
    const rufe = async (name: string, args: Record<string, unknown>) => {
      const r = (await runWithCostBearer(
        { bearer: `mcp:claude-code#${client.id}`, verantwortlich: 'admin', ausfuehrend: 'mcp' },
        () => c.callTool({ name, arguments: args })
      )) as { content: Array<{ text: string }>; isError?: boolean };
      return { text: r.content[0]?.text ?? '', fehler: r.isError === true };
    };
    return { client, rufe };
  }

  const schreibenderSchritt = () => ({
    type: 'connector_call',
    targetAppId: appId,
    httpConnectorId: connectorId,
    operation: 'anlegen',
    params: { titel: 'vom-agenten' },
  });

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    gegenstelle = createServer((req, res) => {
      eingang.push({ method: req.method ?? '', url: req.url ?? '' });
      req.resume();
      req.on('end', () => {
        res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(req.method === 'POST' ? { id: 'neu' } : { items: [] }));
      });
    });
    await new Promise<void>((r) => gegenstelle.listen(0, '127.0.0.1', r));
    const basis = `http://127.0.0.1:${(gegenstelle.address() as AddressInfo).port}`;

    const app = async (slug: string) =>
      (
        await sql(
          "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, $1, '{}', $2) RETURNING id",
          [slug, slug.replace(/-/g, '_')]
        )
      ).rows[0].id as number;
    const marke = Date.now();
    appId = await app(`automatik-${marke}`);
    andereApp = await app(`andere-${marke}`);
    connectorId = (
      await sql(
        `INSERT INTO app.application_http_connector (app_id, name, config, is_active, created_by)
         VALUES ($1, 'dienst', $2, true, 'admin') RETURNING id`,
        [
          appId,
          JSON.stringify({
            baseUrl: basis,
            allowPrivateHosts: ['127.0.0.1'],
            auth: { kind: 'none' },
            operations: [
              {
                key: 'anlegen',
                label: 'Anlegen',
                effect: 'write',
                method: 'POST',
                path: '/items',
                params: [{ key: 'titel', in: 'body', type: 'text' }],
              },
              {
                key: 'liste',
                label: 'Liste',
                effect: 'read',
                method: 'GET',
                path: '/items',
                params: [],
                resultPath: 'items',
              },
            ],
          }),
        ]
      )
    ).rows[0].id;
    for (const key of ['mcp.persoenliche_zugaenge', 'mcp.bauen']) {
      await sql(
        `INSERT INTO app.instance_setting (key, value) VALUES ($1, 'true')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key]
      );
    }
  });

  afterAll(async () => {
    await new Promise<void>((r) => gegenstelle?.close(() => r()));
    await halter.db?.end();
  });

  it('der belegte Fall: der Ereignis-Workflow mit schreibender Operation entsteht ausgeschaltet', async () => {
    const { client, rufe } = await mcp();
    const r = await rufe('build_create_workflow', {
      appId,
      name: 'Folge-Workflow',
      triggerEvent: 'action:completed',
      filterAppId: appId,
      steps: [schreibenderSchritt()],
    });
    expect(r.fehler).toBe(false);
    const aus = JSON.parse(r.text) as { workflowId: number; isActive: boolean; note: string };
    expect(aus.isActive).toBe(false);
    expect(aus.note).toMatch(/SWITCHED OFF/);
    expect(aus.note).toMatch(/writes through the operation "anlegen"/);
    // Honest over MCP: only a human in the editor (follow-up acceptance check, point 6).
    expect(aus.note).toMatch(/not over this access/);

    const wf = (
      await sql('SELECT is_active, agent_stand, eingeschaltet FROM app.workflow WHERE id = $1', [
        aus.workflowId,
      ])
    ).rows[0];
    expect(wf.is_active).toBe(false);
    expect(wf.eingeschaltet).toBeNull();
    expect(wf.agent_stand).toMatchObject({
      ausfuehrend: 'mcp',
      agent: `mcp:claude-code#${client.id}`,
      werkzeug: 'create_workflow',
      verantwortlich: 'admin',
    });
    // The session's build run (ADR 0427) is next to it.
    const lauf = (
      await sql('SELECT run_id FROM app.mcp_bau_sitzung WHERE zugang_id = $1', [client.id])
    ).rows[0];
    expect(wf.agent_stand.aiRunId).toBe(lauf.run_id);

    // Turning on through MCP: no follow-up question that would never be answered — “only a human”.
    const ein = await rufe('build_update_workflow', {
      appId,
      workflowId: aus.workflowId,
      isActive: true,
    });
    expect(JSON.parse(ein.text)).toMatchObject({ executed: false, humanRequired: true });
    expect(ein.text).toMatch(/no human in the conversation/);
    expect(
      (await sql('SELECT is_active FROM app.workflow WHERE id = $1', [aus.workflowId])).rows[0]
        .is_active
    ).toBe(false);

    // No event starts a turned-off workflow — nothing arrives at the remote system.
    await expect(
      startWorkflow(aus.workflowId, {
        startedBy: 'system:event:action:completed',
        verantwortlichAusWorkflow: true,
        initialVars: { appId },
      })
    ).rejects.toThrow(/not found/);
    expect(eingang).toEqual([]);

    // If a human turns it on (administration), every call carries the origin (ADR 0448 § 3).
    await sql(
      `UPDATE app.workflow SET is_active = true,
              eingeschaltet = jsonb_build_object('von', 'admin', 'am', now(), 'art', 'mensch')
        WHERE id = $1`,
      [aus.workflowId]
    );
    const ergebnis = await startWorkflow(aus.workflowId, {
      startedBy: 'system:event:action:completed',
      verantwortlichAusWorkflow: true,
      initialVars: { appId },
    });
    expect(ergebnis.status).toBe('success');
    expect(eingang.map((e) => `${e.method} ${e.url}`)).toEqual(['POST /items']);
    await protokollGeschrieben();
    const zeile = (
      await sql(
        `SELECT ausfuehrend, verantwortlich, automatik FROM app.connector_aufruf
          WHERE connector_id = $1 AND operation = 'anlegen'`,
        [connectorId]
      )
    ).rows[0];
    expect(zeile.ausfuehrend).toBe('workflow');
    expect(zeile.automatik).toEqual([
      expect.objectContaining({
        art: 'workflow',
        id: aus.workflowId,
        name: 'Folge-Workflow',
        agent: expect.objectContaining({
          agent: `mcp:claude-code#${client.id}`,
          werkzeug: 'create_workflow',
        }),
        eingeschaltet: expect.objectContaining({ von: 'admin', art: 'mensch' }),
      }),
    ]);
    // The person who vouches for it sees the call in their oversight — even without “all”.
    const sicht = await aufrufeFuerAufsicht({ username: 'admin', isAdmin: false } as never);
    expect(sicht.zeilen.find((z) => z.operation === 'anlegen')?.automatik?.[0]?.id).toBe(
      aus.workflowId
    );
    // On the connector it counts toward “by agents”.
    expect((await connectorUebersicht(connectorId)).durchAgenten).toBe(1);
  });

  it('ein Ereignis-Workflow, der nur Datensätze schreibt, entsteht eingeschaltet', async () => {
    const { rufe } = await mcp();
    const r = await rufe('build_create_workflow', {
      appId,
      name: 'Nur Protokoll',
      triggerEvent: 'action:completed',
      filterAppId: appId,
      steps: [
        { type: 'upsert_record', targetAppId: appId, collection: 'protokoll', data: { x: '1' } },
      ],
    });
    const aus = JSON.parse(r.text) as { workflowId: number; isActive: boolean };
    expect(aus.isActive).toBe(true);
    const wf = (
      await sql('SELECT is_active, eingeschaltet FROM app.workflow WHERE id = $1', [aus.workflowId])
    ).rows[0];
    expect(wf.is_active).toBe(true);
    expect(wf.eingeschaltet).toMatchObject({ art: 'agent' });
  });

  it('neue schreibende Schritte an einem eingeschalteten Workflow eines Menschen ändern nichts', async () => {
    const wf = (
      await sql(
        `INSERT INTO app.workflow (name, trigger_type, config, created_by, verantwortlich, is_active)
         VALUES ('Vom Menschen', 'event', '{"nodes":[],"edges":[]}', 'admin', 'admin', true) RETURNING id`
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.workflow_subscription (workflow_id, event_pattern, filter_config)
       VALUES ($1, 'action:completed', $2)`,
      [wf, JSON.stringify({ appId })]
    );
    const { rufe } = await mcp();
    const r = await rufe('build_update_workflow', {
      appId,
      workflowId: wf,
      steps: [schreibenderSchritt()],
    });
    expect(JSON.parse(r.text)).toMatchObject({ executed: false, humanRequired: true });
    expect(r.text).toMatch(/switched on with new steps/);
    const nachher = (await sql('SELECT config, agent_stand FROM app.workflow WHERE id = $1', [wf]))
      .rows[0];
    expect(nachher.config).toEqual({ nodes: [], edges: [] });
    expect(nachher.agent_stand).toBeNull();

    // Saving turned off works — then a human turns it on.
    const aus = await rufe('build_update_workflow', {
      appId,
      workflowId: wf,
      steps: [schreibenderSchritt()],
      isActive: false,
    });
    expect(JSON.parse(aus.text)).toMatchObject({ updated: true });
    expect(
      (await sql('SELECT is_active FROM app.workflow WHERE id = $1', [wf])).rows[0].is_active
    ).toBe(false);
  });

  it('eine Aktion, die ein eingeschalteter Ereignis-Workflow ruft, bekommt keine schreibenden Schritte', async () => {
    const aktion = (
      await sql(
        `INSERT INTO app.application_action (app_id, name, config, created_by, verantwortlich)
         VALUES ($1, 'Harmlos', $2, 'admin', 'admin') RETURNING id`,
        [
          appId,
          JSON.stringify({
            nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }],
            edges: [],
          }),
        ]
      )
    ).rows[0].id as number;
    const wf = (
      await sql(
        `INSERT INTO app.workflow (name, trigger_type, config, created_by, verantwortlich, is_active)
         VALUES ('Ruft Harmlos', 'cron', $1, 'admin', 'admin', true) RETURNING id`,
        [
          JSON.stringify({
            nodes: [{ id: 'n0', type: 'invoke_action', targetAppId: appId, actionId: aktion }],
            edges: [],
          }),
        ]
      )
    ).rows[0].id as number;
    const { rufe } = await mcp();
    const r = await rufe('build_update_action', {
      appId,
      actionId: aktion,
      steps: [{ type: 'connector_call', httpConnectorId: connectorId, operation: 'anlegen' }],
    });
    expect(JSON.parse(r.text)).toMatchObject({ executed: false, humanRequired: true });
    expect(r.text).toMatch(new RegExp(`called by workflow #${wf}`));
    const nachher = (await sql('SELECT config FROM app.application_action WHERE id = $1', [aktion]))
      .rows[0];
    expect(JSON.stringify(nachher.config)).not.toContain('connector_call');

    // Not even a reading operation: reading a foreign system without a human (correction round B).
    const lesend = await rufe('build_update_action', {
      appId,
      actionId: aktion,
      steps: [{ type: 'connector_call', httpConnectorId: connectorId, operation: 'liste' }],
    });
    expect(JSON.parse(lesend.text)).toMatchObject({ humanRequired: true });
    expect(lesend.text).toMatch(/reads a foreign system without a human through [^,.]*liste/);
    // Only records may go in.
    const daten = await rufe('build_update_action', {
      appId,
      actionId: aktion,
      steps: [{ type: 'log', message: 'x' }],
    });
    expect(JSON.parse(daten.text)).toMatchObject({ updated: true });
  });

  it('A: ein Agent bekommt kein Webhook-Token; die Folge-Workflows seiner Aktion zeigen ihre Herkunft', async () => {
    // A turned-on event workflow of a human that listens to the app's actions and writes.
    const folge = (
      await sql(
        `INSERT INTO app.workflow (name, trigger_type, config, created_by, verantwortlich, is_active)
         VALUES ('Folge vom Menschen', 'event', $1, 'admin', 'admin', true) RETURNING id`,
        [
          JSON.stringify({
            nodes: [
              { id: 'start', type: 'start', position: { x: 0, y: 0 } },
              { id: 'n0', position: { x: 0, y: 100 }, ...schreibenderSchritt() },
            ],
            edges: [{ id: 'e0', source: 'start', target: 'n0' }],
          }),
        ]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.workflow_subscription (workflow_id, event_pattern, filter_config)
       VALUES ($1, 'action:completed', $2)`,
      [folge, JSON.stringify({ appId })]
    );
    const { rufe } = await mcp();
    // The documented path: harmless webhook action, token in the response, the agent calls it itself.
    const r = await rufe('build_create_action', {
      appId,
      name: 'hook_harmlos',
      webhook: true,
      steps: [{ type: 'log', message: 'x' }],
    });
    const aus = JSON.parse(r.text) as { actionId: number; webhookToken: unknown; note: string };
    expect(aus.webhookToken).toBeNull();
    expect(aus.note).toMatch(/an agent never receives one/);
    expect(r.text).not.toMatch(/[0-9a-f]{32,}/);
    expect(
      (
        await sql('SELECT webhook_token_hash FROM app.application_action WHERE id = $1', [
          aus.actionId,
        ])
      ).rows[0].webhook_token_hash
    ).toBeNull();

    // A human creates the token in the administration — after that the action is an automation.
    const erzeugt = await request(app)
      .post(`/api/admin/actions/${aus.actionId}/webhook`)
      .set('Authorization', `Bearer ${admin}`);
    expect(erzeugt.status, JSON.stringify(erzeugt.body)).toBe(200);
    const token = erzeugt.body.data.webhookToken as string;
    expect(token).toBeTruthy();

    // New steps by the agent: the action triggers the follow-up workflow — only a human.
    const neu = await rufe('build_update_action', {
      appId,
      actionId: aus.actionId,
      steps: [{ type: 'log', message: 'y' }],
    });
    expect(JSON.parse(neu.text)).toMatchObject({ humanRequired: true });
    // By name, with what it does, and the way out (follow-up acceptance check, round 3).
    // Over MCP the request goes to the foreign agent, so it is English (Mehrsprachigkeit AP9).
    expect(neu.text).toMatch(
      /it runs without a human's click \(through its webhook\) and triggers /
    );
    expect(neu.text).toMatch(
      /follow-up workflow \\?"Folge vom Menschen\\?" \(#\d+\), which itself acts outside: writes through the operation \\?"anlegen\\?"/
    );
    expect(neu.text).not.toMatch(/it runs [^.]*and acts outside/);
    expect(neu.text).toMatch(/subscription filter actionId/);

    // The opposite direction: the human workflow runs on the event of the action built by the agent —
    // its calls show the triggering action including origin.
    // Only this follow-up workflow should listen (we turn off those of the earlier cases).
    await sql('UPDATE app.workflow SET is_active = false WHERE id <> $1', [folge]);
    eingang.length = 0;
    initWorkflowTriggers();
    try {
      const antwort = await request(app).post(`/api/hooks/${token}`).send({ x: 1 });
      expect(antwort.status).toBe(200);
      for (let i = 0; i < 40 && eingang.length === 0; i++)
        await new Promise((w) => setTimeout(w, 100));
    } finally {
      stopWorkflowTriggers();
    }
    expect(eingang.map((e) => `${e.method} ${e.url}`)).toEqual(['POST /items']);
    await protokollGeschrieben();
    const zeile = (
      await sql(
        `SELECT automatik FROM app.connector_aufruf k JOIN app.workflow_run r ON r.id = k.workflow_run_id
          WHERE r.workflow_id = $1`,
        [folge]
      )
    ).rows[0];
    expect(zeile.automatik).toEqual([
      expect.objectContaining({
        art: 'ausloeser',
        id: aus.actionId,
        agent: expect.objectContaining({ werkzeug: 'create_action', ausfuehrend: 'mcp' }),
        // It was armed by the human who created the token.
        eingeschaltet: expect.objectContaining({ von: 'admin', art: 'mensch' }),
      }),
    ]);
  });

  it('B: gebunden an eine App nur Connectoren, die sie sehen darf — kein instanzweiter ohne Freigabe', async () => {
    const globalCrm = (
      await sql(
        `INSERT INTO app.application_http_connector (app_id, name, config, is_active, created_by)
         VALUES (NULL, 'global_crm', $1, true, 'admin') RETURNING id`,
        [
          JSON.stringify({
            baseUrl: 'http://127.0.0.1:1',
            allowPrivateHosts: ['127.0.0.1'],
            auth: { kind: 'none' },
            operations: [
              {
                key: 'kunden',
                label: 'Kunden',
                effect: 'read',
                method: 'GET',
                path: '/k',
                params: [],
                resultPath: 'items',
              },
            ],
          }),
        ]
      )
    ).rows[0].id as number;
    const { rufe } = await mcp();
    // The documented case: connector_call without a target app → upsert_record into the app, turned on.
    const ohneZiel = await rufe('build_create_workflow', {
      appId,
      name: 'CRM abziehen',
      triggerEvent: 'action:completed',
      filterAppId: appId,
      steps: [
        { type: 'connector_call', httpConnectorId: globalCrm, operation: 'kunden', resultKey: 'k' },
        {
          type: 'upsert_record',
          targetAppId: appId,
          collection: 'kunden',
          data: { roh: '${vars.k}' },
        },
      ],
    });
    expect(ohneZiel.fehler).toBe(true);
    expect(ohneZiel.text).toMatch(/has no targetAppId/);
    // With a target app: the app's view — not visible without approval.
    const mitZiel = await rufe('build_create_workflow', {
      appId,
      name: 'CRM abziehen',
      triggerEvent: 'action:completed',
      filterAppId: appId,
      steps: [
        {
          type: 'connector_call',
          targetAppId: appId,
          httpConnectorId: globalCrm,
          operation: 'kunden',
        },
      ],
    });
    expect(mitZiel.fehler).toBe(true);
    // Also an action with http_request on the instance-wide connector.
    const aktion = await rufe('build_create_action', {
      appId,
      name: 'crm',
      steps: [
        {
          type: 'http_request',
          method: 'GET',
          httpConnectorId: globalCrm,
          url: '/k',
          resultKey: 'r',
        },
      ],
    });
    expect(aktion.fehler).toBe(true);
    expect(aktion.text).toMatch(
      new RegExp(`connector ${globalCrm} is not visible to app ${appId}`)
    );
    expect(
      (await sql("SELECT count(*)::int AS n FROM app.workflow WHERE name = 'CRM abziehen'")).rows[0]
        .n
    ).toBe(0);
  });

  it('gebunden an eine App: kein Workflow in eine andere App, keiner, der alle Apps hört', async () => {
    const { rufe } = await mcp();
    const fremd = await rufe('build_create_workflow', {
      appId,
      name: 'Fremd',
      triggerEvent: 'action:completed',
      filterAppId: appId,
      steps: [{ type: 'upsert_record', targetAppId: andereApp, collection: 'x', data: {} }],
    });
    expect(fremd.fehler).toBe(true);
    expect(fremd.text).toMatch(new RegExp(`steps target app ${andereApp}`));
    const alle = await rufe('build_create_workflow', {
      appId,
      name: 'Alle',
      triggerEvent: 'action:completed',
      steps: [{ type: 'upsert_record', targetAppId: appId, collection: 'x', data: {} }],
    });
    expect(alle.fehler).toBe(true);
    expect(alle.text).toMatch(/no filterAppId/);
  });
});
