import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

/**
 * ADR 0192 — counter on the menu entry of an app page.
 *
 * What is counted is the saved data source of an element on the page, in the user's context. The
 * request names neither source nor element (rule 21d) — only the page carries the name.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({ pool: { query: queryMock, on: vi.fn() } }));
const elementsMock = vi.fn();
vi.mock('../services/app-scope.js', () => ({ scopedPageElements: elementsMock }));
const sourceMock = vi.fn();
vi.mock('../services/data-source.js', () => ({ runDataSourceQuery: sourceMock }));
const initialMock = vi.fn();
vi.mock('../services/element-initial-values.js', () => ({ applyPageInitialValues: initialMock }));

const { computeNavCounts, navCountElement } = await import('../services/nav-counts.js');

const kontext = {
  params: {},
  page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
  app: { APP_ID: 1, APP_NAME: '' },
  user: { USERNAME: 'alice' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

beforeEach(() => {
  queryMock.mockReset();
  elementsMock.mockReset();
  sourceMock.mockReset();
  initialMock.mockReset().mockResolvedValue(undefined);
});

describe('navCountElement', () => {
  it('liest den Element-Namen aus der Seiten-Meta', () => {
    expect(navCountElement({ navCount: { element: 'eingang_liste' } })).toBe('eingang_liste');
  });
  it('ohne Angabe oder mit leerer gibt es keinen Zähler', () => {
    expect(navCountElement({})).toBeNull();
    expect(navCountElement({ navCount: { element: '  ' } })).toBeNull();
    expect(navCountElement({ navCount: 'eingang_liste' })).toBeNull();
    expect(navCountElement(null)).toBeNull();
  });
});

describe('computeNavCounts', () => {
  it('zählt die Zeilen der Quelle des genannten Elements, je Seite', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 7, meta: { navCount: { element: 'eingang_liste' } } }] });
    elementsMock.mockResolvedValue([
      { id: 1, ref_name: 'kopf', data_source: null },
      { id: 2, ref_name: 'eingang_liste', data_source: { type: 'api', endpoint: '/x' } },
    ]);
    sourceMock.mockResolvedValue({ rows: [{}, {}, {}] });
    expect(await computeNavCounts(1, kontext, false, 'alle')).toEqual({ 7: 3 });
    // The element's saved source — checked against app and page.
    expect(elementsMock).toHaveBeenCalledWith(1, 7, 'alle');
    expect(sourceMock.mock.calls[0]?.[0]).toEqual({ type: 'api', endpoint: '/x' });
    // In its own context per page — the shared one stays untouched.
    expect((sourceMock.mock.calls[0]?.[1] as ContextTree).page.PAGE_ID).toBe(7);
    expect(kontext.page.PAGE_ID).toBe(0);
  });

  it('lässt eine Seite aus, deren Element fehlt oder deren Quelle scheitert', async () => {
    queryMock.mockResolvedValue({
      rows: [
        { id: 1, meta: { navCount: { element: 'gibt_es_nicht' } } },
        { id: 2, meta: { navCount: { element: 'liste' } } },
      ],
    });
    elementsMock.mockResolvedValue([{ id: 9, ref_name: 'liste', data_source: { type: 'api' } }]);
    sourceMock.mockRejectedValue(new Error('Core nicht erreichbar'));
    expect(await computeNavCounts(1, kontext, false, 'alle')).toEqual({});
  });
});
