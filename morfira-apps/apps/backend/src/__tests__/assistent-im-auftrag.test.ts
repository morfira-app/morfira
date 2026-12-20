import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The personal assistant in Morfira (ADR 0546, Core ADR-094). The promises on which access on
 * behalf of a person rests are demonstrated:
 *
 * 1. It **may do nothing itself**: without a named person it shows only the tool list — no
 *    tool call, no app.
 * 2. It applies **only in the Docker network** and only as long as the operator allows the assistant.
 * 3. With a person, what **they** may do applies — read only (no `actions:invoke`), they themselves are
 *    the responsible person.
 * 4. Only **someone who has an assistant that is allowed to work** can be named: set up, not
 *    paused, account not locked, sessions not ended after setup, heartbeat in
 *    the last 30 days.
 * 5. Setting up derives the agent in Core and is repeatable; connecting renews the one
 *    token.
 */

let clientRow: Record<string, unknown> | undefined;
let schalter: Record<string, string> = {};
let konto: { locked: boolean } | undefined;
let assistent: Record<string, unknown> | undefined;
let rolle: string | null = 'viewer';
const geschrieben: Array<{ sql: string; params: unknown[] }> = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (/^\s*(INSERT|UPDATE|DELETE)/.test(s)) {
    geschrieben.push({ sql: s, params: params ?? [] });
    if (s.includes('INSERT INTO app.assistent')) {
      assistent = {
        person: params?.[0],
        agent: params?.[1],
        eingerichtet_am: new Date(),
        pausiert: false,
        zuletzt_gesehen: new Date(),
      };
    }
    if (s.includes('DELETE FROM app.assistent')) assistent = undefined;
    return { rows: [], rowCount: 1 };
  }
  if (s.includes('FROM app.oauth_token')) return { rows: [] };
  if (s.includes('FROM app.mcp_client')) return { rows: clientRow ? [clientRow] : [] };
  if (s.includes('FROM app.instance_setting')) {
    const key = String(params?.[0] ?? '');
    return { rows: key in schalter ? [{ value: schalter[key] }] : [] };
  }
  if (s.includes('FROM app.user_account')) return { rows: konto ? [konto] : [] };
  if (s.includes('FROM app.assistent')) return { rows: assistent ? [assistent] : [] };
  if (s.includes('FROM app.application_user_role')) return { rows: rolle ? [{ role: rolle }] : [] };
  if (s.includes('FROM app.application WHERE slug')) return { rows: [{ id: 1 }] };
  if (s.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: 'true' }] };
  return { rows: [] };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const coreAufrufe: Array<{ pfad: string; o: Record<string, unknown> }> = [];
let coreAntwort: (pfad: string, o: Record<string, unknown>) => unknown = () => ({});
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  coreAgenten: vi.fn(async (pfad: string, o: Record<string, unknown> = {}) => {
    coreAufrufe.push({ pfad, o });
    return coreAntwort(pfad, o);
  }),
}));

const { resolveMcpClient, hashToken, personAusKopf } = await import('../mcp/client.js');
const { resolveOptInApp } = await import('../mcp/opt-in.js');
const { nurEntdecken } = await import('../routes/mcp.js');
const { ruhtWeil } = await import('../services/assistent-zugang.js');
const { agentName, anschliessen, einrichten, entfernen, VORLAGE, SERVER } =
  await import('../services/assistent.js');
const { revokeUserSessions, resetRevocationCache } =
  await import('../services/auth/revoked-tokens.js');
const { ASSISTENT_LEBENSZEICHEN_TAGE, ASSISTENT_SCOPES } = await import('@morfira/zod-schemas');
const { AppError } = await import('../middleware/error-handler.js');

const TOKEN = 'kern-token-im-auftrag';
const zugang = () => ({
  id: 7,
  name: 'core-im-auftrag',
  scopes: ['records:write', 'actions:invoke'], // what is in the row does not count
  app_ids: [],
  fachrolle: null,
  verantwortlich: 'root',
  besitzer: null,
  created_at: new Date(),
  im_auftrag: true,
});
const eingerichtet = (extra: Record<string, unknown> = {}) => ({
  person: 'anna',
  agent: 'anna-assistent',
  eingerichtet_am: new Date(Date.now() - 86_400_000),
  pausiert: false,
  zuletzt_gesehen: new Date(),
  ...extra,
});
const anmelden = (endUser?: string, viaProxy = false) =>
  resolveMcpClient(`Bearer ${TOKEN}`, { viaProxy, endUser });

beforeEach(() => {
  clientRow = zugang();
  schalter = { 'assistent.erlaubt': 'true' };
  konto = undefined;
  assistent = eingerichtet();
  rolle = 'viewer';
  geschrieben.length = 0;
  coreAufrufe.length = 0;
  coreAntwort = () => ({});
  queryMock.mockClear();
  resetRevocationCache();
});

