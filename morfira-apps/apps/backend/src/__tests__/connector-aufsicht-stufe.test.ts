import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConnectorOperation, HttpConnectorConfig } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0446 **at runtime**: the level of an action for
 * assistant and MCP (`aktionsUebersicht` → `run_action`, `apps_run_action`, follow-up questions) reads connector
 * and operation **at the moment of evaluation**; and an action that ran without consent sends at the
 * moment of the step only what is still readable by then.
 *
 * Against a real remote side in the process that records what arrives. The database is faked,
 * the connector lies in a mutable version — so the operation can be switched between evaluation
 * and run.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { aktionsUebersicht, fuehreAktionGestuftAus } = await import('../services/ai/tools-daten.js');
const {
  runInDatenLauf,
  ausserhalbDesDatenlaufs,
  nurLesendeOperationen,
  runNurMitLesendenOperationen,
} = await import('../services/records/daten-lauf.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { connectorCallLookupFuerApp } =
  await import('../services/http-connectors/operation-stufe.js');
const { collectFlowProblems } = await import('@morfira/builder-shared');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');

// ── Remote side ──────────────────────────────────────────────────────────────────────────────

const eingang: Array<{ method: string; url: string }> = [];
let server: Server;
let basis = '';
beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      eingang.push({ method: req.method ?? '', url: req.url ?? '' });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([{ id: 1 }]));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

// ── Database (faked) ─────────────────────────────────────────────────────────────────────────

/** The version of the operation `lesen` on connector 1 — mutable as in Administration. */
let fassung: Pick<ConnectorOperation, 'effect' | 'method'> = { effect: 'read', method: 'GET' };
let aktiv = true;

const connector = (): HttpConnectorConfig => ({
  baseUrl: basis,
  allowPrivateHosts: ['127.0.0.1'],
  auth: { kind: 'none' },
  operations: [
    { key: 'lesen', label: 'Lesen', path: '/items', params: [], ...fassung },
  ] as HttpConnectorConfig['operations'],
});

/** Actions of app 1: direct, nested, on a connector that is not released, into nothing. */
const AKTIONEN: Record<number, unknown> = {
  1: { steps: [{ type: 'connector_call', httpConnectorId: 1, operation: 'lesen' }] },
  2: { steps: [{ type: 'invoke_action', actionId: 1 }] },
  3: { steps: [{ type: 'try', actionId: 1, errorKey: 'f' }] },
  4: { steps: [{ type: 'for_each', actionId: 1, sourceKey: 'zeilen', itemVar: 'z' }] },
  5: { steps: [{ type: 'connector_call', httpConnectorId: 2, operation: 'lesen' }] },
  6: { steps: [{ type: 'connector_call', httpConnectorId: 1, operation: 'fehlt' }] },
};

const laeufe: Array<Record<string, unknown>> = [];
const schritte: Array<Record<string, unknown>> = [];

