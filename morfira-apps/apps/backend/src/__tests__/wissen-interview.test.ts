import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * The interview (Knowledge expansion M8, K15; ADR 0351).
 *
 * The promise: **The AI asks about what only experience explains, and every answer becomes a note
 * in the person's own words — on the field the question was about.** Checked on the profiler (every
 * finding class from spike V8, confidential fields without values), on the task for the model (one
 * question per finding, the negative rule), on the route (element, read page, view on the table,
 * fixed table) and on the note (anchor, finding, the person's text, origin).
 */

const queryMock = vi.fn();
const readOnlyMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: (...a: unknown[]) => readOnlyMock(...a),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const connectorIdByName = vi.fn();
const requestHttpConnectorJson = vi.fn();
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  connectorIdByName: (...a: unknown[]) => connectorIdByName(...a),
  requestHttpConnectorJson: (...a: unknown[]) => requestHttpConnectorJson(...a),
}));
vi.mock('../services/ai/end-user-context.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  endUserHeaders: () => ({ 'X-End-User': 'meister' }),
}));

let variablen: Record<string, string> = {};
vi.mock('../services/app-variables.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  applyAppVariables: (context: ContextTree) => {
    Object.assign(context.app, { APP_SLUG: 'wissen', ...variablen });
    return Promise.resolve();
  },
}));

/** The element that `runtimeAiElement` finds — `null` = none of this kind. */
let element: { element_type: string; config: Record<string, unknown> } | null = null;
vi.mock('../services/ai/element-context-sources.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runtimeAiElement: () => Promise.resolve(element ?? undefined),
}));

let sicht: unknown = 'alle';
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sichtbareSeiten: () => Promise.resolve(sicht),
}));

const createChatMessage = vi.fn();
vi.mock('../services/ai/llm-client.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createChatMessage: (...a: unknown[]) => createChatMessage(...a),
  isAiConfigured: () => Promise.resolve(true),
}));
const recordRuntimeAiRun = vi.fn();
vi.mock('../services/ai/ai-runs.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  recordRuntimeAiRun: (meta: unknown, lauf: () => Promise<unknown>) => {
    recordRuntimeAiRun(meta);
    return lauf();
  },
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { muster, profileTable, MAX_BEFUNDE } =
  await import('../services/knowledge/interview-profile.js');
const { INTERVIEW_SYSTEM, interviewSystem, interviewPrompt, parseQuestions, interviewNoteBody } =
  await import('../services/knowledge/interview.js');
type FeldSicht = import('../services/ai/app-sicht.js').FeldSicht;

const app = createApp();
const token = signToken({
  userId: 2,
  username: 'meister',
  displayName: 'Meister Hahn',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});
const auth = { Authorization: `Bearer ${token}` };

const reihe = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const profil = (
  fields: FeldSicht[],
  rows: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {}
) =>
  profileTable({
    fields,
    rows,
    total: rows.length,
    filled: Object.fromEntries(
      fields.map((f) => [f.name, rows.filter((r) => r[f.name] != null && r[f.name] !== '').length])
    ),
    ...extra,
  });

// ─────────────────────────────────────────────────────────────────── the profiler

