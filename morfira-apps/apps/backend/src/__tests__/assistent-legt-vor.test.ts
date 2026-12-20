import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Guard for ADR 0562 (Core ADR-104): **the assistant proposes, the person approves.**
 *
 *  - The access on behalf of a person gets only the proposing tools — never `apps_run_action` or
 *    `apps_rollback_run`; every action, even one that would otherwise run immediately, goes through the proposal.
 *  - `apps_propose_action` carries the marker `_meta["morfira/vorlage"]` (Core spares itself
 *    the second approval).
 *  - The proposal names the person, their wording and the taint — from the run's headers.
 *  - Only the person can see and decide (E21).
 *  - After an update Apps re-reads the tools at Core.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));
vi.mock('../services/ai/ai-runs.js', () => ({
  startAiRun: vi.fn().mockResolvedValue(77),
  finishAiRun: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../services/app-variables.js', () => ({ applyAppVariables: vi.fn() }));

const STORNO = {
  id: 12,
  name: 'Rechnung stornieren',
  risk: { level: 'confirm', reasons: [{ kind: 'notify' }] },
  params: [{ key: 're_nr', label: 'Rechnungsnummer', type: 'text', required: true }],
  paramsUsed: ['re_nr'],
};
const BEZAHLT = {
  id: 11,
  name: 'Rechnung als bezahlt markieren',
  risk: { level: 'autonomous', reasons: [] },
  params: [{ key: 're_nr', label: 'Rechnungsnummer', type: 'text', required: true }],
  paramsUsed: ['re_nr'],
};
vi.mock('../services/assistant/aktionen.js', async (orig) => ({
  ...(await orig<typeof import('../services/assistant/aktionen.js')>()),
  angeboteneAktionen: vi.fn(async () => ({ ausfuehrbar: [STORNO, BEZAHLT], nurUeberDieSeite: [] })),
  anwenderAktionen: vi.fn(async () => ({ ausfuehrbar: [STORNO, BEZAHLT], nurUeberDieSeite: [] })),
}));
vi.mock('../mcp/opt-in.js', async (orig) => ({
  ...(await orig<typeof import('../mcp/opt-in.js')>()),
  resolveOptInApp: vi.fn(async () => ({ ok: true, id: 5 })),
}));
vi.mock('../mcp/person.js', async (orig) => ({
  ...(await orig<typeof import('../mcp/person.js')>()),
  stufeDerPerson: vi.fn(async () => 'editor'),
  sichtDerPerson: vi.fn(async () => 'alle'),
}));
const coreAufrufe: string[] = [];
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  coreAgenten: vi.fn(async (pfad: string) => {
    coreAufrufe.push(pfad);
    return { tools: ['mcp_morfira_apps_propose_action'] };
  }),
}));

const { proposeActionTool, runActionTool, rollbackRunTool, listActionsTool, legtNurVor } =
  await import('../mcp/action-tools.js');
const { laufAusKoepfen } = await import('../mcp/client.js');
const { frageMitKontext } = await import('../services/assistent-gespraech.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');
const { offeneVorlagen, vorlageEntscheiden } = await import('../services/vorlagen.js');
const { werkzeugeNeuEinlesen } = await import('../services/assistent.js');