describe('Der Zugang im Auftrag darf selbst nichts', () => {
  it('ohne genannte Person: nur zum Entdecken — keine Person, keine App', async () => {
    const c = await anmelden();
    expect(c).toMatchObject({ imAuftrag: true, person: null, verantwortlich: null });
    expect(await resolveOptInApp('dach', c!)).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('die Route lässt ohne Person nur Verbindungsaufbau und Werkzeugliste durch', () => {
    expect(nurEntdecken({ method: 'initialize' })).toBe(true);
    expect(nurEntdecken({ method: 'tools/list' })).toBe(true);
    expect(nurEntdecken([{ method: 'notifications/initialized' }])).toBe(true);
    expect(nurEntdecken({ method: 'tools/call', params: { name: 'apps_query_view' } })).toBe(false);
    expect(nurEntdecken([{ method: 'tools/list' }, { method: 'tools/call' }])).toBe(false);
    expect(nurEntdecken({})).toBe(false);
    expect(nurEntdecken(null)).toBe(false);
    expect(nurEntdecken([])).toBe(false);
  });

  it('gilt nie über den Proxy — ein Token, das für jede Person spricht, bleibt im Docker-Netz', async () => {
    expect(await anmelden('anna', true)).toBeNull();
    expect(await anmelden(undefined, true)).toBeNull();
  });

  it('gilt nicht, wenn der Betreiber den Assistenten nicht erlaubt — auch nicht zum Entdecken', async () => {
    schalter = {};
    expect(await anmelden('anna')).toBeNull();
    expect(await anmelden()).toBeNull();
    // The switch for foreign agents has nothing to do with it (spike V1, F2).
    schalter = { 'mcp.persoenliche_zugaenge': 'true' };
    expect(await anmelden('anna')).toBeNull();
  });
});

describe('Mit Person gilt, was sie darf — nur lesend', () => {
  it('trägt die Person, sie verantwortet, und es gibt kein actions:invoke', async () => {
    const c = await anmelden('anna');
    expect(c).toMatchObject({ person: 'anna', verantwortlich: 'anna', imAuftrag: true });
    expect(c!.scopes).toEqual([...ASSISTENT_SCOPES]);
    expect(c!.scopes).not.toContain('actions:invoke');
    expect(c!.scopes).not.toContain('records:write');
    expect(c!.fachrolle).toBeNull();
  });

  it('kommt nur in Apps, in denen die Person eine Rolle hat', async () => {
    const c = await anmelden('anna');
    expect(await resolveOptInApp('dach', c!)).toEqual({ ok: true, id: 1 });
    rolle = null;
    // It stays closed; the list of the person's own apps travels along (ADR 0563, H10).
    expect(await resolveOptInApp('dach', c!)).toMatchObject({ ok: false, reason: 'forbidden' });
  });

  it('liest den Namen prozent-kodiert, wie der Core ihn schickt', () => {
    expect(personAusKopf('j%C3%BCrgen%20m%C3%BCller')).toBe('jürgen müller');
    expect(personAusKopf(' anna ')).toBe('anna');
    expect(personAusKopf('')).toBeNull();
    expect(personAusKopf(undefined)).toBeNull();
    expect(personAusKopf('%E0%A4%A')).toBeNull(); // kaputt kodiert: lieber niemand
  });
});

describe('Genannt werden kann nur, wer einen Assistenten hat, der arbeiten darf', () => {
  it('nicht eingerichtet', async () => {
    assistent = undefined;
    expect(await anmelden('anna')).toBeNull();
  });

  it('pausiert', async () => {
    assistent = eingerichtet({ pausiert: true });
    expect(await anmelden('anna')).toBeNull();
  });

  it('Konto gesperrt', async () => {
    konto = { locked: true };
    expect(await anmelden('anna')).toBeNull();
  });

  it('Sitzungen nach dem Einrichten beendet — danach neu eingerichtet gilt er wieder', async () => {
    await revokeUserSessions('anna', 'admin');
    expect(await anmelden('anna')).toBeNull();
    assistent = eingerichtet({ eingerichtet_am: new Date(Date.now() + 5_000) });
    expect(await anmelden('anna')).not.toBeNull();
  });

  it('kein Lebenszeichen seit 30 Tagen', async () => {
    const still = (tage: number) => new Date(Date.now() - tage * 86_400_000);
    assistent = eingerichtet({ zuletzt_gesehen: still(ASSISTENT_LEBENSZEICHEN_TAGE + 1) });
    expect(await anmelden('anna')).toBeNull();
    assistent = eingerichtet({ zuletzt_gesehen: still(ASSISTENT_LEBENSZEICHEN_TAGE - 1) });
    expect(await anmelden('anna')).not.toBeNull();
  });

  it('nennt den Grund (rein, für die Anzeige)', () => {
    const jetzt = new Date();
    const lage = { gesperrt: false, sitzungenBeendet: false, jetzt };
    const z = eingerichtet() as never;
    expect(ruhtWeil(null, lage)).toBe('nicht-eingerichtet');
    expect(ruhtWeil(z, lage)).toBeNull();
    expect(ruhtWeil(z, { ...lage, gesperrt: true })).toBe('gesperrt');
    expect(ruhtWeil(z, { ...lage, sitzungenBeendet: true })).toBe('sitzungen-beendet');
  });
});

describe('Ein gewöhnlicher Zugang nimmt keine Person aus dem Kopf', () => {
  it('ein Zugang eines Projekts bleibt, was er war — X-End-User ändert nichts', async () => {
    clientRow = {
      ...zugang(),
      im_auftrag: false,
      scopes: ['records:read'],
      verantwortlich: 'chef',
    };
    const c = await anmelden('anna');
    expect(c).toMatchObject({ person: null, verantwortlich: 'chef' });
    expect(c!.imAuftrag).toBeUndefined();
  });
});

describe('Einrichten und Anschließen', () => {
  it('der Name des Agenten trägt die Person', () => {
    expect(agentName('Anna.Schmidt')).toBe('anna-schmidt-assistent');
    expect(agentName('jürgen@firma.de')).toBe('j-rgen-firma-de-assistent');
  });

  it('richtet ein: leitet im Core aus der Vorlage ab und merkt sich den Agenten — zweimal ändert nichts', async () => {
    assistent = undefined;
    const zeile = await einrichten('anna');
    expect(zeile.agent).toBe('anna-assistent');
    expect(coreAufrufe).toHaveLength(1);
    expect(coreAufrufe[0]!.pfad).toBe(`/agents/${VORLAGE}/personal`);
    expect(coreAufrufe[0]!.o).toMatchObject({
      method: 'POST',
      body: { name: 'anna-assistent', owner: 'anna' },
      person: 'anna',
    });
    await einrichten('anna');
    expect(coreAufrufe).toHaveLength(1);
  });

  it('richtet nicht ein, wenn der Betreiber es nicht erlaubt', async () => {
    schalter = {};
    assistent = undefined;
    await expect(einrichten('anna')).rejects.toMatchObject({ code: 'FEATURE_DISABLED' });
    expect(coreAufrufe).toHaveLength(0);
  });

  it('nimmt einen vorhandenen Agenten nur, wenn er der Person gehört', async () => {
    assistent = undefined;
    const gibtEsSchon = () => {
      throw new AppError(409, 'CORE_AGENT_ERROR', 'exists', { coreCode: 'AGENT_EXISTS' });
    };
    coreAntwort = (pfad) =>
      pfad.endsWith('/personal')
        ? gibtEsSchon()
        : { agents: [{ name: 'anna-assistent', owner: 'bernd' }] };
    await expect(einrichten('anna')).rejects.toMatchObject({ code: 'CORE_AGENT_ERROR' });
    expect(assistent).toBeUndefined();
    coreAntwort = (pfad) =>
      pfad.endsWith('/personal')
        ? gibtEsSchon()
        : { agents: [{ name: 'anna-assistent', owner: 'anna' }] };
    await expect(einrichten('anna')).resolves.toMatchObject({ agent: 'anna-assistent' });
  });

  it('entfernt erst die Zeile, dann den Agenten — auch wenn der Core nicht antwortet', async () => {
    coreAntwort = () => {
      throw new Error('Core weg');
    };
    expect(await entfernen('anna')).toBe(true);
    expect(assistent).toBeUndefined();
    expect(await entfernen('anna')).toBe(false);
  });

  it('schließt an: entzieht den alten Zugang, legt einen neuen an und gibt dem Core das Token einmal', async () => {
    coreAntwort = () => ({ tools: ['a', 'b', 'c'] });
    expect(await anschliessen('root')).toEqual({ werkzeuge: 3 });
    const [entzogen, angelegt] = geschrieben;
    expect(entzogen!.sql).toContain('im_auftrag = true AND revoked_at IS NULL');
    expect(angelegt!.sql).toContain('INSERT INTO app.mcp_client');
    expect(angelegt!.params[2]).toBe('root');
    const body = coreAufrufe[0]!.o['body'] as Record<string, unknown>;
    expect(coreAufrufe[0]!.pfad).toBe('/on-behalf-server');
    expect(body).toMatchObject({ server: SERVER, agents: [VORLAGE] });
    expect(String(body['endpoint'])).toMatch(/\/mcp$/);
    // What is stored is the hash of the token that Core received — never the token.
    expect(angelegt!.params[1]).toBe(hashToken(String(body['token'])));
    expect(JSON.stringify(geschrieben)).not.toContain(String(body['token']));
  });
});