describe('der Profiler findet, was nur Erfahrung erklärt', () => {
  it('liest das Muster eines Werts', () => {
    expect(muster('21.10.18')).toBe('99.99.99');
    expect(muster('21.10.2018')).toBe('99.99.9999');
    expect(muster('Bäckerei Hahn')).toBe('a a');
  });

  it('Werte in anderer Form — mit Beispiel, nur bei Mustern mit Ziffern', () => {
    const rows = [...reihe(12, (i) => ({ kauf: `${10 + i}.10.2018` })), { kauf: '21.10.18' }];
    const b = profil([{ name: 'kauf', type: 'text', label: 'Kaufdatum' }], rows);
    expect(b.map((x) => x.kind)).toEqual(['format']);
    expect(b[0]!.facts).toContain('1 von 13 Werten in „Kaufdatum“');
    expect(b[0]!.examples).toEqual(['„21.10.18“']);
    // Names have no digit pattern: a different word count is not a finding.
    const namen = [
      ...reihe(12, (i) => ({ kunde: `Firma${'x'.repeat(i)}` })),
      { kunde: 'Bäckerei Hahn' },
    ];
    expect(
      profil([{ name: 'kunde', type: 'text' }], namen).filter((x) => x.kind === 'format')
    ).toEqual([]);
  });

  it('Lücken in der Nummerierung, auch mit festem Vorsatz', () => {
    const rows = reihe(30, (i) => ({ nr: `A-${1000 + i}` })).filter(
      (_, i) => ![3, 4, 5, 6].includes(i)
    );
    const b = profil([{ name: 'nr', type: 'text' }], rows, { keyField: 'nr' });
    expect(b[0]).toMatchObject({ kind: 'key_gaps', field: 'nr' });
    expect(b[0]!.facts).toContain('fehlen 4 von 30 Nummern zwischen A-1000 und A-1029');
    expect(b[0]!.examples).toEqual(['„A-1003“', '„A-1004“', '„A-1005“']);
    // Without a key or auto field, a series of numbers is not a numbering.
    expect(
      profil([{ name: 'nr', type: 'text' }], rows).filter((x) => x.kind === 'key_gaps')
    ).toEqual([]);
  });

  it('ein Datum, das sich häuft', () => {
    const rows = [
      ...reihe(14, (i) => ({ am: `2020-03-${String(i + 1).padStart(2, '0')}` })),
      ...reihe(6, () => ({ am: '2020-02-16' })),
    ];
    const b = profil([{ name: 'am', type: 'date', label: 'Gekauft am' }], rows);
    expect(b[0]).toMatchObject({ kind: 'date_cluster' });
    expect(b[0]!.facts).toContain(
      '6 von 20 Einträgen tragen in „Gekauft am“ dasselbe Datum, den 16.02.2020'
    );
  });

  it('Kürzel ohne erklärte Bedeutung — erklärte und gewöhnliche Wörter nicht', () => {
    const rows = [
      ...reihe(10, () => ({ st: 'A' })),
      ...reihe(5, () => ({ st: 'B2' })),
      { st: 'X' },
      ...reihe(4, () => ({ st: 'Offen' })),
    ];
    const b = profil(
      [{ name: 'st', type: 'select', label: 'Status', valueMeanings: { A: 'abgerechnet' } }],
      rows
    );
    expect(b[0]).toMatchObject({ kind: 'codes' });
    expect(b[0]!.facts).toContain('„B2“ (5×), „X“ (1×)');
    expect(b[0]!.facts).not.toContain('„A“');
    expect(b[0]!.facts).not.toContain('Offen');
  });

  it('vereinzelte negative Zahlen', () => {
    const rows = [...reihe(11, (i) => ({ tage: i + 1 })), { tage: -3 }];
    const b = profil([{ name: 'tage', type: 'number', label: 'Lieferzeit' }], rows);
    expect(b[0]).toMatchObject({ kind: 'negative', examples: ['„-3“'] });
  });

  it('fast jeder Wert einmalig, einige doppelt', () => {
    const rows = [
      ...reihe(22, (i) => ({ titel: `Film ${i}` })),
      { titel: 'Heat' },
      { titel: 'Heat' },
    ];
    const b = profil([{ name: 'titel', type: 'text' }], rows);
    expect(b.map((x) => x.kind)).toContain('duplicates');
    expect(b.find((x) => x.kind === 'duplicates')!.facts).toContain('„Heat“ (2×)');
  });

  it('ein Feld, das meist leer bleibt — außer es ist Pflicht', () => {
    const rows = reihe(20, (i) => ({ notiz: i < 5 ? 'x' : null }));
    expect(profil([{ name: 'notiz', type: 'text' }], rows)[0]).toMatchObject({ kind: 'sparse' });
    expect(profil([{ name: 'notiz', type: 'text', required: true }], rows)).toEqual([]);
  });

  it('ein vertrauliches Feld bekommt nur Zahlen, nie Werte (E8)', () => {
    const f: FeldSicht = { name: 'iban', type: 'text', sensitivity: 'personal' };
    // The caller does not read its values at all — they are here anyway, and none of them arrives.
    // Even values with anomalies (a deviating form) yield no finding with values.
    const rows = [
      ...reihe(12, (i) => ({ iban: `DE${10 + i}` })),
      { iban: 'XX' },
      ...reihe(30, () => ({})),
    ];
    const b = profileTable({ fields: [f], rows, total: 43, filled: { iban: 13 } });
    expect(b.map((x) => x.kind)).toEqual(['sparse']);
    expect(b[0]!.examples).toEqual([]);
    expect(JSON.stringify(b)).not.toContain('DE1');
    expect(JSON.stringify(b)).not.toContain('XX');
  });

  it('die wichtigsten zuerst, höchstens so viele, wie ein Termin verträgt', () => {
    const felder: FeldSicht[] = reihe(20, (i) => ({ name: `f${i}`, type: 'text' }));
    const b = profileTable({ fields: felder, rows: [], total: 20, filled: {} });
    expect(b).toHaveLength(MAX_BEFUNDE);
  });
});

