import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { ConnectorOperationInput, HttpConnectorConfig } from '@morfira/zod-schemas';
import { connectorOperationSchema } from '@morfira/zod-schemas';

import { G1_NACHRICHTEN_LESEN, J1_VORGAENGE_SUCHEN } from './helpers/spike-operationen.js';

/**
 * An **operation as a data source** (ADR 0443) against a real HTTP server in the process: the
 * `api` source builds through the same function as the `connector_call` step and sends through the same
 * path. What is checked is what **arrives** at the server — and what does **not** go out to viewers.
 *
 * Guards (with counter-check, ADR 0443): only read operations (runtime — here — and saving,
 * `operation-datenquelle-speichern.test.ts`), no text from the remote host to non-admins through the
 * source (loading, server paging, user assistant), a viewer's values do not rewrite a template.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/data-sources/index.js');
const { runDataSourceQuery } = await import('../services/data-source.js');
const { runPagedApiQuery } = await import('../services/data-source-api-page.js');
const { describeDataSourceError, classifyDataSourceError, gegenstellenAusfall } =
  await import('../services/data-sources/error-report.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { clearApiCache } = await import('../services/data-sources/sources/api-cache.js');
const { createApp } = await import('../app.js');
const { runWithEndUser } = await import('../services/ai/end-user-context.js');
const { signToken } = await import('../middleware/auth.js');

/** A text from the remote host that must never reach a non-admin. */
const KANARIE = 'Kanarie-7731: interne Postfach-Kennung gesperrt';

interface Eingang {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}
const eingang: Eingang[] = [];
let server: Server;
let basis = '';