function datenbank(sql: string, p: unknown[]): { rows: unknown[]; rowCount?: number } {
  if (/FROM app\.application_http_connector c\b/.test(sql)) {
    // `sichtbareConnectoren`: connector 1 belongs to app 1, connector 2 is instance-wide without a release.
    return {
      rows: [
        {
          id: 1,
          app_id: 1,
          name: 'dienst',
          config: connector(),
          is_active: aktiv,
          freigegeben: false,
        },
        {
          id: 2,
          app_id: null,
          name: 'instanz',
          config: connector(),
          is_active: true,
          freigegeben: false,
        },
      ],
    };
  }
  if (/application_http_connector/.test(sql)) {
    const id = Number(p[0]);
    return id === 1 && aktiv
      ? { rows: [{ id: 1, app_id: 1, name: 'dienst', config: connector(), is_active: true }] }
      : { rows: [] };
  }
  if (/SELECT id, name, description, is_active, config FROM app\.application_action/.test(sql))
    return {
      rows: Object.entries(AKTIONEN).map(([id, config]) => ({
        id: Number(id),
        name: `Aktion ${id}`,
        description: null,
        is_active: true,
        config,
      })),
    };
  if (/SELECT config FROM app\.application_action\b/.test(sql))
    return { rows: [{ config: AKTIONEN[Number(p[0])] }], rowCount: 1 };
  if (/INSERT INTO app\.application_action_run_step/.test(sql)) {
    schritte.push({ id: schritte.length + 1, run_id: p[0], step_type: p[2] });
    return { rows: [{ id: schritte.length }] };
  }
  if (/UPDATE app\.application_action_run_step SET/.test(sql)) {
    const z = schritte[Number(p[3]) - 1];
    if (z) Object.assign(z, { status: p[0], error: p[2], error_info: json(p[4]) });
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO app\.application_action_run\b/.test(sql)) {
    laeufe.push({ id: laeufe.length + 1 });
    return { rows: [{ id: laeufe.length }] };
  }
  if (/UPDATE app\.application_action_run SET/.test(sql)) {
    const z = laeufe[Number(p[3]) - 1];
    if (z) Object.assign(z, { status: p[0], error: p[2], error_info: json(p[4]) });
    return { rows: [], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

function json(v: unknown): unknown {
  return v === null || v === undefined ? null : JSON.parse(String(v));
}

beforeEach(() => {
  fassung = { effect: 'read', method: 'GET' };
  aktiv = true;
  eingang.length = 0;
  laeufe.length = 0;
  schritte.length = 0;
  resetOAuth2TokenCache();
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, p: unknown[] = []) => datenbank(String(sql), p));
});

const stufen = async () => {
  const u = await aktionsUebersicht(1);
  return Object.fromEntries([...u].map(([id, a]) => [id, a.risk]));
};

describe('Stufe aus dem Connector, wie er jetzt ist (ADR 0446)', () => {
  it('lesend per GET an einem eingeschalteten Connector: ohne Rückfrage — direkt und verschachtelt', async () => {
    const s = await stufen();
    for (const id of [1, 2, 3, 4]) expect(s[id]?.level, `Aktion ${id}`).toBe('autonomous');
  });

  it('unbekannt ist streng: instanzweiter Connector ohne Freigabe, fehlende Operation', async () => {
    const s = await stufen();
    expect(s[5]).toEqual({
      level: 'confirm',
      reasons: [
        {
          kind: 'side_effect',
          stepType: 'connector_call',
          operation: 'lesen',
          connector: 'unknown',
        },
      ],
    });
    expect(s[6]?.reasons[0]?.connector).toBe('unknown');
  });

  it('nachträglich auf „schreibt“ gestellt: die nächste Bewertung fragt nach — auch verschachtelt', async () => {
    expect((await stufen())[1]?.level).toBe('autonomous');
    fassung = { effect: 'write', method: 'POST' };
    const s = await stufen();
    for (const id of [1, 2, 3, 4]) {
      expect(s[id]?.level, `Aktion ${id}`).toBe('confirm');
      expect(s[id]?.reasons[0]?.connector, `Aktion ${id}`).toBe('write');
    }
    fassung = { effect: 'read', method: 'POST' };
    expect((await stufen())[1]?.reasons[0]?.connector).toBe('read_not_get');
  });

  it('ausgeschaltet: niemand hat die Aussage freigegeben — nach Rückfrage', async () => {
    aktiv = false;
    expect((await stufen())[1]?.reasons[0]?.connector).toBe('inactive');
  });
});

describe('Laufzeit: der Schritt entscheidet im Moment des Sendens noch einmal (ADR 0446)', () => {
  const ctx = { username: 'admin', runId: 77, humanMessage: undefined, confirmations: [] };
  const lauf = (actionId: number, risk: 'autonomous' | 'confirm', freigabe = false) =>
    runInDatenLauf(77, () =>
      fuehreAktionGestuftAus({
        appId: 1,
        actionId,
        aktion: {
          name: `Aktion ${actionId}`,
          risk: { level: risk, reasons: [] },
          params: [],
          paramsUsed: [],
        },
        rohParams: {},
        ctx,
        context: buildSystemContextTree({ appId: 1, username: 'admin', isAdmin: true }),
        isAdmin: true,
        ...(freigabe ? { freigabe: { von: 'mensch', vorlageId: 1 } } : {}),
      })
    );

  it('Positivkontrolle: eine lesende Operation wird gesendet', async () => {
    const out = JSON.parse(await lauf(1, 'autonomous')) as { status: string };
    expect(out.status).toBe('success');
    expect(eingang).toEqual([{ method: 'GET', url: '/items' }]);
  });

  it('zwischen Bewertung und Lauf auf „schreibt“ gestellt: nichts geht hinaus — direkt und verschachtelt', async () => {
    for (const id of [1, 2, 3]) {
      eingang.length = 0;
      laeufe.length = 0;
      schritte.length = 0;
      fassung = { effect: 'read', method: 'GET' };
      const bewertet = (await stufen())[id];
      expect(bewertet?.level).toBe('autonomous');
      fassung = { effect: 'write', method: 'POST' };
      const out = JSON.parse(await lauf(id, 'autonomous')) as { status: string; vars?: unknown };
      expect(eingang, `Aktion ${id}`).toEqual([]);
      // `try` catches the error — the action succeeds, yet nothing was sent.
      if (id !== 3) expect(out.status, `Aktion ${id}`).toBe('error');
      const arten = JSON.stringify([...laeufe, ...schritte]);
      expect(arten, `Aktion ${id}`).toContain('connector_not_read');
      // The rejected attempt is in the log — nothing was sent.
      const abgewiesen = queryMock.mock.calls.filter(
        ([sql, p]) =>
          /INSERT INTO app\.connector_aufruf/.test(String(sql)) &&
          (p as unknown[]).includes('abgewiesen')
      );
      expect(abgewiesen.length, `Aktion ${id}`).toBeGreaterThan(0);
    }
  });

  it('mit Zustimmung eines Menschen gilt die Grenze nicht — er hat die Wirkung gesehen', async () => {
    fassung = { effect: 'write', method: 'POST' };
    await lauf(1, 'confirm', true);
    expect(eingang).toEqual([{ method: 'POST', url: '/items' }]);
  });

  it('die Grenze reicht nicht in einen Workflow, den ein Ereignis der Aktion startet', () => {
    runInDatenLauf(5, () =>
      runNurMitLesendenOperationen(() => {
        expect(nurLesendeOperationen()).toBe(true);
        ausserhalbDesDatenlaufs(() => expect(nurLesendeOperationen()).toBe(false));
      })
    );
    expect(nurLesendeOperationen()).toBe(false);
    expect(() => runNurMitLesendenOperationen(() => 1)).toThrow(/no data run/);
  });
});

describe('check_app: der Hinweis „ohne Freigabe“ liest dieselbe Entscheidung (ADR 0446)', () => {
  const flow = {
    nodes: [
      { id: 's', type: 'start' },
      { id: 'n1', type: 'connector_call', name: 'Rufen', httpConnectorId: 1, operation: 'lesen' },
    ],
    edges: [{ source: 's', target: 'n1' }],
  };
  const hinweise = async () =>
    collectFlowProblems(flow, undefined, await connectorCallLookupFuerApp(1))
      .map((p) => p.messageKey)
      .filter((k) => /Approval/.test(k));

  it('lesend: kein Hinweis; schreibend: der Hinweis nennt die Wirkung; ausgeschaltet: auch', async () => {
    expect(await hinweise()).toEqual([]);
    fassung = { effect: 'write', method: 'POST' };
    expect(await hinweise()).toEqual(['problems.connectorWithoutApproval.write']);
    fassung = { effect: 'read', method: 'GET' };
    aktiv = false;
    expect(await hinweise()).toEqual(['problems.connectorWithoutApproval.inactive']);
  });

  it('ein instanzweiter Connector ohne Freigabe ist für die App unbekannt — allgemeiner Hinweis', async () => {
    const fremd = {
      ...flow,
      nodes: [
        { id: 's', type: 'start' },
        { id: 'n1', type: 'connector_call', name: 'Rufen', httpConnectorId: 2, operation: 'lesen' },
      ],
    };
    const r = collectFlowProblems(fremd, undefined, await connectorCallLookupFuerApp(1)).map(
      (p) => p.messageKey
    );
    expect(r).toContain('problems.writeWithoutApproval');
  });
});
