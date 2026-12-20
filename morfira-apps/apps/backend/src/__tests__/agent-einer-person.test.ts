import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * A person's agent (ADR 0423): “Ms. X's agent may do what
 * Ms. X may do.” The promises it rests on are demonstrated:
 *
 * 1. A personal access has **no rights of its own** — fixed tools, no role,
 *    the person themselves is responsible, whatever the row says.
 * 2. It **expires with its person**: operator's switch off, account locked, “end
 *    sessions” after creation (E17/E18).
 * 3. It **reads only what her pages show**, and no table whose source filters by her (E15).
 * 4. It **never acts as a manager** (E16), and without a role in the app it does not get in.
 */

let clientRow: Record<string, unknown> | undefined;
let schalter: string | null = 'true';
let konto: { locked: boolean } | undefined;
let rolle: string | null = 'editor';
const auditInserts: unknown[][] = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.mcp_client')) return { rows: clientRow ? [clientRow] : [] };
  if (s.includes('UPDATE app.mcp_client')) return { rows: [] };
  if (s.includes('FROM app.instance_setting')) {
    return { rows: schalter === null ? [] : [{ value: schalter }] };
  }
  if (s.includes('FROM app.user_account')) return { rows: konto ? [konto] : [] };
  if (s.includes('FROM app.application_user_role')) {
    return { rows: rolle ? [{ role: rolle }] : [] };
  }
  if (s.includes('FROM app.application WHERE slug')) {
    return { rows: params?.[0] === 'fremd' ? [] : [{ id: 1 }] };
  }
  if (s.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: 'true' }] };
  if (s.includes('INSERT INTO app.audit_log')) {
    auditInserts.push(params ?? []);
    return { rows: [] };
  }
  if (s.includes('JOIN app.application_record_schema')) {
    return {
      rows: [{ db_schema: 'demo', collection: 'auftraege', fields: [], key_field: null }],
    };
  }
  if (s.includes('FROM "demo"."auftraege"')) {
    return {
      rows: [{ record_key: 'a1', data: {}, created_at: new Date(), updated_at: new Date() }],
    };
  }
  return { rows: [] };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The person's pages: what an element shows is decided by the read boundary (E15).
let elemente: Array<Record<string, unknown>> = [];
vi.mock('../services/seitenrecht/elemente.js', () => ({
  elementeDerSeiten: vi.fn(async () => elemente),
}));
// The person's view: a locked page, so that it differs from “all” (project access).
const SICHT_DER_PERSON = { gesperrt: new Set([5]) };
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<object>()),
  sichtbareSeiten: vi.fn(async () => SICHT_DER_PERSON),
}));

// What the action catalog gets from the boundary (view and level check).
const angeboteneAufrufe: Array<{ darf: (r: string) => boolean; sicht: unknown }> = [];
vi.mock('../services/assistant/aktionen.js', async (orig) => ({
  ...(await orig<object>()),
  angeboteneAktionen: vi.fn(
    async (_appId: number, darf: (r: string) => boolean, sicht: unknown) => {
      angeboteneAufrufe.push({ darf, sicht });
      return { ausfuehrbar: [], nurUeberDieSeite: [] };
    }
  ),
}));

// With which context a view is read — it decides on `${user.*}` filters.
const ansichtAufrufe: Array<{ context: { user: Record<string, unknown> }; sicht: unknown }> = [];
vi.mock('../services/assistant/query-view.js', async (orig) => ({
  ...(await orig<object>()),
  queryView: vi.fn(async (_a: number, args: { view: string }, context: never, sicht: unknown) => {
    ansichtAufrufe.push({ context, sicht });
    return { view: args.view, page: { slug: 's' }, total: 0, rows: [], truncated: false };
  }),
}));

const { resolveMcpClient, hashToken } = await import('../mcp/client.js');
const { queryViewTool } = await import('../mcp/view-tools.js');
const { darfAlsPerson, personenTabellenAus } = await import('../mcp/person.js');
const { queryRecordsTool } = await import('../mcp/read-tools.js');
const { resolveOptInApp } = await import('../mcp/opt-in.js');
const { mcpAktionen } = await import('../mcp/action-tools.js');
const { revokeUserSessions, resetRevocationCache } =
  await import('../services/auth/revoked-tokens.js');
const { nenntIdentitaet } = await import('@morfira/token-resolver');