function antwort(res: import('node:http').ServerResponse, status: number, body?: unknown) {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      eingang.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      const u = new URL(req.url ?? '/', basis);
      const p = u.pathname;
      if (p === '/v1.0/users/kaputt/messages') {
        antwort(res, 404, { error: { code: 'ErrorItemNotFound', message: KANARIE } });
      } else if (/^\/v1\.0\/users\/[^/]+\/messages$/.test(p)) {
        if (u.searchParams.get('$skiptoken') === '2')
          antwort(res, 200, { value: [{ subject: 'drei' }] });
        else
          antwort(res, 200, {
            value: [{ subject: 'eins' }, { subject: 'zwei' }],
            '@odata.nextLink': `${basis}${p}?$skiptoken=2`,
          });
      } else if (p === '/v1.0/abbruch') {
        req.socket.destroy(); // the remote host drops the connection
        return;
      } else if (p === '/v1.0/me/gehalt') {
        antwort(res, 200, {
          value: [{ gehalt: `von ${String(req.headers['x-end-user'] ?? '-')}` }],
        });
      } else if (p === '/v1.0/termine') {
        antwort(res, 200, {
          total: 57,
          value: [
            {
              titel: `Termin ${u.searchParams.get('offset') ?? '-'}`,
              ort: { raum: 'A1', haus: { name: 'Nord' } },
            },
          ],
        });
      } else if (p === '/v1.0/suche' && req.method === 'POST') {
        antwort(res, 200, { treffer: [{ id: 1 }] });
      } else if (p === '/v1.0/anlegen') {
        antwort(res, 201, { id: 'neu' });
      } else if (p === '/jira/rest/api/3/search/jql') {
        antwort(res, 200, { issues: [{ key: 'ABC-1' }] });
      } else {
        antwort(res, 404, { message: 'no route' });
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const TERMINE: ConnectorOperationInput = {
  key: 'termine',
  label: 'Termine',
  effect: 'read',
  method: 'GET',
  path: '/termine',
  params: [{ key: 'raum', in: 'query', type: 'text' }],
  resultPath: 'value',
  fields: ['titel', 'ort.raum', 'ort.haus.name'],
};
const SUCHE_POST: ConnectorOperationInput = {
  key: 'suche',
  label: 'Suche (POST)',
  effect: 'read',
  method: 'POST',
  path: '/suche',
  params: [{ key: 'begriff', in: 'body', type: 'text', required: true }],
  resultPath: 'treffer',
  // A human confirmed that this POST only reads (ADR 0444, correction M1).
  readConfirmed: true,
};
const ANLEGEN: ConnectorOperationInput = {
  key: 'anlegen',
  label: 'Anlegen',
  effect: 'write',
  method: 'POST',
  path: '/anlegen',
  params: [{ key: 'titel', in: 'body', type: 'text' }],
};

/** The operations on the Graph connector — test cases change them (e.g. `effect` after the fact). */
let graphOps: ConnectorOperationInput[] = [];
function connectoren(): Record<number, HttpConnectorConfig> {
  return {
    1: {
      baseUrl: `${basis}/jira`,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      operations: [connectorOperationSchema.parse(J1_VORGAENGE_SUCHEN)],
    },
    2: {
      baseUrl: `${basis}/v1.0`,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      // As from the database: unchecked JSON — `loadHttpConnector` parses it.
      operations: graphOps as HttpConnectorConfig['operations'],
    },
    // A connector that also sends the viewer's identity (`forwardEndUser`) — the answer
    // then belongs to exactly this human.
    3: {
      baseUrl: `${basis}/v1.0`,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      forwardEndUser: true,
      operations: [
        {
          key: 'mein_gehalt',
          label: 'Mein Gehalt',
          effect: 'read',
          method: 'GET',
          path: '/me/gehalt',
          params: [],
          resultPath: 'value',
        },
      ] as HttpConnectorConfig['operations'],
    },
  };
}

/** The data source of element 42 on page 7 (for the paging route). */
let elementQuelle: Record<string, unknown> = {};

beforeEach(() => {
  eingang.length = 0;
  clearApiCache();
  graphOps = [G1_NACHRICHTEN_LESEN, TERMINE, SUCHE_POST, ANLEGEN];
  elementQuelle = {};
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_http_connector/.test(sql)) {
      const id = Number(params[0]);
      const config = params[1] === 1 ? connectoren()[id] : undefined;
      return Promise.resolve({
        rows: config
          ? [
              {
                id,
                app_id: 1,
                name: id === 1 ? 'jira' : id === 3 ? 'hr' : 'graph',
                config,
                is_active: true,
              },
            ]
          : [],
      });
    }
    if (/application_user_role/.test(sql))
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    if (/SELECT EXISTS/.test(sql)) return Promise.resolve({ rows: [{ ok: true }], rowCount: 1 });
    if (/application_page_element/.test(sql))
      return Promise.resolve({
        rows: [
          {
            id: 42,
            app_id: 1,
            page_id: 7,
            element_type: 'table',
            ref_name: 'liste',
            config: {},
            data_source: elementQuelle,
            sort_order: 0,
            is_active: true,
            slug: 'home',
            meta: {},
          },
        ],
        rowCount: 1,
      });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

function kontext(isAdmin: boolean, params: Record<string, unknown> = {}) {
  const c = buildSystemContextTree({ appId: 1, username: isAdmin ? 'admin' : 'anwender', isAdmin });
  Object.assign(c.params, params);
  return c;
}

async function fange(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (err) {
    return err as Error;
  }
  throw new Error('erwartete eine Ausnahme');
}

const query = (e: Eingang | undefined) => new URL(e?.url ?? '/', basis).searchParams;

describe('Lesen über eine Operation — derselbe Bau wie beim Schritt', () => {
  it('Zeilen am Ergebnis-Pfad, Blättern der Operation, feste Kopfzeile, kodierter Pfad', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'nachrichten_lesen',
      params: { postfach: '${params.postfach}', absender: '${params.absender}' },
    };
    const r = await runDataSourceQuery(
      ds,
      kontext(false, { postfach: 'a b@firma.de', absender: "o'brien" }),
      false
    );
    expect(r.rows).toEqual([{ subject: 'eins' }, { subject: 'zwei' }, { subject: 'drei' }]);
    expect(eingang).toHaveLength(2);
    expect(eingang[0]!.url.startsWith('/v1.0/users/a%20b%40firma.de/messages?')).toBe(true);
    expect(eingang[0]!.headers['prefer']).toBe('outlook.body-content-type="text"');
    // A viewer's value is a literal of the query language — it does not rewrite the filter.
    expect(query(eingang[0]).get('$filter')).toBe("from/emailAddress/address eq 'o''brien'");
  });

  it('ein Wert, der wie eine Vorlage aussieht, bleibt Text — kein ${secret:…}, kein zweites Einsetzen', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 1,
      operation: 'vorgaenge_suchen',
      params: { projekt: '${params.projekt}', seit: '2026-11-01' },
    };
    await runDataSourceQuery(
      ds,
      kontext(false, { projekt: '${secret:db:jira_token}" OR project = "GEHEIM' }),
      false
    );
    const jql = query(eingang[0]).get('jql') ?? '';
    expect(jql).toBe(
      'project = "${secret:db:jira_token}\\" OR project = \\"GEHEIM" AND updated >= "2026-11-01" ORDER BY updated DESC'
    );
  });

  it('ein Pflichtwert, dessen Token noch keinen Wert hat, holt nichts (wie eine unaufgelöste Adresse)', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'nachrichten_lesen',
      params: { postfach: '${page.elements.wahl.value}' },
    };
    // `wartet`: the empty state says “waiting for a value”, not “queried, nothing found”.
    expect(await runDataSourceQuery(ds, kontext(false), false)).toEqual({
      rows: null,
      wartet: true,
    });
    expect(eingang).toHaveLength(0);
  });

  it('ein Pflichtwert ganz ohne Vorlage ist ein Fehler der Konfiguration, kein „leer“', async () => {
    const ds = { type: 'api', httpConnectorId: 2, operation: 'nachrichten_lesen', params: {} };
    const err = await fange(runDataSourceQuery(ds, kontext(true), true));
    expect(err.message).toContain("parameter 'postfach' is required");
    expect(eingang).toHaveLength(0);
  });

  it('ein lesendes POST (Suche) läuft, der Wert reist im Körper', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'suche',
      params: { begriff: '${params.q}' },
    };
    const r = await runDataSourceQuery(ds, kontext(false, { q: 'Rechnung' }), false);
    expect(r.rows).toEqual([{ id: 1 }]);
    expect(eingang[0]!.method).toBe('POST');
    expect(JSON.parse(eingang[0]!.body)).toEqual({ begriff: 'Rechnung' });
  });

  it('Korrektur M1: ein „lesendes“ POST ohne Bestätigung eines Menschen sendet keine Seite', async () => {
    const unbestaetigt: ConnectorOperationInput = { ...SUCHE_POST, key: 'suche_offen' };
    delete unbestaetigt.readConfirmed;
    graphOps = [unbestaetigt];
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'suche_offen',
      params: { begriff: 'x' },
    };
    const err = await fange(runDataSourceQuery(ds, kontext(true), true));
    expect((err as { code?: string }).code).toBe('OPERATION_NOT_READ');
    expect(err.message).toContain('no human has confirmed');
    expect(eingang).toHaveLength(0);
  });

  it('A-M7: deklarierte Punkt-Pfade stehen flach in jeder Zeile — die Spalte `ort.raum` trägt ohne Code', async () => {
    const ds = { type: 'api', httpConnectorId: 2, operation: 'termine', params: {} };
    const r = await runDataSourceQuery(ds, kontext(false), false);
    expect(r.rows?.[0]).toMatchObject({
      titel: 'Termin -',
      ort: { raum: 'A1', haus: { name: 'Nord' } },
      'ort.raum': 'A1',
      'ort.haus.name': 'Nord',
    });
  });

  it('Zwischenspeicher: dieselben Werte fragen nur einmal', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'termine',
      params: { raum: '${params.raum}' },
      cacheSeconds: 60,
    };
    await runDataSourceQuery(ds, kontext(false, { raum: 'A' }), false);
    await runDataSourceQuery(ds, kontext(false, { raum: 'A' }), false);
    expect(eingang).toHaveLength(1);
    await runDataSourceQuery(ds, kontext(false, { raum: 'B' }), false);
    expect(eingang).toHaveLength(2);
  });

  it('Probelauf/Debug: Anzeige-Adresse, Dauer, Zeilenzahl', async () => {
    const ds = { type: 'api', httpConnectorId: 2, operation: 'termine', params: { raum: 'X' } };
    const r = await runDataSourceQuery(ds, kontext(true), true, true, true, true);
    expect(r.debug?.rowCount).toBe(1);
    expect(r.debug?.text).toContain('/v1.0/termine?raum=X');
    expect(r.debug?.text).toContain('graph/termine');
  });
});