// ─────────────────────────────────────────────────────────────────── the task for the model

describe('je Befund genau eine Frage (Spike V8)', () => {
  const befunde = profil(
    [{ name: 'tage', type: 'number', label: 'Lieferzeit', description: 'Tage bis zur Lieferung' }],
    [...reihe(11, (i) => ({ tage: i + 1 })), { tage: -3 }]
  );

  it('nummeriert jeden Befund einzeln, mit Feld, Bedeutung und Beispiel', () => {
    const p = interviewPrompt(
      {
        appName: 'Lager',
        table: 'bestellungen',
        fields: [
          {
            name: 'tage',
            type: 'number',
            label: 'Lieferzeit',
            description: 'Tage bis zur Lieferung',
          },
        ],
      },
      befunde
    );
    expect(p).toContain('App "Lager", table "bestellungen".');
    expect(p).toMatch(
      /^B1 \[field Lieferzeit \(meaning according to the data model: Tage bis zur Lieferung\)\] 1 von 12 Werten/m
    );
    expect(p).toContain('Examples: „-3“.');
    expect(INTERVIEW_SYSTEM).toContain(
      'Ask no question that could be asked without looking at the data'
    );
    expect(INTERVIEW_SYSTEM).toContain('exactly one question per finding');
  });

  it('liest die Antwort Befund für Befund — Fehlendes bleibt leer', () => {
    const r = parseQuestions(
      '```json\n[{"id":"B2","frage":"Warum?","titel":"Grund?"},{"id":"B9","frage":"x"},{"id":"B1"}]\n```',
      3
    );
    expect(r).toEqual([{}, { question: 'Warum?', title: 'Grund' }, {}]);
    expect(parseQuestions('Leider nein.', 2)).toEqual([{}, {}]);
  });
});

// ─────────────────────────────────────────────────────────────────── the route

