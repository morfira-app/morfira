import { create } from 'zustand';

/**
 * Session-diagnostics buffer (ADR 0061): the API client feeds every response's correlation id
 * and every error here, so the session-info panel can quote the last request and the recent
 * failures without re-plumbing each call site. A small ring buffer — this is a support aid, not
 * a log. Values are raw here; the panel redacts/allowlists before anything becomes copyable.
 */

export interface DiagError {
  at: string;
  code: string;
  message: string;
  requestId?: string | null;
}

export interface DiagEvent {
  at: string;
  name: string;
  source?: string;
}

const MAX_ERRORS = 10;
const MAX_EVENTS = 20;

interface DiagState {
  lastRequestId: string | null;
  recentErrors: DiagError[];
  recentEvents: DiagEvent[];
  noteRequestId: (id: string | null) => void;
  noteError: (err: DiagError) => void;
  noteEvent: (evt: DiagEvent) => void;
  clear: () => void;
}

export const useDiagnosticsStore = create<DiagState>((set) => ({
  lastRequestId: null,
  recentErrors: [],
  recentEvents: [],
  noteRequestId: (id) => {
    if (id) set({ lastRequestId: id });
  },
  noteError: (err) =>
    set((s) => ({
      recentErrors: [...s.recentErrors, err].slice(-MAX_ERRORS),
      lastRequestId: err.requestId ?? s.lastRequestId,
    })),
  noteEvent: (evt) => set((s) => ({ recentEvents: [...s.recentEvents, evt].slice(-MAX_EVENTS) })),
  clear: () => set({ recentErrors: [], recentEvents: [] }),
}));
