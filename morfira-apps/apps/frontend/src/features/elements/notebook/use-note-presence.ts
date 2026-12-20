import { useEffect, useRef, useState } from 'react';

import { beatPresence, leavePresence, type NotebookRef } from './notebook-api.js';

const HEARTBEAT_MS = 15_000;

/**
 * Presence on a page of the notebook (ADR 0520): reports every 15 s that the page is open
 * and whether writing is going on, and returns the **others**. If “writing” changes, the
 * report goes immediately — the indication is meant to warn before two work on the same spot. Best-effort like
 * the editors' presence: a network error never disturbs the page.
 */
export function useNotePresence(
  ref: NotebookRef,
  noteId: string | null,
  editing: boolean
): { username: string; editing: boolean }[] {
  const [others, setOthers] = useState<{ username: string; editing: boolean }[]>([]);
  const schreibt = useRef(editing);
  const senden = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!noteId) {
      setOthers([]);
      return;
    }
    let aktiv = true;
    const beat = () => {
      void beatPresence(ref, noteId, schreibt.current).then(
        (liste) => {
          if (aktiv) setOthers(liste);
        },
        () => undefined
      );
    };
    senden.current = beat;
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    return () => {
      aktiv = false;
      senden.current = null;
      clearInterval(timer);
      void leavePresence(ref, noteId).catch(() => undefined);
    };
  }, [ref, noteId]);

  useEffect(() => {
    if (schreibt.current === editing) return;
    schreibt.current = editing;
    senden.current?.();
  }, [editing]);

  return others;
}
