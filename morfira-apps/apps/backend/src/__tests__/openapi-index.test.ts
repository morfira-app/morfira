import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { connectorOperationSchema } from '@morfira/zod-schemas';

import {
  BOESE_REFS,
  GRAPH_AUSSCHNITT_YAML,
  JIRA_AUSSCHNITT,
  vieleOperationen,
  yamlBombe,
} from './helpers/openapi-ausschnitte.js';

/**
 * The index of large API descriptions (ADR 0444): parsing in the worker thread with limits, search in the
 * slim index, proposal only for what was chosen — and the scaffolder, which for Jira and Graph delivered the
 * wrong sign-in and an administration test path (spike V5 § 2.3). Checked on small,
 * self-written excerpts and against an HTTP server in the process.
 *
 * Guards (with counter-check): limits (too large, too many operations, too slow, memory), malicious
 * `$ref` (cycle, external), YAML bomb, an index belongs to whoever created it.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const w = await import('../services/http-connectors/openapi-werkstatt.js');
const k = await import('../services/http-connectors/openapi-katalog.js');
const { descriptorFromOpenApi } = await import('../services/http-connectors/openapi.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));
const JIRA_TEXT = JSON.stringify(JIRA_AUSSCHNITT);

let server: Server;
let basis = '';
let groesse = 0;
beforeAll(async () => {
  server = createServer((req, res) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname;
    if (p === '/jira.json') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JIRA_TEXT);
    } else if (p === '/graph.yaml') {
      res.writeHead(200, { 'content-type': 'application/yaml' }).end(GRAPH_AUSSCHNITT_YAML);
    } else if (p === '/riesig') {
      // Without Content-Length: the limit must take effect while reading, not at the header.
      res.writeHead(200, { 'content-type': 'application/json' });
      const brocken = Buffer.alloc(1024 * 1024, 32);
      for (let i = 0; i < 18; i++) res.write(brocken);
      res.end('{}');
    } else if (p === '/haengt') {
      // Header there, body never — a fetch that hangs.
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"openapi":');
    } else if (p === '/kaputt') {
      res.writeHead(500, { 'content-type': 'text/plain' }).end('interner Text der Gegenstelle');
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  groesse = Buffer.byteLength(JIRA_TEXT);
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => k.resetOpenApiKatalog());

describe('Scaffolder: richtige Anmeldung, kein Verwaltungs-Test-Pfad (Befunde Spike V5)', () => {
  it('Jira: statische Anmeldung (Basic) vor OAuth2 (Authorization Code, seit ADR 0442 nutzbar) — die Alternative beim Namen', () => {
    const r = descriptorFromOpenApi(JIRA_AUSSCHNITT);
    expect(r.config.auth.kind).toBe('basic');
    expect(r.warnings.join(' ')).toContain('"basicAuth" (basic) taken over');
    expect(r.warnings.join(' ')).toContain('alternatives: "OAuth2" (oauth2_user)');
    // One note, two readers (AP9): the English sentence for the agent, key and values for the admin.
    expect(r.notes).toHaveLength(r.warnings.length);
    expect(r.notes).toContainEqual({
      messageKey: 'httpConnectors.scaffoldNotes.severalSchemes',
      params: { chosen: '"basicAuth" (basic)', others: '"OAuth2" (oauth2_user)' },
    });
    // Without a static sign-in OAuth2 remains the way.
    const nurOauth = descriptorFromOpenApi({
      ...JIRA_AUSSCHNITT,
      components: {
        ...JIRA_AUSSCHNITT.components,
        securitySchemes: { OAuth2: JIRA_AUSSCHNITT.components.securitySchemes.OAuth2 },
      },
    });
    expect(nurOauth.config.auth.kind).toBe('oauth2_user');
    expect(r.warnings.join(' ')).toContain('placeholder');
    // Not the administration banner, but “who am I”.
    expect(r.config.test?.path).toBe('/rest/api/3/myself');
  });

  it('Graph: keine Anmeldeart in der Beschreibung — „none“ mit Warnung, kein /admin als Test', async () => {
    const e = w.fuehreAus({
      art: 'index',
      bytes: bytes(GRAPH_AUSSCHNITT_YAML),
      maxOperationen: 100,
    });
    expect(e.ok).toBe(true);
    if (!e.ok || e.art !== 'index') return;
    const r = descriptorFromOpenApi(e.auszug);
    expect(r.config.auth.kind).toBe('none');
    expect(r.warnings.join(' ')).toContain('names no sign-in');
    expect(r.config.test?.path).not.toBe('/admin');
    expect(r.config.baseUrl).toBe('https://graph.microsoft.com/v1.0');
  });
});

describe('Index: schlank, begrenzt, ohne description', () => {
  it('JSON und YAML; Methode, Pfad, operationId, summary, Tags; veraltete gezählt', () => {
    const j = w.fuehreAus({ art: 'index', bytes: bytes(JIRA_TEXT), maxOperationen: 100 });
    expect(j.ok && j.art === 'index').toBe(true);
    if (!j.ok || j.art !== 'index') return;
    expect(j.kopf).toMatchObject({ format: '3.0.1', operationen: 8, veraltet: 1, anmeldearten: 2 });
    expect(j.eintraege).toContainEqual({
      method: 'GET',
      path: '/rest/api/3/issue/{issueIdOrKey}',
      operationId: 'getIssue',
      summary: 'Get issue',
      tags: ['Issues'],
    });
    const g = w.fuehreAus({
      art: 'index',
      bytes: bytes(GRAPH_AUSSCHNITT_YAML),
      maxOperationen: 100,
    });
    expect(g.ok && g.art === 'index' && g.kopf.format).toBe('3.0.4');
  });

  it('mehr Operationen als erlaubt: Abbruch mit klarem Grund', () => {
    const e = w.fuehreAus({
      art: 'index',
      bytes: bytes(JSON.stringify(vieleOperationen(30))),
      maxOperationen: 20,
    });
    expect(e).toMatchObject({ ok: false, grund: 'too_many_operations' });
  });

  it('kein OpenAPI, kaputtes YAML', () => {
    expect(w.fuehreAus({ art: 'index', bytes: bytes('{"a":1}'), maxOperationen: 5 })).toMatchObject(
      {
        ok: false,
        grund: 'not_openapi',
      }
    );
    expect(
      w.fuehreAus({ art: 'index', bytes: bytes('openapi: [unclosed'), maxOperationen: 5 })
    ).toMatchObject({ ok: false, grund: 'parse' });
  });

  it('YAML-Bombe: alle Gänge haben ein Budget — kein exponentieller Lauf', () => {
    const start = Date.now();
    const e = w.fuehreAus({ art: 'index', bytes: bytes(yamlBombe()), maxOperationen: 10 });
    expect(e.ok).toBe(true);
    if (!e.ok || e.art !== 'index') return;
    // The excerpt copies the sign-in types with a budget — the bomb in it stays small.
    expect(JSON.stringify(e.auszug).length).toBeLessThan(200_000);
    const v = w.fuehreAus({ art: 'vorschlag', gz: e.gz, method: 'POST', path: '/bombe' });
    expect(v.ok).toBe(true);
    expect(JSON.stringify(v).length).toBeLessThan(50_000);
    expect(Date.now() - start).toBeLessThan(5_000);
  });
});

describe('Suche', () => {
  const index = () => {
    const e = w.fuehreAus({
      art: 'index',
      bytes: bytes(GRAPH_AUSSCHNITT_YAML),
      maxOperationen: 100,
    });
    if (!e.ok || e.art !== 'index') throw new Error('kein Index');
    return e.eintraege;
  };

  it('findet über operationId, summary, Tags und Pfad; Präfix filtert das Spiegelbild /me', () => {
    const alle = k.sucheImIndex(index(), 'list messages user');
    expect(alle[0]?.operationId).toBe('users.ListMessages');
    const nurUsers = k.sucheImIndex(index(), 'send mail', { prefix: '/users/{user-id}/' });
    expect(nurUsers.map((t) => t.operationId)).toEqual(['users.user.sendMail']);
  });

  it('veraltete fallen weg; höchstens 20 Treffer', () => {
    const e = w.fuehreAus({ art: 'index', bytes: bytes(JIRA_TEXT), maxOperationen: 100 });
    if (!e.ok || e.art !== 'index') throw new Error('kein Index');
    expect(k.sucheImIndex(e.eintraege, 'search').map((t) => t.operationId)).toEqual([
      'searchIssuesUsingJql',
    ]);
    expect(
      k.sucheImIndex(e.eintraege, 'search', { mitVeralteten: true }).map((t) => t.operationId)
    ).toContain('searchOld');
    const viele = w.fuehreAus({
      art: 'index',
      bytes: bytes(JSON.stringify(vieleOperationen(50))),
      maxOperationen: 100,
    });
    if (!viele.ok || viele.art !== 'index') throw new Error('kein Index');
    expect(k.sucheImIndex(viele.eintraege, 'ding')).toHaveLength(20);
  });
});

describe('Vorschlag: nach dem Schema aus ADR 0439, Lücken benannt', () => {
  const vorschlag = (doc: unknown, method: string, path: string) => {
    const r = w.baueVorschlag(doc, method, path);
    if (!r) throw new Error('kein Vorschlag');
    return { ...r, codes: r.luecken.map((l) => l.code) };
  };

  it('Jira „Vorgang lesen“: Pfad-Parameter umbenannt, Typen, Fehlerform mit zwei Stellen', () => {
    const v = vorschlag(JIRA_AUSSCHNITT, 'GET', '/rest/api/3/issue/{issueIdOrKey}');
    const op = connectorOperationSchema.parse(v.operation);
    expect(op).toMatchObject({
      key: 'get_issue',
      label: 'Get issue',
      effect: 'read',
      method: 'GET',
      path: '/rest/api/3/issue/{issue_id_or_key}',
      errorPaths: ['errorMessages', 'errors'],
    });
    expect(op.params.map((p) => [p.key, p.in, p.type, p.name])).toEqual([
      ['issue_id_or_key', 'path', 'text', undefined],
      ['fields_by_keys', 'query', 'boolean', 'fieldsByKeys'],
      ['expand', 'query', 'text', undefined],
    ]);
    // A single object with a list in it is not a page: no result path.
    expect(op.resultPath).toBeUndefined();
    expect(op.fields).toEqual(['id', 'key', 'fields', 'transitions']);
    expect(v.codes).toContain('effectProposed');
  });

  it('Jira „Vorgang ändern“: Körper flach, `required` nicht übernommen, Anmelde-Kopfzeile und Cookie weg', () => {
    const v = vorschlag(JIRA_AUSSCHNITT, 'PUT', '/rest/api/3/issue/{issueIdOrKey}');
    const op = connectorOperationSchema.parse(v.operation);
    expect(op.effect).toBe('write');
    const body = op.params.filter((p) => p.in === 'body');
    expect(body.map((p) => [p.key, p.type, p.required])).toEqual([
      ['fields', 'json', undefined],
      ['history_metadata', 'json', undefined],
      ['labels', 'list', undefined],
      ['prioritaet', 'select', undefined],
    ]);
    expect(body.find((p) => p.key === 'prioritaet')).toMatchObject({
      options: ['hoch', 'mittel', 'niedrig'],
      default: 'mittel',
    });
    expect(op.params.some((p) => p.name === 'Authorization' || p.key === 'authorization')).toBe(
      false
    );
    expect(v.codes).toEqual(
      expect.arrayContaining(['reservedHeader', 'cookieParam', 'bodyRequiredNotTaken'])
    );
  });

  it('Methoden-Übersteuerung (Korrektur M1): Kopfzeile, `_method` in Query und Körper fallen weg, als Lücke benannt', () => {
    const doc = {
      openapi: '3.0.0',
      paths: {
        '/dinge': {
          post: {
            operationId: 'dinge_suchen',
            parameters: [
              { name: 'X-HTTP-Method-Override', in: 'header', schema: { type: 'string' } },
              { name: '_method', in: 'query', schema: { type: 'string' } },
              { name: 'q', in: 'query', schema: { type: 'string' } },
            ],
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: { _method: { type: 'string' }, filter: { type: 'string' } },
                  },
                },
              },
            },
            responses: { '200': { description: 'ok' } },
          },
        },
      },
    };
    const v = vorschlag(doc, 'POST', '/dinge');
    const op = connectorOperationSchema.parse(v.operation);
    expect(op.params.map((p) => p.name ?? p.key)).toEqual(['q', 'filter']);
    expect(v.codes.filter((c) => c === 'methodOverride')).toHaveLength(2);
    expect(v.codes).toContain('reservedHeader');
  });

  it('Jira-Suche: Blättern über den Fortsetzungswert, wo die Beschreibung ihn nennt', () => {
    const v = vorschlag(JIRA_AUSSCHNITT, 'GET', '/rest/api/3/search/jql');
    const op = connectorOperationSchema.parse(v.operation);
    expect(op.resultPath).toBe('issues');
    expect(op.paginate).toEqual({
      mode: 'cursor',
      nextPath: 'nextPageToken',
      cursorParam: 'nextPageToken',
      maxPages: 20,
    });
    expect(op.params.map((p) => p.key)).toEqual(['jql', 'max_results']);
    expect(op.fields).toEqual(['id', 'key', 'fields', 'transitions']);
  });

  it('Anhang als multipart: Lücke statt eines Körpers, den die Operation nicht trägt (E15)', () => {
    const v = vorschlag(JIRA_AUSSCHNITT, 'POST', '/rest/api/3/issue/{issueIdOrKey}/attachments');
    expect(v.codes).toContain('bodyNotJson');
    expect(connectorOperationSchema.safeParse(v.operation).success).toBe(true);
  });

  it('Graph „Nachrichten lesen“ (YAML): geteilter Parameter per $ref, Blättern über @odata.nextLink', () => {
    const e = w.fuehreAus({
      art: 'index',
      bytes: bytes(GRAPH_AUSSCHNITT_YAML),
      maxOperationen: 10,
    });
    if (!e.ok || e.art !== 'index') throw new Error('kein Index');
    const r = w.fuehreAus({
      art: 'vorschlag',
      gz: e.gz,
      method: 'GET',
      path: '/users/{user-id}/messages',
    });
    if (!r.ok || r.art !== 'vorschlag') throw new Error('kein Vorschlag');
    const op = connectorOperationSchema.parse(r.vorschlag.operation);
    expect(op.path).toBe('/users/{user_id}/messages');
    expect(op.params.map((p) => [p.key, p.in, p.type, p.name])).toEqual([
      ['user_id', 'path', 'text', undefined],
      ['top', 'query', 'number', '$top'],
      ['select', 'query', 'list', '$select'],
    ]);
    expect(op.resultPath).toBe('value');
    expect(op.paginate).toEqual({ mode: 'nextUrl', nextPath: '@odata.nextLink', maxPages: 20 });
    expect(op.errorPaths).toEqual(['error.message']);
    expect(op.fields).toEqual(['subject', 'receivedDateTime', '@odata.type']);
  });

  it('Graph „Mail senden“: groß geschriebene Body-Schlüssel bleiben Namen, `@odata.type`-Pflicht nicht übernommen', () => {
    const doc = w.parseBeschreibung(GRAPH_AUSSCHNITT_YAML);
    const v = vorschlag(doc, 'POST', '/users/{user-id}/sendMail');
    const op = connectorOperationSchema.parse(v.operation);
    expect(op.params.filter((p) => p.in === 'body').map((p) => [p.key, p.name, p.type])).toEqual([
      ['message', 'Message', 'json'],
      ['save_to_sent_items', 'SaveToSentItems', 'boolean'],
    ]);
  });

  it('$ref-Zyklus und externer $ref: benannt, nichts aus dem Netz, kein Hänger', () => {
    const v = vorschlag(BOESE_REFS, 'POST', '/a');
    expect(v.codes).toEqual(expect.arrayContaining(['refCycle', 'externalRef', 'bodyShape']));
    expect(connectorOperationSchema.safeParse(v.operation).success).toBe(true);
  });

  it('ein Eintrag, den es nicht gibt', () => {
    expect(w.baueVorschlag(JIRA_AUSSCHNITT, 'DELETE', '/rest/api/3/myself')).toBeNull();
  });

  it('jede Operation des Jira-Ausschnitts ergibt einen Vorschlag, der das Schema besteht', () => {
    const e = w.fuehreAus({ art: 'index', bytes: bytes(JIRA_TEXT), maxOperationen: 100 });
    if (!e.ok || e.art !== 'index') throw new Error('kein Index');
    for (const x of e.eintraege) {
      const v = w.baueVorschlag(JIRA_AUSSCHNITT, x.method, x.path);
      const p = connectorOperationSchema.safeParse(v?.operation);
      expect(p.success, `${x.method} ${x.path}: ${JSON.stringify(p.error?.issues)}`).toBe(true);
    }
  });
});

describe('Der Thread: Zeit, Speicher, einer zur Zeit', () => {
  it('ein echter Worker-Thread baut den Index', async () => {
    const e = await k.inWerkstatt({ art: 'index', bytes: bytes(JIRA_TEXT), maxOperationen: 100 });
    expect(e).toMatchObject({ ok: true, art: 'index', kopf: { operationen: 8 } });
  });

  it('zu langsam: der Thread wird beendet', async () => {
    const gross = bytes(JSON.stringify(vieleOperationen(4000)));
    const e = await k.inWerkstatt(
      { art: 'index', bytes: gross, maxOperationen: 5000 },
      { zeitMs: 1 }
    );
    expect(e).toMatchObject({ ok: false, grund: 'timeout' });
  });

  it('zu viel Speicher: der Thread stirbt, der Prozess nicht', async () => {
    // 8 MB of YAML with many small nodes needs a multiple of that in heap.
    const zeilen = ['openapi: 3.0.0', 'info: {title: t, version: "1"}', 'x-ballast:'];
    for (let i = 0; i < 250_000; i++) zeilen.push(`  - {a: ${i}, b: "${'x'.repeat(8)}"}`);
    zeilen.push('paths: {}');
    const e = await k.inWerkstatt(
      { art: 'index', bytes: bytes(zeilen.join('\n')), maxOperationen: 10 },
      { heapMb: 16, zeitMs: 20_000 }
    );
    expect(e).toMatchObject({ ok: false, grund: 'memory' });
    // After that the workshop is free again.
    const danach = await k.inWerkstatt({
      art: 'index',
      bytes: bytes(JIRA_TEXT),
      maxOperationen: 100,
    });
    expect(danach.ok).toBe(true);
  });

  it('A-M6: weitere Aufträge warten kurz statt abgewiesen zu werden — erst eine volle Schlange weist ab', async () => {
    const auftrag = (wer: string) =>
      k.inWerkstatt({ art: 'index', bytes: bytes(JIRA_TEXT), maxOperationen: 100 }, { wer });
    // One runs, three wait (one user each) — all get through.
    const vier = await Promise.all([auftrag('a'), auftrag('b'), auftrag('c'), auftrag('d')]);
    expect(vier.every((e) => e.ok)).toBe(true);
    // One runs, three wait, the fifth finds the queue full.
    const laufend = [auftrag('a'), auftrag('b'), auftrag('c'), auftrag('d')];
    await expect(auftrag('e')).rejects.toMatchObject({
      code: 'API_DESCRIPTION_REJECTED',
      details: { grund: 'busy' },
    });
    await Promise.all(laufend);
  });

  it('Prüfer N6: je Benutzer ein Warteplatz — wer vier startet, sperrt nur sich selbst', async () => {
    const auftrag = (wer: string) =>
      k.inWerkstatt({ art: 'index', bytes: bytes(JIRA_TEXT), maxOperationen: 100 }, { wer });
    const laeuft = auftrag('anna');
    const wartet = auftrag('anna');
    await expect(auftrag('anna')).rejects.toMatchObject({ details: { grund: 'busy' } });
    // Bert still gets into the queue and through.
    const bert = auftrag('bert');
    expect((await Promise.all([laeuft, wartet, bert])).every((e) => e.ok)).toBe(true);
  });

  it('Prüfer N6: Abbruch räumt den Warteplatz und beendet den laufenden Thread — kein Index entsteht', async () => {
    const anlegen = (username: string, abbruch?: AbortSignal) =>
      k.indexAnlegen(bytes(JIRA_TEXT), {
        username,
        quelle: 'jira',
        ...(abbruch ? { abbruch } : {}),
      });
    // Running: cancel immediately → “cancelled”, thread free, nothing saved.
    const a = new AbortController();
    const laufend = anlegen('anna', a.signal);
    const w = new AbortController();
    const wartend = anlegen('bert', w.signal);
    expect(k.werkstattStand()).toEqual({ belegt: true, wartende: 1 });
    w.abort();
    await expect(wartend).rejects.toMatchObject({ details: { grund: 'cancelled' } });
    expect(k.werkstattStand().wartende).toBe(0);
    a.abort();
    await expect(laufend).rejects.toMatchObject({ details: { grund: 'cancelled' } });
    expect(k.werkstattStand()).toEqual({ belegt: false, wartende: 0 });
    // The next job runs immediately.
    const danach = await anlegen('anna');
    expect(danach.kopf.operationen).toBeGreaterThan(0);
  });

  it('A-M6: Plätze je Benutzer — wer viel lädt, verdrängt nur die eigenen', async () => {
    const anlegen = (username: string) =>
      k.indexAnlegen(bytes(JIRA_TEXT), { username, quelle: 'jira' });
    const anna = await anlegen('anna');
    const bert1 = await anlegen('bert');
    await anlegen('bert');
    await anlegen('bert');
    // Anna's index is still there; Bert's oldest is displaced — with an honest message.
    expect(k.sucheIn(anna.id, 'anna', 'issue').treffer.length).toBeGreaterThan(0);
    expect(() => k.sucheIn(bert1.id, 'bert', 'issue')).toThrow(/replaced by a newer one/);
  });

  it('zu groß zum Anlegen: abgelehnt, bevor geparst wird', async () => {
    const zuGross = new Uint8Array(k.MAX_BESCHREIBUNG_BYTES + 1);
    await expect(k.indexAnlegen(zuGross, { username: 'a', quelle: 'x' })).rejects.toMatchObject({
      details: { grund: 'too_large' },
    });
  });
});

describe('Abruf über den einen Weg (guardedFetch) und die Routen', () => {
  const admin = (name = 'admin') =>
    signToken({
      userId: 1,
      username: name,
      displayName: name,
      domain: 'morfira',
      roles: ['admin'],
      isAdmin: true,
      isSuperAdmin: true,
    } as never);
  const app = createApp();

  it('holt aus dem Hausnetz nur mit Freigabe; Größe beim Lesen begrenzt; Status ohne Text der Gegenstelle', async () => {
    await expect(k.holeBeschreibung(`${basis}/jira.json`)).rejects.toMatchObject({
      details: { grund: 'fetch' },
    });
    const b = await k.holeBeschreibung(`${basis}/jira.json`, { allowHosts: ['127.0.0.1'] });
    expect(b.byteLength).toBe(groesse);
    await expect(
      k.holeBeschreibung(`${basis}/riesig`, { allowHosts: ['127.0.0.1'] })
    ).rejects.toMatchObject({ details: { grund: 'too_large' } });
    const kaputt = await k
      .holeBeschreibung(`${basis}/kaputt`, { allowHosts: ['127.0.0.1'] })
      .catch((e: Error) => e);
    expect((kaputt as Error).message).toContain('HTTP 500');
    expect((kaputt as Error).message).not.toContain('interner Text');
  });

  it('ein hängender Abruf heißt „Abruf zu lang“, nicht „Lesen zu lang“; Abbrechen beendet ihn (Abnahme)', async () => {
    const hosts = { allowHosts: ['127.0.0.1'] };
    await expect(
      k.holeBeschreibung(`${basis}/haengt`, { ...hosts, zeitMs: 300 })
    ).rejects.toMatchObject({ details: { grund: 'fetch_timeout' } });
    const abbruch = new AbortController();
    const begonnen = Date.now();
    setTimeout(() => abbruch.abort(), 100);
    await expect(
      k.holeBeschreibung(`${basis}/haengt`, { ...hosts, abbruch: abbruch.signal })
    ).rejects.toMatchObject({ details: { grund: 'cancelled' } });
    expect(Date.now() - begonnen).toBeLessThan(5_000);
  });

  it('eine leere Datei wird mit Grund abgelehnt, nicht als nacktes BAD_REQUEST (Abnahme)', async () => {
    const leer = await request(app)
      .post('/api/admin/openapi-index/upload?filename=leer.json')
      .set('Authorization', `Bearer ${admin()}`)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(0));
    expect(leer.status).toBe(400);
    expect(leer.body).toMatchObject({
      code: 'API_DESCRIPTION_REJECTED',
      details: { grund: 'empty' },
    });
  });

  it('Hochladen → Suche → Vorschlag; ein fremder Benutzer sieht den Index nicht', async () => {
    const angelegt = await request(app)
      .post('/api/admin/openapi-index/upload?filename=graph.yaml')
      .set('Authorization', `Bearer ${admin()}`)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from(GRAPH_AUSSCHNITT_YAML));
    expect(angelegt.status).toBe(200);
    const id = angelegt.body.data.id as string;
    expect(angelegt.body.data.kopf.operationen).toBe(4);
    expect(angelegt.body.data.scaffold.config.auth.kind).toBe('none');
    // The description itself never goes back.
    expect(JSON.stringify(angelegt.body)).not.toContain('microsoft.graph.ODataErrors');

    const suche = await request(app)
      .post(`/api/admin/openapi-index/${id}/search`)
      .set('Authorization', `Bearer ${admin()}`)
      .send({ q: 'send mail', prefix: '/users/{user-id}/' });
    expect(suche.body.data.treffer.map((t: { operationId: string }) => t.operationId)).toEqual([
      'users.user.sendMail',
    ]);

    const vorschlag = await request(app)
      .post(`/api/admin/openapi-index/${id}/proposal`)
      .set('Authorization', `Bearer ${admin()}`)
      .send({ method: 'POST', path: '/users/{user-id}/sendMail' });
    expect(vorschlag.status).toBe(200);
    expect(vorschlag.body.data.valid).toBe(true);
    expect(vorschlag.body.data.operation.key).toBe('users_user_send_mail');

    const fremd = await request(app)
      .post(`/api/admin/openapi-index/${id}/search`)
      .set('Authorization', `Bearer ${admin('anderer')}`)
      .send({ q: 'mail' });
    expect(fremd.status).toBe(404);
    expect(fremd.body.details.grund).toBe('expired');
  });

  it('über die Adresse: Index aus YAML; ein Nicht-Admin kommt nicht an die Route', async () => {
    const nicht = await request(app)
      .post('/api/admin/openapi-index')
      .set(
        'Authorization',
        `Bearer ${signToken({ userId: 2, username: 'u', displayName: 'u', domain: 'morfira', roles: ['user'], isAdmin: false, isSuperAdmin: false } as never)}`
      )
      .send({ url: `${basis}/graph.yaml` });
    expect(nicht.status).toBe(403);
    // Without a grant the internal network is closed — the message names the reason.
    const ohne = await request(app)
      .post('/api/admin/openapi-index')
      .set('Authorization', `Bearer ${admin()}`)
      .send({ url: `${basis}/graph.yaml` });
    expect(ohne.status).toBe(400);
    expect(ohne.body.code).toBe('API_DESCRIPTION_REJECTED');
  });
});

describe('Abnahme A-M3: Grenze des Hochladens = Grenze des Proxys', () => {
  it('nginx lässt an der Upload-Route mindestens die zugesagten 16 MiB durch', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const conf = readFileSync(
      fileURLToPath(new URL('../../../frontend/nginx.conf', import.meta.url)),
      'utf8'
    );
    const block = /location = \/api\/admin\/openapi-index\/upload \{([\s\S]*?)\}/.exec(conf)?.[1];
    expect(block, 'eigener location-Block für die Upload-Route').toBeDefined();
    const mb = Number(/client_max_body_size (\d+)m;/.exec(block ?? '')?.[1] ?? 0);
    expect(mb * 1024 * 1024).toBeGreaterThanOrEqual(k.MAX_BESCHREIBUNG_BYTES);
  });
});

describe('Abnahme A-M7: Felder als Punkt-Pfade bis zu einer Tiefe', () => {
  it('Blätter verschachtelter Objekte als `a.b`, Objekte ohne Eigenschaften als Ganzes', () => {
    const doc = {
      openapi: '3.0.0',
      paths: {
        '/termine': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        value: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              subject: { type: 'string' },
                              start: {
                                type: 'object',
                                properties: {
                                  dateTime: { type: 'string' },
                                  timeZone: { type: 'string' },
                                },
                              },
                              organizer: {
                                type: 'object',
                                properties: {
                                  emailAddress: {
                                    type: 'object',
                                    properties: { address: { type: 'string' } },
                                  },
                                },
                              },
                              extras: { type: 'object' },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
    const v = w.baueVorschlag(doc, 'GET', '/termine');
    expect(v?.operation['fields']).toEqual([
      'subject',
      'start.dateTime',
      'start.timeZone',
      'organizer.emailAddress.address',
      'extras',
    ]);
  });
});

describe('Abnahme A-M5: der Vorschlag liegt an der Basis-Adresse des Connectors', () => {
  const op = (path: string, params: unknown[] = []) => ({ key: 'x', path, params });
  it('Keycloak: Basis trägt den Realm — gemeinsamer Anfang weg, der Pfad-Parameter fällt weg', () => {
    const r = k.anBasisAnlegen(
      op('/admin/realms/{realm}/users', [
        { key: 'realm', in: 'path' },
        { key: 'max', in: 'query' },
      ]),
      'https://kc.example',
      'https://kc.example/admin/realms/abn'
    );
    expect(r.operation).toMatchObject({ path: '/users', params: [{ key: 'max', in: 'query' }] });
    expect(r.luecke).toBeUndefined();
  });
  it('Graph: Server-Pfad /v1.0 und Basis /v1.0 heben sich auf; Basis an der Wurzel nimmt ihn mit', () => {
    expect(
      k.anBasisAnlegen(
        op('/users/{u}/messages'),
        'https://graph.microsoft.com/v1.0',
        'https://graph.microsoft.com/v1.0'
      ).operation['path']
    ).toBe('/users/{u}/messages');
    expect(
      k.anBasisAnlegen(
        op('/users'),
        'https://graph.microsoft.com/v1.0',
        'https://graph.microsoft.com'
      ).operation['path']
    ).toBe('/v1.0/users');
  });
  it('kein gemeinsamer Anfang: unverändert; nur teilweise: Lücke', () => {
    expect(
      k.anBasisAnlegen(op('/items'), undefined, 'https://x.example/api').operation['path']
    ).toBe('/items');
    const teil = k.anBasisAnlegen(op('/api/v1/items'), undefined, 'https://x.example/api/v2');
    expect(teil.operation['path']).toBe('/api/v1/items');
    expect(teil.luecke?.code).toBe('basePathMismatch');
  });
  it('zweite Runde N5: Basis mit Präfix davor — das Stück, mit dem die Basis endet, fällt weg', () => {
    // Jira behind a front server: base …/jira/rest/api/3, path /rest/api/3/project/search.
    expect(
      k.anBasisAnlegen(
        op('/rest/api/3/project/search'),
        'https://your-domain.atlassian.net',
        'https://proxy.example/jira/rest/api/3'
      ).operation['path']
    ).toBe('/project/search');
    // Keycloak under /auth: base …/auth/admin/realms/abn, path /admin/realms/{realm}/users.
    const kc = k.anBasisAnlegen(
      op('/admin/realms/{realm}/users', [{ key: 'realm', in: 'path' }]),
      'https://kc.example',
      'https://kc.example/auth/admin/realms/abn'
    );
    expect(kc.operation).toMatchObject({ path: '/users', params: [] });
    expect(kc.luecke).toBeUndefined();
  });
  it('zweite Runde N5: mehrdeutig (zwei mögliche Stücke) — Pfad bleibt, Lücke', () => {
    const r = k.anBasisAnlegen(op('/a/a/x'), undefined, 'https://x.example/a/a');
    expect(r.operation['path']).toBe('/a/a/x');
    expect(r.luecke?.code).toBe('basePathMismatch');
  });
});

describe('Quelle und Dateiname nennen nichts Verfängliches (Abnahme K5)', () => {
  it('eine Adresse erscheint nur mit ihrem Ursprung — kein Pfad, keine Query, kein Konto', async () => {
    const k = await import('../services/http-connectors/openapi-katalog.js');
    expect(k.quellAnzeige('https://nutzer:geheim@api.example/v1/tok-123/openapi.json?key=x')).toBe(
      'https://api.example'
    );
    expect(k.quellAnzeige('kein url')).toBe('(invalid address)');
  });

  it('ein Dateiname verliert Verzeichnis, Steuer- und Sonderzeichen und ist kurz', async () => {
    const k = await import('../services/http-connectors/openapi-katalog.js');
    expect(k.dateiAnzeige('C:\\Users\\anna\\jira (1).json')).toBe('jira (1).json');
    expect(k.dateiAnzeige('../../etc/passwd')).toBe('passwd');
    expect(k.dateiAnzeige('a\nb\u001b[31m<script>.yaml')).toBe('a_b__31m_script_.yaml');
    expect(k.dateiAnzeige('x'.repeat(500))).toHaveLength(80);
    expect(k.dateiAnzeige(undefined)).toBe('upload');
    expect(k.dateiAnzeige(['a', 'b'])).toBe('upload');
  });
});

describe('Swagger 2.0 im Scaffolder (Abnahme): host, basePath, securityDefinitions', () => {
  const SWAGGER2 = {
    swagger: '2.0',
    info: { title: 'Petstore', version: '1' },
    host: 'petstore.example.org',
    basePath: '/v2',
    schemes: ['http', 'https'],
    securityDefinitions: {
      petstore_auth: {
        type: 'oauth2',
        flow: 'accessCode',
        authorizationUrl: 'https://petstore.example.org/oauth/authorize',
        tokenUrl: 'https://petstore.example.org/oauth/token',
        scopes: { 'read:pets': 'read' },
      },
      basicAuth: { type: 'basic' },
    },
    paths: {
      '/pet/{petId}': { get: { operationId: 'getPet', parameters: [] } },
      '/store/inventory': { get: { operationId: 'getInventory', parameters: [] } },
    },
  };

  it('direkt (kleiner JSON-Weg): Basis aus Schema/Host/Basis-Pfad, Basic aus securityDefinitions', () => {
    const r = descriptorFromOpenApi(SWAGGER2);
    expect(r.config.baseUrl).toBe('https://petstore.example.org/v2');
    expect(r.config.auth.kind).toBe('basic');
    // The alternative by name — recognized as OAuth2 (authorization code), not “unsupported”.
    expect(r.warnings.join(' ')).toMatch(/"petstore_auth" \(oauth2_user\)/);
    expect(r.warnings.join(' ')).not.toMatch(/Security type "basic"/);
  });

  it('über den Index (Auszug aus dem Thread): dasselbe Ergebnis', async () => {
    const i = await k.indexAnlegen(new TextEncoder().encode(JSON.stringify(SWAGGER2)), {
      username: 'anna',
      quelle: 'petstore',
    });
    expect(i.kopf.format).toBe('2.0');
    expect(i.scaffold?.config.baseUrl).toBe('https://petstore.example.org/v2');
    expect(i.scaffold?.config.auth.kind).toBe('basic');
  });

  it('Test-Pfad ohne Pflicht-Parameter — auch wenn der am Pfad oder über `$ref` deklariert ist (Abnahme)', async () => {
    const spec = {
      ...SWAGGER2,
      parameters: { status: { name: 'status', in: 'query', required: true, type: 'string' } },
      paths: {
        '/a': { get: { parameters: [{ $ref: '#/parameters/status' }] } },
        '/bb': { parameters: [{ name: 'x', in: 'query', required: true }], get: {} },
        '/store/inventory': { get: { parameters: [] } },
      },
    };
    expect(descriptorFromOpenApi(spec).config.test?.path).toBe('/store/inventory');
    const i = await k.indexAnlegen(new TextEncoder().encode(JSON.stringify(spec)), {
      username: 'anna',
      quelle: 'petstore',
    });
    expect(i.scaffold?.config.test?.path).toBe('/store/inventory');
  });

  it('nur http in schemes: http bleibt; ohne Host keine erfundene Adresse', () => {
    expect(
      descriptorFromOpenApi({ ...SWAGGER2, schemes: ['http'], securityDefinitions: {} }).config
        .baseUrl
    ).toBe('http://petstore.example.org/v2');
    const ohneHost = { ...SWAGGER2 } as Record<string, unknown>;
    delete ohneHost['host'];
    expect(descriptorFromOpenApi(ohneHost).config.baseUrl).toBe('');
  });
});
