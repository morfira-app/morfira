import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();

const readOnlyMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  // Audit S-16: the page load runs element SQL in a READ-ONLY transaction. Before, it ran
  // through the write-capable pool — a data-changing CTE would have gone through.
  queryReadOnly: (...args: unknown[]) => readOnlyMock(...args),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { loadPage } = await import('../services/page-service.js');

function buildContext(locale: string): ContextTree {
  return {
    sys: {
      LOCALE: locale,
      CURRENT_DATE: '2026-06-05',
      CURRENT_TIME: '00:00:00',
      CURRENT_DATETIME: '2026-06-05T00:00:00Z',
      CURRENT_YEAR: '2026',
      CURRENT_MONTH: '06',
      CURRENT_DAY: '05',
      CURRENT_TIMESTAMP: 0,
      TODAY: '2026-06-05',
      NOW: '2026-06-05T00:00:00Z',
      USER: 'tester',
    },
    user: {
      USERNAME: 'admin',
      DISPLAY_NAME: 'Admin',
      USER_ID: 1,
      DOMAIN: 'morfira',
      ROLES: ['admin'],
      IS_ADMIN: true,
      IS_SUPERADMIN: false,
    },
    app: { APP_ID: 1, APP_NAME: '' },
    page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  };
}

// Queries fire in order: page, app, elements, layout, app-variables, UI-Regeln (data sources skipped — no sql).
function primeDb() {
  queryMock.mockReset();
  queryMock
    .mockResolvedValueOnce({
      rows: [
        { id: 7, app_id: 1, slug: 'home', meta: { title: { $i18n: { de: 'Start', en: 'Home' } } } },
      ],
    })
    .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Demo' }] })
    .mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          app_id: 1,
          page_id: 7,
          element_type: 'kpi',
          ref_name: null,
          config: { label: { $i18n: { de: 'Umsatz', en: 'Revenue' } }, valueColumn: 'value' },
          data_source: null,
          sort_order: 0,
          is_active: true,
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] }) // layout
    .mockResolvedValueOnce({ rows: [] }) // app-variables
    .mockResolvedValueOnce({ rows: [] }) // UI-Regeln (ADR 0178)
    .mockResolvedValueOnce({ rows: [] }); // personal element layouts (ADR 0075)
}

describe('loadPage localization', () => {
  beforeEach(() => primeDb());

  it('flattens $i18n config to the English locale', async () => {
    const res = await loadPage(1, 'home', buildContext('en'), true, false, { sicht: 'alle' });
    const el = res.elements[0] as unknown as { config: { label: string } };
    expect(el.config.label).toBe('Revenue');
    expect((res.page.meta as unknown as { title: string }).title).toBe('Home');
  });

  it('flattens $i18n config to the German locale', async () => {
    const res = await loadPage(1, 'home', buildContext('de'), true, false, { sicht: 'alle' });
    const el = res.elements[0] as unknown as { config: { label: string } };
    expect(el.config.label).toBe('Umsatz');
    expect((res.page.meta as unknown as { title: string }).title).toBe('Start');
  });
});

describe('loadPage debug (Phase 13)', () => {
  function primeWithSqlElement() {
    queryMock.mockReset();
    readOnlyMock.mockReset();
    // The element's data query runs through the READ-ONLY transaction, not through the pool.
    readOnlyMock.mockResolvedValue({ rows: [{ v: 1 }] });
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] }) // page
      .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Demo' }] }) // app
      .mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            app_id: 1,
            page_id: 7,
            element_type: 'kpi',
            ref_name: null,
            config: {},
            data_source: { type: 'sql', query: 'SELECT 1 AS v' },
            sort_order: 0,
            is_active: true,
          },
        ],
      }) // elements
      .mockResolvedValueOnce({ rows: [] }) // layout
      .mockResolvedValueOnce({ rows: [] }) // app-variables
      .mockResolvedValueOnce({ rows: [] }) // UI-Regeln (ADR 0178)
      .mockResolvedValueOnce({ rows: [] }); // personal element layouts (ADR 0075)
  }

  it('collects resolved SQL per element when collectDebug is true', async () => {
    primeWithSqlElement();
    const res = await loadPage(1, 'home', buildContext('de'), true, true, { sicht: 'alle' });
    expect(res.debug).toBeDefined();
    expect(res.debug).toHaveLength(1);
    expect(res.debug![0]!.text).toBe('SELECT 1 AS v');
    expect(res.debug![0]!.elementType).toBe('kpi');
    expect(res.debug![0]!.rowCount).toBe(1);
  });

  it('fährt Element-SQL in einer READ-ONLY-Transaktion (S-16)', async () => {
    // The page load is the most frequent path — and was the only one that ran through the write-capable pool.
    // A data-changing CTE passes the first-word check, but not READ ONLY.
    primeWithSqlElement();
    await loadPage(1, 'home', buildContext('de'), true, false, { sicht: 'alle' });
    expect(readOnlyMock).toHaveBeenCalledWith('SELECT 1 AS v', [], undefined, expect.anything());
  });

  it('omits debug entirely when not requested', async () => {
    primeWithSqlElement();
    const res = await loadPage(1, 'home', buildContext('de'), true, false, { sicht: 'alle' });
    expect(res.debug).toBeUndefined();
  });
});

