import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { connectorCallStepSchema, connectorOperationSchema } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0446 § 3: **Every call of an operation is in the log — without payload, without
 * values, without address, without text from the remote side.** A canary value travels in the parameter, in the response
 * and in the error text of the remote side; none of them may appear in a log line. In addition: who calls
 * (from the context, not from the caller), test run yes, dry run without sending and polling no,
 * bundled data source calls, and a write failure does not tip over the call.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-io.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { runInDatenLauf } = await import('../services/records/daten-lauf.js');
const { probeOperation, runOperation, requestForStep } =
  await import('../services/connector-call.js');
const { sendeOperationsQuelle } = await import('../services/data-sources/sources/api-operation.js');
const {
  zaehleQuellenAbruf,
  leereQuellenZaehler,
  aufrufProtokollFehler,
  aufrufProtokollVerspaetet,
  protokollGeschrieben,
  imWerkzeug,
} = await import('../services/http-connectors/aufruf-protokoll.js');

const KANARIE_PARAM = 'KANARIE-param-7Qx2';
const KANARIE_ANTWORT = 'KANARIE-antwort-Lm40';
const KANARIE_FEHLER = 'KANARIE-fehler-Rt93';

let server: Server;
let basis = '';
const gesehen: string[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const u = req.url ?? '/';
      gesehen.push(u);
      if (u.startsWith('/kaputt')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: KANARIE_FEHLER } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ geheim: KANARIE_ANTWORT }, { geheim: 'b' }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const ops = [
  {
    key: 'suchen',
    label: 'Suchen',
    effect: 'read',
    method: 'GET',
    path: '/items/{kunde}',
    params: [
      { key: 'kunde', in: 'path', type: 'text', required: true },
      { key: 'q', in: 'query', type: 'text' },
    ],
    resultPath: 'items',
    errorPaths: ['error.message'],
  },
  {
    key: 'kaputt',
    label: 'Kaputt',
    effect: 'read',
    method: 'GET',
    path: '/kaputt',
    params: [{ key: 'q', in: 'query', type: 'text' }],
    errorPaths: ['error.message'],
  },
];
const connector = (): HttpConnectorConfig => ({
  baseUrl: basis,
  allowPrivateHosts: ['127.0.0.1'],
  auth: { kind: 'none' },
  operations: ops as HttpConnectorConfig['operations'],
});

let einfuegeFehler = false;
let einfuegeHaengt = false;
/** The insert only arrives after the time limit — and succeeds (`ok`) or fails (`fehler`). */
let einfuegeSpaet: 'ok' | 'fehler' | null = null;
beforeEach(() => {
  einfuegeFehler = false;
  einfuegeHaengt = false;
  einfuegeSpaet = null;
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, p: unknown[] = []) => {
    if (/INSERT INTO app\.connector_aufruf/.test(sql)) {
      if (einfuegeHaengt) return new Promise(() => undefined);
      if (einfuegeSpaet) {
        const ausgang = einfuegeSpaet;
        return new Promise((ja, nein) =>
          setTimeout(
            () => (ausgang === 'ok' ? ja({ rows: [], rowCount: 1 }) : nein(new Error('DB weg'))),
            2_300
          )
        );
      }
      if (einfuegeFehler) throw new Error('DB weg');
      return { rows: [], rowCount: 1 };
    }
    if (/application_http_connector/.test(sql) && Number(p[0]) === 1)
      return { rows: [{ id: 1, app_id: 7, name: 'dienst', config: connector(), is_active: true }] };
    return { rows: [], rowCount: 0 };
  });
});

/** The values of every log line, as an object by the columns of the INSERT statement. */
function zeilen(): Array<Record<string, unknown>> {
  return queryMock.mock.calls
    .filter(([sql]) => /INSERT INTO app\.connector_aufruf/.test(String(sql)))
    .map(([sql, p]) => {
      const spalten = /\(([^)]+)\)\s*VALUES/
        .exec(String(sql))![1]!
        .split(',')
        .map((s) => s.trim());
      return Object.fromEntries(spalten.map((s, i) => [s, (p as unknown[])[i]]));
    });
}

const schritt = (operation: string, params: Record<string, string>) =>
  getStepHandler('connector_call')!(
    connectorCallStepSchema.parse({
      type: 'connector_call',
      httpConnectorId: 1,
      operation,
      params,
    }),
    {
      context: buildSystemContextTree({ appId: 7, username: 'anna', isAdmin: false }),
      vars: {},
      isAdmin: false,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1]
  );