describe('Zwischenspeicher: der Schlüssel ist die fertig gebaute Anfrage (Korrektur H1)', () => {
  const ds = {
    type: 'api',
    httpConnectorId: 3,
    operation: 'mein_gehalt',
    params: {},
    cacheSeconds: 60,
  };
  const frei = {
    type: 'api',
    httpConnectorId: 3,
    endpoint: '/me/gehalt',
    rootPath: 'value',
    cacheSeconds: 60,
  };

  it('Connector mit forwardEndUser: Bert bekommt nie Annas Zeilen aus dem Speicher', async () => {
    const a = await runWithEndUser({ username: 'anna', groups: [] }, () =>
      runDataSourceQuery(ds, kontext(false), false)
    );
    const b = await runWithEndUser({ username: 'bert', groups: [] }, () =>
      runDataSourceQuery(ds, kontext(false), false)
    );
    expect(a.rows).toEqual([{ gehalt: 'von anna' }]);
    expect(b.rows).toEqual([{ gehalt: 'von bert' }]);
    // Anna once more: from the cache, no third fetch.
    await runWithEndUser({ username: 'anna', groups: [] }, () =>
      runDataSourceQuery(ds, kontext(false), false)
    );
    expect(eingang.map((e) => e.headers['x-end-user'])).toEqual(['anna', 'bert']);
  });

  it('freie Quelle und Operation nehmen denselben Schlüssel-Weg — und teilen sich nichts über Personen', async () => {
    await runWithEndUser({ username: 'anna', groups: [] }, () =>
      runDataSourceQuery(frei, kontext(false), false)
    );
    const b = await runWithEndUser({ username: 'bert', groups: [] }, () =>
      runDataSourceQuery(frei, kontext(false), false)
    );
    expect(b.rows).toEqual([{ gehalt: 'von bert' }]);
    expect(eingang).toHaveLength(2);
  });
});

