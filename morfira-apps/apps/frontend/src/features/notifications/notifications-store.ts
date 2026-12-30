import { istSchrittFehler, type SchrittFehlerTeile } from '../shared/schritt-fehler-satz.js';
import { create } from 'zustand';
import { api } from '../../lib/api-client.js';
import { onSessionEnd, useAuthStore } from '../../stores/auth-store.js';
import { openSseStream, SseHttpError, type SseMessage } from '../../lib/sse-client.js';

export interface NotificationItem {
  id: number;
  /** `null`: a message of the assistant — it belongs to the person, not to an app (ADR 0549). */
  appId: number | null;
  level: string;
  title: string;
  body: string | null;
  readAt: string | null;
  createdAt: string;
  /** Target on click, an address of this application (ADR 0416: open task). */
  url?: string;
}

export interface RunProgress {
  runId: number;
  stepIndex: number;
  /** `rejected`: rejected on business grounds (step `reject`, ADR 0387) — the message is in `error`. */
  status: 'running' | 'success' | 'error' | 'rejected';
  /**
   * The reason for the failure (B8). The server has always sent it along (`action:failed`
   * carries `error`) — the store threw it away, and the toast only said "Aktion fehlgeschlagen"
   * (action failed). Four seconds without text, without run number, without a way to the
   * drilldown: the only place where the user learned of the failure told them nothing about it.
   */
  error?: string;
  /** Structured parts of the error (ADR 0440) — the toast composes the sentence from them. */
  errorInfo?: SchrittFehlerTeile;
  /**
   * The message of the flow to the trigger (`notify` step), if it sent one. It replaces the
   * blanket "Aktion abgeschlossen" (action completed): a flow that reports "Buch nicht gefunden"
   * (book not found) as an error has technically succeeded — green was wrong anyway, and the
   * answer stood only in the mailbox.
   */
  notice?: RunNotice;
}

export interface RunNotice {
  level: string;
  title: string;
  body?: string;
}

/**
 * A failure without a run (ADR 0641): the server refused before one began, or its answer never came.
 * No event reports it over the stream — the caller puts it here itself, otherwise the click has no
 * visible effect at all.
 */
export interface LocalFailure {
  title: string;
  detail?: string;
}

export interface SseState {
  notifications: NotificationItem[];
  runs: Record<number, RunProgress>;
}

/** Only an address of this application is a target — never a foreign one (`//host`, `https:`). */
export function notificationTarget(url: string | undefined): string | null {
  return url && url.startsWith('/') && !url.startsWith('//') ? url : null;
}

interface NotifyEventData {
  id: number;
  appId: number | null;
  level: string;
  title: string;
  body?: string;
  createdAt: string;
  url?: string;
}
interface ProgressData {
  runId: number;
  stepIndex?: number;
  status: string;
  error?: string;
  errorInfo?: unknown;
  notice?: RunNotice;
}

/**
 * Pure reduction of one SSE message into notification/run state. Kept side-effect-free so it can
 * be unit-tested without browser APIs (the connection/leader-election lives in the store below).
 */
export function reduceSse(state: SseState, msg: SseMessage): SseState {
  switch (msg.event) {
    case 'notification': {
      const d = msg.data as NotifyEventData;
      const item: NotificationItem = {
        id: d.id,
        appId: d.appId,
        level: d.level,
        title: d.title,
        body: d.body ?? null,
        readAt: null,
        createdAt: d.createdAt,
        ...(d.url ? { url: d.url } : {}),
      };
      return {
        ...state,
        notifications: [item, ...state.notifications.filter((n) => n.id !== item.id)],
      };
    }
    case 'action:progress': {
      const d = msg.data as ProgressData;
      return {
        ...state,
        runs: {
          ...state.runs,
          [d.runId]: { runId: d.runId, stepIndex: d.stepIndex ?? 0, status: 'running' },
        },
      };
    }
    case 'action:completed':
    case 'action:failed': {
      const d = msg.data as ProgressData;
      const status =
        msg.event === 'action:completed'
          ? 'success'
          : d.status === 'rejected'
            ? 'rejected'
            : 'error';
      const prev = state.runs[d.runId];
      return {
        ...state,
        runs: {
          ...state.runs,
          [d.runId]: {
            runId: d.runId,
            stepIndex: prev?.stepIndex ?? 0,
            status,
            ...(d.error ? { error: d.error } : {}),
            ...(istSchrittFehler(d.errorInfo) ? { errorInfo: d.errorInfo } : {}),
            ...(d.notice ? { notice: d.notice } : {}),
          },
        },
      };
    }
    default:
      return state;
  }
}

interface NotificationsStore extends SseState {
  connected: boolean;
  started: boolean;
  /** Failures without a run, oldest first — the same message only once. */
  failures: LocalFailure[];
  start: () => void;
  stop: () => void;
  apply: (msg: SseMessage) => void;
  markRead: (id: number) => Promise<void>;
  markAllRead: () => Promise<void>;
  dismissRun: (runId: number) => void;
  reportFailure: (failure: LocalFailure) => void;
  dismissFailure: (failure: LocalFailure) => void;
}

