import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * What the pages offer that a person may see (ADR 0331) — the shared derivation and
 * its consumers without a route of their own: fragments (spike V6), views and page help of the assistant,
 * share targets, the binding of an MCP access to a role.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// What an action is comes from the action catalog; here all that counts is which page offers it.
vi.mock('../services/ai/tools-daten.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  aktionsUebersicht: vi.fn().mockResolvedValue(
    new Map(
      [5, 6].map((id) => [
        id,
        {
          name: `a${id}`,
          description: null,
          risk: { level: 'autonomous', reasons: [] },
          params: [],
          paramsUsed: [],
          config: { steps: [] },
          active: true,
        },
      ])
    )
  ),
}));

const { elementeDerSeiten } = await import('../services/seitenrecht/elemente.js');
const { listReleasedViews, loadReleasedView } =
  await import('../services/assistant/view-registry.js');
const { searchPageHelp } = await import('../services/assistant/help-search.js');
const { listShareTargets } = await import('../services/share-targets.js');
const { mcpAktionen } = await import('../mcp/action-tools.js');
const { createMcpClientSchema, mcpFachrolleConsistent } = await import('@morfira/zod-schemas');

const GESPERRT = { gesperrt: new Set([70]) };

const zeile = (id: number, page_id: number, element_type: string, config: object) => ({
  id,
  page_id,
  element_type,
  ref_name: `el${id}`,
  config,
  data_source: null,
  sort_order: 0,
  slug: page_id === 70 ? 'rechnungen' : 'baustelle',
  meta: { title: page_id === 70 ? 'Rechnungen' : 'Baustelle' },
});

/** A fragment “kopf” with a form that triggers the action `buchen` (id 5). */
const FRAGMENT = {
  name: 'kopf',
  config: {
    elements: [
      {
        element_type: 'record-form',
        ref_name: 'buchen',
        config: { _submitActionName: 'buchen' },
        data_source: null,
      },
    ],
  },
};

function db(elemente: object[]) {
  queryMock.mockImplementation(async (sql: string) => {
    if (/FROM app\.application_page_element e/.test(sql)) return { rows: elemente };
    if (/FROM app\.application_fragment/.test(sql)) return { rows: [FRAGMENT] };
    if (/FROM app\.application_action WHERE app_id = \$1 AND is_active/.test(sql)) {
      return { rows: [{ id: 5, name: 'kopf::buchen' }] };
    }
    return { rows: [] };
  });
}

beforeEach(() => queryMock.mockReset());

describe('elementeDerSeiten', () => {
  it('lässt Elemente gesperrter Seiten weg', async () => {
    db([zeile(1, 70, 'button', { actionId: 5 }), zeile(2, 71, 'search', {})]);
    const e = await elementeDerSeiten(3, GESPERRT);
    expect(e.map((x) => [x.id, x.pageSlug])).toEqual([[2, 'baustelle']]);
  });

  it('ein Fragment bietet nur über eine sichtbare Seite an (Spike V6)', async () => {
    db([zeile(1, 70, 'fragment', { fragmentName: 'kopf' })]);
    expect(await elementeDerSeiten(3, GESPERRT)).toEqual([]);

    db([zeile(1, 71, 'fragment', { fragmentName: 'kopf' })]);
    const e = await elementeDerSeiten(3, GESPERRT);
    expect(e.map((x) => [x.elementType, x.config['submitActionId'], x.pageSlug])).toEqual([
      ['record-form', 5, 'baustelle'],
    ]);
  });

  it('grenzt auf Typen ein und lädt Fragmente trotzdem', async () => {
    db([zeile(1, 71, 'fragment', { fragmentName: 'kopf' })]);
    expect((await elementeDerSeiten(3, 'alle', ['record-form'])).map((x) => x.elementType)).toEqual(
      ['record-form']
    );
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("array_append($2::text[], 'fragment')");
    expect(params[1]).toEqual(['record-form']);
    expect(await elementeDerSeiten(3, 'alle', ['search'])).toEqual([]);
  });
});

describe('Anwender-Assistent: Ansichten und Seiten-Hilfe', () => {
  const ansicht = (page_id: number, page_active = true) => ({
    id: page_id * 10,
    page_id,
    page_active,
    page_slug: page_id === 70 ? 'rechnungen' : 'baustelle',
    page_meta: {},
    element_type: 'table',
    ref_name: 'liste',
    config: { columns: [{ field: 'kunde' }] },
    data_source: {
      type: 'record',
      collection: 'rechnungen',
      assistant: { enabled: true, purpose: 'Liste' },
    },
  });

  it('bietet nur Ansichten aktiver Seiten an, die der Fragende sehen darf', async () => {
    queryMock.mockResolvedValue({ rows: [ansicht(70), ansicht(71), ansicht(72, false)] });
    const views = await listReleasedViews(3, GESPERRT);
    expect(views.map((v) => v.page.id)).toEqual([71]);
  });

  it('eine Ansicht einer gesperrten Seite lädt query_view nicht', async () => {
    queryMock.mockResolvedValue({ rows: [ansicht(70)] });
    expect(await loadReleasedView(3, 'rechnungen.liste', GESPERRT)).toBeNull();
    expect(await loadReleasedView(3, 'rechnungen.liste', 'alle')).not.toBeNull();
  });

  it('sucht Seiten-Hilfe nur auf aktiven, sichtbaren Seiten — vor dem LIMIT', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await searchPageHelp(3, 'rechnung', GESPERRT);
    for (const [sql, params] of queryMock.mock.calls as Array<[string, unknown[]]>) {
      expect(sql).toMatch(/p\.is_active AND p\.id <> ALL\(\$\d::int\[\]\)/);
      expect(params).toContainEqual([70]);
    }
  });
});

