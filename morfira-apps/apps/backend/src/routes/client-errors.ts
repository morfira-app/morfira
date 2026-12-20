import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { recordDiagnosticError } from '../services/diagnostics/error-buffer.js';

/**
 * `POST /api/client-errors` — the path from the browser into the error buffer (ADR 0144, E2).
 *
 * Of an error in the browser there was no trace on the server: "a yellow box appears for me"
 * was out of reach of the admin **and** the assistant. The endpoint closes that without opening a
 * gateway for abuse:
 *
 *  - **Signed in**, any role — a user's error is the interesting one.
 *  - **Built with an allowlist:** only the fields named here are read; a client that sends
 *    more fills nothing. Redaction runs in the buffer, so **before** storing.
 *  - **Throttled per session**, so that an error loop in the browser does not flood the table.
 *    Deliberately a simple in-process counter: single tenant, one process (like the
 *    JWT denylist) — and a limit that has to ask a database is part of the
 *    problem during a flood.
 */
export const clientErrorsRouter = Router();

/** At most this many reports per user and window — a loop should not be logged. */
const MAX_JE_FENSTER = 20;
const FENSTER_MS = 60_000;

const zaehler = new Map<string, { fenster: number; anzahl: number }>();

/** Kept pure: the throttle is the only place that holds off a flood — it deserves testing. */
export function darfMelden(
  username: string,
  jetzt: number,
  speicher: Map<string, { fenster: number; anzahl: number }> = zaehler
): boolean {
  const fenster = Math.floor(jetzt / FENSTER_MS);
  const stand = speicher.get(username);
  if (!stand || stand.fenster !== fenster) {
    speicher.set(username, { fenster, anzahl: 1 });
    return true;
  }
  if (stand.anzahl >= MAX_JE_FENSTER) return false;
  stand.anzahl += 1;
  return true;
}

interface MeldungsRumpf {
  message?: unknown;
  stackHead?: unknown;
  route?: unknown;
  requestId?: unknown;
  appId?: unknown;
}

function alsText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

clientErrorsRouter.post('/', requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as MeldungsRumpf;
  const message = alsText(body.message);
  const username = req.auth?.username ?? 'unbekannt';

  // Without a report there is nothing to log — and no error to report: the client should not
  // fail itself on a discarded diagnostic.
  if (!message || !darfMelden(username, Date.now())) {
    res.json({ data: { accepted: false } });
    return;
  }

  const appId = Number(body.appId);
  await recordDiagnosticError({
    source: 'client',
    username,
    message,
    requestId: alsText(body.requestId),
    stackHead: alsText(body.stackHead),
    route: alsText(body.route),
    ...(Number.isInteger(appId) && appId > 0 ? { appId } : {}),
  });
  res.json({ data: { accepted: true } });
});
