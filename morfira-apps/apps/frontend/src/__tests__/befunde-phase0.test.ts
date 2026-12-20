// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { createPageContextState } from '../features/page-context/page-context-state.js';
import { reduceSse } from '../features/notifications/notifications-store.js';
import { parseRunRef } from '../features/admin/AdminMonitoring.js';

/**
 * Guard for ADR 0140, phase 0 — the findings on the client side.
 *
 * **B2:** `page:params-changed` was declared, never emitted and never subscribed to. A
 * parameter change is the trigger that explains most reloads — without it the trace shows a
 * reload for no reason.
 *
 * **B8:** A failed action run was invisible on the page: the server sends the reason
 * along (`action:failed` carries `error`), the store threw it away, and the toast said for four
 * seconds “Aktion fehlgeschlagen” (action failed) — without text, without a run number, without a way to the drilldown.
 */

const baseContext: ContextTree = {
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
  page: { PAGE_ID: 1, PAGE_NAME: 'Start', PAGE_SLUG: 'home', elements: {} },
  params: { film: '42' },
  flow: {},
};

describe('B2 — `page:params-changed` ist kein toter Kanal mehr', () => {
  it('ein Parameterwechsel meldet sich auf dem Bus', () => {
    const state = createPageContextState(baseContext);
    const gesehen = vi.fn();
    state.bus.on('page:params-changed', gesehen);

    state.setParams({ film: '43' });

    expect(gesehen).toHaveBeenCalledWith({ params: { film: '43' } });
  });

  it('dieselben Parameter sind kein Ereignis — sonst feuerte jeder Render', () => {
    const state = createPageContextState(baseContext);
    const gesehen = vi.fn();
    state.bus.on('page:params-changed', gesehen);

    state.setParams({ film: '42' });

    expect(gesehen).not.toHaveBeenCalled();
  });
});

describe('B8 — ein gescheiterter Lauf sagt, was schiefging', () => {
  it('der Grund des Servers überlebt die Reduktion', () => {
    const nachher = reduceSse(
      { notifications: [], runs: {} },
      { event: 'action:failed', data: { runId: 7, status: 'error', error: 'HTTP 401: kein Zugang' } }
    );
    expect(nachher.runs[7]).toEqual({
      runId: 7,
      stepIndex: 0,
      status: 'error',
      error: 'HTTP 401: kein Zugang',
    });
  });

  it('ohne Grund bleibt das Feld weg statt „undefined" zu behaupten', () => {
    const nachher = reduceSse(
      { notifications: [], runs: {} },
      { event: 'action:failed', data: { runId: 8, status: 'error' } }
    );
    expect(nachher.runs[8]).not.toHaveProperty('error');
  });
});

describe('der Monitoring-Drilldown ist verlinkbar (`?run=`)', () => {
  it('liest Art und Nummer', () => {
    expect(parseRunRef('action:42')).toEqual({ kind: 'action', id: 42 });
    expect(parseRunRef('workflow:7')).toEqual({ kind: 'workflow', id: 7 });
  });

  it('öffnet bei Unsinn stumm nichts — ein Lesezeichen soll die Seite zeigen, nicht scheitern', () => {
    expect(parseRunRef('report:5')).toBeNull();
    expect(parseRunRef('action:abc')).toBeNull();
    expect(parseRunRef('action')).toBeNull();
    expect(parseRunRef(undefined)).toBeNull();
    expect(parseRunRef(42)).toBeNull();
  });
});
