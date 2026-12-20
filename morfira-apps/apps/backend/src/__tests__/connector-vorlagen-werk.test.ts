import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  connectorCallStepSchema,
  connectorOperationSchema,
  connectorTemplateSchema,
  fillConnectorTemplate,
  workflowPollTriggerSchema,
  type ConnectorTemplate,
  type HttpConnectorConfig,
} from '@morfira/zod-schemas';
import { collectPollTriggerProblems } from '@morfira/builder-shared';
import { stufenGrund } from '@morfira/zod-schemas';

/**
 * Guard for the **factory templates** (ADR 0447 § 5): every shipped template passes the schema
 * (connector **and** each operation), carries no secret and no confirmation, names the test bench and
 * source — also per operation —, and **each** of its operations runs against an in-process test server
 * that reproduces the shape of the remote side as the public documentation describes it:
 * address, method, login, encoding, body, paging, error shape. The server is **strict**: anything that
 * does not match the docs it answers with 400 and remembers as a deviation.
 *
 * None of this has run against Jira or Microsoft. The test server is only as good as the docs and
 * our reading of them — an error in both would not show up here.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
// Secrets without a database: `${secret:db:NAME}` → `geheim-NAME`.
vi.mock('../services/secrets/service.js', async (orig) => {
  const echt = await orig<typeof import('../services/secrets/service.js')>();
  const ersetze = (v: string) =>
    v.replace(/\$\{secret:db:([^}]+)\}/g, (_m, k: string) => `geheim-${k}`);
  return {
    ...echt,
    resolveSecretRefs: vi.fn(async (v: string) => ersetze(v)),
    resolveSecret: vi.fn(async (ref: string | null | undefined) =>
      ref ? ersetze(ref.startsWith('${') ? ref : `\${secret:${ref}}`) : undefined
    ),
  };
});

await import('../services/actions/steps-io.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { werksVorlagen } = await import('../services/http-connectors/vorlagen/index.js');
const { markeAlsWert } = await import('../services/workflows/abfrage/kern.js');

const WERK_DIR = join(import.meta.dirname, '../services/http-connectors/vorlagen/werk');

// ── The test server ───────────────────────────────────────────────────────────────────────────

interface Eingang {
  method: string;
  url: URL;
  headers: IncomingMessage['headers'];
  body: string;
  json?: unknown;
}
const eingang: Eingang[] = [];
const abweichungen: string[] = [];
let server: Server;
let basis = '';

const JIRA_AUTH = `Basic ${Buffer.from('jira-dienst@firma.de:geheim-JIRA_API_TOKEN').toString('base64')}`;
const GRAPH_TOKEN = 'AT-graph-1';

function json(
  res: ServerResponse,
  status: number,
  body?: unknown,
  headers: Record<string, string> = {}
) {
  if (body === undefined) return void res.writeHead(status, headers).end();
  res
    .writeHead(status, { 'content-type': 'application/json', ...headers })
    .end(JSON.stringify(body));
}
function jiraFehler(res: ServerResponse, grund: string, status = 400) {
  abweichungen.push(`jira: ${grund}`);
  json(res, status, { errorMessages: [grund], errors: {} });
}
function graphFehler(res: ServerResponse, grund: string, status = 400, code = 'BadRequest') {
  abweichungen.push(`graph: ${grund}`);
  json(res, status, { error: { code, message: grund, innerError: { 'request-id': 'r1' } } });
}

const ISSUE = (key: string, updated: string) => ({
  id: String(10000 + Number(key.split('-')[1])),
  key,
  self: `${basis}/rest/api/3/issue/${key}`,
  fields: {
    summary: `Vorgang ${key}`,
    status: { name: 'Offen', statusCategory: { name: 'To Do' } },
    assignee: { displayName: 'Max Muster' },
    priority: { name: 'Medium' },
    issuetype: { name: 'Aufgabe' },
    updated,
    created: '2026-11-01T08:00:00.000+0100',
    duedate: null,
    project: { key: 'ABC' },
  },
});

const istAdf = (v: unknown): boolean => {
  const d = v as { type?: unknown; version?: unknown; content?: unknown };
  return d?.type === 'doc' && d.version === 1 && Array.isArray(d.content);
};
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MIT_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const LOKAL_OHNE_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const ADRESSEN = (v: unknown) =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every(
    (r) =>
      typeof (r as { emailAddress?: { address?: unknown } })?.emailAddress?.address === 'string'
  );

function jira(req: Eingang, res: ServerResponse, p: string): void {
  if (req.headers['authorization'] !== JIRA_AUTH) return jiraFehler(res, 'auth', 401);
  const q = req.url.searchParams;
  const body = req.json as Record<string, unknown> | undefined;
  const m = req.method;
  if (m !== 'GET' && !String(req.headers['content-type'] ?? '').startsWith('application/json'))
    return jiraFehler(res, 'content-type');

  if (p === '/search/jql' && m === 'GET') {
    const jql = q.get('jql') ?? '';
    // “bounded query”: one condition before ORDER BY.
    if (!jql.trim() || /^\s*order\s+by/i.test(jql)) return jiraFehler(res, 'unbounded jql');
    if (!q.get('fields')) return jiraFehler(res, 'fields fehlt — Jira lieferte nur IDs');
    if (Number(q.get('maxResults') ?? '50') > 5000) return jiraFehler(res, 'maxResults');
    const seit = /updated >= (\d+)/.exec(jql);
    if (/updated >= "/.test(jql)) return jiraFehler(res, 'Datum in Anführungszeichen');
    if (seit) {
      if (!/ORDER BY updated ASC/.test(jql)) return jiraFehler(res, 'nicht aufsteigend');
      const ab = Number(seit[1]);
      const alle = [
        ISSUE('ABC-1', '2026-11-13T10:00:00.000+0100'),
        ISSUE('ABC-2', '2026-11-13T11:30:00.000+0100'),
      ].filter((i) => Date.parse(i.fields.updated.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) >= ab);
      return json(res, 200, { issues: alle, isLast: true });
    }
    if (q.get('nextPageToken') === 'T2')
      return json(res, 200, {
        issues: [ISSUE('ABC-3', '2026-11-12T09:00:00.000+0100')],
        isLast: true,
      });
    return json(res, 200, {
      issues: [
        ISSUE('ABC-1', '2026-11-13T10:00:00.000+0100'),
        ISSUE('ABC-2', '2026-11-13T11:30:00.000+0100'),
      ],
      nextPageToken: 'T2',
      isLast: false,
    });
  }
  const vorgang = /^\/issue\/([^/]+)(\/comment|\/transitions)?$/.exec(p);
  if (vorgang) {
    const key = decodeURIComponent(vorgang[1]!);
    if (!/^([A-Z][A-Z0-9]+-\d+|\d+)$/.test(key)) return jiraFehler(res, `Vorgangsschlüssel ${key}`);
    if (key === 'ABC-404')
      return json(res, 404, {
        errorMessages: ['Issue does not exist or you do not have permission to see it.'],
        errors: {},
      });
    const teil = vorgang[2];
    if (!teil && m === 'GET') return json(res, 200, ISSUE(key, '2026-11-13T10:00:00.000+0100'));
    if (!teil && m === 'PUT') {
      const f = body?.['fields'] as Record<string, unknown> | undefined;
      if (!['true', 'false'].includes(q.get('notifyUsers') ?? ''))
        return jiraFehler(res, 'notifyUsers');
      if (!f || typeof f !== 'object') return jiraFehler(res, 'fields fehlt');
      for (const [k, v] of Object.entries(f)) {
        if (!['summary', 'description', 'duedate'].includes(k)) return jiraFehler(res, `Feld ${k}`);
        if (v === '' || v === null) return jiraFehler(res, `leeres Feld ${k}`);
      }
      if (f['description'] !== undefined && !istAdf(f['description']))
        return jiraFehler(res, 'ADF');
      if (f['duedate'] !== undefined && !DATUM.test(String(f['duedate'])))
        return jiraFehler(res, 'duedate');
      if ('transition' in (body ?? {})) return jiraFehler(res, 'Status per PUT');
      return json(res, 204);
    }
    if (teil === '/comment' && m === 'POST') {
      if (!istAdf(body?.['body'])) return jiraFehler(res, 'Kommentar nicht ADF');
      return json(res, 201, {
        id: '10000',
        created: '2026-11-13T12:00:00.000+0100',
        author: { displayName: 'Dienst' },
      });
    }
    if (teil === '/transitions' && m === 'GET')
      return json(res, 200, {
        transitions: [
          {
            id: '21',
            name: 'In Arbeit',
            to: { name: 'In Arbeit', statusCategory: { name: 'In Progress' } },
          },
        ],
      });
    if (teil === '/transitions' && m === 'POST') {
      const id = (body?.['transition'] as { id?: unknown } | undefined)?.id;
      if (typeof id !== 'string' || !/^\d+$/.test(id)) return jiraFehler(res, 'transition.id');
      return json(res, 204);
    }
  }
  if (p === '/issue' && m === 'POST') {
    const f = (body?.['fields'] ?? {}) as Record<string, unknown>;
    if (f['summary'] === 'fehler')
      return json(res, 400, {
        errorMessages: [],
        errors: { summary: 'You must specify a summary of the issue.' },
      });
    if (!/^\d+$/.test(String((f['project'] as { id?: unknown })?.id)))
      return jiraFehler(res, 'project.id');
    if (!/^\d+$/.test(String((f['issuetype'] as { id?: unknown })?.id)))
      return jiraFehler(res, 'issuetype.id');
    if (typeof f['summary'] !== 'string' || !f['summary']) return jiraFehler(res, 'summary');
    if (f['description'] !== undefined && !istAdf(f['description'])) return jiraFehler(res, 'ADF');
    if (f['duedate'] !== undefined && !DATUM.test(String(f['duedate'])))
      return jiraFehler(res, 'duedate');
    if (
      f['labels'] !== undefined &&
      !(Array.isArray(f['labels']) && f['labels'].every((l) => typeof l === 'string'))
    )
      return jiraFehler(res, 'labels');
    return json(res, 201, { id: '10042', key: 'ABC-42', self: `${basis}/rest/api/3/issue/10042` });
  }
  if (p === '/project/search' && m === 'GET') {
    if (Number(q.get('maxResults') ?? '50') > 100) return jiraFehler(res, 'maxResults > 100');
    const start = Number(q.get('startAt') ?? '0');
    const alle = [
      { id: '10000', key: 'ABC', name: 'Aufträge', projectTypeKey: 'business' },
      { id: '10001', key: 'SUP', name: 'Support', projectTypeKey: 'service_desk' },
    ];
    // As in the description: `nextPage` only if there is another page; after the last one, 404.
    if (start >= alle.length)
      return json(res, 404, {
        errorMessages: ['No projects matching the search criteria'],
        errors: {},
      });
    const seite = alle.slice(start, start + 1);
    const letzte = start + 1 >= alle.length;
    return json(res, 200, {
      values: seite,
      startAt: start,
      maxResults: 1,
      total: alle.length,
      isLast: letzte,
      ...(letzte
        ? {}
        : { nextPage: `${basis}/rest/api/3/project/search?startAt=${start + 1}&maxResults=1` }),
    });
  }
  if (p === '/issuetype/project' && m === 'GET') {
    if (!/^\d+$/.test(q.get('projectId') ?? '')) return jiraFehler(res, 'projectId');
    return json(res, 200, [{ id: '10001', name: 'Aufgabe', subtask: false, hierarchyLevel: 0 }]);
  }
  if (p === '/myself' && m === 'GET')
    return json(res, 200, {
      accountId: 'a1',
      displayName: 'Dienst',
      emailAddress: 'jira-dienst@firma.de',
      timeZone: 'Europe/Berlin',
    });
  jiraFehler(res, `keine Route ${m} ${p}`, 404);
}

function graph(req: Eingang, res: ServerResponse, p: string): void {
  if (req.headers['authorization'] !== `Bearer ${GRAPH_TOKEN}`)
    return graphFehler(res, 'auth', 401, 'InvalidAuthenticationToken');
  const q = req.url.searchParams;
  const body = req.json as Record<string, unknown> | undefined;
  const m = req.method;
  const postfach = /^\/users\/([^/]+)/.exec(p)?.[1];
  if (!postfach || decodeURIComponent(postfach) !== 'info@firma.de')
    return graphFehler(res, `Postfach ${postfach}`, 404, 'ErrorInvalidUser');
  const rest = p.slice(`/users/${postfach}`.length);
  if (
    m !== 'GET' &&
    m !== 'DELETE' &&
    !String(req.headers['content-type'] ?? '').startsWith('application/json')
  )
    return graphFehler(res, 'content-type');

  if (rest === '/messages' && m === 'GET') {
    const top = Number(q.get('$top') ?? '10');
    if (!(top >= 1 && top <= 1000)) return graphFehler(res, '$top');
    // The follow-up address carries the query options itself (it is taken over entirely, ADR 0436).
    if (!q.get('$skiptoken') && !q.get('$select')) return graphFehler(res, 'ohne $select');
    const filter = q.get('$filter');
    const order = q.get('$orderby');
    if (order && (!filter || !filter.startsWith(order.split(' ')[0]!)))
      return graphFehler(
        res,
        'The restriction or sort order is too complex for this operation.',
        400,
        'InefficientFilter'
      );
    if (filter && /eq '/.test(filter) && !/eq '([^']|'')*'$/.test(filter))
      return graphFehler(res, 'OData-Literal');
    const m1 = {
      id: 'M1',
      subject: 'Angebot',
      from: { emailAddress: { address: 'kunde@x.de', name: 'Kunde' } },
      receivedDateTime: '2026-11-13T09:00:00Z',
      hasAttachments: true,
      bodyPreview: 'Hallo',
      isRead: false,
    };
    if (q.get('$skiptoken') === 'S2')
      return json(res, 200, { value: [{ ...m1, id: 'M3', subject: 'Drei' }] });
    return json(res, 200, {
      value: [m1, { ...m1, id: 'M2', subject: 'Rechnung' }],
      '@odata.nextLink': `${basis}/v1.0/users/${postfach}/messages?$skiptoken=S2`,
    });
  }
  const anhang = /^\/messages\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(rest);
  if (anhang && m === 'GET') {
    const a = {
      '@odata.type': '#microsoft.graph.fileAttachment',
      id: 'A1',
      name: 'a.pdf',
      contentType: 'application/pdf',
      size: 3,
      isInline: false,
      contentBytes: 'JVBE',
    };
    return json(res, 200, anhang[2] ? a : { value: [a] });
  }
  const mail = /^\/messages\/([^/]+)$/.exec(rest);
  if (mail && m === 'GET') {
    if (req.headers['prefer'] !== 'outlook.body-content-type="text"')
      return graphFehler(res, 'Prefer');
    return json(res, 200, {
      id: mail[1],
      subject: 'Angebot',
      body: { contentType: 'text', content: 'Hallo' },
      from: { emailAddress: { address: 'kunde@x.de' } },
    });
  }
  if (rest === '/sendMail' && m === 'POST') {
    if ('Message' in (body ?? {}) || 'SaveToSentItems' in (body ?? {}))
      return graphFehler(res, 'Schreibweise der Beschreibung statt der Doku');
    const msg = body?.['message'] as Record<string, unknown> | undefined;
    if (!msg || typeof msg['subject'] !== 'string') return graphFehler(res, 'message.subject');
    const b = msg['body'] as { contentType?: unknown; content?: unknown } | undefined;
    if (!['Text', 'HTML'].includes(String(b?.contentType)) || typeof b?.content !== 'string')
      return graphFehler(res, 'message.body');
    if (!ADRESSEN(msg['toRecipients'])) return graphFehler(res, 'toRecipients');
    if (msg['ccRecipients'] !== undefined && !ADRESSEN(msg['ccRecipients']))
      return graphFehler(res, 'ccRecipients');
    if (body?.['saveToSentItems'] !== undefined && typeof body['saveToSentItems'] !== 'boolean')
      return graphFehler(res, 'saveToSentItems');
    for (const a of (msg['attachments'] as Array<Record<string, unknown>> | undefined) ?? []) {
      if (a['@odata.type'] !== '#microsoft.graph.fileAttachment')
        return graphFehler(res, '@odata.type');
      if (typeof a['name'] !== 'string' || typeof a['contentType'] !== 'string')
        return graphFehler(res, 'Anhang');
      const b64 = String(a['contentBytes'] ?? '');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return graphFehler(res, 'contentBytes kein Base64');
      if (Buffer.from(b64, 'base64').length >= 3 * 1024 * 1024)
        return graphFehler(res, 'Anhang zu groß', 413, 'RequestEntityTooLarge');
    }
    return json(res, 202);
  }
  if (rest === '/calendarView' && m === 'GET') {
    if (
      !ISO_MIT_ZONE.test(q.get('startDateTime') ?? '') ||
      !ISO_MIT_ZONE.test(q.get('endDateTime') ?? '')
    )
      return graphFehler(res, 'Zeitraum ohne Versatz');
    if (req.headers['prefer'] !== 'outlook.timezone="W. Europe Standard Time"')
      return graphFehler(res, 'Prefer');
    return json(res, 200, {
      value: [
        {
          id: 'E1',
          subject: 'Baustelle',
          start: { dateTime: '2026-11-14T08:00:00.0000000', timeZone: 'W. Europe Standard Time' },
          end: { dateTime: '2026-11-14T09:00:00.0000000', timeZone: 'W. Europe Standard Time' },
          location: { displayName: 'Hof' },
        },
      ],
    });
  }
  const termin = /^\/events(?:\/([^/]+))?$/.exec(rest);
  if (termin) {
    const zeit = (z: unknown) => {
      const t = z as { dateTime?: unknown; timeZone?: unknown } | undefined;
      return LOKAL_OHNE_ZONE.test(String(t?.dateTime)) && t?.timeZone === 'W. Europe Standard Time';
    };
    if (!termin[1] && m === 'POST') {
      if (typeof body?.['subject'] !== 'string' || !zeit(body['start']) || !zeit(body['end']))
        return graphFehler(res, 'Termin');
      for (const a of (body['attendees'] as Array<Record<string, unknown>> | undefined) ?? [])
        if (
          a['type'] !== 'required' ||
          typeof (a['emailAddress'] as { address?: unknown })?.address !== 'string'
        )
          return graphFehler(res, 'attendees');
      return json(res, 201, {
        id: 'E9',
        webLink: 'https://outlook.example/E9',
        subject: body['subject'],
        start: body['start'],
        end: body['end'],
      });
    }
    if (termin[1] && m === 'PATCH') {
      if (!body || Object.keys(body).length === 0) return graphFehler(res, 'leerer PATCH');
      if (body['start'] !== undefined && !zeit(body['start'])) return graphFehler(res, 'start');
      if (body['subject'] === '') return graphFehler(res, 'leerer Betreff');
      return json(res, 200, { id: termin[1], subject: body['subject'] ?? 'alt' });
    }
    if (termin[1] && m === 'DELETE') return json(res, 204);
  }
  const delta = /^\/mailFolders\/([^/]+)\/messages\/delta$/.exec(rest);
  if (delta && m === 'GET') {
    if (!/^odata\.maxpagesize=\d+$/.test(String(req.headers['prefer'])))
      return graphFehler(res, 'Prefer maxpagesize');
    const d = `${basis}/v1.0/users/${postfach}/mailFolders/${delta[1]}/messages/delta`;
    if (q.get('$deltatoken') === 'D1')
      return json(res, 200, {
        value: [
          { id: 'M7', subject: 'Neu' },
          { id: 'M1', '@removed': { reason: 'deleted' } },
        ],
        '@odata.deltaLink': `${d}?$deltatoken=D2`,
      });
    if (q.get('$skiptoken') === 'K2')
      return json(res, 200, { value: [{ id: 'M2' }], '@odata.deltaLink': `${d}?$deltatoken=D1` });
    if (!q.get('$select')) return graphFehler(res, 'ohne $select');
    return json(res, 200, { value: [{ id: 'M1' }], '@odata.nextLink': `${d}?$skiptoken=K2` });
  }
  if (rest === '/calendarView/delta' && m === 'GET') {
    if (q.get('$select')) return graphFehler(res, '$select bei events delta');
    const d = `${basis}/v1.0/users/${postfach}/calendarView/delta`;
    if (q.get('$deltatoken'))
      return json(res, 200, { value: [], '@odata.deltaLink': `${d}?$deltatoken=E2` });
    if (
      !ISO_MIT_ZONE.test(q.get('startDateTime') ?? '') ||
      !ISO_MIT_ZONE.test(q.get('endDateTime') ?? '')
    )
      return graphFehler(res, 'Zeitraum');
    return json(res, 200, {
      value: [{ id: 'E1', subject: 'Baustelle' }],
      '@odata.deltaLink': `${d}?$deltatoken=E1`,
    });
  }
  if (rest === '/mailFolders/inbox' && m === 'GET')
    return json(res, 200, { id: 'INBOX', displayName: 'Posteingang' });
  graphFehler(res, `keine Route ${m} ${p}`, 404, 'ResourceNotFound');
}

function token(req: Eingang, res: ServerResponse): void {
  const f = new URLSearchParams(req.body);
  if (
    f.get('grant_type') !== 'client_credentials' ||
    f.get('client_id') !== '00000000-0000-0000-0000-000000000000' ||
    f.get('client_secret') !== 'geheim-GRAPH_CLIENT_SECRET' ||
    f.get('scope') !== 'https://graph.microsoft.com/.default'
  ) {
    abweichungen.push(`token: ${req.body}`);
    return json(res, 400, { error: 'invalid_request' });
  }
  json(res, 200, { access_token: GRAPH_TOKEN, token_type: 'Bearer', expires_in: 3600 });
}

beforeAll(async () => {
  server = createServer((r, res) => {
    let body = '';
    r.on('data', (c: Buffer) => (body += c.toString('utf8')));
    r.on('end', () => {
      const e: Eingang = {
        method: r.method ?? '',
        url: new URL(r.url ?? '/', basis),
        headers: r.headers,
        body,
      };
      try {
        if (body && String(r.headers['content-type'] ?? '').startsWith('application/json'))
          e.json = JSON.parse(body);
      } catch {
        abweichungen.push('kein JSON');
      }
      eingang.push(e);
      const p = e.url.pathname;
      if (p === '/firma.onmicrosoft.com/oauth2/v2.0/token' && e.method === 'POST')
        return token(e, res);
      if (p.startsWith('/rest/api/3/')) return jira(e, res, p.slice('/rest/api/3'.length));
      if (p.startsWith('/v1.0/')) return graph(e, res, p.slice('/v1.0'.length));
      json(res, 404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

// ── Connectors from the templates (with the example values), origin pointed at the test server ──

function vorlage(key: string): ConnectorTemplate {
  const t = werksVorlagen().find((x) => x.key === key);
  if (!t) throw new Error(`Werksvorlage ${key} fehlt`);
  return t;
}
function beispiele(t: ConnectorTemplate): Record<string, string> {
  return Object.fromEntries(t.placeholders.map((p) => [p.key, p.example]));
}
/** Replace the real origin with the test server — the path stays (`/rest/api/3`, `/v1.0`, `/{tenant}/…`). */
function aufTestServer(config: HttpConnectorConfig): HttpConnectorConfig {
  const um = (u: string) => basis + new URL(u).pathname;
  const auth = { ...config.auth } as Record<string, unknown>;
  if (typeof auth['tokenUrl'] === 'string') auth['tokenUrl'] = um(auth['tokenUrl']);
  return {
    ...config,
    baseUrl: um(config.baseUrl),
    auth: auth as HttpConnectorConfig['auth'],
    allowPrivateHosts: ['127.0.0.1'],
  };
}

