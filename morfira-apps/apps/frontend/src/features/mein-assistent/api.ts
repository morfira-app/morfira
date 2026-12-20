import { api } from '../../lib/api-client.js';
import { useAuthStore } from '../../stores/auth-store.js';

/** The personal assistant (`GET /api/assistent`, ADR 0546). */
export interface AssistentStand {
  erlaubt: boolean;
  eingerichtet: boolean;
  agent: string | null;
  pausiert: boolean;
  /** Why it is not working right now — `null` if it may work. */
  ruht: string | null;
  apps: Array<{ slug: string; name: string }>;
  anweisung: string;
}

export interface Beitrag {
  role: 'user' | 'assistant';
  content: string;
  /** Which tools the run called — the evidence under the answer; a proposal names its id. */
  calls?: Array<{ tool: string; error: boolean; proposalId?: number }>;
  lauf?: { runId: string | null; ausgang: string | null };
  /**
   * Who answered (ADR 0605): the user assistant of an app
   * (`app`, scope “this app”) or the personal assistant in Core (`core`; older answers: none).
   */
  maschine?: 'app' | 'core';
  /** With `maschine: 'app'`: the app the answer is about. */
  app?: { id: number; slug: string };
  /** What the run read (ADR 0600): arguments and hit counts, no rows — read again on demand. */
  belege?: Beleg[];
}

export type { Beleg, BelegLesung, BelegNichtLesbar, BelegSpalte } from '../shared/belege-typen.js';
import type { Beleg, BelegLesung, BelegNichtLesbar } from '../shared/belege-typen.js';

export interface FadenKurz {
  id: number;
  title: string;
  updatedAt: string;
}

/**
 * Whom the bar asks (E46 a, ADR 0605): `app` — the user assistant of the open app, which only
 * proposes; `alle` — the personal assistant across all apps.
 */
export type Bezug = 'app' | 'alle';

/** Where the person currently is — short name; name and title are read by the server itself (ADR 0547). */
export interface Ort {
  app?: string;
  seite?: string;
  /** The open record of the page (ADR 0557) — read only on sending. */
  datensatz?: string;
  tabelle?: string;
}

export const assistentApi = {
  stand: () => api.get<{ data: AssistentStand }>('/api/assistent').then((r) => r.data),
  einrichten: () => api.post<{ data: AssistentStand }>('/api/assistent', {}).then((r) => r.data),
  aendern: (body: { pausiert?: boolean; anweisung?: string }) =>
    api.put<{ data: AssistentStand }>('/api/assistent', body).then((r) => r.data),
  /** Removes the assistant. The memory stays with the person, unless they do not want that (E15). */
  entfernen: (gedaechtnisLoeschen = false) =>
    api.delete(`/api/assistent${gedaechtnisLoeschen ? '?gedaechtnis=loeschen' : ''}`),
  einstellungen: () =>
    api
      .get<{
        data: {
          erlaubt: boolean;
          emailDomains?: string[];
          heuteModell?: string;
          /** Maximum number of routines per person (ADR 0572) — missing on older servers. */
          routinenMax?: number;
          routinenVorgabe?: number;
          heuteModellExtern?: boolean;
        };
      }>('/api/assistent/einstellungen')
      .then((r) => r.data),
  /** Which model writes the text above "Heute" (Today) (ADR 0550) — empty: none. */
  heuteModellSetzen: (modell: string, extern: boolean) =>
    api
      .put<{
        data: { heuteModell: string; heuteModellExtern: boolean };
      }>('/api/assistent/einstellungen/heute-modell', { modell, extern })
      .then((r) => r.data),
  /** Maximum number of routines per person (ADR 0572): 0 up to the default. */
  routinenMaxSetzen: (max: number) =>
    api
      .put<{ data: { routinenMax: number } }>('/api/assistent/einstellungen/routinen-max', { max })
      .then((r) => r.data),
  /** To which domains the summary may be sent by email (ADR 0549) — empty: to none. */
  emailDomainsSetzen: (domains: string[]) =>
    api
      .put<{ data: { emailDomains: string[] } }>('/api/assistent/einstellungen/email-domains', {
        domains,
      })
      .then((r) => r.data),
  einstellungenSetzen: (erlaubt: boolean) =>
    api
      .put<{ data: { erlaubt: boolean; werkzeuge?: number } }>('/api/assistent/einstellungen', {
        erlaubt,
      })
      .then((r) => r.data),
  faeden: () => api.get<{ data: FadenKurz[] }>('/api/assistent/faeden').then((r) => r.data),
  faden: (id: number) =>
    api
      .get<{ data: { id: number; messages: Beitrag[] } }>(`/api/assistent/faeden/${id}`)
      .then((r) => r.data),
  fadenLoeschen: (id: number) => api.delete(`/api/assistent/faeden/${id}`),
  beleg: (fadenId: number, runId: string, n: number) =>
    api
      .get<{
        data: BelegLesung | BelegNichtLesbar;
      }>(`/api/assistent/faeden/${fadenId}/belege/${encodeURIComponent(runId)}/${n}`)
      .then((r) => r.data),
};

/** An event from the stream of an answer — those of Core, plus `faden` from Morfira. */
export type StromEreignis = Record<string, unknown> & { type?: string };

/**
 * Asks a question and returns the events of the run, one after the other. Throws with the server's
 * message if the question does not even run (assistant resting, quota, no model).
 */
export async function fragen(
  body: { frage: string; fadenId: number | null; kontext: Ort; bezug?: Bezug },
  onEreignis: (ev: StromEreignis) => void,
  signal: AbortSignal
): Promise<void> {
  const token = useAuthStore.getState().token;
  const res = await fetch('/api/assistent/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const fehler = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(fehler?.message ?? `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let puffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    puffer += decoder.decode(value, { stream: true });
    const teile = puffer.split('\n\n');
    puffer = teile.pop() ?? '';
    for (const teil of teile) {
      const zeile = teil.split('\n').find((l) => l.startsWith('data:'));
      if (!zeile) continue;
      try {
        onEreignis(JSON.parse(zeile.slice(5).trim()) as StromEreignis);
      } catch {
        /* incomplete event — skip it */
      }
    }
  }
}

/** The name of a tool as a human reads it: without the server's prefix. */
export function werkzeugName(tool: string): string {
  return tool.replace(/^mcp_[A-Za-z0-9-]+_/, '');
}
