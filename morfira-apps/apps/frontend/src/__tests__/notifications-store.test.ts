// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import {
  reduceSse,
  subscribeSseMessages,
  useNotificationsStore,
  type SseState,
} from '../features/notifications/notifications-store.js';
import { toastTon } from '../features/notifications/toast-ton.js';

const empty: SseState = { notifications: [], runs: {} };

describe('reduceSse', () => {
  it('prepends a pushed notification as unread', () => {
    const s = reduceSse(empty, {
      event: 'notification',
      data: { id: 1, appId: 1, level: 'success', title: 'Done', createdAt: 't' },
    });
    expect(s.notifications).toHaveLength(1);
    expect(s.notifications[0]?.title).toBe('Done');
    expect(s.notifications[0]?.readAt).toBeNull();
  });

  it('dedupes notifications by id (newest wins, on top)', () => {
    const s1 = reduceSse(empty, {
      event: 'notification',
      data: { id: 1, appId: 1, level: 'info', title: 'A', createdAt: 't1' },
    });
    const s2 = reduceSse(s1, {
      event: 'notification',
      data: { id: 1, appId: 1, level: 'info', title: 'A2', createdAt: 't2' },
    });
    expect(s2.notifications).toHaveLength(1);
    expect(s2.notifications[0]?.title).toBe('A2');
  });

  it('tracks run progress then completion', () => {
    let s = reduceSse(empty, {
      event: 'action:progress',
      data: { runId: 5, stepIndex: 1, status: 'success' },
    });
    expect(s.runs[5]?.status).toBe('running');
    s = reduceSse(s, { event: 'action:completed', data: { runId: 5, status: 'success' } });
    expect(s.runs[5]?.status).toBe('success');
  });

  it('marks a failed run', () => {
    const s = reduceSse(empty, { event: 'action:failed', data: { runId: 9, status: 'error' } });
    expect(s.runs[9]?.status).toBe('error');
  });

  it('ignores unknown events', () => {
    const s = reduceSse(empty, { event: 'something', data: {} });
    expect(s).toEqual(empty);
  });

  it('app:event does not touch the notification state (bridge-only message, ADR 0057)', () => {
    const s = reduceSse(empty, {
      event: 'app:event',
      data: { appId: 1, name: 'order:approved', source: 'action' },
    });
    expect(s).toEqual(empty);
  });
});

describe('subscribeSseMessages — raw message fan-out (ADR 0057)', () => {
  it('apply() forwards every message to subscribers; unsubscribe stops it', () => {
    const seen: string[] = [];
    const off = subscribeSseMessages((msg) => seen.push(msg.event));

    useNotificationsStore.getState().apply({ event: 'app:event', data: { appId: 1, name: 'x' } });
    useNotificationsStore.getState().apply({ event: 'something', data: {} });
    expect(seen).toEqual(['app:event', 'something']);

    off();
    useNotificationsStore.getState().apply({ event: 'app:event', data: {} });
    expect(seen).toHaveLength(2);
  });

  it('a throwing subscriber does not break siblings', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen: string[] = [];
    const offBad = subscribeSseMessages(() => {
      throw new Error('boom');
    });
    const offGood = subscribeSseMessages((msg) => seen.push(msg.event));

    useNotificationsStore.getState().apply({ event: 'app:event', data: {} });
    expect(seen).toEqual(['app:event']);
    expect(err).toHaveBeenCalled();

    err.mockRestore();
    offBad();
    offGood();
  });
});

describe('Lauf-Meldung statt Pauschale (Seite „Bücher")', () => {
  it('die Meldung des Ablaufs überlebt die Reduktion', () => {
    const nachher = reduceSse(
      { notifications: [], runs: {} },
      {
        event: 'action:completed',
        data: {
          runId: 7,
          status: 'success',
          notice: { level: 'error', title: 'Buch nicht gefunden', body: 'ISBN 123' },
        },
      }
    );
    expect(nachher.runs[7]?.notice).toEqual({
      level: 'error',
      title: 'Buch nicht gefunden',
      body: 'ISBN 123',
    });
  });

  it('eine Fehler-Meldung ist rot und bleibt stehen, obwohl der Lauf gelang', () => {
    const run = { runId: 1, stepIndex: 0, status: 'success' as const };
    expect(toastTon({ ...run, notice: { level: 'error', title: 'x' } })).toEqual({
      ton: 'fehler',
      bleibt: true,
    });
    expect(toastTon({ ...run, notice: { level: 'warning', title: 'x' } })).toEqual({
      ton: 'warnung',
      bleibt: true,
    });
    expect(toastTon({ ...run, notice: { level: 'success', title: 'x' } })).toEqual({
      ton: 'ok',
      bleibt: false,
    });
    expect(toastTon(run)).toEqual({ ton: 'ok', bleibt: false });
    expect(toastTon({ ...run, status: 'error' })).toEqual({ ton: 'fehler', bleibt: true });
  });
});