const CONNECTOREN: Record<number, () => HttpConnectorConfig> = {
  1: () => {
    const r = fillConnectorTemplate(vorlage('jira-cloud'), {
      values: beispiele(vorlage('jira-cloud')),
    });
    return aufTestServer(r.config!);
  },
  2: () => {
    const t = vorlage('microsoft-graph');
    const r = fillConnectorTemplate(t, { variant: 'anwendung', values: beispiele(t) });
    return aufTestServer(r.config!);
  },
};

beforeEach(() => {
  eingang.length = 0;
  abweichungen.length = 0;
  resetOAuth2TokenCache();
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_http_connector/.test(sql)) {
      const id = Number(params[0]);
      const make = params[1] === 7 ? CONNECTOREN[id] : undefined;
      return Promise.resolve({
        rows: make
          ? [{ id, app_id: 7, name: id === 1 ? 'jira' : 'graph', config: make(), is_active: true }]
          : [],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const ausgefuehrt = new Set<string>();

async function rufe(
  connector: 1 | 2,
  operation: string,
  params: Record<string, string> = {},
  vars: Record<string, unknown> = {}
): Promise<{ output: Record<string, unknown>; value?: unknown }> {
  ausgefuehrt.add(`${connector === 1 ? 'jira-cloud' : 'microsoft-graph'}:${operation}`);
  const context = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true });
  const step = connectorCallStepSchema.parse({
    type: 'connector_call',
    httpConnectorId: connector,
    operation,
    params,
  });
  return (await getStepHandler('connector_call')!(step, {
    context,
    vars,
    isAdmin: true,
    dryRun: false,
  } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1])) as {
    output: Record<string, unknown>;
    value?: unknown;
  };
}
async function fange(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (err) {
    return err as Error;
  }
  throw new Error('erwartete eine Ausnahme');
}

// ── Shape of the files ────────────────────────────────────────────────────────────────────────

describe('Vorlagen ab Werk — Form', () => {
  const dateien = readdirSync(WERK_DIR).filter((f) => f.endsWith('.json'));

  it('jede Datei im Werks-Ordner wird angeboten, jede besteht das Schema', () => {
    expect(dateien.length).toBeGreaterThanOrEqual(2);
    for (const f of dateien) {
      const r = connectorTemplateSchema.safeParse(
        JSON.parse(readFileSync(join(WERK_DIR, f), 'utf8'))
      );
      expect(r.success, `${f}: ${r.success ? '' : JSON.stringify(r.error.issues[0])}`).toBe(true);
    }
    expect(
      werksVorlagen()
        .map((t) => `${t.key}.json`)
        .sort()
    ).toEqual([...dateien].sort());
  });

  it.each(['jira-cloud', 'microsoft-graph'])(
    '%s: kein Geheimnis, keine Bestätigung, Prüfstand und Quellen',
    (key) => {
      const t = vorlage(key);
      const roh = readFileSync(join(WERK_DIR, `${key}.json`), 'utf8');
      expect(roh).not.toMatch(/\$\{\s*secret:/);
      expect(roh).not.toMatch(/readConfirmed/);
      expect(roh).not.toMatch(/(Bearer|Basic) [A-Za-z0-9+/=]{8,}/);
      // Honest about what is unchecked: version, test bench with sentence, sources, limits, setup, docs.
      expect(t.verification.status).toBe('unverified');
      expect(t.verification.note).toMatch(/[Uu]ngeprüft gegen den Dienst/);
      expect(t.sources.length).toBeGreaterThan(0);
      expect(t.limits.length).toBeGreaterThan(0);
      expect(t.setup.length).toBeGreaterThan(0);
      // The link leads into the product's help (K5) — and this guide exists.
      expect(t.docs).toBe('anleitung/konnektor-vorlagen');
      expect(
        readFileSync(
          join(import.meta.dirname, '../../../../docs/help/anleitung/konnektor-vorlagen.md'),
          'utf8'
        )
      ).toMatch(/Beim ersten echten Einsatz prüfen/);
      // Each operation names its source.
      const ops = t.connector.config['operations'] as Array<{ key: string }>;
      expect(ops.length).toBeGreaterThan(5);
      for (const o of ops) expect(t.operationNotes?.[o.key]?.source, o.key).toMatch(/^https:\/\//);
    }
  );

  it.each(['jira-cloud', 'microsoft-graph'])(
    '%s: jede Variante füllt aus und jede Operation besteht ihr Schema',
    (key) => {
      const t = vorlage(key);
      const varianten = t.authVariants?.map((v) => v.key) ?? [undefined];
      for (const variant of varianten) {
        const r = fillConnectorTemplate(t, {
          ...(variant ? { variant } : {}),
          values: beispiele(t),
        });
        expect(r.ok, JSON.stringify(r.befunde)).toBe(true);
        for (const o of r.config!.operations ?? [])
          expect(connectorOperationSchema.safeParse(o).success).toBe(true);
        // The origin of each address is literally there after filling in.
        expect(r.config!.baseUrl).not.toMatch(/\{\{|\$\{/);
        expect(JSON.stringify(r.config!.auth)).not.toMatch(/\{\{/);
      }
    }
  );

  it('Graph: Anmeldung als Anwendung und mit verbundenem Konto, Mandant nur im Pfad', () => {
    const t = vorlage('microsoft-graph');
    const a = fillConnectorTemplate(t, { variant: 'anwendung', values: beispiele(t) }).config!;
    const k = fillConnectorTemplate(t, { variant: 'konto', values: beispiele(t) }).config!;
    expect(a.auth).toMatchObject({
      kind: 'oauth2_client',
      tokenUrl: 'https://login.microsoftonline.com/firma.onmicrosoft.com/oauth2/v2.0/token',
      clientSecretRef: '${secret:db:GRAPH_CLIENT_SECRET}',
      scope: 'https://graph.microsoft.com/.default',
    });
    expect(k.auth).toMatchObject({ kind: 'oauth2_user' });
    expect((k.auth as { scope?: string }).scope).toContain('offline_access');
    // A tenant that wants to switch the host does not get through.
    expect(
      fillConnectorTemplate(t, {
        variant: 'anwendung',
        values: { ...beispiele(t), tenant: 'x/../../boese' },
      }).ok
    ).toBe(false);
  });

  it('Jira: Site nur als ein DNS-Abschnitt', () => {
    const t = vorlage('jira-cloud');
    for (const site of ['boese.example/x?', 'a.b', 'a@b'])
      expect(fillConnectorTemplate(t, { values: { ...beispiele(t), site } }).ok).toBe(false);
  });
});

// ── Each operation against the test server ───────────────────────────────────────────────────

describe('Jira Cloud gegen den Test-Server in Jira-Form', () => {
  it('Vorgänge suchen: Vorgabe „meine offenen“, Felder, Blättern über nextPageToken', async () => {
    const r = await rufe(1, 'vorgaenge_suchen');
    expect((r.value as Array<{ key: string }>).map((i) => i.key)).toEqual([
      'ABC-1',
      'ABC-2',
      'ABC-3',
    ]);
    expect(eingang[0]!.url.pathname).toBe('/rest/api/3/search/jql');
    expect(eingang[0]!.url.searchParams.get('jql')).toBe(
      'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
    );
    expect(eingang[1]!.url.searchParams.get('nextPageToken')).toBe('T2');
    expect(abweichungen).toEqual([]);
  });

  it('Vorgänge eines Projekts: der Schlüssel als JQL-Zeichenkette maskiert', async () => {
    await rufe(1, 'vorgaenge_eines_projekts', { projekt: 'AB"C OR project = X' });
    expect(eingang[0]!.url.searchParams.get('jql')).toBe(
      'project = "AB\\"C OR project = X" ORDER BY updated DESC'
    );
    expect(abweichungen).toEqual([]);
  });

  it('Vorgänge geändert seit: Millisekunden ohne Anführungszeichen, aufsteigend — wie der Abruf im Takt sie setzt', async () => {
    const marke = markeAlsWert(Date.parse('2026-11-13T10:30:00+01:00'), 'number');
    const r = await rufe(1, 'vorgaenge_geaendert_seit', { projekt: 'ABC', seit_ms: marke });
    expect(eingang[0]!.url.searchParams.get('jql')).toBe(
      `project = "ABC" AND updated >= ${marke} ORDER BY updated ASC, key ASC`
    );
    expect((r.value as Array<{ key: string }>).map((i) => i.key)).toEqual(['ABC-2']);
    // Without a marker: 0 — all.
    await rufe(1, 'vorgaenge_geaendert_seit', { projekt: 'ABC' });
    expect(eingang[1]!.url.searchParams.get('jql')).toContain('updated >= 0 ORDER BY');
    expect(abweichungen).toEqual([]);
  });

  it('Vorgang lesen, auch die Fehlerform von Jira (Admins sehen den Text der Gegenstelle)', async () => {
    const r = await rufe(1, 'vorgang_lesen', { schluessel: 'ABC-1' });
    expect((r.value as { key: string }).key).toBe('ABC-1');
    expect(eingang[0]!.url.searchParams.get('fields')).toContain('summary');
    const err = await fange(rufe(1, 'vorgang_lesen', { schluessel: 'ABC-404' }));
    expect(err.message).toContain('HTTP 404');
    expect(abweichungen).toEqual([]);
  });

  it('Vorgang anlegen: IDs, ADF-Absatz, Datum, Labels als Liste; leere Felder fehlen', async () => {
    const r = await rufe(1, 'vorgang_anlegen', {
      projekt_id: '10000',
      typ_id: '10001',
      titel: 'Dach undicht',
      text: 'Bitte ansehen',
      faellig: '20.11.2026',
      labels: 'dach, notfall',
    });
    expect((r.value as { key: string }).key).toBe('ABC-42');
    const f = (eingang[0]!.json as { fields: Record<string, unknown> }).fields;
    expect(f['duedate']).toBe('2026-11-20');
    expect(f['labels']).toEqual(['dach', 'notfall']);
    await rufe(1, 'vorgang_anlegen', { projekt_id: '10000', typ_id: '10001', titel: 'Nur Titel' });
    expect(Object.keys((eingang[1]!.json as { fields: object }).fields).sort()).toEqual([
      'issuetype',
      'project',
      'summary',
    ]);
    expect(abweichungen).toEqual([]);
  });

  it('Vorgang anlegen: Fehler mit der zweiten Stelle (errors) der ErrorCollection', async () => {
    const err = await fange(
      rufe(1, 'vorgang_anlegen', { projekt_id: '1', typ_id: '1', titel: 'fehler' })
    );
    expect(err.message).toContain('HTTP 400');
  });

  it('Vorgang ändern ohne ein Feld: nichts geht hinaus, klare Meldung', async () => {
    const err = await fange(rufe(1, 'vorgang_aendern', { schluessel: 'ABC-1' }));
    expect(err.message).toMatch(/none of the fields has a value — nothing was sent/);
    // No technical parameter name in the message (N6).
    expect(err.message).not.toMatch(/parameter '/);
    expect(eingang).toHaveLength(0);
    const g = await fange(rufe(2, 'termin_aendern', { postfach: 'info@firma.de', termin: 'E1' }));
    expect(g.message).toMatch(/none of the fields has a value — nothing was sent/);
    expect(eingang.filter((e) => e.method === 'PATCH')).toHaveLength(0);
  });

  it('Vorgang ändern: nur Gesetztes reist, notifyUsers als Query', async () => {
    await rufe(1, 'vorgang_aendern', { schluessel: 'ABC-1', titel: 'Neu' });
    expect(eingang[0]!.method).toBe('PUT');
    expect(eingang[0]!.json).toEqual({ fields: { summary: 'Neu' } });
    expect(eingang[0]!.url.searchParams.get('notifyUsers')).toBe('true');
    expect(abweichungen).toEqual([]);
  });

  it('Kommentar, Statuswechsel lesen und ausführen (zwei Operationen)', async () => {
    await rufe(1, 'kommentar_anlegen', { schluessel: 'ABC-1', text: 'Erledigt' });
    const u = await rufe(1, 'uebergaenge_lesen', { schluessel: 'ABC-1' });
    expect((u.value as Array<{ id: string }>)[0]!.id).toBe('21');
    await rufe(1, 'uebergang_ausfuehren', { schluessel: 'ABC-1', uebergang: '21' });
    expect(eingang[2]!.json).toEqual({ transition: { id: '21' } });
    expect(abweichungen).toEqual([]);
  });

  it('Projekte (Blättern über startAt), Vorgangstypen, eigenes Konto', async () => {
    const p = await rufe(1, 'projekte_lesen');
    expect((p.value as unknown[]).length).toBe(2);
    // Paging via nextPage — no fetch after the last page (there Jira answered with 404).
    expect(eingang.filter((e) => e.url.pathname.endsWith('/project/search'))).toHaveLength(2);
    expect(eingang[1]!.url.searchParams.get('startAt')).toBe('1');
    const t = await rufe(1, 'vorgangstypen_eines_projekts', { projekt_id: '10000' });
    expect((t.value as Array<{ name: string }>)[0]!.name).toBe('Aufgabe');
    const m = await rufe(1, 'eigener_benutzer');
    expect((m.value as { displayName: string }).displayName).toBe('Dienst');
    expect(abweichungen).toEqual([]);
  });
});

describe('Microsoft Graph gegen den Test-Server in Graph-Form (Anmeldung als Anwendung)', () => {
  it('holt das Token mit Mandant im Pfad, Scope .default und dem Geheimnis aus dem Verweis', async () => {
    await rufe(2, 'mails_lesen', { postfach: 'info@firma.de' });
    expect(eingang[0]!.url.pathname).toBe('/firma.onmicrosoft.com/oauth2/v2.0/token');
    expect(abweichungen).toEqual([]);
  });

  it('Mails lesen: Postfach kodiert, $select, $top, Blättern über @odata.nextLink', async () => {
    const r = await rufe(2, 'mails_lesen', { postfach: 'info@firma.de' });
    expect((r.value as unknown[]).length).toBe(3);
    const lesen = eingang.filter((e) => e.url.pathname.startsWith('/v1.0/'));
    expect(lesen[0]!.url.pathname).toBe('/v1.0/users/info%40firma.de/messages');
    expect(lesen[1]!.url.searchParams.get('$skiptoken')).toBe('S2');
    expect(abweichungen).toEqual([]);
  });

  it('Mails lesen: $orderby ohne passenden $filter liefert die Fehlerform von Graph', async () => {
    const err = await fange(
      rufe(2, 'mails_lesen', { postfach: 'info@firma.de', sortierung: 'receivedDateTime desc' })
    );
    expect(err.message).toContain('HTTP 400');
    abweichungen.length = 0;
    await rufe(2, 'mails_lesen', {
      postfach: 'info@firma.de',
      filter: 'receivedDateTime ge 2026-11-01T00:00:00Z',
      sortierung: 'receivedDateTime desc',
    });
    expect(abweichungen).toEqual([]);
  });

  it('Mails eines Absenders: OData-Literal, Hochkomma verdoppelt', async () => {
    await rufe(2, 'mails_von_absender', {
      postfach: 'info@firma.de',
      absender: "o'brien@kunde.de",
    });
    const lesen = eingang.find((e) => e.url.pathname.endsWith('/messages'))!;
    expect(lesen.url.searchParams.get('$filter')).toBe(
      "from/emailAddress/address eq 'o''brien@kunde.de'"
    );
    expect(abweichungen).toEqual([]);
  });

  it('Mail lesen mit Text, Anhänge lesen', async () => {
    await rufe(2, 'mail_lesen', { postfach: 'info@firma.de', nachricht: 'M1' });
    const a = await rufe(2, 'anhaenge_lesen', { postfach: 'info@firma.de', nachricht: 'M1' });
    expect((a.value as Array<{ contentBytes: string }>)[0]!.contentBytes).toBe('JVBE');
    await rufe(2, 'anhang_lesen', { postfach: 'info@firma.de', nachricht: 'M1', anhang: 'A1' });
    expect(abweichungen).toEqual([]);
  });

  it('Mail senden: Schreibweise der Doku (message, saveToSentItems), Empfänger als Objekte, 202 ohne Körper', async () => {
    const r = await rufe(2, 'mail_senden', {
      postfach: 'info@firma.de',
      an: 'a@kunde.de, b@kunde.de',
      betreff: 'Angebot',
      text: 'Guten Tag',
    });
    const b = eingang.find((e) => e.url.pathname.endsWith('/sendMail'))!.json as Record<
      string,
      unknown
    >;
    expect(b).toEqual({
      message: {
        subject: 'Angebot',
        body: { contentType: 'Text', content: 'Guten Tag' },
        toRecipients: [
          { emailAddress: { address: 'a@kunde.de' } },
          { emailAddress: { address: 'b@kunde.de' } },
        ],
      },
    });
    expect(r.output).toMatchObject({ status: 202 });
    // saveToSentItems only if explicitly set (“Specify it only if the parameter is false”).
    await rufe(2, 'mail_senden', {
      postfach: 'info@firma.de',
      an: 'a@kunde.de',
      betreff: 'x',
      text: 'y',
      gesendet_speichern: 'false',
    });
    const zweite = eingang.filter((e) => e.url.pathname.endsWith('/sendMail'))[1]!.json as Record<
      string,
      unknown
    >;
    expect(zweite['saveToSentItems']).toBe(false);
    expect(abweichungen).toEqual([]);
  });

  it('Mail mit Anhang: fileAttachment mit Base64; ab 3 MB lehnt Graph ab', async () => {
    await rufe(2, 'mail_mit_anhang_senden', {
      postfach: 'info@firma.de',
      an: 'a@kunde.de',
      betreff: 'Rechnung',
      text: 'Anbei',
      dateiname: 'r.pdf',
      dateityp: 'application/pdf',
      inhalt_base64: Buffer.from('%PDF-1.7').toString('base64'),
    });
    expect(abweichungen).toEqual([]);
    const gross = Buffer.alloc(3 * 1024 * 1024).toString('base64');
    const err = await fange(
      rufe(
        2,
        'mail_mit_anhang_senden',
        {
          postfach: 'info@firma.de',
          an: 'a@kunde.de',
          betreff: 'x',
          text: 'x',
          dateiname: 'g.bin',
          inhalt_base64: '${vars.datei.base64}',
        },
        { datei: { base64: gross } }
      )
    );
    expect(err.message).toContain('HTTP 413');
  });

  it('Termine: Zeitraum mit Versatz und Prefer; anlegen ohne Versatz mit Zeitzone; ändern; löschen', async () => {
    await rufe(2, 'termine_lesen', {
      postfach: 'info@firma.de',
      von: '2026-11-16',
      bis: '2026-11-21',
    });
    const t = await rufe(2, 'termin_anlegen', {
      postfach: 'info@firma.de',
      titel: 'Aufmaß',
      beginn: '2026-11-17T08:00',
      ende: '2026-11-17T09:30',
      teilnehmer: 'kunde@x.de',
      transaktion: 'lauf-17',
    });
    expect((t.value as { id: string }).id).toBe('E9');
    const anlegen = eingang.find((e) => e.method === 'POST' && e.url.pathname.endsWith('/events'))!
      .json as Record<string, unknown>;
    expect(anlegen['start']).toEqual({
      dateTime: '2026-11-17T08:00:00',
      timeZone: 'W. Europe Standard Time',
    });
    expect(anlegen['location']).toBeUndefined();
    await rufe(2, 'termin_aendern', {
      postfach: 'info@firma.de',
      termin: 'E9',
      titel: 'Aufmaß (verlegt)',
    });
    expect(eingang.find((e) => e.method === 'PATCH')!.json).toEqual({
      subject: 'Aufmaß (verlegt)',
    });
    await rufe(2, 'termin_loeschen', { postfach: 'info@firma.de', termin: 'E9' });
    expect(abweichungen).toEqual([]);
  });

  it('Delta: Mails des Posteingangs bis zur deltaLink-Adresse, Termine mit Zeitraum und ohne $select', async () => {
    const r = await rufe(2, 'mails_delta', { postfach: 'info@firma.de' });
    expect((r.value as unknown[]).length).toBe(2);
    expect(
      eingang.some(
        (e) => e.url.pathname === '/v1.0/users/info%40firma.de/mailFolders/inbox/messages/delta'
      )
    ).toBe(true);
    await rufe(2, 'termine_delta', {
      postfach: 'info@firma.de',
      von: '2026-11-01',
      bis: '2026-12-31',
    });
    const td = eingang.find((e) => e.url.pathname.endsWith('/calendarView/delta'))!;
    expect(td.url.searchParams.get('startDateTime')).toMatch(/Z$/);
    expect(abweichungen).toEqual([]);
  });
});

describe('Abruf im Takt: die Vorlagen tragen die Deklaration', () => {
  const lookup = (key: string) => () => {
    const t = vorlage(key);
    const ops = t.connector.config['operations'] as Array<Record<string, unknown>>;
    return { name: key, isActive: true, operations: ops as never };
  };

  it('Jira: Zeitstempel-Marke über seit_ms, aufsteigend', () => {
    const trigger = workflowPollTriggerSchema.parse({
      httpConnectorId: 1,
      operation: 'vorgaenge_geaendert_seit',
      params: { projekt: 'ABC' },
      state: {
        kind: 'timestamp',
        field: 'fields.updated',
        param: 'seit_ms',
        idField: 'key',
        overlapSeconds: 600,
      },
    });
    // The operation's recommendation (pollHint, K7) is exactly this declaration.
    const hint = (
      vorlage('jira-cloud').connector.config['operations'] as Array<{
        key: string;
        pollHint?: unknown;
      }>
    ).find((o) => o.key === 'vorgaenge_geaendert_seit')!.pollHint;
    expect(trigger.state).toMatchObject(hint as object);
    expect(collectPollTriggerProblems(trigger, lookup('jira-cloud'))).toEqual([]);
  });

  it('Graph: Folgeadresse über @odata.deltaLink (Mails und Termine)', () => {
    for (const [operation, params] of [
      ['mails_delta', { postfach: 'info@firma.de' }],
      ['termine_delta', { postfach: 'info@firma.de', von: '2026-11-01', bis: '2026-12-31' }],
    ] as const) {
      const trigger = workflowPollTriggerSchema.parse({
        httpConnectorId: 2,
        operation,
        params,
        state: { kind: 'delta', deltaPath: '@odata.deltaLink' },
      });
      expect(
        (
          vorlage('microsoft-graph').connector.config['operations'] as Array<{
            key: string;
            pollHint?: unknown;
          }>
        ).find((o) => o.key === operation)!.pollHint
      ).toEqual(trigger.state);
      expect(collectPollTriggerProblems(trigger, lookup('microsoft-graph'))).toEqual([]);
    }
  });
});

describe('Aufsicht (ADR 0446) gilt ohne Sonderfall', () => {
  it('Stufe: ausgeschaltet angelegt ⇒ „inactive“; eingeschaltet folgt sie der Wirkung der Operation', () => {
    const t = vorlage('jira-cloud');
    const config = fillConnectorTemplate(t, { values: beispiele(t) }).config!;
    const op = (k: string) => config.operations!.find((o) => o.key === k);
    expect(stufenGrund({ isActive: false, operation: op('vorgaenge_suchen') })).toBe('inactive');
    expect(
      stufenGrund({ isActive: true, operation: op('vorgaenge_suchen'), baseUrl: config.baseUrl })
    ).toBeNull();
    expect(
      stufenGrund({ isActive: true, operation: op('vorgang_anlegen'), baseUrl: config.baseUrl })
    ).toBe('write');
  });

  it('jeder Aufruf einer Vorlagen-Operation landet im Aufruf-Protokoll', async () => {
    await rufe(1, 'eigener_benutzer');
    await new Promise((r) => setTimeout(r, 20));
    const protokoll = queryMock.mock.calls.filter(([sql]) =>
      /INSERT INTO app\.connector_aufruf/.test(String(sql))
    );
    expect(protokoll.length).toBeGreaterThan(0);
    expect(JSON.stringify(protokoll[0]![1])).toContain('eigener_benutzer');
  });
});

describe('Abdeckung', () => {
  it('jede Operation jeder Werksvorlage ist oben gegen den Test-Server gelaufen', () => {
    const alle = werksVorlagen().flatMap((t) =>
      (t.connector.config['operations'] as Array<{ key: string }>).map((o) => `${t.key}:${o.key}`)
    );
    expect(alle.filter((k) => !ausgefuehrt.has(k))).toEqual([]);
  });
});