describe('Protokoll der Connector-Aufrufe (ADR 0446)', () => {
  it('ein Schritt: Connector, Operation, Wirkung, Status, Zeilen, Art — und wer, aus dem Kontext', async () => {
    await runWithCostBearer(
      { bearer: 'mcp:pruefzugang#4', verantwortlich: 'anna', ausfuehrend: 'mcp', actionId: 12 },
      () => runInDatenLauf(42, () => schritt('suchen', { kunde: 'K1', q: KANARIE_PARAM }))
    );
    expect(zeilen()).toEqual([
      expect.objectContaining({
        app_id: 7,
        connector_id: 1,
        connector: 'dienst',
        operation: 'suchen',
        wirkung: 'read',
        methode: 'GET',
        quelle: 'schritt',
        werkzeug: null,
        ausfuehrend: 'mcp',
        ausloeser: 'mcp:pruefzugang#4',
        verantwortlich: 'anna',
        ai_run_id: 42,
        action_id: 12,
        status: 200,
        ergebnis: 'ok',
        fehler_art: null,
        zeilen: 2,
        ergebnis_art: 'zeilen',
        anzahl: 1,
      }),
    ]);
  });

  it('WÄCHTER: kein Kanarienwert — weder aus dem Parameter, der Antwort noch dem Fehlertext; keine Adresse', async () => {
    await schritt('suchen', { kunde: KANARIE_PARAM, q: KANARIE_PARAM });
    await expect(schritt('kaputt', { q: KANARIE_PARAM })).rejects.toThrow();
    const text = JSON.stringify(zeilen());
    expect(zeilen()).toHaveLength(2);
    // Positive control: the value really traveled (path and query) — otherwise "missing" would be worthless.
    expect(gesehen.some((u) => u.includes(KANARIE_PARAM))).toBe(true);
    for (const k of [KANARIE_PARAM, KANARIE_ANTWORT, KANARIE_FEHLER]) expect(text).not.toContain(k);
    expect(text).not.toContain(basis);
    expect(text).not.toContain('/items');
    expect(text).not.toContain('?');
    expect(zeilen()[1]).toMatchObject({
      operation: 'kaputt',
      ergebnis: 'fehler',
      status: 500,
      fehler_art: 'connector_status',
    });
  });

  it('Probelauf der Verwaltung: steht drin (quelle probelauf); ohne Senden nicht', async () => {
    const op = connectorOperationSchema.parse(ops[0]);
    await probeOperation(
      { id: 1, appId: 7, name: 'dienst', isActive: true },
      op,
      { kunde: 'K1' },
      { username: 'admin' }
    );
    expect(zeilen().map((z) => z['quelle'])).toEqual(['probelauf']);
    // A writing operation is only shown by the test run — nothing sent, nothing logged.
    queryMock.mockClear();
    await probeOperation(
      { id: 1, appId: 7, name: 'dienst', isActive: true },
      connectorOperationSchema.parse({ ...ops[0], effect: 'write', method: 'POST' }),
      { kunde: 'K1' },
      { username: 'admin' }
    );
    expect(zeilen()).toEqual([]);
  });

  it('Abruf im Takt (protokoll: false) und Probelauf ohne Senden (dryRun) schreiben hier nichts', async () => {
    const op = connectorOperationSchema.parse(ops[0]);
    const ctx = {
      context: buildSystemContextTree({ appId: 7, username: 'x', isAdmin: true }),
      isAdmin: true,
      appId: 7,
    };
    await runOperation(
      { id: 1, name: 'dienst' },
      op,
      { kunde: 'K1' },
      { ...ctx, protokoll: false }
    );
    await runOperation({ id: 1, name: 'dienst' }, op, { kunde: 'K1' }, { ...ctx, dryRun: true });
    expect(zeilen()).toEqual([]);
  });

  it('ein Schreibfehler des Protokolls kippt den Aufruf nicht — er wird gezählt', async () => {
    einfuegeFehler = true;
    const vorher = aufrufProtokollFehler();
    const r = (await schritt('suchen', { kunde: 'K1' })) as { value?: unknown };
    expect(Array.isArray(r.value)).toBe(true);
    await protokollGeschrieben();
    expect(aufrufProtokollFehler()).toBe(vorher + 1);
  });

  it('eine hängende Datenbank hält den Aufruf nicht auf — nach der Zeitgrenze ist der Eintrag verspätet, nicht verloren', async () => {
    einfuegeHaengt = true;
    const vorher = aufrufProtokollFehler();
    const spaetVorher = aufrufProtokollVerspaetet();
    const beginn = Date.now();
    const r = (await schritt('suchen', { kunde: 'K1' })) as { value?: unknown };
    expect(Array.isArray(r.value)).toBe(true);
    // The call does not wait for the log.
    expect(Date.now() - beginn).toBeLessThan(1_500);
    await protokollGeschrieben();
    expect(aufrufProtokollVerspaetet()).toBe(spaetVorher + 1);
    expect(aufrufProtokollFehler()).toBe(vorher);
  }, 10_000);

  it('ein Eintrag, der nach der Zeitgrenze doch geschrieben wird, zählt nicht als verloren (Nachabnahme)', async () => {
    einfuegeSpaet = 'ok';
    const vorher = aufrufProtokollFehler();
    await schritt('suchen', { kunde: 'K1' });
    await protokollGeschrieben();
    await new Promise((r) => setTimeout(r, 700));
    expect(aufrufProtokollFehler()).toBe(vorher);
  }, 10_000);

  it('ein Eintrag, dessen Einfügen nach der Zeitgrenze scheitert, zählt als verloren', async () => {
    einfuegeSpaet = 'fehler';
    const vorher = aufrufProtokollFehler();
    await schritt('suchen', { kunde: 'K1' });
    await protokollGeschrieben();
    await new Promise((r) => setTimeout(r, 700));
    expect(aufrufProtokollFehler()).toBe(vorher + 1);
  }, 10_000);

  it('Datenquellen-Abrufe werden gebündelt: eine Zeile mit Anzahl und Summen, je Ausführendem', async () => {
    const e = {
      appId: 7,
      connectorId: 1,
      connector: 'dienst',
      operation: 'suchen',
      wirkung: 'read' as const,
      methode: 'GET',
      ergebnis: 'ok' as const,
      status: 200,
      dauerMs: 10,
      zeilen: 3,
      ergebnisArt: 'zeilen' as const,
    };
    runWithCostBearer({ bearer: 'anna', verantwortlich: 'anna', ausfuehrend: 'mensch' }, () => {
      zaehleQuellenAbruf(e);
      zaehleQuellenAbruf(e);
      zaehleQuellenAbruf(e);
    });
    runWithCostBearer({ bearer: 'ben', verantwortlich: 'ben', ausfuehrend: 'mensch' }, () =>
      zaehleQuellenAbruf(e)
    );
    expect(zeilen()).toEqual([]);
    await leereQuellenZaehler();
    const z = zeilen();
    expect(z).toHaveLength(2);
    expect(z[0]).toMatchObject({
      quelle: 'datenquelle',
      ausloeser: 'anna',
      anzahl: 3,
      dauer_ms: 30,
      zeilen: 9,
    });
    expect(z[1]).toMatchObject({ ausloeser: 'ben', anzahl: 1 });
  });

  it('gebündelt wird je Werkzeug — debug_resolve_page und query_view stehen in eigenen Zeilen (Nachabnahme)', async () => {
    const e = {
      appId: 7,
      connectorId: 1,
      connector: 'dienst',
      operation: 'suchen',
      wirkung: 'read' as const,
      methode: 'GET',
      ergebnis: 'ok' as const,
      status: 200,
      dauerMs: 5,
      zeilen: 1,
      ergebnisArt: 'zeilen' as const,
    };
    runWithCostBearer(
      { bearer: 'anna', verantwortlich: 'anna', ausfuehrend: 'bau-assistent' },
      () => {
        imWerkzeug('debug_resolve_page', () => zaehleQuellenAbruf(e));
        imWerkzeug('query_view', () => zaehleQuellenAbruf(e));
        imWerkzeug('query_view', () => zaehleQuellenAbruf(e));
      }
    );
    await leereQuellenZaehler();
    const z = zeilen();
    expect(z.map((x) => [x['werkzeug'], x['anzahl']])).toEqual([
      ['debug_resolve_page', 1],
      ['query_view', 2],
    ]);
  });

  it('ohne Zeilenzahl (Antwort ohne Ergebnis-Pfad) bleibt die Zahl unbekannt — nicht 0 (Nachabnahme)', async () => {
    const e = {
      appId: 7,
      connectorId: 1,
      connector: 'dienst',
      operation: 'suchen',
      wirkung: 'read' as const,
      methode: 'GET',
      ergebnis: 'ok' as const,
      status: 200,
      dauerMs: 5,
      ergebnisArt: 'koerper' as const,
    };
    runWithCostBearer({ bearer: 'anna', verantwortlich: 'anna', ausfuehrend: 'mensch' }, () => {
      zaehleQuellenAbruf({ ...e, zeilen: 4 });
      zaehleQuellenAbruf(e);
    });
    await leereQuellenZaehler();
    expect(zeilen()[0]).toMatchObject({ anzahl: 2, zeilen: null });
  });

  it('eine Operations-Quelle (Seitenaufruf) protokolliert gebündelt — erst beim Leeren eine Zeile mit Anzahl', async () => {
    await leereQuellenZaehler();
    queryMock.mockClear();
    const op = connectorOperationSchema.parse(ops[0]);
    const context = buildSystemContextTree({ appId: 7, username: 'leser', isAdmin: false });
    const req = requestForStep(op, { kunde: 'K1' }, context, false);
    for (let i = 0; i < 3; i++) {
      await sendeOperationsQuelle(
        { connector: { id: 1, name: 'dienst' }, op },
        req,
        context,
        false
      );
    }
    expect(zeilen()).toEqual([]);
    await leereQuellenZaehler();
    expect(zeilen()).toEqual([expect.objectContaining({ quelle: 'datenquelle', anzahl: 3 })]);
  });
});