// ── Progressive delivery (ADR 0097) ────────────────────────────────────────────────────────
// Deferrable source types (registry meta `deferInitialLoad`) do not block the page load:
// they are skipped and reported as `deferredElementIds` — but ONLY on the interactive path
// (opt-in `deferSlowSources`) and ONLY for real elements (fragment-expanded ones carry negative
// synthetic IDs and cannot be addressed via `/resolve`).
const { registerDataSourceType, isDeferrableDataSource } =
  await import('../services/data-sources/registry.js');

describe('loadPage progressive Auslieferung (ADR 0097)', () => {
  const deferHandler = vi.fn(async () => ({ rows: [{ v: 42 }] }));
  registerDataSourceType('test-defer', deferHandler, { deferInitialLoad: true });

  function baseElement(overrides: Record<string, unknown>) {
    return {
      app_id: 1,
      page_id: 7,
      ref_name: null,
      config: {},
      sort_order: 0,
      is_active: true,
      ...overrides,
    };
  }

  function primeWithDeferrableElement() {
    queryMock.mockReset();
    deferHandler.mockClear();
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] }) // page
      .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Demo' }] }) // app
      .mockResolvedValueOnce({
        rows: [
          baseElement({
            id: 42,
            element_type: 'kpi',
            data_source: { type: 'static', staticData: [{ s: 1 }] },
          }),
          baseElement({ id: 43, element_type: 'table', data_source: { type: 'test-defer' } }),
        ],
      }) // elements
      .mockResolvedValueOnce({ rows: [] }) // layout
      .mockResolvedValueOnce({ rows: [] }) // app-variables
      .mockResolvedValueOnce({ rows: [] }) // UI-Regeln (ADR 0178)
      .mockResolvedValueOnce({ rows: [] }); // personal element layouts (ADR 0075)
  }

  it('meldet aufschiebbare Quellen als deferredElementIds, statt auf sie zu warten', async () => {
    primeWithDeferrableElement();
    const res = await loadPage(1, 'home', buildContext('de'), false, false, {
      sicht: 'alle',
      deferSlowSources: true,
    });
    expect(res.deferredElementIds).toEqual([43]);
    expect(res.initialData[42]).toEqual([{ s: 1 }]); // fast sources run unchanged
    expect(res.initialData[43]).toBeUndefined();
    expect(deferHandler).not.toHaveBeenCalled();
  });

  it('löst ohne Opt-in weiterhin vollständig auf (z. B. inspect_page_data)', async () => {
    primeWithDeferrableElement();
    const res = await loadPage(1, 'home', buildContext('de'), false, false, { sicht: 'alle' });
    expect(res.deferredElementIds).toBeUndefined();
    expect(res.initialData[43]).toEqual([{ v: 42 }]);
    expect(deferHandler).toHaveBeenCalledTimes(1);
  });

  it('deferiert fragment-expandierte Elemente nie (negative IDs, /resolve kennt sie nicht)', async () => {
    queryMock.mockReset();
    deferHandler.mockClear();
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] }) // page
      .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Demo' }] }) // app
      .mockResolvedValueOnce({
        rows: [baseElement({ id: 5, element_type: 'fragment', config: { fragmentName: 'f1' } })],
      }) // elements
      .mockResolvedValueOnce({ rows: [] }) // layout
      .mockResolvedValueOnce({ rows: [] }) // app-variables
      .mockResolvedValueOnce({ rows: [] }) // UI-Regeln (ADR 0178)
      .mockResolvedValueOnce({
        rows: [
          {
            name: 'f1',
            config: {
              elements: [
                {
                  element_type: 'kpi',
                  ref_name: 'k',
                  config: {},
                  data_source: { type: 'test-defer' },
                },
              ],
            },
          },
        ],
      }) // fragments
      .mockResolvedValueOnce({ rows: [] }) // app-actions
      .mockResolvedValueOnce({ rows: [] }); // personal element layouts (ADR 0075)

    const res = await loadPage(1, 'home', buildContext('de'), false, false, {
      sicht: 'alle',
      deferSlowSources: true,
    });
    expect(res.deferredElementIds).toBeUndefined();
    expect(deferHandler).toHaveBeenCalledTimes(1); // resolved inline as before
    expect(res.initialData[-501]).toEqual([{ v: 42 }]); // -(5*100+1): synthetische Fragment-ID
  });

  it('kennzeichnet nur Registry-Typen mit deferInitialLoad als aufschiebbar', () => {
    expect(isDeferrableDataSource({ type: 'api' })).toBe(true);
    expect(isDeferrableDataSource({ type: 'sql' })).toBe(false);
    expect(isDeferrableDataSource({ type: 'record' })).toBe(false);
    expect(isDeferrableDataSource({ type: 'unbekannt' })).toBe(false);
    expect(isDeferrableDataSource(null)).toBe(false);
  });
});