const IM_AUFTRAG = {
  id: 7,
  name: 'core-im-auftrag',
  scopes: ['sources:read', 'records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'anna',
  person: 'anna',
  imAuftrag: true as const,
  lauf: { auftrag: 'Leg bitte die zweite Mahnung an.', befleckt: ['werkzeug:x'] },
};

const zeile = (over: Record<string, unknown> = {}) => ({
  id: 9,
  app_id: 5,
  action_id: 12,
  aktion_name: 'Rechnung stornieren',
  params: { re_nr: 'R1' },
  begruendung: null,
  vorgelegt_von: 'assistent:anna',
  zugang_verantwortlich: 'anna',
  stand: 'wartet',
  erstellt_am: new Date(),
  laeuft_ab_am: new Date(Date.now() + 86_400_000),
  entschieden_von: null,
  entschieden_am: null,
  kommentar: null,
  lauf_id: null,
  ergebnis: null,
  fuer_person: 'anna',
  auftrag: 'Leg bitte die zweite Mahnung an.',
  befleckt: ['werkzeug:x'],
  ...over,
});

let schalter: Record<string, string> = {};
let zugangDa = true;
beforeEach(() => {
  coreAufrufe.length = 0;
  schalter = { 'assistent.erlaubt': 'true' };
  zugangDa = true;
  queryMock.mockReset().mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes('INSERT INTO app.aktion_vorlage')) return { rows: [zeile()], rowCount: 1 };
    if (sql.includes('FROM app.aktion_vorlage')) return { rows: [zeile()], rowCount: 1 };
    if (sql.includes('FROM app.instance_setting')) {
      const key = String(params?.[0] ?? '');
      return { rows: key in schalter ? [{ value: schalter[key] }] : [] };
    }
    if (sql.includes('FROM app.mcp_client'))
      return { rows: zugangDa ? [{}] : [], rowCount: zugangDa ? 1 : 0 };
    return { rows: [], rowCount: 0 };
  });
});

const text = (r: { content: Array<{ text: string }> }) => r.content[0]!.text;

describe('Der Zugang im Auftrag legt nur vor', () => {
  it('bekommt die vorlegenden Werkzeuge, nie Ausführen oder Zurücknehmen', () => {
    for (const person of ['anna', null]) {
      const server = buildAppsMcpServer({ ...IM_AUFTRAG, person } as never);
      const tools = (
        server as unknown as {
          _registeredTools: Record<string, { _meta?: Record<string, unknown> }>;
        }
      )._registeredTools;
      expect(Object.keys(tools)).toEqual(
        expect.arrayContaining([
          'apps_list_actions',
          'apps_propose_action',
          'apps_get_proposal',
          'apps_list_proposals',
        ])
      );
      expect(tools).not.toHaveProperty('apps_run_action');
      expect(tools).not.toHaveProperty('apps_rollback_run');
      expect(tools['apps_propose_action']!._meta).toEqual({ 'morfira/vorlage': true });
    }
    expect(legtNurVor(IM_AUFTRAG as never)).toBe(true);
  });

  it('auch direkt gerufen führt er nichts aus und nimmt nichts zurück', async () => {
    const lauf = await runActionTool({ app: 'buero', actionId: 11 }, IM_AUFTRAG as never);
    expect(lauf.isError).toBe(true);
    expect(text(lauf)).toContain('apps_propose_action');
    const zurueck = await rollbackRunTool({ app: 'buero', runId: 3 }, IM_AUFTRAG as never);
    expect(zurueck.isError).toBe(true);
  });

  it('listet jede Aktion als vorzulegen — auch eine, die sonst sofort liefe', async () => {
    const r = JSON.parse(text(await listActionsTool({ app: 'buero' }, IM_AUFTRAG as never)));
    expect(r.actions).toEqual([]);
    const ids = (r.onlyInUi as Array<{ actionId?: number }>).map((a) => a.actionId);
    expect(ids).toEqual(expect.arrayContaining([11, 12]));
  });
});

