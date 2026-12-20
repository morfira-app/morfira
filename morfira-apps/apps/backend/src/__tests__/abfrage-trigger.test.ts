import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connectorOperationSchema, type HttpConnectorConfig } from '@morfira/zod-schemas';

import { SpeicherImSpeicher } from './helpers/abfrage-speicher.js';

/**
 * The polling trigger (ADR 0445) against a **real** in-process HTTP server that imitates the three
 * shapes: Jira-like (timestamp filter `since`, ascending, paging via `startAt`), Graph-like
 * (`@odata.nextLink`/`@odata.deltaLink`, credentials as a query parameter that the remote system echoes
 * into its addresses) and a plain list with identifiers. The test controls the clock; the state
 * lives in the in-memory double (`SpeicherImSpeicher`), which promises lock, fencing and “all or nothing” like the
 * database does — the SQL version is checked by `abfrage-trigger-pg.test.ts`.
 *
 * Not against Jira or Microsoft Graph: the server side follows their public description.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { abfrageAusfuehren, abfrageTakt, laufendeAbrufe, SPERRE_MS } =
  await import('../services/workflows/abfrage/poller.js');
const { istStoerung } = await import('../services/workflows/abfrage/kern.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');

// ── The remote system ─────────────────────────────────────────────────────────────────────────

interface Eingang {
  url: string;
}
const eingang: Eingang[] = [];
let server: Server;
let basis = '';
let stoerung: null | '429' | '500' | '401' | 'haengt' | 'fremd' | 'anderer_pfad' = null;
let retryAfter = '3600';
let jira: Array<{ key: string; fields: { updated: string } }> = [];
let graph: Array<{ id: string; v: number }> = [];
let graphVersion = 0;
let liste: Array<{ id: string }> = [];
/** A delta marker that looks like a template — it must go back to the remote system as text. */
let markeVonDerGegenstelle: string | null = null;
const SCHLUESSEL = 'geheimerSchluessel42';