describe('Teilen-Ziele', () => {
  it('nennt nur Seiten, die der Nutzer sehen darf', async () => {
    queryMock.mockImplementation(async (abfrage: string | { text: string }) => {
      const sql = typeof abfrage === 'string' ? abfrage : (abfrage?.text ?? '');
      if (/meta->>'shareTarget'/.test(sql)) {
        return {
          rows: [
            {
              app_id: 3,
              page_id: 70,
              app_slug: 'dach',
              app_name: 'Dach',
              page_slug: 'rechnungen',
              title: 'R',
              role: 'editor',
            },
            {
              app_id: 3,
              page_id: 71,
              app_slug: 'dach',
              app_name: 'Dach',
              page_slug: 'baustelle',
              title: 'B',
              role: 'editor',
            },
          ],
        };
      }
      if (sql.includes('app.app_role_member'))
        return { rows: [{ name: 'geselle', level: 'editor' }] };
      if (/SELECT id, parent_id, meta FROM app\.application_page/.test(sql)) {
        return {
          rows: [
            { id: 70, parent_id: null, meta: { roles: ['meister'] } },
            { id: 71, parent_id: null, meta: {} },
          ],
        };
      }
      return { rows: [] };
    });
    const ziele = await listShareTargets({ username: 'geselle', isAdmin: false });
    expect(ziele.map((z) => z.pageSlug)).toEqual(['baustelle']);
  });
});

describe('MCP-Zugang an eine Fachrolle gebunden (E10b)', () => {
  const zugang = (fachrolle: string | null) => ({
    id: 4,
    name: 'baustellen-agent',
    scopes: ['actions:invoke'],
    appIds: [3],
    fachrolle,
    verantwortlich: null,
    person: null,
  });

  /** Button for action 5 on the master page 70, for action 6 on the open page 71. */
  function mcpDb(rolle: { level: string } | null) {
    queryMock.mockImplementation(async (sql: string) => {
      if (/FROM app\.application_page_element e/.test(sql)) {
        return {
          rows: [zeile(1, 70, 'button', { actionId: 5 }), zeile(2, 71, 'button', { actionId: 6 })],
        };
      }
      if (/SELECT level FROM app\.app_role WHERE app_id/.test(sql))
        return { rows: rolle ? [rolle] : [] };
      if (/SELECT id, parent_id, meta FROM app\.application_page/.test(sql)) {
        return {
          rows: [
            { id: 70, parent_id: null, meta: { roles: ['meister'] } },
            { id: 71, parent_id: null, meta: {} },
          ],
        };
      }
      if (/FROM app\.application_action/.test(sql)) {
        return {
          rows: [5, 6].map((id) => ({
            id,
            name: `a${id}`,
            description: null,
            is_active: true,
            config: {
              steps: [{ type: 'record_update', collection: 'zeiten', key: '1', data: {} }],
            },
          })),
        };
      }
      return { rows: [] };
    });
  }
  const ids = async (fachrolle: string | null) =>
    (await mcpAktionen(3, zugang(fachrolle))).katalog.ausfuehrbar.map((a) => a.id).sort();

  it('ungebunden wie heute: die Aktionen aller Seiten', async () => {
    mcpDb(null);
    expect(await ids(null)).toEqual([5, 6]);
  });

  it('an den Gesellen gebunden: nur die Aktionen seiner Seiten', async () => {
    mcpDb({ level: 'editor' });
    expect(await ids('geselle')).toEqual([6]);
  });

  it('eine Rolle der Stufe viewer löst nichts aus, eine fehlende auch nicht', async () => {
    mcpDb({ level: 'viewer' });
    expect(await ids('azubi')).toEqual([]);
    mcpDb(null);
    expect(await ids('gibtsnicht')).toEqual([]);
  });

  it('ein gebundener Zugang trägt nur actions:invoke', () => {
    expect(mcpFachrolleConsistent(['actions:invoke'], 'geselle')).toBe(true);
    expect(mcpFachrolleConsistent(['records:read', 'actions:invoke'], 'geselle')).toBe(false);
    expect(mcpFachrolleConsistent(['records:read'], null)).toBe(true);
    const r = createMcpClientSchema.safeParse({
      name: 'x',
      scopes: ['records:read', 'actions:invoke'],
      appIds: [3],
      fachrolle: 'geselle',
    });
    expect(r.success).toBe(false);
  });
});