describe('Die Vorlage trägt Person, Wortlaut und Befleckung', () => {
  it('aus dem Lauf, nicht aus den Argumenten', async () => {
    const r = await proposeActionTool(
      { app: 'buero', actionId: 11, params: { re_nr: 'R1' } },
      IM_AUFTRAG as never
    );
    expect(r.isError).toBeFalsy();
    // Where the person approves (ADR 0563, H8): oversight — in the hint to the assistant and as the
    // link of the notification.
    expect(JSON.parse(text(r)).hinweis).toContain('Aufsicht');
    expect(text(r)).not.toContain('Meine Aufgaben');
    const meldung = queryMock.mock.calls.find(([s]) =>
      String(s).includes('INSERT INTO app.application_notification')
    )!;
    expect(meldung[1]).toEqual(
      expect.arrayContaining([
        'Ihr Assistent legt „Rechnung als bezahlt markieren“ zur Freigabe vor — in der Aufsicht.',
        JSON.stringify({ url: '/aufsicht' }),
      ])
    );
    const insert = queryMock.mock.calls.find(([s]) =>
      String(s).includes('INSERT INTO app.aktion_vorlage')
    )!;
    expect(insert[1]).toEqual(
      expect.arrayContaining([
        'assistent:anna',
        'anna',
        'Leg bitte die zweite Mahnung an.',
        ['werkzeug:x'],
      ])
    );
  });

  it('liest die Kopfzeilen des Core — Angabe von Morfira abgeschnitten, Unsinn verworfen', () => {
    // Built exactly as the bar sends it: the real statement and language line, not a hand-written copy.
    const wortlaut = frageMitKontext(
      'Mahne RE-2026-0098.',
      { app: { slug: 'dach', name: 'Dachdeckerei' } },
      { jetzt: new Date('2026-12-08T09:00:00Z'), zone: 'Europe/Berlin' },
      'de'
    );
    expect(wortlaut).toContain('[Note from Morfira');
    const kopf = Buffer.from(wortlaut, 'utf8').toString('base64url');
    expect(
      laufAusKoepfen(
        kopf,
        'verlauf,werkzeug%3Amcp_morfira_x',
        '3F2B9C1E-0000-4000-8000-ABCDEF012345'
      )
    ).toEqual({
      auftrag: 'Mahne RE-2026-0098.',
      befleckt: ['verlauf', 'werkzeug:mcp_morfira_x'],
      // The run's identifier (ADR 0569) — only in the form that Core assigns.
      runId: '3f2b9c1e-0000-4000-8000-abcdef012345',
    });
    expect(laufAusKoepfen(undefined, 'a b,<script>,ok', "x'; DROP")).toEqual({
      auftrag: null,
      befleckt: ['ok'],
      runId: null,
    });
    expect(laufAusKoepfen(undefined, '%E0%A4%A')).toEqual({
      auftrag: null,
      befleckt: [],
      runId: null,
    });
  });
});

describe('Freigeben kann nur die Person (E21)', () => {
  const fritz = { username: 'fritz', isAdmin: true };
  const anna = { username: 'anna', isAdmin: false };

  it('jemand anderes sieht die Vorlage nicht und entscheidet sie nicht', async () => {
    expect(await offeneVorlagen(5, fritz)).toEqual([]);
    await expect(vorlageEntscheiden(5, 9, fritz, 'ablehnen', null)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('die Person sieht sie — mit Wortlaut und Befleckung', async () => {
    const [v] = await offeneVorlagen(5, anna);
    expect(v).toMatchObject({
      fuerPerson: 'anna',
      auftrag: 'Leg bitte die zweite Mahnung an.',
      befleckt: ['werkzeug:x'],
    });
  });
});

describe('Nach einem Update liest Apps die Werkzeuge neu ein', () => {
  it('beim Core, ohne neues Token', async () => {
    expect(await werkzeugeNeuEinlesen()).toEqual({ werkzeuge: 1 });
    expect(coreAufrufe).toEqual(['/on-behalf-server/morfira/discover']);
  });

  it('nicht, wenn der Assistent nicht erlaubt ist oder kein Zugang besteht', async () => {
    schalter = {};
    expect(await werkzeugeNeuEinlesen()).toBeNull();
    schalter = { 'assistent.erlaubt': 'true' };
    zugangDa = false;
    expect(await werkzeugeNeuEinlesen()).toBeNull();
    expect(coreAufrufe).toEqual([]);
  });
});
