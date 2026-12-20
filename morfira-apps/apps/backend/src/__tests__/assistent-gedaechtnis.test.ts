import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * My memory (ADR 0551; Core ADR-097): every route acts **as the signed-in person** — there
 * is no path to anyone else's memory. An entry's origin names the conversation it comes
 * from; “vergiss dieses Gespräch” (forget this conversation) names its runs to Core. The administration sees the
 * extent, never the content. Removing leaves the memory with the person, unless they do not want that.
 *
 * Core is stubbed here; the queries against the threads are checked by `assistent-gedaechtnis-pg.test.ts`.
 */

const lage = vi.hoisted(() => ({
  /** Runs per thread, as they appear in the conversations' evidence: person → thread → runs. */
  faeden: {} as Record<string, Array<{ id: number; title: string; runs: string[] }>>,
  assistent: null as { person: string; agent: string } | null,
  geschrieben: [] as Array<{ sql: string; params: unknown[] }>,
  core: [] as Array<{ pfad: string; method: string; person: string | null; body: unknown }>,
  antwort: (() => ({})) as (pfad: string, method: string, body: unknown) => unknown,
  audit: [] as Array<Record<string, unknown>>,
}));

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn(async (sql: unknown, params: unknown[] = []) => {
      const s = String(sql);
      if (/^\s*(INSERT|UPDATE|DELETE)/.test(s)) {
        lage.geschrieben.push({ sql: s, params });
        if (s.includes('DELETE FROM app.assistent')) lage.assistent = null;
        return { rows: [], rowCount: s.includes('ai_conversation') ? 3 : 1 };
      }
      if (s.includes('jsonb_array_elements')) {
        const eigene = lage.faeden[String(params[s.includes('c.id = $1') ? 1 : 0])] ?? [];
        const gewaehlt = s.includes('c.id = $1')
          ? eigene.filter((f) => f.id === params[0])
          : eigene;
        return {
          rows: gewaehlt.flatMap((f) =>
            f.runs.map((run_id) => ({ id: f.id, title: f.title, run_id }))
          ),
        };
      }
      if (s.includes('FROM app.assistent')) return { rows: lage.assistent ? [lage.assistent] : [] };
      return { rows: [] };
    }),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  coreAgenten: vi.fn(
    async (pfad: string, o: { method?: string; person?: string | null; body?: unknown } = {}) => {
      lage.core.push({ pfad, method: o.method ?? 'GET', person: o.person ?? null, body: o.body });
      return lage.antwort(pfad, o.method ?? 'GET', o.body);
    }
  ),
}));
vi.mock('../services/audit-service.js', () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    lage.audit.push(e);
  }),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { AppError } = await import('../middleware/error-handler.js');
const { entfernen } = await import('../services/assistent.js');
const { raeumePersonAuf } = await import('../services/assistent-aufraeumen.js');

const app = createApp();
const token = (username: string, isAdmin = false) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: [],
    isAdmin,
    isSuperAdmin: false,
  });
const als = (wer: string, admin = false) => {
  const kopf = { Authorization: `Bearer ${token(wer, admin)}` };
  return {
    get: (pfad: string) => request(app).get(pfad).set(kopf),
    post: (pfad: string, body: object = {}) => request(app).post(pfad).set(kopf).send(body),
    put: (pfad: string, body: object) => request(app).put(pfad).set(kopf).send(body),
    delete: (pfad: string) => request(app).delete(pfad).set(kopf),
  };
};
const G = '/api/assistent/gedaechtnis';

const coreEintrag = (e: Record<string, unknown> = {}) => ({
  id: 'e-1',
  content: 'Anna mag es kurz',
  kind: 'user_pref',
  source_kind: 'run',
  source_ref: 'lauf-1',
  source_label: 'anna-assistent',
  evidence: null,
  created_at: '2026-11-29T10:00:00+00:00',
  updated_at: null,
  ...e,
});

beforeEach(() => {
  lage.faeden = { anna: [{ id: 7, title: 'Wie mahne ich?', runs: ['lauf-1', 'lauf-2'] }] };
  lage.assistent = { person: 'anna', agent: 'anna-assistent' };
  lage.geschrieben = [];
  lage.core = [];
  lage.audit = [];
  lage.antwort = (pfad, method) =>
    pfad === '/memory' && method === 'GET' ? { own: [coreEintrag()], agents: [] } : {};
});