function antwort(res: import('node:http').ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

beforeAll(async () => {
  server = createServer((req, res) => {
    eingang.push({ url: req.url ?? '' });
    const u = new URL(req.url ?? '/', basis);
    if (stoerung === 'haengt') return;
    if (stoerung === '500') return antwort(res, 500, { message: 'KANARIE-500 interner Fehler' });
    if (stoerung === '401') return antwort(res, 401, { message: 'KANARIE-401 nicht angemeldet' });
    if (stoerung === '429') {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': retryAfter });
      return res.end('{"message":"slow down"}');
    }
    if (u.pathname === '/jira/search') {
      const since = u.searchParams.get('since');
      const ab = since ? Date.parse(since) : -Infinity;
      const desc = u.searchParams.get('sort') === 'desc';
      const treffer = jira
        .filter((i) => Date.parse(i.fields.updated) >= ab)
        .sort(
          (a, b) => (Date.parse(a.fields.updated) - Date.parse(b.fields.updated)) * (desc ? -1 : 1)
        );
      const start = Number(u.searchParams.get('startAt') ?? '0');
      const max = Number(u.searchParams.get('maxResults') ?? '50');
      return antwort(res, 200, {
        issues: treffer.slice(start, start + max),
        total: treffer.length,
      });
    }
    if (u.pathname === '/graph/delta') {
      const token = u.searchParams.get('$deltatoken');
      const ab = token === null ? -1 : Number(token);
      const off = Number(u.searchParams.get('$skiptoken') ?? '0');
      const alle = graph.filter((g) => g.v > ab);
      const key = u.searchParams.get('api_key') ?? '';
      const ursprung = stoerung === 'fremd' ? basis.replace('127.0.0.1', 'localhost') : basis;
      // A remote system that wants to redirect the trigger to a different endpoint (M6).
      const pfad = stoerung === 'anderer_pfad' ? '/graph/danger/delete-all' : '/graph/delta';
      const seite = alle.slice(off, off + 2);
      if (off + 2 < alle.length) {
        return antwort(res, 200, {
          value: seite,
          '@odata.nextLink': `${ursprung}/graph/delta?$skiptoken=${off + 2}${token !== null ? `&$deltatoken=${token}` : ''}&api_key=${key}`,
        });
      }
      return antwort(res, 200, {
        value: seite,
        '@odata.deltaLink': `${ursprung}${pfad}?$deltatoken=${graphVersion}&api_key=${key}`,
        deltaToken: markeVonDerGegenstelle ?? String(graphVersion),
      });
    }
    if (u.pathname === '/liste/items') return antwort(res, 200, { items: liste });
    return antwort(res, 404, { message: 'no route' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

// ── Connectoren (App 7) ───────────────────────────────────────────────────────────────────────

const op = (o: Record<string, unknown>) => connectorOperationSchema.parse(o);
let connectorAktiv = true;
let connectorGeloescht = false;
let suchEffekt: 'read' | 'write' = 'read';
/** Second round (ADR 0443 § 3): a “reading” POST only with a human's confirmation. */
let suchPost: false | 'unbestaetigt' | 'bestaetigt' = false;

function connectoren(): Record<number, { name: string; config: HttpConnectorConfig }> {
  return {
    1: {
      name: 'jira',
      config: {
        baseUrl: `${basis}/jira`,
        allowPrivateHosts: ['127.0.0.1'],
        auth: { kind: 'none' },
        operations: [
          op({
            key: 'suche',
            label: 'Suche',
            effect: suchEffekt,
            method: suchPost ? 'POST' : 'GET',
            ...(suchPost === 'bestaetigt' ? { readConfirmed: true } : {}),
            path: '/search',
            params: [{ key: 'since', in: 'query', type: 'datetime', format: 'utc' }],
            resultPath: 'issues',
            paginate: {
              mode: 'offset',
              offsetParam: 'startAt',
              limitParam: 'maxResults',
              limit: 2,
              maxPages: 50,
            },
          }),
          op({
            key: 'suche_absteigend',
            label: 'Suche absteigend',
            effect: 'read',
            method: 'GET',
            path: '/search',
            params: [
              { key: 'since', in: 'query', type: 'datetime', format: 'utc' },
              { key: 'sort', in: 'query', type: 'text', fixed: true, default: 'desc' },
            ],
            resultPath: 'issues',
            paginate: {
              mode: 'offset',
              offsetParam: 'startAt',
              limitParam: 'maxResults',
              limit: 2,
              maxPages: 50,
            },
          }),
        ],
      } as HttpConnectorConfig,
    },
    2: {
      name: 'graph',
      config: {
        baseUrl: `${basis}/graph`,
        allowPrivateHosts: ['127.0.0.1'],
        auth: { kind: 'query', name: 'api_key', valueRef: SCHLUESSEL },
        operations: [
          op({
            key: 'delta',
            label: 'Delta',
            effect: 'read',
            method: 'GET',
            path: '/delta',
            resultPath: 'value',
            paginate: { mode: 'nextUrl', nextPath: '@odata.nextLink', maxPages: 50 },
          }),
          op({
            key: 'delta_marke',
            label: 'Delta mit Marke',
            effect: 'read',
            method: 'GET',
            path: '/delta',
            params: [{ key: 'token', in: 'query', name: '$deltatoken', type: 'text' }],
            resultPath: 'value',
            paginate: { mode: 'nextUrl', nextPath: '@odata.nextLink', maxPages: 50 },
          }),
        ],
      } as HttpConnectorConfig,
    },
    4: {
      name: 'konto',
      config: {
        baseUrl: `${basis}/liste`,
        allowPrivateHosts: ['127.0.0.1'],
        auth: {
          kind: 'oauth2_user',
          authorizeUrl: 'https://login.example/authorize',
          tokenUrl: 'https://login.example/token',
          clientIdRef: 'morfira-client',
        },
        operations: [
          op({
            key: 'alle',
            label: 'Alle',
            effect: 'read',
            method: 'GET',
            path: '/items',
            resultPath: 'items',
          }),
        ],
      } as HttpConnectorConfig,
    },
    3: {
      name: 'liste',
      config: {
        baseUrl: `${basis}/liste`,
        allowPrivateHosts: ['127.0.0.1'],
        auth: { kind: 'none' },
        operations: [
          op({
            key: 'alle',
            label: 'Alle',
            effect: 'read',
            method: 'GET',
            path: '/items',
            resultPath: 'items',
          }),
        ],
      } as HttpConnectorConfig,
    },
  };
}

// ── Clock, storage, dependencies ──────────────────────────────────────────────────────────────

const BASIS = Date.parse('2026-11-12T10:00:00Z');
let uhr = BASIS;
let speicher: SpeicherImSpeicher;
let gestartet: number[];
let haken: ((p: string) => void) | undefined;

const iso = (ms: number) => new Date(ms).toISOString();
const deps = () => ({
  speicher,
  jetzt: () => uhr,
  // “Started” here means: no longer created — otherwise the backlog would slow down the next poll.
  laeufeStarten: (id: number) => {
    gestartet.push(id);
    for (const l of speicher.laeufe) if (l.workflowId === id) l.status = 'running';
  },
  verantwortlich: () => Promise.resolve('chefin'),
  abrufZeitMs: 500,
  ...(haken ? { haken } : {}),
});

const zeit: Record<string, unknown> = {
  appId: 7,
  httpConnectorId: 1,
  operation: 'suche',
  intervalSeconds: 300,
  state: {
    kind: 'timestamp',
    field: 'fields.updated',
    param: 'since',
    idField: 'key',
    overlapSeconds: 120,
  },
};
const delta: Record<string, unknown> = {
  appId: 7,
  httpConnectorId: 2,
  operation: 'delta',
  intervalSeconds: 60,
  state: { kind: 'delta', deltaPath: '@odata.deltaLink' },
};
const ids: Record<string, unknown> = {
  appId: 7,
  httpConnectorId: 3,
  operation: 'alle',
  intervalSeconds: 60,
  state: { kind: 'seen_ids', idField: 'id' },
};

function takt(wf: number, config: Record<string, unknown>) {
  speicher.workflows.set(wf, { config, active: true });
  return abfrageAusfuehren(wf, config, 'takt', deps());
}

beforeEach(() => {
  eingang.length = 0;
  stoerung = null;
  retryAfter = '3600';
  jira = [];
  graph = [];
  graphVersion = 0;
  liste = [];
  markeVonDerGegenstelle = null;
  connectorAktiv = true;
  connectorGeloescht = false;
  suchEffekt = 'read';
  suchPost = false;
  uhr = BASIS;
  speicher = new SpeicherImSpeicher();
  gestartet = [];
  haken = undefined;
  resetOAuth2TokenCache();
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_http_connector/.test(sql)) {
      const id = Number(params[0]);
      const c = connectorGeloescht ? undefined : connectoren()[id];
      const nurAktive = /is_active = true/.test(sql);
      if (!c || params[1] !== 7 || (nurAktive && !connectorAktiv))
        return Promise.resolve({ rows: [] });
      return Promise.resolve({
        rows: [{ id, app_id: 7, name: c.name, config: c.config, is_active: connectorAktiv }],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const issue = (key: string, ms: number) => ({ key, fields: { updated: iso(ms) } });

// ── Stand-Art 1: Zeitstempel-Marke ────────────────────────────────────────────────────────────

describe('Zeitstempel-Marke (Jira-artig)', () => {
  it('„ab jetzt“: setzt die Marke auf die eigene Uhr, holt nichts, stellt nichts zu', async () => {
    jira = [issue('ALT-1', BASIS - 3_600_000)];
    const r = await takt(1, zeit);
    expect(r.ergebnis).toBe('eingerichtet');
    expect(eingang).toHaveLength(0);
    expect(speicher.laeufe).toHaveLength(0);
    expect(speicher.stand.get(1)?.marke).toBe(iso(BASIS));
    expect(speicher.stand.get(1)?.naechsterAbruf?.getTime()).toBe(BASIS + 300_000);
  });

  it('neue Elemente, dann keine — die Marke geht um die Überlappung früher zurück', async () => {
    jira = [issue('ALT-1', BASIS - 3_600_000)];
    await takt(1, zeit);
    jira.push(issue('NEU-1', BASIS + 60_000));
    uhr += 300_000;
    const r = await takt(1, zeit);
    expect(r).toMatchObject({ ergebnis: 'ok', neu: 1 });
    expect(speicher.zugestellt(1)).toEqual(['NEU-1']);
    expect(Date.parse(new URL(eingang[0]!.url, basis).searchParams.get('since')!)).toBe(
      BASIS - 120_000
    );
    expect(gestartet).toEqual([1]);
    // Start variables: the item and details about the poll, no other payload.
    expect(speicher.laeufe[0]?.startVars).toMatchObject({
      item: { key: 'NEU-1' },
      poll: { workflowId: 1, connector: 'jira', operation: 'suche', count: 1 },
    });
    expect(speicher.laeufe[0]?.verantwortlich).toBe('chefin');

    uhr += 300_000;
    eingang.length = 0;
    const leer = await takt(1, zeit);
    // NEU-1 comes back in the overlap — the seen list catches it.
    expect(leer.ergebnis).toBe('leer');
    expect(speicher.zugestellt(1)).toEqual(['NEU-1']);
    expect(Date.parse(new URL(eingang[0]!.url, basis).searchParams.get('since')!)).toBe(
      BASIS + 60_000 - 120_000
    );
  });

  it('Überlappung: ein spät geschriebenes Element vor der Marke kommt an; ein geändertes kommt doppelt', async () => {
    await takt(1, zeit);
    jira = [issue('A', BASIS + 60_000)];
    uhr += 300_000;
    await takt(1, zeit);
    // B carries a timestamp before A (remote system's clock behind, written later) — in the overlap.
    jira.push(issue('B', BASIS + 10_000));
    uhr += 300_000;
    await takt(1, zeit);
    expect(speicher.zugestellt(1)).toEqual(['A', 'B']);
    // A changes: new timestamp ⇒ new item. At least once — the flow sees A twice.
    jira[0] = issue('A', BASIS + 500_000);
    uhr += 300_000;
    await takt(1, zeit);
    expect(speicher.zugestellt(1)).toEqual(['A', 'B', 'A']);
  });

  it('ein Element vor der Überlappung wird nie zugestellt — auch wenn die Gegenstelle den Filter überhört', async () => {
    await takt(1, zeit);
    uhr += 300_000;
    // The operation sorted descending, the server filters, but here we check our own lower bound:
    jira = [issue('ZU-ALT', BASIS - 10 * 60_000), issue('NEU', BASIS + 1_000)];
    const { zeitstempelAuswerten } = await import('../services/workflows/abfrage/kern.js');
    const e = zeitstempelAuswerten(
      { field: 'fields.updated', idField: 'key', overlapSeconds: 120 },
      { marke: BASIS, gesehen: [] },
      jira,
      { abgeschnitten: false, maxItems: 10 }
    );
    expect(e.neu.map((i) => (i as { key: string }).key)).toEqual(['NEU']);
  });

  it('„alles Vorhandene“ mit Grenze: 7 Elemente in drei Takten — keins verloren, keins doppelt', async () => {
    jira = Array.from({ length: 7 }, (_, i) => issue(`I-${i + 1}`, BASIS - 7_000_000 + i * 1000));
    const cfg = { ...zeit, firstRun: 'all', maxItems: 3 };
    const r1 = await takt(1, cfg);
    expect(r1).toMatchObject({ ergebnis: 'begrenzt', neu: 3 });
    // Without a watermark: the parameter is missing from the first request.
    expect(new URL(eingang[0]!.url, basis).searchParams.has('since')).toBe(false);
    uhr += 300_000;
    await takt(1, cfg);
    uhr += 300_000;
    const r3 = await takt(1, cfg);
    expect(r3.neu).toBe(1);
    uhr += 300_000;
    expect((await takt(1, cfg)).ergebnis).toBe('leer');
    expect(speicher.zugestellt(1)).toEqual(['I-1', 'I-2', 'I-3', 'I-4', 'I-5', 'I-6', 'I-7']);
  });

  it('Seitengrenze erreicht: der Rest kommt beim nächsten Takt, ohne Verlust', async () => {
    jira = Array.from({ length: 5 }, (_, i) => issue(`P-${i + 1}`, BASIS + (i + 1) * 1000));
    const cfg = { ...zeit, firstRun: 'all', maxPages: 1 };
    const r1 = await takt(1, cfg);
    expect(r1).toMatchObject({ ergebnis: 'begrenzt', neu: 2 });
    for (let i = 0; i < 4; i++) {
      uhr += 300_000;
      await takt(1, cfg);
    }
    expect(speicher.zugestellt(1)).toEqual(['P-1', 'P-2', 'P-3', 'P-4', 'P-5']);
  });

  it('Blättern (offset) mit KURZER letzter Seite an maxPages: weder „begrenzt“ noch „reihenfolge“ (Phase 3, zweite Runde)', async () => {
    // 3 items, page size 2, maxPages 2: pages 2, 1 — the check poll (startAt=3) is empty.
    jira = Array.from({ length: 3 }, (_, i) => issue(`K-${i + 1}`, BASIS + (i + 1) * 1000));
    for (const operation of ['suche', 'suche_absteigend']) {
      eingang.length = 0;
      const r = await takt(1, { ...zeit, operation, firstRun: 'all', maxPages: 2 });
      expect(r.ergebnis, operation).not.toBe('begrenzt');
      expect(r.fehlerArt, operation).not.toBe('reihenfolge');
      expect(r.neu, operation).toBe(3);
      // Two pages and exactly one check poll.
      expect(
        eingang.filter((e) => e.url.startsWith('/jira/search')),
        operation
      ).toHaveLength(3);
      speicher = new SpeicherImSpeicher();
    }
  });

  it('Blättern (offset) mit VOLLER letzter Seite an maxPages: weiter „begrenzt“ (absteigend: „reihenfolge“)', async () => {
    jira = Array.from({ length: 5 }, (_, i) => issue(`V-${i + 1}`, BASIS + (i + 1) * 1000));
    const auf = await takt(1, { ...zeit, firstRun: 'all', maxPages: 2 });
    expect(auf).toMatchObject({ ergebnis: 'begrenzt', neu: 4 });
    speicher = new SpeicherImSpeicher();
    const ab = await takt(1, {
      ...zeit,
      operation: 'suche_absteigend',
      firstRun: 'all',
      maxPages: 2,
    });
    expect(ab).toMatchObject({ ergebnis: 'fehler', fehlerArt: 'reihenfolge' });
  });

  it('abgeschnitten und nicht aufsteigend sortiert: hält an, statt Elemente zu verlieren', async () => {
    jira = Array.from({ length: 5 }, (_, i) => issue(`D-${i + 1}`, BASIS + (i + 1) * 1000));
    const cfg = { ...zeit, operation: 'suche_absteigend', firstRun: 'all', maxPages: 1 };
    const r = await takt(1, cfg);
    expect(r).toMatchObject({ ergebnis: 'fehler', fehlerArt: 'reihenfolge' });
    expect(speicher.laeufe).toHaveLength(0);
    expect(speicher.stand.get(1)?.marke).toBeNull();
  });

  it('je Stapel: ein Lauf mit allen neuen Elementen', async () => {
    jira = [issue('S-1', BASIS + 1000), issue('S-2', BASIS + 2000)];
    const r = await takt(1, { ...zeit, firstRun: 'all', delivery: 'batch' });
    expect(r.laeufe).toHaveLength(1);
    expect(speicher.laeufe[0]?.startVars).toMatchObject({
      items: [{ key: 'S-1' }, { key: 'S-2' }],
      poll: { count: 2 },
    });
  });

  it('lange Pause (Instanz aus): ein Abruf, begrenzt — kein Nachhol-Sturm', async () => {
    await takt(1, { ...zeit, maxItems: 10 });
    jira = Array.from({ length: 50 }, (_, i) => issue(`L-${i}`, BASIS + (i + 1) * 60_000));
    uhr += 30 * 86_400_000;
    const r = await takt(1, { ...zeit, maxItems: 10 });
    expect(r.neu).toBe(10);
    expect(speicher.laeufe).toHaveLength(10);
    expect(speicher.stand.get(1)?.naechsterAbruf?.getTime()).toBe(uhr + 300_000);
  });
});

// ── Crash, concurrency, backlog ───────────────────────────────────────────────────────────────

describe('Absturz und Gleichzeitigkeit', () => {
  it('Absturz zwischen Lauf-Anlage und Stand-Vorrücken: nichts geschrieben, nach Ablauf der Sperre genau einmal', async () => {
    await takt(1, zeit);
    jira = [issue('X', BASIS + 1000)];
    uhr += 300_000;
    haken = (p) => {
      if (p === 'nach_laeufen') throw new Error('Absturz');
    };
    await expect(takt(1, zeit)).rejects.toThrow('Absturz');
    haken = undefined;
    expect(speicher.laeufe).toHaveLength(0);
    expect(speicher.stand.get(1)?.marke).toBe(iso(BASIS));
    // The lock of the “died” poll still holds — no second poll overlaps.
    expect((await takt(1, zeit)).ergebnis).toBe('gesperrt');
    uhr += SPERRE_MS + 1;
    expect((await takt(1, zeit)).neu).toBe(1);
    expect(speicher.zugestellt(1)).toEqual(['X']);
  });

  it('Absturz nach dem Abruf, vor dem Schreiben: dasselbe — nichts verloren, nichts doppelt', async () => {
    await takt(1, zeit);
    jira = [issue('Y', BASIS + 1000)];
    uhr += 300_000;
    haken = (p) => {
      if (p === 'nach_abruf') throw new Error('Absturz');
    };
    await expect(takt(1, zeit)).rejects.toThrow('Absturz');
    haken = undefined;
    uhr += SPERRE_MS + 1;
    await takt(1, zeit);
    expect(speicher.zugestellt(1)).toEqual(['Y']);
  });

  it('Absturz nach dem Schreiben, vor dem Start: der nächste Takt startet die angelegten Läufe', async () => {
    jira = [issue('Z', BASIS + 1000)];
    speicher.workflows.set(1, { config: { ...zeit, firstRun: 'all' }, active: true });
    await abfrageAusfuehren(1, { ...zeit, firstRun: 'all' }, 'takt', {
      ...deps(),
      laeufeStarten: () => undefined, // “died” before it was started
    });
    expect(speicher.laeufe.map((l) => l.status)).toEqual(['pending']);
    gestartet = [];
    await abfrageTakt(deps());
    expect(gestartet).toContain(1);
  });

  it('zwei Takte zugleich: genau einer ruft ab', async () => {
    await takt(1, zeit);
    jira = [issue('G', BASIS + 1000)];
    uhr += 300_000;
    const [a, b] = await Promise.all([takt(1, zeit), takt(1, zeit)]);
    expect([a.ergebnis, b.ergebnis].sort()).toEqual(['gesperrt', 'ok']);
    expect(speicher.zugestellt(1)).toEqual(['G']);
  });

  it('Rückstau: liegen noch so viele Läufe an, wie ein Abruf zustellt, wird nicht abgerufen', async () => {
    jira = [issue('R-1', BASIS + 1000), issue('R-2', BASIS + 2000)];
    const cfg = { ...zeit, firstRun: 'all', maxItems: 2 };
    await abfrageAusfuehren(1, cfg, 'takt', { ...deps(), laeufeStarten: () => undefined });
    speicher.workflows.set(1, { config: cfg, active: true });
    uhr += 300_000;
    eingang.length = 0;
    const r = await takt(1, cfg);
    expect(r.ergebnis).toBe('uebersprungen');
    expect(eingang).toHaveLength(0);
    expect(gestartet).toEqual([1]);
  });

  it('Überlappung geändert: der Stand bleibt (M2) — eine andere Kennung entwertet ihn, neu „ab jetzt“', async () => {
    jira = [issue('Ü-1', BASIS - 1000)];
    await takt(1, { ...zeit, firstRun: 'all' });
    uhr += 300_000;
    const gleich = await takt(1, {
      ...zeit,
      firstRun: 'all',
      state: { ...(zeit['state'] as object), overlapSeconds: 60 },
    });
    expect(gleich.ergebnis).toBe('leer');
    expect(speicher.zugestellt(1)).toEqual(['Ü-1']);
    uhr += 300_000;
    const r = await takt(1, {
      ...zeit,
      firstRun: 'all',
      state: { ...(zeit['state'] as object), idField: 'fields.updated' },
    });
    expect(r.ergebnis).toBe('eingerichtet');
    expect(speicher.stand.get(1)?.marke).toBe(iso(uhr));
  });
});

// ── Remote system declines, hangs, disappears ─────────────────────────────────────────────────

describe('Fehler und Zurückweichen', () => {
  it('5xx: Stand bleibt, Abstand wächst, nach fünf Fehlschlägen eine Störung; Text der Gegenstelle getrennt', async () => {
    await takt(1, zeit);
    stoerung = '500';
    const abstaende: number[] = [];
    for (let i = 0; i < 5; i++) {
      uhr += 3_600_000;
      const r = await takt(1, zeit);
      expect(r).toMatchObject({ ergebnis: 'fehler', fehlerArt: 'gegenstelle' });
      const s = speicher.stand.get(1)!;
      abstaende.push(s.naechsterAbruf!.getTime() - uhr);
      expect(s.marke).toBe(iso(BASIS));
    }
    expect(abstaende).toEqual([600_000, 1_200_000, 2_400_000, 4_800_000, 9_600_000]);
    const s = speicher.stand.get(1)!;
    expect(s.fehlerInFolge).toBe(5);
    expect(istStoerung(s.fehlerArt, s.fehlerInFolge)).toBe(true);
    // The message is neutral, the remote system's text is stored separately (admins only).
    expect(s.fehler).not.toContain('KANARIE');
    expect(s.fehlerGegenstelle).toContain('KANARIE-500');
    expect(speicher.protokoll.at(-1)).toMatchObject({
      ergebnis: 'fehler',
      fehlerArt: 'gegenstelle',
    });

    stoerung = null;
    uhr += 86_400_000;
    await takt(1, zeit);
    expect(speicher.stand.get(1)).toMatchObject({ fehlerInFolge: 0, fehlerArt: null });
  });

  it('401: eigener Grund „anmeldung“ — sofort eine Störung', async () => {
    await takt(1, zeit);
    stoerung = '401';
    uhr += 300_000;
    const r = await takt(1, zeit);
    expect(r.fehlerArt).toBe('anmeldung');
    const s = speicher.stand.get(1)!;
    expect(istStoerung(s.fehlerArt, s.fehlerInFolge)).toBe(true);
  });

  it('429 mit Retry-After über dem Warte-Budget: „drosselung“, kein Warten, kein Dauerfeuer', async () => {
    await takt(1, zeit);
    stoerung = '429';
    uhr += 300_000;
    const r = await takt(1, zeit);
    expect(r.fehlerArt).toBe('drosselung');
    expect(eingang).toHaveLength(1);
    // Retry-After 3600 s: the next poll is not before that (M7), visible as a pause.
    expect(speicher.stand.get(1)!.naechsterAbruf!.getTime()).toBe(uhr + 3_600_000);
    expect(speicher.stand.get(1)!.pauseBis!.getTime()).toBe(uhr + 3_600_000);
  });

  it('ein Abruf von Hand trotz Pause hebt die Pause nicht auf (K-a)', async () => {
    await takt(1, zeit);
    stoerung = '429';
    uhr += 300_000;
    await takt(1, zeit);
    const pause = speicher.stand.get(1)!.pauseBis!.getTime();
    // The remote system answers again; the admin polls by hand despite the pause — successfully.
    stoerung = null;
    uhr += 60_000;
    const r = await abfrageAusfuehren(1, zeit, 'hand', deps());
    expect(r.ergebnis).not.toBe('fehler');
    const s = speicher.stand.get(1)!;
    expect(s.pauseBis!.getTime()).toBe(pause);
    expect(s.naechsterAbruf!.getTime()).toBeGreaterThanOrEqual(pause);
    // The tick does not poll before the pause ends.
    expect(
      (await speicher.faellige(new Date(pause - 1000))).map((f) => f.workflowId)
    ).not.toContain(1);
    // Even a failed poll without Retry-After leaves it in place.
    stoerung = '500';
    uhr += 60_000;
    await abfrageAusfuehren(1, zeit, 'hand', deps());
    expect(speicher.stand.get(1)!.pauseBis!.getTime()).toBe(pause);
  });

  it('Retry-After über sechs Stunden wird gedeckelt wie das Zurückweichen', async () => {
    await takt(1, zeit);
    stoerung = '429';
    retryAfter = '86400';
    uhr += 300_000;
    await takt(1, zeit);
    expect(speicher.stand.get(1)!.naechsterAbruf!.getTime()).toBe(uhr + 6 * 3_600_000);
  });

  it('höchstens vier Abrufe zugleich — auch über zwei sich überlappende Ticks (M3)', async () => {
    for (let wf = 101; wf <= 112; wf++) {
      speicher.workflows.set(wf, { config: { ...zeit, firstRun: 'all' }, active: true });
    }
    stoerung = 'haengt';
    const d = { ...deps(), abrufZeitMs: 400 };
    const a = abfrageTakt(d);
    await new Promise((r) => setTimeout(r, 60));
    const b = abfrageTakt(d);
    await new Promise((r) => setTimeout(r, 120));
    expect(laufendeAbrufe()).toBe(4);
    expect(eingang).toHaveLength(4);
    await Promise.all([a, b]);
    expect(laufendeAbrufe()).toBe(0);
  });

  it('Gegenstelle hängt: Zeitgrenze, „zeit“', async () => {
    await takt(1, zeit);
    stoerung = 'haengt';
    uhr += 300_000;
    const r = await takt(1, zeit);
    expect(r.fehlerArt).toBe('zeit');
  });

  it('„lesendes“ POST ohne Bestätigung eines Menschen: angehalten, nichts gesendet (zweite Runde)', async () => {
    await takt(1, zeit);
    suchPost = 'unbestaetigt';
    uhr += 300_000;
    const r = await takt(1, zeit);
    expect(r).toMatchObject({ ergebnis: 'angehalten', fehlerArt: 'nicht_lesend' });
    expect(eingang).toHaveLength(0);
  });

  it('Operation nachträglich auf „write“: angehalten, nichts gesendet, kein wachsender Abstand', async () => {
    await takt(1, zeit);
    suchEffekt = 'write';
    uhr += 300_000;
    const r = await takt(1, zeit);
    expect(r).toMatchObject({ ergebnis: 'angehalten', fehlerArt: 'nicht_lesend' });
    expect(eingang).toHaveLength(0);
    const s = speicher.stand.get(1)!;
    expect(s.fehlerInFolge).toBe(0);
    expect(s.naechsterAbruf!.getTime()).toBe(uhr + 300_000);
    expect(istStoerung(s.fehlerArt, s.fehlerInFolge)).toBe(true);
  });

  it('Connector ausgeschaltet bzw. gelöscht: angehalten, nichts gesendet', async () => {
    await takt(1, zeit);
    connectorAktiv = false;
    uhr += 300_000;
    expect((await takt(1, zeit)).fehlerArt).toBe('connector_aus');
    connectorAktiv = true;
    connectorGeloescht = true;
    uhr += 300_000;
    expect((await takt(1, zeit)).fehlerArt).toBe('connector_fehlt');
    expect(eingang).toHaveLength(0);
  });

  it('verbundenes Konto (oauth2_user, ADR 0442) nicht verbunden: „anmeldung“, Störung, kein Abruf, Abstand wächst', async () => {
    const konto = { ...ids, httpConnectorId: 4, firstRun: 'all' };
    const r = await takt(4, konto);
    expect(r).toMatchObject({ ergebnis: 'fehler', fehlerArt: 'anmeldung' });
    expect(eingang).toHaveLength(0);
    const s = speicher.stand.get(4)!;
    expect(istStoerung(s.fehlerArt, s.fehlerInFolge)).toBe(true);
    expect(s.naechsterAbruf!.getTime()).toBe(uhr + 120_000);
    uhr += 120_000;
    await takt(4, konto);
    expect(speicher.stand.get(4)!.naechsterAbruf!.getTime()).toBe(uhr + 240_000);
  });

  it('eine ungültige gespeicherte Deklaration hält an, statt zu raten', async () => {
    const r = await takt(1, { httpConnectorId: 1 });
    expect(r).toMatchObject({ ergebnis: 'angehalten', fehlerArt: 'deklaration' });
  });
});

// ── Stand-Art 2: Folgeadresse/Delta-Marke ─────────────────────────────────────────────────────

describe('Delta-Marke (Graph-artig)', () => {
  it('„ab jetzt“ liest die Runde bis zur Delta-Adresse, stellt nichts zu — danach nur Neues', async () => {
    graph = [
      { id: 'm1', v: 1 },
      { id: 'm2', v: 1 },
      { id: 'm3', v: 1 },
    ];
    graphVersion = 1;
    const r1 = await takt(2, delta);
    expect(r1).toMatchObject({ ergebnis: 'eingerichtet', neu: 0 });
    expect(eingang).toHaveLength(2);
    const s1 = speicher.stand.get(2)!;
    expect(s1.folgeArt).toBe('delta');
    expect(s1.einrichtung).toBeNull();
    // ADR 0437: the credentials never travel in a stored address …
    expect(s1.folge).not.toContain(SCHLUESSEL);
    expect(s1.folge).not.toContain('api_key');
    // … and still go out with every request.
    expect(eingang.every((e) => e.url.includes(`api_key=${SCHLUESSEL}`))).toBe(true);

    graph.push({ id: 'm4', v: 2 });
    graphVersion = 2;
    uhr += 60_000;
    eingang.length = 0;
    const r2 = await takt(2, delta);
    expect(r2.neu).toBe(1);
    expect(speicher.zugestellt(2, 'id')).toEqual(['m4']);
    expect(new URL(eingang[0]!.url, basis).searchParams.get('$deltatoken')).toBe('1');
  });

  it('Grenze mitten in einer Runde: die nächste Seite wird gemerkt, der Rest kommt danach', async () => {
    graph = Array.from({ length: 5 }, (_, i) => ({ id: `n${i + 1}`, v: 1 }));
    graphVersion = 1;
    const cfg = { ...delta, firstRun: 'all', maxPages: 1 };
    const r1 = await takt(2, cfg);
    expect(r1).toMatchObject({ ergebnis: 'begrenzt', neu: 2 });
    expect(speicher.stand.get(2)?.folgeArt).toBe('seite');
    uhr += 60_000;
    await takt(2, cfg);
    uhr += 60_000;
    await takt(2, cfg);
    expect(speicher.stand.get(2)?.folgeArt).toBe('delta');
    expect(speicher.zugestellt(2, 'id')).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
  });

  it('Delta-Marke im Parameter: die Marke der Gegenstelle reist als Text zurück, nie als Vorlage', async () => {
    graph = [{ id: 'd1', v: 1 }];
    graphVersion = 1;
    markeVonDerGegenstelle = '${app.GEHEIM}';
    const cfg = {
      ...delta,
      operation: 'delta_marke',
      state: { kind: 'delta', deltaPath: 'deltaToken', deltaParam: 'token' },
    };
    await takt(2, cfg);
    expect(speicher.stand.get(2)).toMatchObject({ folge: '${app.GEHEIM}', folgeArt: 'delta' });
    uhr += 60_000;
    eingang.length = 0;
    await takt(2, cfg);
    expect(new URL(eingang[0]!.url, basis).searchParams.get('$deltatoken')).toBe('${app.GEHEIM}');
  });

  it('eine Folgeadresse auf einem fremden Ursprung wird nicht gefolgt — der Stand bleibt', async () => {
    graph = [{ id: 'f1', v: 1 }];
    graphVersion = 1;
    stoerung = 'fremd';
    const r = await takt(2, { ...delta, firstRun: 'all' });
    expect(r).toMatchObject({ ergebnis: 'fehler', fehlerArt: 'folgeadresse' });
    expect(speicher.laeufe).toHaveLength(0);
    expect(speicher.stand.get(2)?.folge).toBeNull();
  });

  it('eine Folgeadresse auf einem anderen Pfad desselben Ursprungs: nicht gespeichert, nie gerufen (M6)', async () => {
    graph = [{ id: 'p1', v: 1 }];
    graphVersion = 1;
    stoerung = 'anderer_pfad';
    const r = await takt(2, { ...delta, firstRun: 'all' });
    expect(r).toMatchObject({ ergebnis: 'fehler', fehlerArt: 'folgeadresse' });
    expect(speicher.stand.get(2)?.folge).toBeNull();
    expect(speicher.laeufe).toHaveLength(0);
    // A stored one (entered by hand) on a different path does not go out either.
    stoerung = null;
    speicher.stand.get(2)!.folge = `${basis}/graph/danger/delete-all?$deltatoken=1`;
    speicher.stand.get(2)!.folgeArt = 'delta';
    speicher.stand.get(2)!.einrichtung = null;
    uhr += 60_000;
    eingang.length = 0;
    expect((await takt(2, delta)).fehlerArt).toBe('folgeadresse');
    expect(eingang).toHaveLength(0);
  });

  it('eine gespeicherte fremde Folgeadresse (manipuliert) geht nicht hinaus', async () => {
    graph = [{ id: 'f1', v: 1 }];
    graphVersion = 1;
    await takt(2, delta);
    speicher.stand.get(2)!.folge =
      `${basis.replace('127.0.0.1', 'localhost')}/graph/delta?$deltatoken=1`;
    uhr += 60_000;
    eingang.length = 0;
    const r = await takt(2, delta);
    expect(r.fehlerArt).toBe('folgeadresse');
    expect(eingang).toHaveLength(0);
  });
});

// ── Stand-Art 3: Kennungen ────────────────────────────────────────────────────────────────────

describe('Kennungen schon gesehener Elemente', () => {
  it('„ab jetzt“ merkt, „neu“ ist nur Ungesehenes — in Listen-Reihenfolge, begrenzt', async () => {
    liste = [{ id: 'a' }, { id: 'b' }];
    expect((await takt(3, ids)).ergebnis).toBe('eingerichtet');
    expect(speicher.laeufe).toHaveLength(0);
    liste = [{ id: 'c' }, { id: 'a' }, { id: 'd' }, { id: 'b' }, { id: 'e' }];
    uhr += 60_000;
    const r = await takt(3, { ...ids, maxItems: 2 });
    expect(r).toMatchObject({ ergebnis: 'begrenzt', neu: 2 });
    uhr += 60_000;
    await takt(3, { ...ids, maxItems: 2 });
    expect(speicher.zugestellt(3, 'id')).toEqual(['c', 'd', 'e']);
  });

  it('„alles Vorhandene“: der erste Abruf stellt die Liste zu', async () => {
    liste = [{ id: 'x' }, { id: 'y' }];
    await takt(3, { ...ids, firstRun: 'all' });
    expect(speicher.zugestellt(3, 'id')).toEqual(['x', 'y']);
  });

  it('eine Liste länger als die Merkliste hält an (sonst stellte jeder Takt erneut zu)', async () => {
    liste = Array.from({ length: 5001 }, (_, i) => ({ id: `k${i}` }));
    const r = await takt(3, { ...ids, firstRun: 'all' });
    expect(r.fehlerArt).toBe('liste_zu_lang');
    expect(speicher.laeufe).toHaveLength(0);
  });

  it('ein Element ohne Kennung hält an', async () => {
    liste = [{ id: 'ok' }, {} as { id: string }];
    const r = await takt(3, { ...ids, firstRun: 'all' });
    expect(r.fehlerArt).toBe('element');
  });
});
