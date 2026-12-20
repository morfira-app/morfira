import type { ContextTree } from '@morfira/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The collector of the "Heute" (Today) page (ADR 0548): how what the existing services deliver
 * becomes **entries with a stable key** — and that it adds nothing that those do not provide.
 * All sources are stubbed here; the permissions themselves are checked by their own tests and `heute-pg.test.ts`.
 */

const quellen = vi.hoisted(() => ({
  wartet: { apps: [] as unknown[], zugewiesen: [] as unknown[], anzahl: 0 },
  agenten: { verfuegbar: true, agentsEnabled: true, freigaben: [] as unknown[], laufen: [] },
  elemente: [] as unknown[],
  aufgaben: [] as unknown[],
  notizbuchFehler: false,
  zeitzone: null as string | null,
  spaeter: new Map<string, string>(),
}));

vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('../services/aufsicht.js', () => ({
  wartetAufMich: vi.fn(async () => quellen.wartet),
  appsDerPerson: vi.fn(async () => [
    { id: 4, slug: 'dach', name: 'Dachdeckerei', schema: 'dach' },
  ]),
}));
vi.mock('../services/heute/spaeter.js', () => ({
  zurueckgestellt: vi.fn(async () => quellen.spaeter),
}));
vi.mock('../services/aufsicht-agenten.js', () => ({
  agentenAufsicht: vi.fn(async () => quellen.agenten),
}));
vi.mock('../services/heute/stand.js', () => ({
  fenster: vi.fn(async () => ({
    seit: new Date('2026-11-30T23:00:00Z'),
    gekuerzt: false,
    markiert: false,
  })),
}));
vi.mock('../services/instance-settings.js', () => ({
  getInstanceSetting: vi.fn(async () => quellen.zeitzone),
}));
vi.mock('../services/seitenrecht/sichtbar.js', () => ({
  sichtbareSeiten: vi.fn(async () => 'alle'),
}));
vi.mock('../services/seitenrecht/elemente.js', () => ({
  elementeDerSeiten: vi.fn(async () => quellen.elemente),
}));
vi.mock('../services/knowledge/notebook.js', async (orig) => ({
  ...(await orig<typeof import('../services/knowledge/notebook.js')>()),
  notebookConfigured: vi.fn(async () => true),
  notebookTasks: vi.fn(async () => {
    if (quellen.notizbuchFehler) throw new Error('Core antwortet nicht');
    return quellen.aufgaben;
  }),
}));

const { sammle } = await import('../services/heute/sammler.js');

const JETZT = new Date('2026-12-01T08:00:00Z');
const anna = { username: 'anna', roles: [], isAdmin: false };
const kontext = async () => ({}) as ContextTree;
const lauf = () => sammle({ auth: anna, kontext, jetzt: JETZT });

const aufgabe = (runId: number, e: Record<string, unknown> = {}) => ({
  runId,
  workflowId: 1,
  workflowName: 'Rechnungsfreigabe',
  nodeId: 'n1',
  type: 'approval',
  label: `Rechnung ${runId} freigeben`,
  message: null,
  pageSlug: 'freigaben',
  assignTo: null,
  startedBy: 'bert',
  waitingSince: '2026-11-29T10:00:00.000Z',
  dueAt: null,
  overdue: false,
  claimedBy: null,
  canAct: true,
  subject: null,
  ...e,
});
const notizbuch = {
  elementType: 'notebook',
  pageSlug: 'wissen',
  pageTitle: 'Wissen',
  config: {},
  dataSource: null,
};

beforeEach(() => {
  quellen.wartet = { apps: [], zugewiesen: [], anzahl: 0 };
  quellen.agenten = { verfuegbar: true, agentsEnabled: true, freigaben: [], laufen: [] };
  quellen.elemente = [];
  quellen.aufgaben = [];
  quellen.notizbuchFehler = false;
  quellen.zeitzone = null;
  quellen.spaeter = new Map();
});