describe('Lesen', () => {
  it('fragt den Core als die angemeldete Person — und nennt zu jedem Eintrag sein Gespräch', async () => {
    lage.antwort = () => ({
      own: [
        coreEintrag(),
        coreEintrag({ id: 'e-2', source_kind: 'person', source_ref: null, source_label: null }),
        coreEintrag({ id: 'e-3', source_ref: 'lauf-aus-geloeschtem-faden' }),
      ],
      agents: [
        {
          id: 'a-1',
          agent: 'mahnwesen',
          agent_removed: true,
          kind: 'episodic',
          content: 'Anna will Mahnungen freitags',
          created_at: null,
        },
      ],
    });

    const res = await als('anna').get(G);

    expect(res.status).toBe(200);
    expect(lage.core).toEqual([
      { pfad: '/memory', method: 'GET', person: 'anna', body: undefined },
    ]);
    const { eigene, agenten, verfuegbar } = res.body.data;
    expect(verfuegbar).toBe(true);
    expect(
      eigene.map((e: { id: string; herkunft: string; faden: unknown }) => [
        e.id,
        e.herkunft,
        e.faden,
      ])
    ).toEqual([
      ['e-1', 'run', { id: 7, titel: 'Wie mahne ich?' }],
      ['e-2', 'person', null],
      // The thread no longer exists — the entry stays, its origin is then just “ein Gespräch” (a conversation).
      ['e-3', 'run', null],
    ]);
    expect(agenten).toEqual([
      {
        id: 'a-1',
        agent: 'mahnwesen',
        agentEntfernt: true,
        kind: 'episodic',
        content: 'Anna will Mahnungen freitags',
        erstelltAm: null,
      },
    ]);
  });

  it('ohne Core gibt es kein Gedächtnis — ein Zustand, kein Fehler', async () => {
    lage.antwort = () => {
      throw new AppError(409, 'CORE_NOT_CONNECTED', 'kein Core');
    };
    const res = await als('anna').get(G);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ verfuegbar: false, eigene: [], agenten: [], grenze: null });
  });

  it('herunterladen: dasselbe als Datei', async () => {
    const res = await als('anna').get(`${G}/download`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('mein-gedaechtnis.json');
    const datei = JSON.parse(res.text) as {
      person: string;
      eigene: unknown[];
      vonFachagenten: unknown[];
    };
    expect(datei.person).toBe('anna');
    expect(datei.eigene).toHaveLength(1);
    expect(datei.vonFachagenten).toEqual([]);
  });

  it('ohne Anmeldung nichts', async () => {
    expect((await request(app).get(G)).status).toBe(401);
  });
});

describe('Schreiben, ändern, löschen', () => {
  it('reicht jede Änderung als die Person weiter', async () => {
    lage.antwort = () => coreEintrag({ source_kind: 'person' });
    expect((await als('anna').post(G, { content: '  Rechnungen als PDF ' })).status).toBe(201);
    expect((await als('anna').put(`${G}/e-1`, { content: 'kurz' })).status).toBe(200);
    lage.antwort = () => undefined;
    expect((await als('anna').delete(`${G}/e-1`)).status).toBe(204);
    expect((await als('anna').delete(`${G}/agenten/a-1`)).status).toBe(204);

    expect(lage.core.map((c) => [c.method, c.pfad, c.person, c.body])).toEqual([
      ['POST', '/memory', 'anna', { content: 'Rechnungen als PDF' }],
      ['PUT', '/memory/e-1', 'anna', { content: 'kurz' }],
      ['DELETE', '/memory/e-1', 'anna', undefined],
      ['DELETE', '/memory/agents/a-1', 'anna', undefined],
    ]);
  });

  it('weist Leeres und zu Langes ab, bevor der Core gefragt wird', async () => {
    expect((await als('anna').post(G, { content: '   ' })).status).toBe(400);
    expect((await als('anna').put(`${G}/e-1`, { content: 'x'.repeat(1001) })).status).toBe(400);
    expect(lage.core).toEqual([]);
  });

  it('was der Core ablehnt, kommt mit seinem Status an (voll, nicht gefunden)', async () => {
    lage.antwort = () => {
      throw new AppError(409, 'CORE_AGENT_ERROR', 'Das Gedächtnis ist voll', {
        coreCode: 'MEMORY_FULL',
      });
    };
    const voll = await als('anna').post(G, { content: 'noch eins' });
    expect(voll.status).toBe(409);
    expect(voll.body.message).toContain('voll');
  });
});

