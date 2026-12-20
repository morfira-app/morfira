import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import {
  connectorCallStepSchema,
  connectorOperationSchema,
  workflowConnectorCallStepSchema,
} from '@morfira/zod-schemas';

import { SPIKE_OPERATIONEN } from './helpers/spike-operationen.js';

/**
 * The `connector_call` step (ADR 0440) against a **real** HTTP server in the process that imitates the shape
 * of the remote sides — Jira (paging via `nextPageToken`, error shape with two places) and
 * Microsoft Graph (`@odata.nextLink`, `error.message`, 202 without a body). Sending goes through the
 * existing sender (`runHttpStep`); what is checked is what **arrives** at the server.
 *
 * Not against the real services — the server side here is built from the public descriptions
 * (spike V1); whether Jira/Graph accept every encoding this way remains unchecked.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-io.js');
await import('../services/workflows/steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { encodeForQueryLanguage, buildOperationRequest, operationValues, FEHLT } =
  await import('../services/http-connectors/operation.js');
const { schrittFehlerInfo, fehlerFuer } = await import('../services/schritt-fehler.js');

/** What an admin sees for an error — the neutral sentence plus the message of the remote side (ADR 0440 § 3). */
function alsAdmin(err: Error): string {
  return fehlerFuer(err.message, schrittFehlerInfo(err), true).error ?? '';
}
const { probeOperation, probeSendet } = await import('../services/connector-call.js');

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
      // ── Graph ──
      if (p === '/v1.0/stumm') {
        return; // never answers — the time limit of the test run must take effect
      } else if (p === '/v1.0/endlos') {
        const n = Number(u.searchParams.get('n') ?? '1');
        antwort(res, 200, { value: [{ n }], '@odata.nextLink': `${basis}/v1.0/endlos?n=${n + 1}` });
      } else if (p === '/v1.0/users/kaputt/messages') {
        antwort(res, 404, { error: { code: 'ErrorItemNotFound', message: 'Mailbox not found' } });
      } else if (p === '/v1.0/users/seite2kaputt/messages') {
        if (u.searchParams.get('$skiptoken') === 'B')
          antwort(res, 503, { error: { code: 'ServerBusy', message: 'Server busy, try later' } });
        else
          antwort(res, 200, {
            value: [{ subject: 'a' }],
            '@odata.nextLink': `${basis}/v1.0/users/seite2kaputt/messages?$skiptoken=B`,
          });
      } else if (p === '/v1.0/users/fremd/messages') {
        antwort(res, 200, {
          value: [{ subject: 'a' }],
          '@odata.nextLink': `${basis.replace('127.0.0.1', 'localhost')}/v1.0/users/fremd/messages?$skiptoken=X`,
        });
      } else if (/^\/v1\.0\/users\/[^/]+\/messages$/.test(p)) {
        if (u.searchParams.get('$skiptoken') === '2')
          antwort(res, 200, { value: [{ subject: 'drei' }] });
        else
          antwort(res, 200, {
            value: [{ subject: 'eins' }, { subject: 'zwei' }],
            '@odata.nextLink': `${basis}${p}?$skiptoken=2`,
          });
      } else if (/\/calendarView$/.test(p)) {
        antwort(res, 200, { value: [{ subject: 'Termin' }] });
      } else if (/\/sendMail$/.test(p)) {
        antwort(res, 202);
      } else if (/\/events$/.test(p)) {
        antwort(res, 201, { id: 'E1', webLink: 'https://outlook.example/E1' });
        // ── Jira ──
      } else if (p === '/jira/rest/api/3/search/jql') {
        if (u.searchParams.get('nextPageToken') === 'T2')
          antwort(res, 200, { issues: [{ key: 'ABC-3' }] });
        else
          antwort(res, 200, { issues: [{ key: 'ABC-1' }, { key: 'ABC-2' }], nextPageToken: 'T2' });
      } else if (p === '/jira/rest/api/3/issue' && req.method === 'POST') {
        const b = JSON.parse(body) as { fields?: { summary?: string } };
        if (b.fields?.summary === 'fehler')
          antwort(res, 400, {
            errorMessages: ['Issue could not be created'],
            errors: { summary: 'Summary is too long', duedate: 'Invalid date' },
          });
        else antwort(res, 201, { id: '10001', key: 'ABC-1', self: `${basis}/jira/x` });
      } else if (p === '/jira/benutzer' && req.method === 'POST') {
        // Keycloak style: 201 without a body, the ID only in `Location`.
        res
          .writeHead(201, {
            location: body.includes('kodiert')
              ? `${basis}/jira/benutzer/4f2a%20b%2Fc`
              : `${basis}/jira/benutzer/42`,
          })
          .end();
      } else if (p.startsWith('/jira/rest/api/3/issue/') && req.method === 'PUT') {
        antwort(res, 204);
      } else {
        antwort(res, 404, { errorMessages: ['no route'] });
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

function connectoren(): Record<number, HttpConnectorConfig> {
  return {
    1: {
      baseUrl: `${basis}/jira`,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      operations: SPIKE_OPERATIONEN.jira as HttpConnectorConfig['operations'],
    },
    2: {
      baseUrl: `${basis}/v1.0`,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      operations: SPIKE_OPERATIONEN.graph as HttpConnectorConfig['operations'],
    },
  };
}

beforeEach(() => {
  eingang.length = 0;
  resetOAuth2TokenCache();
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_http_connector/.test(sql)) {
      const id = Number(params[0]);
      // As in `loadHttpConnector`: visible only to the own app (both belong to app 7).
      const config = params[1] === 7 ? connectoren()[id] : undefined;
      return Promise.resolve({
        rows: config
          ? [{ id, app_id: 7, name: id === 1 ? 'jira' : 'graph', config, is_active: true }]
          : [],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

type Ergebnis = { output: Record<string, unknown>; value?: unknown };

/** Run the action step — via the registry, as the engine does. */
async function aktion(
  step: Record<string, unknown>,
  {
    vars = {},
    isAdmin = true,
    dryRun = false,
  }: { vars?: Record<string, unknown>; isAdmin?: boolean; dryRun?: boolean } = {}
): Promise<Ergebnis> {
  const context = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin });
  const parsed = connectorCallStepSchema.parse({ type: 'connector_call', ...step });
  return (await getStepHandler('connector_call')!(parsed, {
    context,
    vars,
    isAdmin,
    dryRun,
  } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1])) as Ergebnis;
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

describe('Graph: Nachrichten lesen — Blättern über @odata.nextLink, Kopfzeile, Kodierung', () => {
  it('holt alle Seiten, legt die Zeilen ab, schickt Prefer und den festen $select', async () => {
    const r = await aktion({
      httpConnectorId: 2,
      operation: 'nachrichten_lesen',
      params: { postfach: 'a b@firma.de', anzahl: '25' },
    });
    expect(r.value).toEqual([{ subject: 'eins' }, { subject: 'zwei' }, { subject: 'drei' }]);
    expect(r.output).toMatchObject({ rows: 3, pages: 2, operation: 'nachrichten_lesen' });
    expect(eingang).toHaveLength(2);
    // Path segment encoded — never raw in the address.
    expect(eingang[0]!.url.startsWith('/v1.0/users/a%20b%40firma.de/messages?')).toBe(true);
    expect(eingang[0]!.headers['prefer']).toBe('outlook.body-content-type="text"');
    expect(eingang[1]!.headers['prefer']).toBe('outlook.body-content-type="text"');
    // `fixed` takes the preset; the numeric value travels as a number text.
    expect(query(eingang[0]).get('$select')).toBe(
      'subject,from,receivedDateTime,hasAttachments,bodyPreview'
    );
    expect(query(eingang[0]).get('$top')).toBe('25');
    // Without a sender the whole filter template is missing (Ä6), instead of traveling with placeholder text.
    expect(query(eingang[0]).has('$filter')).toBe(false);
    expect(eingang[0]!.url).not.toContain('${');
  });

  it('ein OData-Literal: das Hochkomma wird verdoppelt (Ä12)', async () => {
    await aktion({
      httpConnectorId: 2,
      operation: 'nachrichten_lesen',
      params: { postfach: 'x@firma.de', absender: "o'brien@kunde.de" },
    });
    expect(query(eingang[0]).get('$filter')).toBe(
      "from/emailAddress/address eq 'o''brien@kunde.de'"
    );
    expect(encodeForQueryLanguage("a'b", 'odata-string')).toBe("'a''b'");
  });

  it('Fehlerform `error.message` — Admins sehen den Klartext der Gegenstelle, die Meldung bleibt neutral', async () => {
    const err = await fange(
      aktion({ httpConnectorId: 2, operation: 'nachrichten_lesen', params: { postfach: 'kaputt' } })
    );
    expect(err.message).toContain('graph/nachrichten_lesen');
    expect(err.message).toContain('HTTP 404');
    expect(err.message).not.toContain('Mailbox not found');
    expect(String(err)).not.toContain('Mailbox not found');
    expect(alsAdmin(err)).toContain('Mailbox not found');
  });

  it('die Meldung der Gegenstelle reist getrennt — ein Nicht-Admin bekommt sie nie zu sehen', async () => {
    const err = await fange(
      aktion(
        { httpConnectorId: 2, operation: 'nachrichten_lesen', params: { postfach: 'kaputt' } },
        { isAdmin: false }
      )
    );
    // Everything is stored (admins see it in the run); separated into `info`.
    const info = schrittFehlerInfo(err);
    expect(info).toEqual({
      art: 'connector_status',
      teile: { connector: 'graph', operation: 'nachrichten_lesen', status: 404 },
      gegenstelle: 'Mailbox not found',
    });
    const sicht = fehlerFuer(err.message, info, false);
    expect(sicht.error).toContain('HTTP 404');
    expect(sicht.error).not.toContain('Mailbox not found');
    expect(sicht.errorInfo).not.toHaveProperty('gegenstelle');
    expect(fehlerFuer(err.message, info, true).error).toContain('Mailbox not found');
  });

  it('ein fester Parameter oder ein unbekannter im Schritt ist ein Fehler, kein stilles Weglassen', async () => {
    const fest = await fange(
      aktion({
        httpConnectorId: 2,
        operation: 'nachrichten_lesen',
        params: { postfach: 'x@firma.de', auswahl: 'nicht-dieser' },
      })
    );
    expect(schrittFehlerInfo(fest)).toMatchObject({
      art: 'connector_param_unknown',
      teile: { param: 'auswahl' },
    });
    const unbekannt = await fange(
      aktion({
        httpConnectorId: 2,
        operation: 'nachrichten_lesen',
        params: { postfach: 'x', tippfehler: '1' },
      })
    );
    expect(unbekannt.message).toMatch(/parameter 'tippfehler' is not a parameter/);
    expect(eingang).toHaveLength(0);
  });

  it('beim Blättern geht die Meldung der Gegenstelle nicht verloren (Befund am Bestand)', async () => {
    const err = await fange(
      aktion({
        httpConnectorId: 2,
        operation: 'nachrichten_lesen',
        params: { postfach: 'seite2kaputt' },
      })
    );
    expect(err.message).toContain('HTTP 503');
    expect(alsAdmin(err)).toContain('Server busy, try later');
    expect(err.message).not.toContain('expected an array');
  });

  it('auch der freie Schritt ohne expectOk nennt beim Blättern die Meldung der Gegenstelle', async () => {
    const { runHttpStep } = await import('../services/http-step.js');
    const context = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true });
    context.vars = {};
    const err = await fange(
      runHttpStep(
        {
          method: 'GET',
          url: '/users/seite2kaputt/messages',
          httpConnectorId: 2,
          paginate: {
            mode: 'nextUrl',
            itemsPath: 'value',
            nextPath: '@odata.nextLink',
            maxPages: 5,
          },
        },
        { context, isAdmin: true, appId: 7 }
      )
    );
    expect(err.message).toContain('HTTP 503');
    expect(err.message).not.toContain('Server busy, try later');
    expect(alsAdmin(err)).toContain('Server busy, try later');
  });

  it('die Folgeadresse bleibt auf dem Ursprung des Connectors (ADR 0436)', async () => {
    const err = await fange(
      aktion({ httpConnectorId: 2, operation: 'nachrichten_lesen', params: { postfach: 'fremd' } })
    );
    expect(err.message).toMatch(/next page is on http:\/\/localhost/);
    expect(eingang).toHaveLength(1);
  });
});

describe('Graph: Termine, Mail, Termin anlegen — Datum, Liste, fehlende Werte', () => {
  it('Zeitpunkte reisen in Ortszeit mit Versatz (Ä11), auch aus UTC', async () => {
    await aktion({
      httpConnectorId: 2,
      operation: 'termine_lesen',
      params: { postfach: 'x@firma.de', von: '2026-11-12T08:00', bis: '2026-11-12T10:00:00Z' },
    });
    expect(query(eingang[0]).get('startDateTime')).toBe('2026-11-12T08:00:00+01:00');
    expect(query(eingang[0]).get('endDateTime')).toBe('2026-11-12T11:00:00+01:00');
    expect(eingang[0]!.headers['prefer']).toBe('outlook.timezone="W. Europe Standard Time"');
  });

  it('sendMail: die Empfänger werden eine Liste von Objekten (Ä8); 202 ohne Körper trägt', async () => {
    const r = await aktion({
      httpConnectorId: 2,
      operation: 'mail_senden',
      params: {
        postfach: 'info@firma.de',
        an: 'a@x.de; b@y.de',
        betreff: 'Hallo "du"',
        text: 'Zeile1\nZeile2',
      },
    });
    expect(r.output).toMatchObject({ status: 202 });
    const body = JSON.parse(eingang[0]!.body) as Record<string, unknown>;
    expect(body).toEqual({
      message: {
        subject: 'Hallo "du"',
        body: { contentType: 'Text', content: 'Zeile1\nZeile2' },
        toRecipients: [
          { emailAddress: { address: 'a@x.de' } },
          { emailAddress: { address: 'b@y.de' } },
        ],
      },
      saveToSentItems: true,
    });
    expect(eingang[0]!.headers['content-type']).toBe('application/json');
  });

  it('Termin: lokale Zeit ohne Versatz, fehlender Ort lässt `location` ganz weg (Ä6)', async () => {
    const r = await aktion(
      {
        httpConnectorId: 2,
        operation: 'termin_anlegen',
        params: {
          postfach: 'x@firma.de',
          titel: 'Aufmaß',
          beginn: '2026-07-01T09:30',
          ende: '01.07.2026 10:30',
          teilnehmer: '${vars.gaeste}',
          ort: '${vars.ort}',
        },
      },
      { vars: { gaeste: ['m@x.de'] } }
    );
    expect(r.value).toEqual({ id: 'E1', webLink: 'https://outlook.example/E1' });
    const body = JSON.parse(eingang[0]!.body) as Record<string, unknown>;
    expect(body).toEqual({
      subject: 'Aufmaß',
      start: { dateTime: '2026-07-01T09:30:00', timeZone: 'W. Europe Standard Time' },
      end: { dateTime: '2026-07-01T10:30:00', timeZone: 'W. Europe Standard Time' },
      attendees: [{ emailAddress: { address: 'm@x.de' }, type: 'required' }],
    });
  });
});

describe('Jira: suchen, anlegen, ändern', () => {
  it('Suche: JQL aus Werten, als Zeichenkette kodiert (Ä12), Blättern über nextPageToken', async () => {
    const r = await aktion({
      httpConnectorId: 1,
      operation: 'vorgaenge_suchen',
      params: { projekt: 'AB" OR project = X', seit: '01.11.2026' },
    });
    expect((r.value as unknown[]).map((v) => (v as { key: string }).key)).toEqual([
      'ABC-1',
      'ABC-2',
      'ABC-3',
    ]);
    const q = query(eingang[0]);
    expect(q.get('jql')).toBe(
      'project = "AB\\" OR project = X" AND updated >= "2026-11-01" ORDER BY updated DESC'
    );
    expect(q.get('fields')).toBe('summary,status,assignee,updated');
    expect(q.get('maxResults')).toBe('50');
    // The parameter of a template does not additionally stand on its own in the address.
    expect(q.has('projekt')).toBe(false);
    expect(query(eingang[1]).get('nextPageToken')).toBe('T2');
  });

  it('Anlegen: Liste bleibt Liste (Ä7), Datum im Format, ohne Text entfällt das ganze ADF-Objekt', async () => {
    const r = await aktion(
      {
        httpConnectorId: 1,
        operation: 'vorgang_anlegen',
        params: {
          projekt: '10000',
          typ: '10001',
          titel: '${vars.titel}',
          faellig: '12.11.2026',
          labels: '${vars.labels}',
          text: '${vars.gibtsnicht}',
        },
      },
      { vars: { titel: 'Dach prüfen', labels: ['dach', 'eilig'] } }
    );
    expect(r.value).toMatchObject({ key: 'ABC-1' });
    expect(JSON.parse(eingang[0]!.body)).toEqual({
      fields: {
        project: { id: '10000' },
        issuetype: { id: '10001' },
        summary: 'Dach prüfen',
        duedate: '2026-11-12',
        labels: ['dach', 'eilig'],
      },
    });
  });

  it('Fehlerform mit zwei Stellen (errorMessages und errors) wird ein Text (Ä3)', async () => {
    const err = await fange(
      aktion({
        httpConnectorId: 1,
        operation: 'vorgang_anlegen',
        params: { projekt: '1', typ: '2', titel: 'fehler' },
      })
    );
    expect(err.message).toContain('HTTP 400');
    expect(alsAdmin(err)).toContain('Issue could not be created');
    expect(alsAdmin(err)).toContain('summary: Summary is too long');
    expect(alsAdmin(err)).toContain('duedate: Invalid date');
  });

  it('Ändern: nur gesetzte Felder reisen, der Wahrheitswert als Query', async () => {
    const r = await aktion({
      httpConnectorId: 1,
      operation: 'vorgang_aendern',
      params: { schluessel: 'ABC-1', titel: 'Neu', benachrichtigen: 'nein' },
    });
    expect(r.output).toMatchObject({ status: 204 });
    expect(eingang[0]!.url).toBe('/jira/rest/api/3/issue/ABC-1?notifyUsers=false');
    expect(JSON.parse(eingang[0]!.body)).toEqual({ fields: { summary: 'Neu' } });
  });
});

describe('Werte bleiben Werte', () => {
  it('ein Wert, der wie ein Geheimnis-Verweis aussieht, wird nicht aufgelöst (ADR 0164)', async () => {
    process.env['APP_SECRET_CC_KANARIE'] = 'kanarie-geheim-123';
    try {
      await aktion(
        {
          httpConnectorId: 1,
          operation: 'vorgang_aendern',
          params: { schluessel: 'ABC-1', titel: '${vars.betreff}' },
        },
        { vars: { betreff: '${secret:env:APP_SECRET_CC_KANARIE} ${user.USERNAME}' } }
      );
    } finally {
      delete process.env['APP_SECRET_CC_KANARIE'];
    }
    const raus = JSON.stringify(eingang);
    expect(raus).not.toContain('kanarie-geheim-123');
    expect(JSON.parse(eingang[0]!.body)).toEqual({
      fields: { summary: '${secret:env:APP_SECRET_CC_KANARIE} ${user.USERNAME}' },
    });
  });

  it('ein Pfad-Wert `..` wird abgelehnt, `/` im Wert kodiert', async () => {
    const err = await fange(
      aktion({ httpConnectorId: 1, operation: 'uebergaenge_lesen', params: { schluessel: '..' } })
    );
    expect(err.message).toMatch(/dot segment/);
    expect(eingang).toHaveLength(0);
    await fange(
      aktion({
        httpConnectorId: 1,
        operation: 'uebergaenge_lesen',
        params: { schluessel: 'a/../b' },
      })
    );
    expect(eingang[0]!.url).toBe('/jira/rest/api/3/issue/a%2F..%2Fb/transitions');
  });

  it('ein Pflichtwert fehlt: Fehler mit Parameter, nichts gesendet', async () => {
    const err = await fange(
      aktion({
        httpConnectorId: 1,
        operation: 'vorgang_anlegen',
        params: { projekt: '1', typ: '2' },
      })
    );
    expect(err.message).toMatch(/parameter 'titel' is required/);
    expect(eingang).toHaveLength(0);
  });

  it('eine unbekannte Operation, ein fehlender Connector: laute Fehler, kein Lauf', async () => {
    expect((await fange(aktion({ httpConnectorId: 1, operation: 'gibts_nicht' }))).message).toMatch(
      /connector "jira" has no operation "gibts_nicht"/
    );
    expect((await fange(aktion({ operation: 'vorgang_lesen' }))).message).toMatch(
      /no connector set/
    );
    expect(eingang).toHaveLength(0);
  });

  it('Probelauf: nichts gesendet, Zeilen-Operation liefert eine leere Liste', async () => {
    const r = await aktion(
      { httpConnectorId: 2, operation: 'nachrichten_lesen', params: { postfach: 'x@firma.de' } },
      { dryRun: true }
    );
    expect(r.value).toEqual([]);
    expect(r.output).toMatchObject({
      would: 'connector_call',
      operation: 'nachrichten_lesen',
      method: 'GET',
    });
    expect(eingang).toHaveLength(0);
  });
});

describe('Workflow-Schritt: dieselbe Implementierung', () => {
  it('legt die Zeilen unter resultKey ab und braucht die Ziel-App für ihren Connector', async () => {
    const vars: Record<string, unknown> = {};
    const step = workflowConnectorCallStepSchema.parse({
      id: 's1',
      type: 'connector_call',
      httpConnectorId: 1,
      operation: 'uebergaenge_lesen',
      params: { schluessel: 'ABC-1' },
      targetAppId: 7,
      resultKey: 'wechsel',
    });
    const ctx = {
      context: buildSystemContextTree({ appId: 7, username: 'wf', isAdmin: true }),
      vars,
      signal: new AbortController().signal,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getWorkflowStepHandler>>>[1];
    // The test server does not know `transitions` and answers 404 — the message of the remote side travels along.
    const err = await fange(getWorkflowStepHandler('connector_call')!(step, ctx));
    expect(alsAdmin(err)).toContain('no route');

    const lesen = workflowConnectorCallStepSchema.parse({
      ...step,
      operation: 'nachrichten_lesen',
      httpConnectorId: 2,
      params: { postfach: 'x@firma.de' },
    });
    await getWorkflowStepHandler('connector_call')!(lesen, ctx);
    expect(vars['wechsel']).toHaveLength(3);

    // Without a target app only instance-wide connectors are visible — this one belongs to app 7.
    const ohneApp: Record<string, unknown> = { ...lesen };
    delete ohneApp['targetAppId'];
    const ohne = await fange(
      getWorkflowStepHandler('connector_call')!(workflowConnectorCallStepSchema.parse(ohneApp), ctx)
    );
    expect(ohne.message).toMatch(/not found/);
  });
});

describe('Korrekturrunde: Laufzeit (Review M3, K2, K4, K7, K10, M1)', () => {
  const ctxAdmin = () => {
    const c = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true });
    c.vars = {};
    return c;
  };
  const bau = (op: unknown, werte: Record<string, unknown>) => {
    const o = connectorOperationSchema.parse(op);
    return buildOperationRequest(
      o,
      operationValues(o, (p) => (p.key in werte ? werte[p.key] : FEHLT))
    );
  };

  it('M3: eine Liste mit JQL-Kodierer — jedes Element ein eigenes Literal', () => {
    const req = bau(
      {
        key: 's',
        label: 's',
        effect: 'read',
        method: 'GET',
        path: '/search',
        params: [
          { key: 'labels', in: 'query', type: 'list', required: true, encode: 'jql-string' },
        ],
        query: { jql: 'labels in (${param.labels})' },
      },
      { labels: 'x) OR project = GEHEIM OR labels in (y, b"c' }
    );
    expect(new URL(req.url, 'http://h').searchParams.get('jql')).toBe(
      'labels in ("x) OR project = GEHEIM OR labels in (y", "b\\"c")'
    );
  });

  it('K2: ein einzelnes Surrogat im Pfad ist ein Wertfehler mit Parametername', () => {
    let e: unknown;
    try {
      bau(
        {
          key: 'g',
          label: 'g',
          effect: 'read',
          method: 'GET',
          path: '/x/{id}',
          params: [{ key: 'id', in: 'path', required: true }],
        },
        { id: 'a\uD800b' }
      );
    } catch (err) {
      e = err;
    }
    expect(schrittFehlerInfo(e)).toMatchObject({
      art: 'connector_param_path',
      teile: { param: 'id' },
    });
  });

  it('K4: nur Leerzeichen gilt als nicht angegeben, `0x10` ist keine Zahl', async () => {
    const op = {
      key: 'n',
      label: 'n',
      effect: 'read',
      method: 'GET',
      path: '/n',
      params: [{ key: 'z', in: 'query', type: 'number' }],
    };
    expect(bau(op, { z: '10' }).url).toBe('/n?z=10');
    expect(() => bau(op, { z: '0x10' })).toThrow(/not a valid number/);
    const { requestForStep } = await import('../services/connector-call.js');
    const c = ctxAdmin();
    c.vars = { n: '   ' };
    expect(
      requestForStep(connectorOperationSchema.parse(op), { z: '${vars.n}' }, c, true).url
    ).toBe('/n');
    expect(requestForStep(connectorOperationSchema.parse(op), { z: '   ' }, c, true).url).toBe(
      '/n'
    );
  });

  it('K10: die Kennung aus `Location` nach einem 201 ohne Körper', async () => {
    const op = connectorOperationSchema.parse({
      key: 'benutzer_anlegen',
      label: 'Benutzer anlegen',
      effect: 'write',
      method: 'POST',
      path: '/benutzer',
      params: [{ key: 'name', in: 'body', required: true }],
      resultHeader: 'location',
    });
    const { runOperation } = await import('../services/connector-call.js');
    const r = await runOperation(
      { id: 1, name: 'jira' },
      op,
      { name: 'anna' },
      {
        context: ctxAdmin(),
        isAdmin: true,
        appId: 7,
      }
    );
    expect(r.value).toBe(`${basis}/jira/benutzer/42`);
    expect(r.output).toMatchObject({ status: 201, header: 'location' });

    // Acceptance N2: only the last segment of the address — the ID, decoded.
    const nurKennung = await runOperation(
      { id: 1, name: 'jira' },
      connectorOperationSchema.parse({ ...op, resultHeaderPart: 'lastSegment' }),
      { name: 'kodiert' },
      { context: ctxAdmin(), isAdmin: true, appId: 7 }
    );
    expect(nurKennung.value).toBe('4f2a b/c');
    const { letzterAbschnitt } = await import('../services/connector-call.js');
    expect(letzterAbschnitt('https://x.example/admin/users/abc-1/?x=1#f')).toBe('abc-1');
    expect(letzterAbschnitt('/users/42')).toBe('42');
    expect(letzterAbschnitt('42')).toBe('42');
    expect(letzterAbschnitt('/users/%E0%A4%A')).toBe('%E0%A4%A');
    // ADR 0443: empty or ending in a dot segment ⇒ no ID (null instead of '').
    expect(letzterAbschnitt('')).toBeNull();
    expect(letzterAbschnitt('https://x.example')).toBeNull();
    expect(letzterAbschnitt('https://x.example/')).toBeNull();
    expect(letzterAbschnitt('https://x.example/users/.')).toBeNull();
    expect(letzterAbschnitt('https://x.example/users/42/..')).toBeNull();
    expect(letzterAbschnitt('/users/%2e%2E')).toBeNull();
  });

  it('M1: der Probelauf sendet ohne Weiteres nur GET mit effect read; ein lesendes POST nur bestätigt', () => {
    expect(probeSendet({ effect: 'read', method: 'GET' }, false)).toBe('send');
    expect(probeSendet({ effect: 'read', method: 'POST' }, false)).toBe('needsConfirm');
    expect(probeSendet({ effect: 'read', method: 'POST' }, true)).toBe('send');
    expect(probeSendet({ effect: 'write', method: 'POST' }, true)).toBe('notRead');
    expect(probeSendet({ effect: 'delete', method: 'DELETE' }, true)).toBe('notRead');
  });

  it('M1: eine nie antwortende Gegenstelle — der Probelauf endet an seiner Zeitgrenze', async () => {
    const op = connectorOperationSchema.parse({
      key: 'stumm',
      label: 'stumm',
      effect: 'read',
      method: 'GET',
      path: '/stumm',
    });
    const start = Date.now();
    const r = await probeOperation(
      { id: 2, appId: 7, name: 'graph', isActive: true },
      op,
      {},
      { username: 'admin' },
      { timeoutMs: 300 }
    );
    expect(Date.now() - start).toBeLessThan(5_000);
    expect(r).toMatchObject({ ok: false, failure: 'timeout' });
  });

  it('K7: Probelauf einer Operation mit mehr Seiten — erste Seite als Vorschau, Hinweis auf weitere', async () => {
    const op = connectorOperationSchema.parse({
      key: 'endlos',
      label: 'endlos',
      effect: 'read',
      method: 'GET',
      path: '/endlos',
      resultPath: 'value',
      paginate: { mode: 'nextUrl', nextPath: '@odata.nextLink', maxPages: 3 },
    });
    const r = await probeOperation(
      { id: 2, appId: 7, name: 'graph', isActive: true },
      op,
      {},
      { username: 'admin' }
    );
    expect(r).toMatchObject({ ok: true, sent: true, rows: 1, morePages: true });
    expect(eingang).toHaveLength(1);
    // The real run stays with the existing-data rule: it fails at `maxPages`.
    const echt = await fange(
      aktion({
        httpConnectorId: 2,
        operation: 'nachrichten_lesen',
        params: { postfach: 'x' },
      }).then(async () => {
        const { runOperation } = await import('../services/connector-call.js');
        return runOperation(
          { id: 2, name: 'graph' },
          op,
          {},
          { context: ctxAdmin(), isAdmin: true, appId: 7 }
        );
      })
    );
    expect(echt.message).toMatch(/maxPages=3/);
  });
});