describe('Heute: Einträge', () => {
  it('nichts da: leer, mit Tag und Zeitzone der Instanz', async () => {
    const h = await lauf();
    expect(h).toMatchObject({
      tag: '2026-12-01',
      zeitzone: 'Europe/Berlin',
      stand: JETZT.toISOString(),
      faellig: [],
      wartet: [],
      leer: true,
      quellen: { notizen: 'keine', agenten: true },
    });
  });

  it('eine Workflow-Aufgabe: Schlüssel aus dem Lauf, Ort aus App und Seite', async () => {
    quellen.wartet.apps = [
      { appId: 4, slug: 'dach', name: 'Dachdeckerei', vorlagen: [], aufgaben: [aufgabe(17)] },
    ];
    const h = await lauf();
    expect(h.faellig).toEqual([]);
    expect(h.wartet).toEqual([
      {
        schluessel: 'aufgabe:17',
        art: 'aufgabe',
        titel: 'Rechnung 17 freigeben',
        zusatz: 'Rechnungsfreigabe',
        ort: {
          appSlug: 'dach',
          appName: 'Dachdeckerei',
          pageSlug: 'freigaben',
          note: null,
          noteParam: null,
        },
        frist: null,
        dringlichkeit: null,
        seit: '2026-11-29T10:00:00.000Z',
      },
    ]);
    expect(h.leer).toBe(false);
  });

  it('die Frist zählt am Kalendertag der Instanz, nicht am UTC-Tag', async () => {
    // 23:30 UTC on Dec 1 is already Dec 2 in Berlin — so "soon", not "today".
    quellen.wartet.apps = [
      {
        appId: 4,
        slug: 'dach',
        name: 'Dachdeckerei',
        vorlagen: [],
        aufgaben: [
          aufgabe(1, { dueAt: '2026-12-01T23:30:00.000Z' }),
          aufgabe(2, { dueAt: '2026-12-01T15:00:00.000Z' }),
          aufgabe(3, { dueAt: '2026-12-01T07:00:00.000Z', overdue: true }),
          aufgabe(4, { dueAt: '2026-12-20T07:00:00.000Z' }),
        ],
      },
    ];
    const h = await lauf();
    expect(h.faellig.map((e) => [e.schluessel, e.dringlichkeit, e.frist])).toEqual([
      ['aufgabe:3', 'ueberfaellig', '2026-12-01'],
      ['aufgabe:2', 'heute', '2026-12-01'],
      ['aufgabe:1', 'bald', '2026-12-02'],
    ]);
    expect(h.wartet.map((e) => [e.schluessel, e.frist])).toEqual([['aufgabe:4', '2026-12-20']]);
  });

  it('eine namentlich zugewiesene Aufgabe ohne App führt in die Aufsicht', async () => {
    quellen.wartet.zugewiesen = [aufgabe(9)];
    expect((await lauf()).wartet[0]).toMatchObject({ schluessel: 'aufgabe:9', ort: null });
  });

  it('eine Vorlage läuft ab — das ist ihre Frist', async () => {
    quellen.wartet.apps = [
      {
        appId: 4,
        slug: 'dach',
        name: 'Dachdeckerei',
        aufgaben: [],
        vorlagen: [
          {
            id: 5,
            aktion: 'Zahlungserinnerung senden',
            vorgelegtVon: 'mcp:buero#3',
            erstelltAm: '2026-11-30T09:00:00.000Z',
            laeuftAbAm: '2026-12-03T09:00:00.000Z',
          },
        ],
      },
    ];
    expect((await lauf()).faellig).toEqual([
      {
        schluessel: 'vorlage:5',
        art: 'vorlage',
        titel: 'Zahlungserinnerung senden',
        zusatz: 'mcp:buero#3',
        ort: null,
        frist: '2026-12-03',
        dringlichkeit: 'bald',
        seit: '2026-11-30T09:00:00.000Z',
      },
    ]);
  });

  it('eine Freigabe eines Core-Agenten wartet nur auf den, der entscheiden darf', async () => {
    const freigabe = (id: string, darfEntscheiden: boolean) => ({
      id,
      requester: 'agent:mahnwesen',
      action_type: 'send_email',
      payload: { agent: 'mahnwesen', responsible: 'anna' },
      status: 'pending',
      decided_by: null,
      expires_at: null,
      created_at: '2026-11-30T12:00:00+00:00',
      result: null,
      darfEntscheiden,
    });
    quellen.agenten.freigaben = [freigabe('a1', true), freigabe('a2', false)];
    const h = await lauf();
    expect(h.wartet.map((e) => e.schluessel)).toEqual(['freigabe:a1']);
    expect(h.wartet[0]).toMatchObject({ titel: 'send_email', zusatz: 'mahnwesen', ort: null });
  });

  it('Aufgaben aus Notizen: Schlüssel aus Notiz und Wortlaut, Ziel ist die Notiz im Notizbuch', async () => {
    quellen.elemente = [notizbuch];
    quellen.aufgaben = [
      {
        id: 'n-1',
        title: 'Baustelle Müller',
        folder: null,
        line: 4,
        text: 'Gerüst bestellen 📅 2026-11-30',
      },
      {
        id: 'n-1',
        title: 'Baustelle Müller',
        folder: null,
        line: 9,
        text: 'Abnahme vorbereiten @bert',
      },
      { id: 'n-2', title: 'Büro', folder: null, line: 1, text: 'Angebot nachfassen @anna' },
    ];
    const h = await lauf();
    expect(h.faellig).toMatchObject([
      {
        art: 'notiz',
        titel: 'Gerüst bestellen',
        zusatz: 'Baustelle Müller',
        frist: '2026-11-30',
        dringlichkeit: 'ueberfaellig',
        // Without a specification on the element, the notebook reads `note`.
        ort: { appSlug: 'dach', pageSlug: 'wissen', note: 'n-1', noteParam: 'note' },
      },
    ]);
    expect(h.wartet).toMatchObject([
      { art: 'notiz', titel: 'Angebot nachfassen', ort: { note: 'n-2' } },
    ]);
    expect(h.faellig[0]!.schluessel).toMatch(/^notiz:n-1:[0-9a-f]{12}$/);
    expect(h.quellen.notizen).toBe('ok');

    // If the line moves, the key stays — it depends on the wording, not on the line number.
    const vorher = h.faellig[0]!.schluessel;
    quellen.aufgaben = [
      {
        id: 'n-1',
        title: 'Baustelle Müller',
        folder: null,
        line: 40,
        text: 'Gerüst bestellen 📅 2026-11-30',
      },
    ];
    expect((await lauf()).faellig[0]!.schluessel).toBe(vorher);
  });

  it('der Link nennt den Parameter, den dieses Notizbuch liest — nicht jedes liest `note`', async () => {
    // The "Wissen" (Knowledge) app of the instance: `noteParam: note_id`. With `?note=` the link ended up in the
    // notebook, but at a different note (acceptance test 2026-11-29).
    quellen.elemente = [{ ...notizbuch, config: { noteParam: 'note_id' } }];
    quellen.aufgaben = [
      { id: 'n-1', title: 'Büro', folder: null, line: 1, text: 'Angebot nachfassen @anna' },
    ];
    expect((await lauf()).wartet[0]!.ort).toEqual({
      appSlug: 'dach',
      appName: 'Dachdeckerei',
      pageSlug: 'wissen',
      note: 'n-1',
      noteParam: 'note_id',
    });
  });

  it('antwortet das Wissen nicht, bleibt die Seite — und sagt, was fehlt', async () => {
    quellen.elemente = [notizbuch];
    quellen.notizbuchFehler = true;
    quellen.wartet.zugewiesen = [aufgabe(9)];
    const h = await lauf();
    expect(h.quellen.notizen).toBe('nicht-erreichbar');
    expect(h.wartet.map((e) => e.schluessel)).toEqual(['aufgabe:9']);
  });

  it('ohne Core: der Stand der Quellen sagt es', async () => {
    quellen.agenten = { verfuegbar: false, agentsEnabled: true, freigaben: [], laufen: [] };
    expect((await lauf()).quellen.agenten).toBe(false);
  });
});