const PERSON = {
  id: 21,
  name: 'copilot',
  scopes: ['sources:read', 'records:read', 'connectors:read', 'actions:invoke'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'erika',
  person: 'erika',
};

function element(collection: string, filter?: string): Record<string, unknown> {
  return {
    id: 1,
    pageId: 1,
    pageSlug: 's',
    pageTitle: 'S',
    elementType: 'table',
    refName: null,
    config: {},
    dataSource: {
      type: 'record',
      collection,
      ...(filter ? { filters: { bearbeiter: filter } } : {}),
    },
  };
}

beforeEach(() => {
  clientRow = undefined;
  schalter = 'true';
  konto = undefined;
  rolle = 'editor';
  elemente = [];
  angeboteneAufrufe.length = 0;
  ansichtAufrufe.length = 0;
  auditInserts.length = 0;
  queryMock.mockClear();
  resetRevocationCache();
});

describe('Anmeldung eines persönlichen Zugangs', () => {
  const zeile = (extra: Record<string, unknown> = {}) => ({
    id: 21,
    name: 'copilot',
    // What is in the row does not count: a personal access carries the person's permissions.
    scopes: ['connectors:read', 'records:write'],
    app_ids: [],
    fachrolle: 'disponent',
    verantwortlich: 'jemand-anderes',
    besitzer: 'erika',
    created_at: new Date(Date.now() - 60_000),
    ...extra,
  });

  it('trägt feste Werkzeuge, keine Fachrolle, und die Person steht selbst ein', async () => {
    clientRow = zeile();
    const client = await resolveMcpClient('Bearer geheim');
    expect(client).toEqual({
      id: 21,
      name: 'copilot',
      scopes: ['sources:read', 'records:read', 'actions:invoke'],
      appIds: [],
      fachrolle: null,
      verantwortlich: 'erika',
      person: 'erika',
    });
    expect(
      queryMock.mock.calls.some(([, p]) => (p as unknown[])?.[0] === hashToken('geheim'))
    ).toBe(true);
  });

  it('gilt nicht, solange der Betreiber persönliche Zugänge nicht erlaubt (E17)', async () => {
    clientRow = zeile();
    schalter = null;
    expect(await resolveMcpClient('Bearer geheim')).toBeNull();
    schalter = 'false';
    expect(await resolveMcpClient('Bearer geheim')).toBeNull();
  });

  it('erlischt mit einem gesperrten Konto (E18)', async () => {
    clientRow = zeile();
    konto = { locked: true };
    expect(await resolveMcpClient('Bearer geheim')).toBeNull();
    konto = { locked: false };
    expect(await resolveMcpClient('Bearer geheim')).not.toBeNull();
  });

  it('erlischt mit „Sitzungen beenden“ — ein danach angelegter gilt wieder', async () => {
    clientRow = zeile();
    await revokeUserSessions('erika', 'admin');
    expect(await resolveMcpClient('Bearer geheim')).toBeNull();
    clientRow = zeile({ created_at: new Date(Date.now() + 1000) });
    expect(await resolveMcpClient('Bearer geheim')).not.toBeNull();
  });

  it('Gegenprobe: ein Projekt-Zugang behält seine Scopes und hat keine Person', async () => {
    clientRow = zeile({ besitzer: null, fachrolle: null, scopes: ['records:read'] });
    schalter = null;
    const client = await resolveMcpClient('Bearer geheim');
    expect(client?.person).toBeNull();
    expect(client?.scopes).toEqual(['records:read']);
  });
});

describe('Was der Agent einer Person liest (E15)', () => {
  it('erkennt Quellen, die nach der Person filtern — mit und ohne Scope', () => {
    expect(nenntIdentitaet('{"f":"${user.USERNAME}"}')).toBe(true);
    expect(nenntIdentitaet('${USERNAME}')).toBe(true);
    expect(nenntIdentitaet('${sys.USER}')).toBe(true);
    expect(nenntIdentitaet('${user.ROLES}')).toBe(true);
    // Counter-checks: a page value or parameter of the same name is not an identity (ADR 0173).
    expect(nenntIdentitaet('${params.USERNAME}')).toBe(false);
    expect(nenntIdentitaet('${page.elements.kunde.value}')).toBe(false);
    expect(nenntIdentitaet('${TODAY}')).toBe(false);
  });

  it('liest die Tabellen ihrer Seiten, nicht die nach ihr gefilterten', () => {
    const t = personenTabellenAus([
      element('auftraege'),
      element('stunden', '${user.USERNAME}'),
    ] as never);
    expect([...t.lesbar]).toEqual(['auftraege']);
    expect([...t.nurUeberAnsicht]).toEqual(['stunden']);
  });

  it('reads a filtered table directly once it carries a row rule (ADR 0627)', () => {
    const t = personenTabellenAus(
      [element('auftraege'), element('stunden', '${user.USERNAME}')] as never,
      new Set(['stunden'])
    );
    expect([...t.lesbar].sort()).toEqual(['auftraege', 'stunden']);
    expect(t.nurUeberAnsicht.size).toBe(0);
  });

  it('eine gefilterte Quelle sperrt die Tabelle, auch wenn eine andere sie ungefiltert zeigt', () => {
    const t = personenTabellenAus([element('stunden'), element('stunden', '${USERNAME}')] as never);
    expect(t.lesbar.has('stunden')).toBe(false);
  });

  it('apps_query_records: Tabelle der Seiten ja, fremde nein, gefilterte nur über eine Ansicht', async () => {
    elemente = [element('auftraege'), element('stunden', '${user.USERNAME}')];
    const ok = await queryRecordsTool({ app: 'demo', collection: 'auftraege' }, PERSON);
    expect(ok.isError).toBeUndefined();

    const fremd = await queryRecordsTool({ app: 'demo', collection: 'gehaelter' }, PERSON);
    expect(fremd.isError).toBe(true);
    expect(fremd.content[0]!.text).toContain('No page you may see shows');

    const gefiltert = await queryRecordsTool({ app: 'demo', collection: 'stunden' }, PERSON);
    expect(gefiltert.isError).toBe(true);
    expect(gefiltert.content[0]!.text).toContain('apps_query_view');
  });

  it('apps_query_view liest mit dem Kontext der Person, nie als Admin', async () => {
    const res = await queryViewTool({ app: 'demo', view: 'meine-stunden' }, PERSON);
    expect(res.isError).toBeUndefined();
    expect(ansichtAufrufe[0]?.context.user['USERNAME']).toBe('erika');
    expect(ansichtAufrufe[0]?.context.user['IS_ADMIN']).toBe(false);
    expect(ansichtAufrufe[0]?.sicht).toBe(SICHT_DER_PERSON);
    // A project access has no person whose context a view would run with.
    const projekt = await queryViewTool(
      { app: 'demo', view: 'x' },
      { ...PERSON, person: null, verantwortlich: 'admin' }
    );
    expect(projekt.isError).toBe(true);
  });

  it('Gegenprobe: ein Projekt-Zugang liest wie bisher jede Tabelle (B5 bleibt dort offen)', async () => {
    const res = await queryRecordsTool(
      { app: 'demo', collection: 'auftraege' },
      { ...PERSON, person: null, verantwortlich: 'admin' }
    );
    expect(res.isError).toBeUndefined();
  });
});

describe('Wo der Agent einer Person hinkommt und was er auslöst (E16)', () => {
  it('ohne Rolle der Person in der App kommt er nicht hinein — wie bei einer fremden App', async () => {
    rolle = null;
    expect(await resolveOptInApp('demo', PERSON)).toMatchObject({ ok: false, reason: 'forbidden' });
    // Whether the app exists it learns as little as with the allowlist.
    expect(await resolveOptInApp('fremd', PERSON)).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    rolle = 'viewer';
    expect(await resolveOptInApp('demo', PERSON)).toEqual({ ok: true, id: 1 });
  });

  it('der Aktions-Katalog bekommt ihre Seiten und ihre Stufe — als Betrachter gar keinen', async () => {
    rolle = 'viewer';
    await mcpAktionen(1, PERSON);
    expect(angeboteneAufrufe).toHaveLength(0);

    rolle = 'admin';
    await mcpAktionen(1, PERSON);
    expect(angeboteneAufrufe).toHaveLength(1);
    const { darf, sicht } = angeboteneAufrufe[0]!;
    expect(sicht).toBe(SICHT_DER_PERSON);
    expect(darf('editor')).toBe(true);
    expect(darf('admin')).toBe(false);
  });

  it('handelt bis zu ihrer Stufe, ab editor, und nie als Verwalter', () => {
    expect(darfAlsPerson('viewer')('viewer')).toBe(false);
    expect(darfAlsPerson('editor')('editor')).toBe(true);
    expect(darfAlsPerson('editor')('viewer')).toBe(true);
    // Even a person with level admin gives their agent nothing that only a manager may do.
    expect(darfAlsPerson('admin')('admin')).toBe(false);
    expect(darfAlsPerson('admin')('editor')).toBe(true);
    expect(darfAlsPerson(null)('editor')).toBe(false);
  });
});