const sameFailure = (a: LocalFailure, b: LocalFailure) =>
  a.title === b.title && a.detail === b.detail;

// Non-serializable connection handles live outside the store state.
let controller: AbortController | null = null;
let channel: BroadcastChannel | null = null;

// Cross-feature fan-out of raw SSE messages: page-level consumers (PageEventBridge, ADR 0057)
// subscribe here without coupling to the notification state. `apply` is the single sink for
// both the leader tab (direct SSE) and follower tabs (BroadcastChannel), so subscribers see
// every message exactly once per tab. Module-level so subscribing works before start().
const sseListeners = new Set<(msg: SseMessage) => void>();

export function subscribeSseMessages(listener: (msg: SseMessage) => void): () => void {
  sseListeners.add(listener);
  return () => {
    sseListeners.delete(listener);
  };
}

export const useNotificationsStore = create<NotificationsStore>((set, get) => ({
  notifications: [],
  runs: {},
  failures: [],
  connected: false,
  started: false,

  apply: (msg) => {
    set((s) => reduceSse(s, msg));
    for (const listener of sseListeners) {
      // A faulty subscriber must not break the stream or sibling subscribers.
      try {
        listener(msg);
      } catch (err) {
        console.error('SSE message listener failed:', err);
      }
    }
  },

  start: () => {
    if (get().started) return;
    const token = useAuthStore.getState().token;
    if (!token) return;
    set({ started: true });

    void loadInitial(set);

    channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel('morfira-notifications')
        : null;
    channel?.addEventListener('message', (e) => get().apply(e.data as SseMessage));

    controller = new AbortController();
    const signal = controller.signal;

    const onMessage = (msg: SseMessage) => {
      get().apply(msg);
      channel?.postMessage(msg);
    };

    // Reconnecting read loop; only the leader tab runs it.
    const runLeader = async () => {
      set({ connected: true });
      while (!signal.aborted) {
        try {
          await openSseStream('/api/stream', token, onMessage, signal);
        } catch (err) {
          // Expired or revoked session (ADR 0171): do not reconnect — the token will never be
          // accepted again —, but sign out as with any other 401. The cause was a logout in another
          // tab: this one then knocked every three seconds.
          if (err instanceof SseHttpError && err.status === 401) {
            void useAuthStore.getState().logout({ revoke: false });
            break;
          }
          // otherwise: connection dropped — fall through to backoff + reconnect
        }
        if (signal.aborted) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      set({ connected: false });
    };

    // Single SSE connection per browser: the Web Locks API elects one leader tab; when it closes
    // the lock releases and another tab takes over. Without Web Locks, each tab connects.
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (locks) {
      void locks
        .request('morfira-sse-leader', { signal }, async () => {
          await runLeader();
        })
        .catch(() => undefined);
    } else {
      void runLeader();
    }
  },

  stop: () => {
    controller?.abort();
    controller = null;
    channel?.close();
    channel = null;
    // Discard the content too: the bell of a signed-out user does not belong to the next one.
    set({ started: false, connected: false, notifications: [], runs: {}, failures: [] });
  },

  markRead: async (id) => {
    await api.post(`/api/notifications/${id}/read`, {}).catch(() => undefined);
    set((s) => ({
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, readAt: new Date().toISOString() } : n
      ),
    }));
  },

  markAllRead: async () => {
    await api.post('/api/notifications/read-all', {}).catch(() => undefined);
    const now = new Date().toISOString();
    set((s) => ({
      notifications: s.notifications.map((n) => (n.readAt ? n : { ...n, readAt: now })),
    }));
  },

  dismissRun: (runId) =>
    set((s) => {
      const runs = { ...s.runs };
      delete runs[runId];
      return { runs };
    }),

  // Pressed again with the same outcome: one message, not a stack of them.
  reportFailure: (failure) =>
    set((s) => ({ failures: [...s.failures.filter((f) => !sameFailure(f, failure)), failure] })),

  dismissFailure: (failure) =>
    set((s) => ({ failures: s.failures.filter((f) => !sameFailure(f, failure)) })),
}));

// On session end, end the stream (ADR 0171) — otherwise it would keep reading with the revoked token.
onSessionEnd(() => useNotificationsStore.getState().stop());

interface NotificationRow {
  id: number;
  app_id: number | null;
  level: string;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
  url?: string | null;
}

async function loadInitial(set: (partial: Partial<SseState>) => void): Promise<void> {
  try {
    const res = await api.get<{ data: NotificationRow[] }>('/api/notifications');
    set({
      notifications: res.data.map((r) => ({
        id: r.id,
        appId: r.app_id,
        level: r.level,
        title: r.title,
        body: r.body,
        readAt: r.read_at,
        createdAt: r.created_at,
        ...(r.url ? { url: r.url } : {}),
      })),
    });
  } catch {
    // ignore — the bell simply stays empty until the next pushed notification
  }
}