describe('Heute: „später“ (ADR 0558)', () => {
  it('Zurückgestelltes steht nur in seiner Liste — mit dem Tag, an dem es wiederkommt', async () => {
    quellen.wartet.apps = [
      {
        appId: 4,
        slug: 'dach',
        name: 'Dachdeckerei',
        vorlagen: [],
        aufgaben: [
          aufgabe(17, { dueAt: '2026-11-28T09:00:00.000Z', overdue: true }),
          aufgabe(18),
        ],
      },
    ];
    quellen.spaeter = new Map([['aufgabe:17', '2026-12-02']]);
    const h = await lauf();
    expect(h.faellig).toEqual([]);
    expect(h.wartet.map((e) => e.schluessel)).toEqual(['aufgabe:18']);
    expect(h.zurueckgestellt).toEqual([
      expect.objectContaining({
        schluessel: 'aufgabe:17',
        dringlichkeit: 'ueberfaellig',
        bis: '2026-12-02',
      }),
    ]);
    expect(h.leer).toBe(false);
  });

  it('ist alles zurückgestellt, liegt nichts an — die Zustellung hat nichts zu sagen', async () => {
    quellen.wartet.apps = [
      { appId: 4, slug: 'dach', name: 'Dachdeckerei', vorlagen: [], aufgaben: [aufgabe(17)] },
    ];
    quellen.spaeter = new Map([['aufgabe:17', '2026-12-08']]);
    const h = await lauf();
    expect(h.leer).toBe(true);
    expect(h.zurueckgestellt).toHaveLength(1);
    const { zusammenfassung } = await import('../services/heute/zusammenfassung.js');
    expect(zusammenfassung(h)).toBeNull();
  });

  it('ein Schlüssel ohne Eintrag stellt nichts zurück', async () => {
    quellen.wartet.apps = [
      { appId: 4, slug: 'dach', name: 'Dachdeckerei', vorlagen: [], aufgaben: [aufgabe(18)] },
    ];
    quellen.spaeter = new Map([['aufgabe:99', '2026-12-02']]);
    const h = await lauf();
    expect(h.wartet).toHaveLength(1);
    expect(h.zurueckgestellt).toEqual([]);
  });
});
