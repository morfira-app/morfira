import { useCallback, useEffect, useRef, useState } from 'react';
import { unloadWarningSuppressed } from '../../../lib/use-warn-before-unload.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { readNote, readRevision, updateNote, type NotebookRef } from './notebook-api.js';
import type { NotebookNote } from './notebook-model.js';
import { merge3, type MergeMarkers } from './merge3.js';
import { clearDraft, readDraft, writeDraft, type Draft } from './note-draft.js';

export type SaveState =
  | 'idle'
  | 'dirty'
  | 'saving'
  | 'saved'
  | 'savedPending'
  | 'conflict'
  | 'error';

export interface AutosaveOptions {
  /** Markers for places that could not unite by themselves (translated). */
  markers?: MergeMarkers;
}

/** What exists after a conflict: the merged version and how many places stayed open. */
export interface PendingMerge {
  text: string;
  conflicts: number;
  version: number | null;
  theirs: string;
}

const RETRY_MS = 8000;
const DRAFT_MS = 400;
const NO_MARKERS: MergeMarkers = { mine: '<<<<<<<', theirs: '=======', end: '>>>>>>>' };

/**
 * Text of a page with automatic saving (ADR 0380) — the same rules as the note editor
 * (ADR 0225), without a wired action:
 *
 * - saving happens `debounceMs` after the last keystroke, with the version the text
 *   started from (`baseVersion`) — if someone saves in between, Core reports 409, and the own text stays;
 * - **`flush()` before every switch**: the bus has no veto (knowledge management V3), so the
 *   element saves itself before it opens another page;
 * - a newly loaded version is adopted only if nothing unsaved stands in the field.
 *
 * Added since ADR 0520:
 *
 * - **Merging instead of either-or:** after a 409 the own and the foreign version are
 *   united line by line (`merge3`). If both changed different places, that happens
 *   without asking; otherwise the conflict stays, and the choice lies with the human.
 * - **Draft protection:** unsaved text additionally lies in the browser's session storage and
 *   is offered after a crash or network outage.
 * - **A failed save is repeated**, instead of waiting for the next keystroke.
 */