// ── Default values on first load (ADR 0161) ──────────────────────────────────────────────────
describe('loadPage belegt fehlende Element-Werte mit den Vorgaben vor (ADR 0161)', () => {
  function primeWithInputAndSql(sqlQuery: string) {
    queryMock.mockReset();
    readOnlyMock.mockReset();
    readOnlyMock.mockResolvedValue({ rows: [{ n: 3 }] });
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] }) // page
      .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Demo' }] }) // app
      .mockResolvedValueOnce({
        rows: [
          {
            id: 40,
            app_id: 1,
            page_id: 7,
            element_type: 'dropdown',
            ref_name: 'window',
            config: {
              defaultValue: '24h',
              staticData: [
                { value: '24h', label: { $i18n: { de: '24 Stunden', en: '24 hours' } } },
              ],
            },
            data_source: null,
            sort_order: 0,
            is_active: true,
          },
          {
            id: 41,
            app_id: 1,
            page_id: 7,
            element_type: 'input',
            ref_name: 'tr_id',
            config: {},
            data_source: null,
            sort_order: 1,
            is_active: true,
          },
          {
            id: 42,
            app_id: 1,
            page_id: 7,
            element_type: 'kpi',
            ref_name: null,
            config: {},
            data_source: { type: 'sql', query: sqlQuery },
            sort_order: 2,
            is_active: true,
          },
        ],
      }) // elements
      .mockResolvedValueOnce({ rows: [] }) // layout
      .mockResolvedValueOnce({ rows: [] }) // app-variables
      .mockResolvedValueOnce({ rows: [] }) // UI-Regeln (ADR 0178)
      .mockResolvedValueOnce({ rows: [] }); // personal element layouts
  }

  it('die Quelle rechnet schon beim Öffnen mit der Vorgabe der Auswahl', async () => {
    // The case of the Core console overview: the selection shows “24 Stunden” (24 hours), the source fetched nothing.
    primeWithInputAndSql('SELECT n FROM t WHERE w = ${page.elements.window.value}');
    const res = await loadPage(1, 'home', buildContext('de'), true, false, { sicht: 'alle' });
    expect(readOnlyMock).toHaveBeenCalledWith(
      'SELECT n FROM t WHERE w = $1',
      ['24h'],
      undefined,
      expect.anything()
    );
    // The context travels along — the browser starts with the same value the element registers.
    expect(res.contextSnapshot.page.elements['window']).toEqual({
      value: '24h',
      _type: 'select',
      label: '24 Stunden',
    });
  });

  it('ein leeres Feld wird nicht vorbelegt', async () => {
    primeWithInputAndSql('SELECT n FROM t WHERE w = ${page.elements.window.value}');
    const res = await loadPage(1, 'home', buildContext('de'), true, false, { sicht: 'alle' });
    expect(res.contextSnapshot.page.elements).not.toHaveProperty('tr_id');
  });

  it('ein mitgebrachter Wert gewinnt gegen die Vorgabe', async () => {
    primeWithInputAndSql('SELECT n FROM t WHERE w = ${page.elements.window.value}');
    const ctx = buildContext('de');
    ctx.page.elements['window'] = { value: '7d', _type: 'select' };
    await loadPage(1, 'home', ctx, true, false, { sicht: 'alle' });
    expect(readOnlyMock).toHaveBeenCalledWith(
      'SELECT n FROM t WHERE w = $1',
      ['7d'],
      undefined,
      expect.anything()
    );
  });
});