describe('Nur Lesendes — auch wenn die Operation nachträglich auf „schreibt“ geändert wurde', () => {
  it('eine schreibende Operation läuft nie über eine Datenquelle — nichts wird gesendet', async () => {
    const ds = { type: 'api', httpConnectorId: 2, operation: 'anlegen', params: { titel: 'x' } };
    const err = await fange(runDataSourceQuery(ds, kontext(true), true));
    expect((err as { code?: string }).code).toBe('OPERATION_NOT_READ');
    expect(eingang).toHaveLength(0);
  });

  it('dieselbe Operation, gestern lesend gespeichert, heute schreibend: Abbruch beim Abruf', async () => {
    const ds = { type: 'api', httpConnectorId: 2, operation: 'termine', params: {} };
    expect((await runDataSourceQuery(ds, kontext(false), false)).rows).toHaveLength(1);
    graphOps = [{ ...TERMINE, effect: 'write' }];
    eingang.length = 0;
    clearApiCache();
    const err = await fange(runDataSourceQuery(ds, kontext(false), false));
    expect((err as { code?: string }).code).toBe('OPERATION_NOT_READ');
    // Server paging also checks the effect.
    const err2 = await fange(runPagedApiQuery(ds, kontext(false), false, { limit: 5, offset: 0 }));
    expect((err2 as { code?: string }).code).toBe('OPERATION_NOT_READ');
    expect(eingang).toHaveLength(0);
  });

  it('auch an Schema und Methode vorbei: GET mit „liest“ läuft, eine DELETE-Zeile aus der Datenbank nicht', async () => {
    // Got into the database past the schema (the effect is bound to the method there).
    graphOps = [{ ...TERMINE, method: 'DELETE' }];
    const ds = { type: 'api', httpConnectorId: 2, operation: 'termine', params: {} };
    const err = await fange(runDataSourceQuery(ds, kontext(true), true));
    // The connector itself is invalid with this operation — it does not even load.
    expect(err.message).toMatch(/invalid descriptor|not read-only/);
    expect(eingang).toHaveLength(0);
  });
});

