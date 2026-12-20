import { ansichtKopf } from '../stores/ansicht-store.js';

/**
 * Minimal fetch-based Server-Sent-Events reader. Unlike the native `EventSource`, fetch lets us
 * send the `Authorization: Bearer` header (the app authenticates via a localStorage token, not a
 * cookie), so the token never has to travel in the URL. Resolves when the stream ends or aborts.
 */
export interface SseMessage {
  event: string;
  data: unknown;
}

/**
 * The stream was rejected with an HTTP error. Carries the status so that a caller that
 * reconnects can distinguish an expired or revoked session (401) from a network dropout
 * (ADR 0171) — otherwise it knocks every few seconds with a dead token.
 */
export class SseHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SseHttpError';
    this.status = status;
  }
}

export async function openSseStream(
  url: string,
  token: string,
  onMessage: (msg: SseMessage) => void,
  signal: AbortSignal,
  init?: { method?: string; body?: string }
): Promise<void> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'text/event-stream',
    ...ansichtKopf(), // “View as role” (ADR 0334)
  };
  if (init?.body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(url, {
    method: init?.method ?? 'GET',
    headers,
    ...(init?.body !== undefined ? { body: init.body } : {}),
    signal,
  });
  if (!resp.ok || !resp.body) {
    // Take along the server message (e.g. AI_NOT_CONFIGURED, rate limit) instead of just the status —
    // an error body here is normal JSON in ApiError format, not an event stream.
    let detail = '';
    try {
      const parsed = (await resp.json()) as { message?: unknown };
      if (typeof parsed?.message === 'string') detail = parsed.message;
    } catch {
      // no JSON body — the status has to suffice
    }
    throw new SseHttpError(detail || `SSE connect failed: ${resp.status}`, resp.status);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // Frames are separated by a blank line.
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const msg = parseFrame(frame);
      if (msg) onMessage(msg);
    }
  }
}

function parseFrame(frame: string): SseMessage | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith(':')) continue; // comment / heartbeat
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return null;
  try {
    return { event, data: JSON.parse(dataLines.join('\n')) as unknown };
  } catch {
    return { event, data: dataLines.join('\n') };
  }
}
