import { describe, it, expect, vi } from 'vitest';

const queryMock = vi.hoisted(() => vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { buildEventRow, initEventLog, NICHT_PROTOKOLLIERT } from '../services/events/event-log.js';
import { emitWorkflowEvent, subscribeWorkflowEvents } from '../services/workflows/event-bus.js';

describe('event-log (P3.8r)', () => {
  it('pulls app_id from the event payload', () => {
    expect(buildEventRow({ name: 'webhook:received', payload: { appId: 5, actionId: 2 } })).toEqual(
      { name: 'webhook:received', appId: 5, payload: { appId: 5, actionId: 2 } }
    );
  });

  it('keeps app_id null when the payload has none (or a non-number)', () => {
    expect(buildEventRow({ name: 'cron:tick', payload: {} })).toEqual({
      name: 'cron:tick',
      appId: null,
      payload: {},
    });
    expect(buildEventRow({ name: 'x', payload: { appId: 'nope' } }).appId).toBeNull();
  });
});

/**
 * ADR 0441: the body of an incoming webhook goes to the workflows, but not into the
 * event log — it can carry personal data and secrets of the counterpart and
 * would otherwise be stored on every delivery, even without a workflow that reads it.
 */
describe('Ereignis-Protokoll ohne Webhook-Körper (ADR 0441)', () => {
  it('ersetzt markierte Schlüssel durch einen Platzhalter, lässt den Rest stehen', () => {
    const row = buildEventRow({
      name: 'webhook:received',
      payload: { appId: 5, actionId: 2, body: { iban: 'DE02…' }, bodyBytes: 20 },
      unprotokolliert: ['body'],
    });
    expect(row.payload).toEqual({
      appId: 5,
      actionId: 2,
      body: NICHT_PROTOKOLLIERT,
      bodyBytes: 20,
    });
  });

  it('am echten Bus: der Workflow-Abonnent bekommt den Körper, das Protokoll nicht', async () => {
    const gesehen: unknown[] = [];
    const ab1 = initEventLog();
    const ab2 = subscribeWorkflowEvents((e) => gesehen.push(e.payload));
    queryMock.mockClear();
    emitWorkflowEvent(
      'webhook:received',
      { appId: 5, actionId: 2, body: { iban: 'DE02-geheim' } },
      { unprotokolliert: ['body'] }
    );
    ab1();
    ab2();
    await new Promise((r) => setTimeout(r, 0));
    expect(gesehen).toEqual([{ appId: 5, actionId: 2, body: { iban: 'DE02-geheim' } }]);
    const insert = queryMock.mock.calls.find((c) => String(c[0]).includes('application_event'));
    expect(insert).toBeDefined();
    expect(String(insert?.[1]?.[2])).not.toContain('DE02-geheim');
    expect(JSON.parse(String(insert?.[1]?.[2]))).toEqual({
      appId: 5,
      actionId: 2,
      body: NICHT_PROTOKOLLIERT,
    });
  });
});
