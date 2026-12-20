import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

/**
 * Guard for ADR 0140, phase 0 — findings B1, B4 and B5.
 *
 * The most expensive of them is **B1**: anyone who switched on inspection mode to investigate a
 * data source error no longer saw it from that moment on. With `collectDebug` the sources catch
 * their error themselves (`{ rows: null, debug: { error } }`), the caller's `catch` never ran,
 * `elementErrors` stayed empty — and the error banner from ADR 0112 disappeared. The element
 * showed “Keine Einträge” (no entries). A tool that changes the picture when you look at it is
 * good for half of the cases.
 */

const queryMock = vi.fn();
const readOnlyMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: (...args: unknown[]) => readOnlyMock(...args),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { loadPage } = await import('../services/page-service.js');

function buildContext(): ContextTree {
  return {
    sys: {
      LOCALE: 'de',
      CURRENT_DATE: '2026-09-07',
      CURRENT_TIME: '00:00:00',
      CURRENT_DATETIME: '2026-09-07T00:00:00Z',
      CURRENT_YEAR: '2026',
      CURRENT_MONTH: '09',
      CURRENT_DAY: '07',
      CURRENT_TIMESTAMP: 0,
      TODAY: '2026-09-07',
      NOW: '2026-09-07T00:00:00Z',
      USER: 'admin',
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
    app: { APP_ID: 1, APP_NAME: 'Demo' },
    page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  };
}

function primeMitQuelle(dataSource: Record<string, unknown>) {
  queryMock.mockReset();
  readOnlyMock.mockReset();
  queryMock
    .mockResolvedValueOnce({ rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] }) // page
    .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Demo' }] }) // app
    .mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          app_id: 1,
          page_id: 7,
          element_type: 'table',
          ref_name: 'liste',
          config: {},
          data_source: dataSource,
          sort_order: 0,
          is_active: true,
        },
      ],
    }) // elements
    .mockResolvedValueOnce({ rows: [] }) // layout
    .mockResolvedValueOnce({ rows: [] }) // app-variables
    .mockResolvedValueOnce({ rows: [] }) // UI rules (ADR 0178)
    .mockResolvedValueOnce({ rows: [] }); // personal element layouts
}

describe('B1 — der Inspektionsmodus verdeckt den Datenquellen-Fehler nicht mehr', () => {
  beforeEach(() => {
    primeMitQuelle({ type: 'sql', query: 'SELECT kaputt' });
    readOnlyMock.mockRejectedValue(new Error('relation "kaputt" does not exist'));
  });

  it('ohne Debug: der Fehler steht am Element (ADR 0112) — das war schon richtig', async () => {
    const res = await loadPage(1, 'home', buildContext(), true, false, { sicht: 'alle' });
    expect(res.elementErrors?.[42]).toEqual({
      kind: 'failed',
      detail: 'relation "kaputt" does not exist',
    });
  });

  it('mit Debug: der Fehler steht **weiterhin** am Element — und zusätzlich in der Debug-Zeile', async () => {
    const res = await loadPage(1, 'home', buildContext(), true, true, { sicht: 'alle' });
    expect(res.debug?.[0]?.error).toBe('relation "kaputt" does not exist');
    expect(res.elementErrors?.[42]).toEqual({
      kind: 'failed',
      detail: 'relation "kaputt" does not exist',
    });
  });

  it('die Art des Fehlers überlebt den Debug-Weg (timeout ≠ abgelehnt)', async () => {
    primeMitQuelle({ type: 'sql', query: 'SELECT langsam' });
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    readOnlyMock.mockRejectedValue(timeout);
    const res = await loadPage(1, 'home', buildContext(), true, true, { sicht: 'alle' });
    expect(res.debug?.[0]?.errorKind).toBe('timeout');
    expect(res.elementErrors?.[42]?.kind).toBe('timeout');
  });

  it('einem Nicht-Admin bleibt der Klartext auch im Debug-Weg verwehrt', async () => {
    const res = await loadPage(1, 'home', buildContext(), false, true, { sicht: 'alle' });
    expect(res.elementErrors?.[42]).toEqual({ kind: 'failed' });
  });
});

describe('B5 — auch eine Quelle ohne Zeilen erklärt sich', () => {
  it('`sse` liefert einen Debug-Eintrag statt zu schweigen', async () => {
    primeMitQuelle({ type: 'sse', endpoint: '/live' });
    const res = await loadPage(1, 'home', buildContext(), true, true, { sicht: 'alle' });
    expect(res.debug).toHaveLength(1);
    expect(res.debug?.[0]?.text).toBe('sse /live');
    expect(res.debug?.[0]?.rowCount).toBe(0);
  });

  it('ohne Debug bleibt sie stumm wie jede andere Quelle', async () => {
    primeMitQuelle({ type: 'sse', endpoint: '/live' });
    const res = await loadPage(1, 'home', buildContext(), true, false, { sicht: 'alle' });
    expect(res.debug).toBeUndefined();
  });
});