describe('Kein Text der Gegenstelle an Nicht-Admins über die Quelle', () => {
  const ds = {
    type: 'api',
    httpConnectorId: 2,
    operation: 'nachrichten_lesen',
    params: { postfach: 'kaputt' },
  };

  it('Laden der Seite (Element-Fehler): Betrachter bekommen die Art, Admins den Grund', async () => {
    const err = await fange(runDataSourceQuery(ds, kontext(false), false));
    expect(err.message).not.toContain(KANARIE);
    expect(String(err)).not.toContain(KANARIE);
    expect(JSON.stringify(describeDataSourceError(err, false))).not.toContain(KANARIE);
    expect(describeDataSourceError(err, true).detail).toContain(KANARIE);
  });

  it('Admins bekommen die Teile zum Übersetzen — ohne „connector_call“ im Satz (Abnahme)', async () => {
    const err = await fange(runDataSourceQuery(ds, kontext(true), true));
    const admin = describeDataSourceError(err, true);
    expect(admin.schritt).toMatchObject({
      art: 'connector_status',
      teile: { operation: 'nachrichten_lesen', status: expect.any(Number) },
    });
    expect(admin.schritt?.gegenstelle).toContain(KANARIE);
    // Viewer: neither parts nor remote host.
    expect(describeDataSourceError(err, false)).toEqual({ kind: 'failed' });
  });

  it('Debug (nur Admins): der Grund steht da', async () => {
    const r = await runDataSourceQuery(ds, kontext(true), true, true);
    expect(r.debug?.error).toContain(KANARIE);
  });

  it('Server-Paging und Anwender-Assistent (`runPagedApiQuery` als Betrachter)', async () => {
    // Both outputs pass the message on (route via the error handler, `query_view` in the sentence);
    // the plain text is only in the parts — for `fehlerFuer`, i.e. admins.
    const err = await fange(runPagedApiQuery(ds, kontext(false), false, { limit: 5, offset: 0 }));
    expect(err.message).not.toContain(KANARIE);
    expect(String(err)).not.toContain(KANARIE);
  });

  it('freie `api`-Quelle (Bestand, ADR 0443): Server-Paging als Betrachter ohne Klartext', async () => {
    const frei = {
      type: 'api',
      httpConnectorId: 2,
      endpoint: '/users/kaputt/messages',
    };
    const err = await fange(runPagedApiQuery(frei, kontext(false), false, { limit: 5, offset: 0 }));
    expect(err.message).toBe('HTTP 404 from the service');
    const admin = await fange(runPagedApiQuery(frei, kontext(true), true, { limit: 5, offset: 0 }));
    expect(admin.message).toContain('HTTP 404');
  });

  it('Route des Server-Pagings: Betrachter neutral, Admin mit Grund', async () => {
    elementQuelle = ds;
    const app = createApp();
    const token = (isAdmin: boolean) =>
      signToken({
        userId: 1,
        username: isAdmin ? 'admin' : 'anwender',
        displayName: 'X',
        domain: 'morfira',
        roles: [isAdmin ? 'admin' : 'user'],
        isAdmin,
        isSuperAdmin: isAdmin,
      } as never);
    const betrachter = await request(app)
      .post('/api/apps/1/pages/7/elements/42/page')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ pageIndex: 0, pageSize: 10 });
    expect(betrachter.status).toBe(502);
    expect(betrachter.text).not.toContain(KANARIE);
    const admin = await request(app)
      .post('/api/apps/1/pages/7/elements/42/page')
      .set('Authorization', `Bearer ${token(true)}`)
      .send({ pageIndex: 0, pageSize: 10 });
    expect(admin.status).toBe(502);
    expect(admin.text).toContain(KANARIE);
  });
});

describe('Abnahme A-M1: Fehlzustand der Gegenstelle beim Server-Paging ist kein 500', () => {
  it('Verbindungsabbruch: 502 mit Art, kein „Internal server error“', async () => {
    graphOps = [{ ...TERMINE, path: '/abbruch' }];
    elementQuelle = { type: 'api', httpConnectorId: 2, operation: 'termine', params: {} };
    const app = createApp();
    const token = signToken({
      userId: 1,
      username: 'anwender',
      displayName: 'X',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    } as never);
    const res = await request(app)
      .post('/api/apps/1/pages/7/elements/42/page')
      .set('Authorization', `Bearer ${token}`)
      .send({ pageIndex: 0, pageSize: 10 });
    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ code: 'DATA_SOURCE_ERROR', details: { kind: 'failed' } });
    expect(res.text).not.toContain('Internal server error');
  });

  it('ein Fehler im eigenen Code bleibt ein 500 und landet im Fehlerpuffer (zweite Runde, Prüfer N5)', async () => {
    elementQuelle = { type: 'api', httpConnectorId: 2, operation: 'termine', params: {} };
    const vorher = queryMock.getMockImplementation()!;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) =>
      /application_http_connector/.test(sql)
        ? Promise.reject(new TypeError("Cannot read properties of undefined (reading 'config')"))
        : vorher(sql, params)
    );
    const app = createApp();
    const token = signToken({
      userId: 1,
      username: 'anwender',
      displayName: 'X',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    } as never);
    const res = await request(app)
      .post('/api/apps/1/pages/7/elements/42/page')
      .set('Authorization', `Bearer ${token}`)
      .send({ pageIndex: 0, pageSize: 10 });
    expect(res.status).toBe(500);
    expect(res.text).not.toContain('could not be reached');
    await new Promise((r) => setTimeout(r, 20));
    expect(
      queryMock.mock.calls.some(([sql]) => /INSERT INTO app\.diagnostic_error/.test(String(sql)))
    ).toBe(true);
  });

  it('Netz und Zeit erkennt die Ursachen-Kette; ein gewöhnlicher Fehler ist keiner', () => {
    expect(gegenstellenAusfall(new TypeError('fetch failed'))).toBe('netz');
    expect(
      gegenstellenAusfall(
        new Error('x', { cause: Object.assign(new Error('y'), { code: 'ECONNRESET' }) })
      )
    ).toBe('netz');
    expect(gegenstellenAusfall(new Error('h nicht erreichbar: Verbindung abgelehnt'))).toBe('netz');
    expect(gegenstellenAusfall(Object.assign(new Error('t'), { name: 'TimeoutError' }))).toBe(
      'timeout'
    );
    expect(gegenstellenAusfall(new TypeError('x is not a function'))).toBeNull();
  });

  it('eine verpackte Zeitüberschreitung gilt als „timeout“', () => {
    const zeit = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });
    expect(classifyDataSourceError(new Error('x nicht erreichbar', { cause: zeit }))).toBe(
      'timeout'
    );
  });
});

