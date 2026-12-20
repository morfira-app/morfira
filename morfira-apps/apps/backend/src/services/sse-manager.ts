import type { Response } from 'express';
import { config } from '../config.js';
import { logger } from '../logger.js';

/**
 * Real-Time (Phase 10). Holds open Server-Sent-Events connections per username and pushes
 * typed events to them. One user may have several connections (the frontend uses single-tab
 * leader election to keep this to ~one per browser, but the manager does not assume that).
 * No DB dependency — purely an in-memory connection registry.
 */

export interface SseEvents {
  'action:progress': { runId: number; stepIndex: number; stepType: string; status: string };
  'action:completed': { runId: number; status: string };
  'action:failed': { runId: number; status: string; error?: string };
  notification: {
    id: number;
    /** `null`: a message from the assistant — it belongs to the person, not to an app (ADR 0549). */
    appId: number | null;
    level: string;
    title: string;
    body?: string;
    createdAt: string;
    /** Target on click — an address of this application (`/<app>/<page>?runId=…`, ADR 0416). */
    url?: string;
  };
  /** Broadcast-flagged emit_event (ADR 0057) — access-scoped fan-out via broadcastAppEvent. */
  'app:event': { appId: number; name: string; payload?: unknown; source: 'action' | 'workflow' };
}

/**
 * The session behind a connection (ADR 0171). A stream is checked only at setup — after that it
 * runs as long as the socket holds. Without these details a logged-out or revoked
 * token would keep listening over the open connection, and so would an expired one.
 */
export interface SseSession {
  /** `jti` of the token — target of the single revocation (logout). */
  jti?: string;
  /** Issue time (epoch seconds) — target of the per-user revocation if `iatMs` is missing. */
  iat?: number;
  /** Issue time (epoch milliseconds, ADR 0298) — target of the per-user revocation. */
  iatMs?: number;
  /** Login of the device if it is a PIN session (ADR 0328) — target of the per-device-and-person revocation. */
  dev?: string;
  /** Expiry (epoch seconds) — the heartbeat closes the connection after it. */
  exp?: number;
}

interface UserConnections {
  /** From the connect request's JWT — lets app-event scoping honour the global admin bypass. */
  isAdmin: boolean;
  set: Map<Response, SseSession>;
}

const connections = new Map<string, UserConnections>();
let heartbeat: ReturnType<typeof setInterval> | undefined;
const HEARTBEAT_MS = 30_000;

function ensureHeartbeat(): void {
  if (heartbeat) return;
  heartbeat = setInterval(() => {
    // Close expired sessions first (ADR 0171): otherwise the stream would have kept reading with a token
    // that no other request accepts any more.
    const now = Math.floor(Date.now() / 1000);
    closeConnections((_user, session) => session.exp !== undefined && session.exp <= now);
    for (const entry of connections.values()) {
      for (const res of entry.set.keys()) res.write(': ping\n\n');
    }
  }, HEARTBEAT_MS);
  // Don't keep the process alive just for the heartbeat.
  heartbeat.unref?.();
}

/**
 * Upper bound of open connections per user (ADR 0176). Every connection holds a socket and
 * an entry here, and `/api/stream` deliberately has no request limiter (a connection lives for
 * hours). Without a limit a single account could open arbitrarily many. The frontend keeps only one per
 * browser anyway via leader election — the default (10) allows several devices and browsers.
 */
let maxPerUser = config.sseMaxConnectionsPerUser;

/** For tests only: set the limit (the default comes from `SSE_MAX_CONNECTIONS_PER_USER`). */
export function setSseMaxConnectionsPerUserForTests(limit: number): void {
  maxPerUser = limit;
}

export function addConnection(
  username: string,
  res: Response,
  isAdmin = false,
  session: SseSession = {}
): void {
  let entry = connections.get(username);
  if (!entry) {
    entry = { isAdmin, set: new Map() };
    connections.set(username, entry);
  }
  // A user's admin flag is per-account, not per-connection — the latest connect wins.
  entry.isAdmin = isAdmin;
  // Above the limit the **oldest** connection yields (ADR 0176): the new one belongs to the tab that
  // someone has just opened; the oldest is most likely an orphaned tab. Rejecting the new one
  // would instead mean that a user with ten forgotten tabs gets no messages in the fresh one.
  // The `Map` keeps insertion order — the first entry is the oldest. The new one is entered
  // **first**: that way the user's entry is never empty, even if closing the
  // old one should trigger `removeConnection` immediately.
  entry.set.set(res, session);
  while (entry.set.size > maxPerUser) {
    const aelteste = entry.set.keys().next().value;
    if (!aelteste || aelteste === res) break;
    entry.set.delete(aelteste);
    try {
      aelteste.end();
    } catch (err) {
      logger.warn({ err }, 'SSE close of the oldest connection failed');
    }
  }
  ensureHeartbeat();
}

/**
 * Closes every open connection that `matches` applies to, and returns their number
 * (ADR 0171). Called by the revocation (single token or all sessions of a user) and by the
 * heartbeat (expired tokens). The client gets a stream end; if it reconnects, `requireAuth`
 * checks the token like any other request and rejects it.
 */
export function closeConnections(
  matches: (username: string, session: SseSession) => boolean
): number {
  let closed = 0;
  for (const [username, entry] of connections) {
    for (const [res, session] of entry.set) {
      if (!matches(username, session)) continue;
      entry.set.delete(res);
      closed += 1;
      try {
        res.end();
      } catch (err) {
        logger.warn({ err }, 'SSE close failed');
      }
    }
    if (entry.set.size === 0) connections.delete(username);
  }
  return closed;
}

export function removeConnection(username: string, res: Response): void {
  const entry = connections.get(username);
  if (!entry) return;
  entry.set.delete(res);
  if (entry.set.size === 0) connections.delete(username);
}

function writeEvent<K extends keyof SseEvents>(res: Response, event: K, data: SseEvents[K]): void {
  // A faulty/closed socket must not break sibling deliveries.
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (err) {
    logger.warn({ err }, 'SSE write failed');
  }
}

export function sendToUser<K extends keyof SseEvents>(
  username: string,
  event: K,
  data: SseEvents[K]
): void {
  const entry = connections.get(username);
  if (!entry) return;
  for (const res of entry.set.keys()) writeEvent(res, event, data);
}

/** Live SSE connection stats for the monitoring view (R8). */
export function getConnectionStats(): { users: number; connections: number } {
  let total = 0;
  for (const entry of connections.values()) total += entry.set.size;
  return { users: connections.size, connections: total };
}

export function broadcast<K extends keyof SseEvents>(event: K, data: SseEvents[K]): void {
  for (const entry of connections.values()) {
    for (const res of entry.set.keys()) writeEvent(res, event, data);
  }
}

/** Connected users incl. their admin flag — input for access-scoped app-event fan-out. */
export function getConnectedUsers(): Array<{ username: string; isAdmin: boolean }> {
  return Array.from(connections.entries(), ([username, e]) => ({ username, isAdmin: e.isAdmin }));
}

/** Number of open connections for a user (testing/observability). */
export function connectionCount(username: string): number {
  return connections.get(username)?.set.size ?? 0;
}
