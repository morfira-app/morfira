import { useRef, useState } from 'react';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';

import { api, ApiClientError } from '../../../lib/api-client.js';

/** What the server says about an indexed description (ADR 0444). */
export interface IndexKopf {
  title?: string;
  version?: string;
  format: string;
  operationen: number;
  veraltet: number;
}

/** A created index: identifier, header and the connector draft from the description. */
export interface BeschreibungsIndex {
  id: string;
  quelle: string;
  kopf: IndexKopf;
  /**
   * `warnings` are English (the build agent reads them too); the person reads `notes` through their
   * keys (`httpConnectors.scaffoldNotes.…`, AP9).
   */
  scaffold?: {
    config: HttpConnectorConfig;
    warnings: string[];
    notes?: Array<{ messageKey: string; params: Record<string, string> }>;
  };
}

/** The kind of a rejection — `connectorOps.import.reason.<reason>`. */
export function grundVon(err: unknown): string {
  if (err instanceof ApiClientError) {
    const g = (err.details as { grund?: unknown } | undefined)?.grund;
    if (typeof g === 'string') return g;
    if (err.code === 'TOO_LARGE' || err.status === 413) return 'too_large';
    if (err.code === 'BAD_REQUEST') return 'empty';
  }
  return 'unknown';
}

export interface Beschreibung {
  index: BeschreibungsIndex | null;
  laeuft: boolean;
  fehler: string | null;
  ladenUrl: (url: string, connectorId?: number) => Promise<BeschreibungsIndex | null>;
  ladenDatei: (inhalt: Blob, name: string) => Promise<BeschreibungsIndex | null>;
  /** Set an error (search, suggestion) — `expired` closes the index, it is no longer there. */
  melde: (err: unknown) => void;
  schliessen: () => void;
  /**
   * Cancel loading (acceptance: a hanging fetch could not be canceled): the request is closed,
   * and the server then aborts fetching the description.
   */
  abbrechen: () => void;
}

/**
 * An index of an API description as the UI holds it (ADR 0444, acceptance A-M4/A-M6): one place
 * for the connector form (draft from the description) and the operations editor (search,
 * suggestion) — the same index for both, until the admin closes it. If it is no longer on the server
 * (expired, replaced, restart), it disappears here too: no dead hits.
 */
export function useBeschreibung(): Beschreibung {
  const [index, setIndex] = useState<BeschreibungsIndex | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const laufend = useRef<AbortController | null>(null);

  const melde = (err: unknown) => {
    const g = grundVon(err);
    setFehler(g);
    if (g === 'expired') setIndex(null);
  };

  const mit = async (
    f: (signal: AbortSignal) => Promise<BeschreibungsIndex>
  ): Promise<BeschreibungsIndex | null> => {
    laufend.current?.abort();
    const ctrl = new AbortController();
    laufend.current = ctrl;
    setLaeuft(true);
    setFehler(null);
    try {
      const i = await f(ctrl.signal);
      if (ctrl.signal.aborted) return null;
      setIndex(i);
      return i;
    } catch (err) {
      // Canceled: no error, just silence — the admin wanted it that way.
      if (!ctrl.signal.aborted) melde(err);
      return null;
    } finally {
      if (laufend.current === ctrl) {
        laufend.current = null;
        setLaeuft(false);
      }
    }
  };

  return {
    index,
    laeuft,
    fehler,
    melde,
    schliessen: () => {
      setIndex(null);
      setFehler(null);
    },
    abbrechen: () => {
      laufend.current?.abort();
      laufend.current = null;
      setLaeuft(false);
    },
    ladenUrl: (url, connectorId) =>
      mit(async (signal) => {
        const r = await api.post<{ data: BeschreibungsIndex }>(
          '/api/admin/openapi-index',
          { url: url.trim(), ...(connectorId !== undefined ? { connectorId } : {}) },
          signal
        );
        return r.data;
      }),
    ladenDatei: (inhalt, name) =>
      mit(async (signal) => {
        // As raw bytes: a JSON file with its own type would be caught by the server's 1 MB parser.
        const roh = new Blob([inhalt], { type: 'application/octet-stream' });
        const r = await api.postFile<{ data: BeschreibungsIndex }>(
          `/api/admin/openapi-index/upload?filename=${encodeURIComponent(name)}`,
          roh,
          signal
        );
        return r.data;
      }),
  };
}