const INVENTAR = [
  {
    id: 1,
    slug: 'dach',
    name: 'Dach',
    collection: 'auftraege',
    fields: [{ name: 'nr' }, { name: 'tage' }],
  },
  { id: 2, slug: 'lohn', name: 'Lohn', collection: 'gehaelter', fields: [{ name: 'betrag' }] },
  { id: 9, slug: 'wissen', name: 'Wissen', collection: null, fields: null },
];
let rollenVon: number[] = [];
let interviewWerte: string[] = [];

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
    if (/SELECT app_id FROM app\.application_user_role WHERE username/.test(sql)) {
      return Promise.resolve({ rows: rollenVon.map((app_id) => ({ app_id })) });
    }
    if (/application_user_role/.test(sql)) return alsMitglied('editor');
    if (/LEFT JOIN app\.application_record_schema/.test(sql))
      return Promise.resolve({ rows: INVENTAR });
    if (
      /JOIN app\.application_record_schema rs ON rs\.app_id = a\.id AND rs\.collection = \$2/.test(
        sql
      )
    ) {
      return Promise.resolve({
        rows:
          params[0] === 1 && params[1] === 'auftraege'
            ? [
                {
                  db_schema: 'dach',
                  collection: 'auftraege',
                  key_field: 'nr',
                  meta: {},
                  fields: [
                    { name: 'nr', type: 'text', label: 'Nr.' },
                    { name: 'tage', type: 'number', label: 'Lieferzeit' },
                    { name: 'iban', type: 'text', label: 'IBAN', sensitivity: 'personal' },
                  ],
                },
              ]
            : params[0] === 2 && params[1] === 'gehaelter'
              ? [
                  {
                    db_schema: 'lohn',
                    collection: 'gehaelter',
                    key_field: null,
                    meta: {},
                    fields: [{ name: 'betrag', type: 'number' }],
                  },
                ]
              : [],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  readOnlyMock.mockReset().mockImplementation((sql: string) =>
    Promise.resolve(
      /count\(\*\)/.test(sql)
        ? { rows: [{ total: 12, c0: 12, c1: 12, c2: 2 }], rowCount: 1 }
        : {
            rows: [...reihe(11, (i) => ({ nr: `A-${i}`, tage: i + 1 })), { nr: 'A-11', tage: -3 }],
            rowCount: 12,
          }
    )
  );
  connectorIdByName.mockReset().mockResolvedValue(7);
  requestHttpConnectorJson
    .mockReset()
    .mockImplementation(
      (_a: number, _c: number, opts: { path: string; method?: string; body?: unknown }) => {
        if (opts.path.startsWith('/api/v1/notes/properties')) {
          return Promise.resolve({
            status: 200,
            data: interviewWerte.map((value) => ({ value, count: 1 })),
          });
        }
        if (opts.method === 'POST')
          return Promise.resolve({ status: 201, data: { id: 'n1', title: 'Negative Lieferzeit' } });
        return Promise.resolve({ status: 404, data: {} });
      }
    );
  createChatMessage.mockReset().mockResolvedValue({
    text: '[{"id":"B1","frage":"Was bedeutet eine Lieferzeit von -3 Tagen?","titel":"Negative Lieferzeit"}]',
  });
  recordRuntimeAiRun.mockReset();
  variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
  element = {
    element_type: 'knowledge-interview',
    config: { app: '${params.app}', collection: '${params.table}', aiModel: '@env/klein' },
  };
  sicht = 'alle';
  rollenVon = [1, 9];
  interviewWerte = [];
});

const fragen = (body: Record<string, unknown> = {}) =>
  request(app)
    .post('/api/apps/9/knowledge/interview/questions')
    .set(auth)
    .send({ pageId: 4, elementId: 5, app: 'dach', table: 'auftraege', ...body });

describe('POST /api/apps/:appId/knowledge/interview/questions', () => {
  it('nur mit einem Interview-Element, und nicht auf einer Seite, die die Person nur lesen darf', async () => {
    element = null;
    expect((await fragen()).status).toBe(403);
    element = { element_type: 'knowledge-interview', config: {} };
    sicht = { gesperrt: new Set(), nurLesen: new Set([4]) };
    expect((await fragen()).status).toBe(403);
    expect(createChatMessage).not.toHaveBeenCalled();
    expect(readOnlyMock).not.toHaveBeenCalled();
  });

  it('nur über Tabellen, die die Person sieht — eine fremde antwortet wie eine, die es nicht gibt', async () => {
    const fremd = await fragen({ app: 'lohn', table: 'gehaelter' });
    const gibtsNicht = await fragen({ table: 'gibtsnicht' });
    expect(fremd.status).toBe(404);
    expect(gibtsNicht.status).toBe(404);
    expect(fremd.body.message).toBe(gibtsNicht.body.message);
    expect(readOnlyMock).not.toHaveBeenCalled();
  });

  it('eine feste Tabelle am Element lässt nur Fragen zu ihr zu', async () => {
    element = { element_type: 'knowledge-interview', config: { collection: 'kunden' } };
    expect((await fragen()).status).toBe(403);
  });

  it('liest mit der Leserolle der Tabellen-App, fragt je Befund einmal, Modell aus der Konfiguration', async () => {
    const res = await fragen();
    expect(res.status).toBe(200);
    for (const [, , , opts] of readOnlyMock.mock.calls as Array<
      [string, unknown[], number, { appId: number }]
    >) {
      expect(opts).toEqual({ appId: 1 });
    }
    // Every column as text — a date would otherwise arrive as `Date` and fall out of the profile.
    const zeilen = (readOnlyMock.mock.calls as Array<[string]>).find(
      ([sql]) => !/count\(\*\)/.test(sql)
    )![0];
    expect(zeilen).toContain('"nr"::text AS "nr"');
    expect(zeilen).toContain('"tage"::text AS "tage"');
    // A confidential field is counted, not read (E8).
    expect(zeilen).not.toContain('iban');
    expect(res.body.data.questions.map((q: { kind: string }) => q.kind)).toEqual([
      'negative',
      'sparse',
    ]);
    expect(createChatMessage).toHaveBeenCalledTimes(1);
    const [params, fn, scope] = createChatMessage.mock.calls[0]! as [
      { system: string; model?: string; messages: Array<{ content: string }> },
      string,
      { kind: string },
    ];
    expect(params.system).toBe(interviewSystem('de'));
    expect(params.system).toContain('Write the questions and titles in German.');
    expect(params.model).toBe('@env/klein');
    expect(params.messages[0]!.content).toContain('B1 [field Lieferzeit] 1 von 12 Werten');
    expect(fn).toBe('generate');
    expect(scope).toMatchObject({ kind: 'interview' });
    expect(recordRuntimeAiRun).toHaveBeenCalledWith(expect.objectContaining({ kind: 'interview' }));
    expect(res.body.data.questions[0]).toEqual(
      expect.objectContaining({
        key: 'app:dach/auftraege|negative:tage',
        question: 'Was bedeutet eine Lieferzeit von -3 Tagen?',
        title: 'Negative Lieferzeit',
        answered: false,
      })
    );
  });

  it('kennt frühere Antworten und hängt nie an einer Formulierung des Modells', async () => {
    interviewWerte = ['app:dach/auftraege|negative:tage', 'app:lager/x|sparse:y'];
    createChatMessage.mockResolvedValue({ text: 'kein JSON' });
    const res = await fragen();
    const q = res.body.data.questions[0];
    expect(q.answered).toBe(true);
    expect(q.question).toContain('1 von 12 Werten in „Lieferzeit“ sind negativ');
    expect(q.title).toBe('Lieferzeit: Negative Werte');
  });
});

describe('the interview follows the language of the person (AP9)', () => {
  it('findings, prompt language and the substitute question in English for an English person', async () => {
    createChatMessage.mockResolvedValue({ text: 'kein JSON' });
    const res = await fragen().set('Accept-Language', 'en');
    const [params] = createChatMessage.mock.calls[0]! as [
      { system: string; messages: Array<{ content: string }> },
    ];
    expect(params.system).toContain('Write the questions and titles in English.');
    expect(params.messages[0]!.content).toContain('1 of 12 values in "Lieferzeit" are negative');
    const q = res.body.data.questions[0];
    expect(q.facts).toContain('1 of 12 values in "Lieferzeit" are negative');
    expect(q.question).toMatch(/What is behind this\?$/);
    expect(q.title).toBe('Lieferzeit: Negative values');
  });
});

// ─────────────────────────────────────────────────────────────────── the note

describe('POST /api/apps/:appId/knowledge/interview/answers', () => {
  const antwort = (body: Record<string, unknown> = {}) =>
    request(app)
      .post('/api/apps/9/knowledge/interview/answers')
      .set(auth)
      .send({
        pageId: 4,
        elementId: 5,
        app: 'dach',
        table: 'auftraege',
        key: 'app:dach/auftraege|negative:tage',
        title: 'Negative Lieferzeit',
        question: 'Was bedeutet eine Lieferzeit von -3 Tagen?',
        answer: 'Das ist eine Gutschrift — die Ware kam zurück.',
        ...body,
      });

  it('hält die Antwort als Notiz der Person fest, am Feld des Befunds', async () => {
    const res = await antwort();
    expect(res.status).toBe(201);
    const call = requestHttpConnectorJson.mock.calls.find(
      (c) => (c[2] as { method?: string }).method === 'POST'
    )!;
    const opts = call[2] as {
      path: string;
      headers: Record<string, string>;
      body: { body_md: string; visibility: string };
    };
    expect(opts.path).toBe('/api/v1/notes');
    expect(opts.headers).toEqual({ 'X-End-User': 'meister' });
    expect(opts.body.visibility).toBe('shared');
    const md = opts.body.body_md;
    expect(md).toContain('  - "app:dach/auftraege/tage"');
    expect(md).toContain('interview: "app:dach/auftraege|negative:tage"');
    expect(md).toContain(
      '# Negative Lieferzeit\n\nDas ist eine Gutschrift — die Ware kam zurück.\n'
    );
    expect(md).toMatch(
      /> Aus dem Interview vom \d\d\.\d\d\.\d{4} mit Meister Hahn\. Gefragt war: „Was bedeutet/
    );
  });

  it('ein Befund einer anderen Tabelle gehört nicht hierher', async () => {
    expect((await antwort({ key: 'app:lohn/gehaelter|sparse:betrag' })).status).toBe(400);
    expect(
      requestHttpConnectorJson.mock.calls.some(
        (c) => (c[2] as { method?: string }).method === 'POST'
      )
    ).toBe(false);
  });

  it('die Notiz ist lesbares Markdown mit gültigem Kopf (pur)', () => {
    const md = interviewNoteBody({
      target: { slug: 'dach', table: 'auftraege' },
      key: 'app:dach/auftraege|sparse:kunde',
      title: 'Wann der Kunde fehlt',
      question: 'Warum\nfehlt er?',
      answer: '  Bei Lagerverkäufen.  ',
      interviewer: 'Anna',
      date: new Date('2026-10-29T12:00:00Z'),
    });
    expect(md).toBe(
      '---\ndata_ref:\n  - "app:dach"\n  - "app:dach/auftraege"\ninterview: "app:dach/auftraege|sparse:kunde"\n---\n' +
        '# Wann der Kunde fehlt\n\nBei Lagerverkäufen.\n\n' +
        '> Aus dem Interview vom 29.10.2026 mit Anna. Gefragt war: „Warum fehlt er?“\n'
    );
  });
});

describe('GET /api/apps/:appId/knowledge/interview/tables', () => {
  it('nennt nur Tabellen aus Apps, in denen die Person eine Rolle hat', async () => {
    const res = await request(app)
      .get('/api/apps/9/knowledge/interview/tables?pageId=4&elementId=5')
      .set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ slug: 'dach', appName: 'Dach', table: 'auftraege' }]);
  });
});