export function useNoteAutosave(
  ref: NotebookRef,
  note: NotebookNote | undefined,
  debounceMs: number,
  opts: AutosaveOptions = {}
) {
  const [text, setTextState] = useState('');
  const [state, setState] = useState<SaveState>('idle');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<PendingMerge | null>(null);
  /** Counter: the foreign version was merged in without asking — for a short hint. */
  const [mergedCount, setMergedCount] = useState(0);
  /** The page carries the mark “with AI help” — loaded with it, or just taken over (ADR 0619). */
  const [aiAssisted, setAiAssisted] = useState(false);
  /**
   * Text from the writing aid stands in the field and has not been saved with its mark yet. Stays
   * set through a failed save, a merge and a draft — only a save that carried it clears it.
   */
  const kiHilfe = useRef(false);
  const latest = useRef('');
  const gesendet = useRef<string | null>(null);
  const basis = useRef<number | null>(null);
  /** The text of version `basis` — the common starting point when merging. */
  const basisText = useRef<string | null>(null);
  const noteId = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const laufend = useRef<Promise<void> | null>(null);
  const zustand = useRef<SaveState>('idle');
  /** Puts text into the editor without losing the caret (set by the page building block). */
  const applier = useRef<((value: string) => void) | null>(null);
  const markers = useRef(opts.markers ?? NO_MARKERS);
  useEffect(() => {
    markers.current = opts.markers ?? NO_MARKERS;
  }, [opts.markers]);
  const setze = (s: SaveState) => {
    zustand.current = s;
    setState(s);
  };

  // New page or newly loaded version: adopt, as long as nothing of one's own is unsaved.
  useEffect(() => {
    if (!note) return;
    const andereSeite = noteId.current !== note.id;
    const ungesichert =
      zustand.current === 'dirty' ||
      zustand.current === 'saving' ||
      zustand.current === 'conflict' ||
      zustand.current === 'error';
    if (!andereSeite && ungesichert) return;
    noteId.current = note.id;
    if (andereSeite) kiHilfe.current = false;
    // On the same page the mark is never taken back: Core keeps it, a stale read must not hide it.
    setAiAssisted((v) => note.aiAssisted === true || (!andereSeite && v));
    basis.current = note.version;
    basisText.current = note.bodyMd;
    latest.current = note.bodyMd;
    setTextState(note.bodyMd);
    if (andereSeite) {
      setze('idle');
      setPending(null);
      // A draft from this session that was not saved — offer it, do not force it.
      const entwurf = readDraft(note.id);
      if (entwurf && entwurf.text !== note.bodyMd) setDraft(entwurf);
      else {
        if (entwurf) clearDraft(note.id);
        setDraft(null);
      }
    }
  }, [note]);

  /** Fetch the foreign version and unite it with the own; `null` if that does not work. */
  const vereinen = useCallback(
    async (id: string): Promise<PendingMerge | null> => {
      try {
        const fremd = await readNote(ref, id);
        let ausgang = basisText.current;
        if (ausgang === null && basis.current !== null) {
          ausgang = (await readRevision(ref, id, basis.current)).bodyMd;
        }
        if (ausgang === null) return null;
        const ergebnis = merge3(ausgang, latest.current, fremd.bodyMd, markers.current);
        return { ...ergebnis, version: fremd.version, theirs: fremd.bodyMd };
      } catch {
        // Without the foreign version it stays with the conflict, with the two old routes.
        return null;
      }
    },
    [ref]
  );

  const save = useCallback(
    async (opts: { overwrite?: boolean } = {}): Promise<void> => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (laufend.current) await laufend.current;
      const id = noteId.current;
      if (!id) return;
      const darf =
        zustand.current === 'dirty' ||
        zustand.current === 'error' ||
        (opts.overwrite && zustand.current === 'conflict');
      if (!darf) return;
      const body = latest.current;
      const mitHilfe = kiHilfe.current;
      gesendet.current = body;
      setze('saving');
      const lauf = (async () => {
        try {
          const res = await updateNote(ref, id, {
            bodyMd: body,
            ...(basis.current !== null && !opts.overwrite ? { baseVersion: basis.current } : {}),
            ...(mitHilfe ? { aiAssisted: true } : {}),
          });
          if (noteId.current !== id) return;
          // Core keeps the mark from now on — later saves need not repeat it.
          if (mitHilfe) kiHilfe.current = false;
          basis.current = res.version;
          basisText.current = body;
          setPending(null);
          if (latest.current !== body) setze('dirty');
          else {
            // The still-waiting draft too: otherwise, after saving, it would store a state
            // that no longer exists as a draft.
            if (draftTimer.current) clearTimeout(draftTimer.current);
            draftTimer.current = null;
            clearDraft(id);
            setze(res.indexError ? 'savedPending' : 'saved');
          }
        } catch (err) {
          if (noteId.current !== id) return;
          if (!(err instanceof ApiClientError && err.status === 409)) {
            setze('error');
            return;
          }
          const ergebnis = await vereinen(id);
          if (noteId.current !== id) return;
          if (ergebnis && ergebnis.conflicts === 0) {
            // Both wrote in different places: unite and save right away.
            basis.current = ergebnis.version;
            basisText.current = ergebnis.theirs;
            setMergedCount((n) => n + 1);
            if (ergebnis.text !== latest.current) {
              latest.current = ergebnis.text;
              if (applier.current) applier.current(ergebnis.text);
              else setTextState(ergebnis.text);
            }
            setze('dirty');
            return;
          }
          setPending(ergebnis);
          setze('conflict');
        }
      })();
      laufend.current = lauf;
      await lauf;
      laufend.current = null;
      // Kept typing during saving (or just merged): right afterwards.
      if (zustand.current === 'dirty' && noteId.current === id) {
        timer.current = setTimeout(() => void save(), Math.min(debounceMs, 400));
      } else if (zustand.current === 'error' && noteId.current === id) {
        timer.current = setTimeout(() => void save(), RETRY_MS);
      }
    },
    [ref, debounceMs, vereinen]
  );

  const setText = useCallback(
    (value: string) => {
      latest.current = value;
      setTextState(value);
      const id = noteId.current;
      if (id) {
        if (draftTimer.current) clearTimeout(draftTimer.current);
        draftTimer.current = setTimeout(() => {
          const offen = zustand.current !== 'saved' && zustand.current !== 'savedPending';
          if (offen && noteId.current === id) {
            writeDraft(id, {
              text: latest.current,
              base: basis.current,
              at: Date.now(),
              ...(kiHilfe.current ? { aiAssisted: true } : {}),
            });
          }
        }, DRAFT_MS);
      }
      if (zustand.current === 'conflict') return; // first decide, then save again
      setze('dirty');
      if (timer.current) clearTimeout(timer.current);
      if (debounceMs > 0) timer.current = setTimeout(() => void save(), debounceMs);
    },
    [debounceMs, save]
  );

  /** Save unsaved work immediately — before a page switch, renaming or deleting. */
  const flush = useCallback(async () => {
    if (zustand.current === 'dirty' || zustand.current === 'error' || laufend.current) await save();
  }, [save]);

  /** After a conflict: adopt the merged version — open places stand marked in the text. */
  const merge = useCallback(async () => {
    const id = noteId.current;
    if (!id || zustand.current !== 'conflict') return;
    const ergebnis = pending ?? (await vereinen(id));
    if (!ergebnis || noteId.current !== id) return;
    basis.current = ergebnis.version;
    basisText.current = ergebnis.theirs;
    latest.current = ergebnis.text;
    if (applier.current) applier.current(ergebnis.text);
    else setTextState(ergebnis.text);
    setPending(null);
    setze('dirty');
    await save();
  }, [pending, vereinen, save]);

  const restoreDraft = useCallback(() => {
    const id = noteId.current;
    if (!draft || !id) return;
    // The draft started from its own version — if the page has changed since, Core
    // reports that on saving, and the two states are merged.
    if (draft.base !== basis.current) {
      basis.current = draft.base;
      basisText.current = null;
    }
    if (draft.aiAssisted) {
      kiHilfe.current = true;
      setAiAssisted(true);
    }
    latest.current = draft.text;
    if (applier.current) applier.current(draft.text);
    else setTextState(draft.text);
    setDraft(null);
    setze('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), Math.min(debounceMs, 400));
  }, [draft, debounceMs, save]);

  const discardDraft = useCallback(() => {
    if (noteId.current) clearDraft(noteId.current);
    setDraft(null);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (draftTimer.current) clearTimeout(draftTimer.current);
    },
    []
  );

  // When the network comes back, try again right away; and whoever closes the tab with unsaved work is
  // asked — the draft in the session storage does not survive closing.
  useEffect(() => {
    const online = () => {
      if (zustand.current === 'error') void save();
    };
    const verlassen = (e: BeforeUnloadEvent) => {
      const offen =
        zustand.current === 'dirty' ||
        zustand.current === 'saving' ||
        zustand.current === 'error' ||
        zustand.current === 'conflict';
      if (!offen) return;
      const id = noteId.current;
      if (id) {
        writeDraft(id, {
          text: latest.current,
          base: basis.current,
          at: Date.now(),
          ...(kiHilfe.current ? { aiAssisted: true } : {}),
        });
      }
      // Signed out for silence (ADR 0616): the draft is safe, and nobody is there to answer.
      if (unloadWarningSuppressed()) return;
      e.preventDefault();
    };
    window.addEventListener('online', online);
    window.addEventListener('beforeunload', verlassen);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('beforeunload', verlassen);
    };
  }, [save]);

  /**
   * A change beside the text (renaming, moving, sharing) has produced a new version.
   * Without adopting it, the next keystroke would save against the old one — Core reported a
   * conflict with the own renaming (walkthrough phase 2).
   */
  const adoptVersion = useCallback((v: number | null) => {
    if (v !== null) basis.current = v;
  }, []);

  /**
   * Text from the writing aid is being taken over (ADR 0619): the next save carries the mark.
   * Called **before** the text goes into the editor, so that no save can slip in between.
   */
  const markAiAssisted = useCallback(() => {
    kiHilfe.current = true;
    setAiAssisted(true);
  }, []);

  /** The page building block reports how text gets into the editor without losing the caret. */
  const setApplier = useCallback((f: ((value: string) => void) | null) => {
    applier.current = f;
  }, []);

  return {
    text,
    setText,
    state,
    save,
    flush,
    adoptVersion,
    merge,
    pending,
    mergedCount,
    draft,
    restoreDraft,
    discardDraft,
    setApplier,
    aiAssisted,
    markAiAssisted,
  };
}