describe('Vorschläge des Assistenten (Core ADR-098)', () => {
  it('ein Vorschlag ist als solcher zu erkennen — und die Sicht nennt, wie viel hineinpasst', async () => {
    lage.antwort = () => ({
      own: [
        coreEintrag({ status: 'proposed', evidence: 'fass dich kürzer' }),
        coreEintrag({ id: 'e-2', status: 'confirmed' }),
      ],
      agents: [],
      limit: 100,
    });
    const { eigene, grenze } = (await als('anna').get(G)).body.data;
    expect(eigene.map((e: { id: string; status: string }) => [e.id, e.status])).toEqual([
      ['e-1', 'proposed'],
      ['e-2', 'confirmed'],
    ]);
    expect(eigene[0].beleg).toBe('fass dich kürzer');
    expect(grenze).toBe(100);
  });

  it('bestätigen geht als die Person an den Core', async () => {
    lage.antwort = () => coreEintrag({ status: 'confirmed' });
    const res = await als('anna').post(`${G}/e-1/bestaetigen`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('confirmed');
    expect(lage.core[0]).toMatchObject({
      pfad: '/memory/e-1/confirm',
      method: 'POST',
      person: 'anna',
    });
  });
});

describe('Vergessen', () => {
  it('„dieses Gespräch“ nennt dem Core die Läufe des Fadens — nur des eigenen', async () => {
    lage.antwort = () => ({ own: 2, agents: 0 });

    const res = await als('anna').post(`${G}/vergessen`, { umfang: 'faden', fadenId: 7 });

    expect(res.body.data).toEqual({ eigene: 2, agenten: 0 });
    expect(lage.core).toEqual([
      {
        pfad: '/memory/forget',
        method: 'POST',
        person: 'anna',
        body: { scope: 'runs', run_ids: ['lauf-1', 'lauf-2'] },
      },
    ]);
    // Bernd names Anna's thread: for him it has no runs — Core is not asked at all.
    lage.core = [];
    const fremd = await als('bernd').post(`${G}/vergessen`, { umfang: 'faden', fadenId: 7 });
    expect(fremd.body.data).toEqual({ eigene: 0, agenten: 0 });
    expect(lage.core).toEqual([]);
  });

  it('eigene, agenten, alles — und das Protokoll nennt den Umfang, nie einen Inhalt', async () => {
    lage.antwort = () => ({ own: 3, agents: 1 });
    for (const [umfang, scope] of [
      ['eigene', 'own'],
      ['agenten', 'agents'],
      ['alles', 'everything'],
    ] as const) {
      lage.core = [];
      expect((await als('anna').post(`${G}/vergessen`, { umfang })).status).toBe(200);
      expect(lage.core[0]!.body).toEqual({ scope });
    }
    expect(lage.audit.at(-1)).toMatchObject({
      username: 'anna',
      action: 'delete',
      objectType: 'gedaechtnis',
      after: { umfang: 'alles', eigene: 3, agenten: 1 },
    });
  });

  it('weist einen unbekannten Umfang und einen Faden ohne Kennung ab', async () => {
    expect((await als('anna').post(`${G}/vergessen`, { umfang: 'jeder' })).status).toBe(400);
    expect((await als('anna').post(`${G}/vergessen`, { umfang: 'faden' })).status).toBe(400);
    expect(lage.core).toEqual([]);
  });
});

describe('Die Verwaltung sieht den Umfang, nicht den Inhalt (E5)', () => {
  it('nur ein Admin sieht, wer ein Gedächtnis hat und wie groß es ist', async () => {
    lage.antwort = () => [{ owner: 'anna', entries: 4, chars: 210, latest: null }];
    expect((await als('anna').get(`${G}/umfang`)).status).toBe(403);
    const res = await als('chefin', true).get(`${G}/umfang`);
    expect(res.body.data).toEqual([{ person: 'anna', eintraege: 4, zeichen: 210, zuletzt: null }]);
    // Without a person: the administration does not ask “as someone”.
    expect(lage.core.at(-1)).toMatchObject({ pfad: '/memory/sizes', person: null });
  });

  it('nur ein Admin löscht alles einer Person — und das steht im Protokoll', async () => {
    lage.antwort = () => ({ own: 4, agents: 2 });
    expect((await als('anna').post(`${G}/von/bernd/vergessen`)).status).toBe(403);
    const res = await als('chefin', true).post(`${G}/von/bernd/vergessen`);
    expect(res.body.data).toEqual({ eigene: 4, agenten: 2 });
    expect(lage.core.at(-1)).toMatchObject({ pfad: '/memory/of/bernd/forget', method: 'POST' });
    expect(lage.audit.at(-1)).toMatchObject({
      username: 'chefin',
      objectType: 'gedaechtnis',
      objectId: 'bernd',
    });
  });

  it('auch ein Admin liest über diese Routen nur sein eigenes Gedächtnis', async () => {
    await als('chefin', true).get(G);
    expect(lage.core).toEqual([
      { pfad: '/memory', method: 'GET', person: 'chefin', body: undefined },
    ]);
  });
});

describe('Entfernen und Kontolöschung', () => {
  it('Entfernen lässt das Gedächtnis bei der Person — außer sie will es nicht (E15)', async () => {
    lage.antwort = () => undefined;
    expect(await entfernen('anna')).toBe(true);
    expect(lage.core.at(-1)).toMatchObject({ pfad: '/agents/anna-assistent', method: 'DELETE' });

    lage.assistent = { person: 'anna', agent: 'anna-assistent' };
    expect(await entfernen('anna', { gedaechtnisLoeschen: true })).toBe(true);
    expect(lage.core.at(-1)!.pfad).toBe('/agents/anna-assistent?forget_memory=true');
  });

  it('die Route reicht den Wunsch weiter und hält ihn im Protokoll fest', async () => {
    lage.antwort = () => undefined;
    expect((await als('anna').delete('/api/assistent?gedaechtnis=loeschen')).status).toBe(204);
    expect(lage.core.at(-1)!.pfad).toBe('/agents/anna-assistent?forget_memory=true');
    expect(lage.audit.at(-1)).toMatchObject({ after: { gedaechtnis: 'gelöscht' } });

    lage.assistent = { person: 'anna', agent: 'anna-assistent' };
    expect((await als('anna').delete('/api/assistent')).status).toBe(204);
    expect(lage.core.at(-1)!.pfad).toBe('/agents/anna-assistent');
    expect(lage.audit.at(-1)).toMatchObject({ after: { gedaechtnis: 'behalten' } });
  });

  it('mit dem Konto geht alles: Assistent, Gedächtnis, Gespräche, Stand von „Heute“ (E17)', async () => {
    // Core filters by `owner`; Morfira still checks itself whom an agent belongs to.
    lage.antwort = (pfad) =>
      pfad.startsWith('/agents?owner=')
        ? {
            agents: [
              { name: 'anna-fach', owner: 'anna' },
              { name: 'bernds', owner: 'bernd' },
            ],
          }
        : { own: 2, agents: 1 };

    const rest = await raeumePersonAuf('anna');

    // `vorlagen`/`zugaenge`: the mock reports one row per UPDATE — the content is checked by
    // `assistent-gedaechtnis-pg.test.ts`.
    expect(rest).toEqual({
      assistent: true,
      gedaechtnis: 'geloescht',
      gespraeche: 3,
      vorlagen: 1,
      agenten: 1,
      zugaenge: 1,
    });
    expect(lage.core.map((c) => `${c.method} ${c.pfad}`)).toEqual([
      'DELETE /agents/anna-assistent?forget_memory=true',
      'GET /agents?owner=anna',
      'DELETE /agents/anna-fach',
      'POST /memory/of/anna/forget',
    ]);
    const geloescht = lage.geschrieben.map((g) => g.sql.replace(/\s+/g, ' ').trim());
    expect(
      geloescht.some((s) =>
        s.includes("app.ai_conversation WHERE username = $1 AND kind = 'persoenlich'")
      )
    ).toBe(true);
    expect(geloescht.some((s) => s.includes('app.heute_meldung'))).toBe(true);
    expect(geloescht.some((s) => s.includes('app.heute_stand'))).toBe(true);
  });

  it('auch ohne Assistenten: Fachagenten können sich zu der Person etwas gemerkt haben', async () => {
    lage.assistent = null;
    lage.antwort = (pfad) => (pfad.startsWith('/agents?') ? { agents: [] } : { own: 0, agents: 1 });
    const rest = await raeumePersonAuf('anna');
    expect(rest.assistent).toBe(false);
    expect(rest.agenten).toBe(0);
    expect(lage.core.map((c) => c.pfad)).toEqual(['/agents?owner=anna', '/memory/of/anna/forget']);
  });

  it('die Kontolöschung scheitert nicht am Core — sie sagt, was liegen blieb', async () => {
    lage.antwort = () => {
      throw new AppError(502, 'CORE_UNREACHABLE', 'Core weg');
    };
    const rest = await raeumePersonAuf('anna');
    expect(rest.gedaechtnis).toBe('nicht-geloescht');
    expect(rest.agenten).toBe('nicht-geloescht');
    // The accesses do not depend on Core — they go anyway.
    expect(rest.zugaenge).toBe(1);
    lage.antwort = () => {
      throw new AppError(409, 'CORE_NOT_CONNECTED', 'kein Core');
    };
    lage.assistent = null;
    const ohne = await raeumePersonAuf('anna');
    expect(ohne.gedaechtnis).toBe('ohne-core');
    expect(ohne.agenten).toBe(0);
  });
});