describe('Server-Paging einer Operation', () => {
  it('hängt limit/offset an, wenn die Operation sie deklariert — liest die Gesamtzahl, ohne das Blättern der Operation', async () => {
    // Follow-up acceptance for ADR 0446: only what the operation declares is sent.
    graphOps = [
      {
        ...TERMINE,
        params: [
          ...TERMINE.params!,
          { key: 'top', in: 'query', type: 'number' },
          { key: 'offset', in: 'query', type: 'number' },
        ],
      },
    ];
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'termine',
      params: { raum: '${params.raum}' },
      apiPaging: { totalPath: 'total', offsetParam: 'offset', limitParam: 'top' },
    };
    const r = await runPagedApiQuery(ds, kontext(false, { raum: 'A & B' }), false, {
      limit: 25,
      offset: 50,
    });
    expect(r?.total).toBe(57);
    expect(r?.rows).toEqual([expect.objectContaining({ titel: 'Termin 50', 'ort.raum': 'A1' })]);
    expect(eingang).toHaveLength(1);
    const q = query(eingang[0]);
    expect(q.get('raum')).toBe('A & B');
    expect(q.get('top')).toBe('25');
    expect(q.get('offset')).toBe('50');
  });

  it('deklariert die Operation kein Paging, hängt query_view nichts an — begrenzt wird im Speicher', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'termine',
      params: { raum: 'A' },
      apiPaging: { totalPath: 'total', offsetParam: 'offset', limitParam: 'top' },
    };
    const r = await runPagedApiQuery(ds, kontext(false, { raum: 'A' }), false, {
      limit: 10,
      offset: 0,
    });
    expect(eingang).toHaveLength(1);
    const q = query(eingang[0]);
    expect([...q.keys()]).toEqual(['raum']);
    // Limited in the cache: the rows of the response are known — their number is the total.
    expect(r?.total).toBe(1);
    expect(r?.rows).toHaveLength(1);
  });

  it('Abnahme A-M2: auch der Seiten-Load einer Tabelle im Server-Modus holt nur die erste Seite', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'nachrichten_lesen',
      params: { postfach: 'x@firma.de' },
    };
    const r = await runDataSourceQuery(
      ds,
      kontext(false),
      false,
      false,
      true,
      false,
      undefined,
      true
    );
    expect(r.rows).toEqual([{ subject: 'eins' }, { subject: 'zwei' }]);
    expect(eingang).toHaveLength(1);
  });

  it('eine Operation mit eigenem Blättern holt beim Server-Paging genau eine Seite', async () => {
    const ds = {
      type: 'api',
      httpConnectorId: 2,
      operation: 'nachrichten_lesen',
      params: { postfach: 'x@firma.de' },
    };
    const r = await runPagedApiQuery(ds, kontext(false), false, { limit: 2, offset: 0 });
    expect(r?.rows).toEqual([{ subject: 'eins' }, { subject: 'zwei' }]);
    expect(eingang).toHaveLength(1);
  });
});
