import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import {
  type Bewegung,
  kannVor,
  kannZurueck,
  merke,
  verlassen,
  type Verlauf,
  type VerlaufEintrag,
  verlaufLesen,
  verlaufSchluessel,
} from './notebook-history.js';

function speicher(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function ablegen(schluessel: string, v: Verlauf) {
  try {
    speicher()?.setItem(schluessel, JSON.stringify(v));
  } catch {
    /* Storage full or blocked: the buttons then apply only until reload. */
  }
}

const indexVon = (state: unknown): number => {
  const n = (state as { __TSR_index?: unknown } | null)?.__TSR_index;
  return typeof n === 'number' ? n : 0;
};

/** The page identifier in an address — as the element reads it. */
const seiteIn = (href: string, param: string): string | null =>
  new URL(href, 'http://x').searchParams.get(param);

export interface NotebookHistory {
  canBack: boolean;
  canForward: boolean;
  back: () => void;
  forward: () => void;
}

/**
 * Back and forward in the notebook (ADR 0523): labels the entries of the browser history with page
 * and section (`notebook-history.ts`) and reports through `onReturn` when the human returns to a
 * labeled entry — then the element restores the section, the page
 * comes from the address anyway.
 */
export function useNotebookHistory(opts: {
  elementId: number;
  /** Name of the address parameter holding the open page. */
  param: string;
  /** The open page, as the element read it from the address. */
  note: string | null;
  section: string | null;
  onReturn: (eintrag: VerlaufEintrag) => void;
}): NotebookHistory {
  const history = useRouter().history;
  const [pfad] = useState(() => history.location.pathname);
  const schluessel = verlaufSchluessel(pfad, opts.elementId);
  const [verlauf, setVerlauf] = useState<Verlauf>(() =>
    verlaufLesen(speicher()?.getItem(schluessel) ?? null)
  );
  const [index, setIndex] = useState(() => indexVon(history.location.state));
  const bewegung = useRef<Bewegung>('LOAD');
  const stand = useRef({ verlauf, index, onReturn: opts.onReturn });
  useEffect(() => {
    stand.current = { verlauf, index, onReturn: opts.onReturn };
  });

  useEffect(
    () =>
      history.subscribe(({ location, action }) => {
        if (location.pathname !== pfad) return;
        const i = indexVon(location.state);
        bewegung.current = action.type;
        setIndex(i);
        if (action.type === 'BACK' || action.type === 'FORWARD' || action.type === 'GO') {
          const eintrag = stand.current.verlauf[i];
          if (eintrag) stand.current.onReturn(eintrag);
        }
      }),
    [history, pfad]
  );

  // Label as soon as the element has caught up with the address — before, the old page would stand under
  // the new number.
  const { note, section, param } = opts;
  useEffect(() => {
    if (seiteIn(history.location.href, param) !== note) return;
    const b = bewegung.current;
    bewegung.current = 'REPLACE';
    setVerlauf((v) => merke(v, index, { note, section }, b));
  }, [history, param, index, note, section]);

  useEffect(() => ablegen(schluessel, verlauf), [schluessel, verlauf]);
  useEffect(
    () => () => ablegen(schluessel, verlassen(stand.current.verlauf, stand.current.index)),
    [schluessel]
  );

  // A new entry reaches the browser only one tick later (spike V2); a back in the same
  // tick would hit the wrong one. `flush` writes it beforehand.
  const back = useCallback(() => {
    history.flush();
    history.back();
  }, [history]);
  const forward = useCallback(() => {
    history.flush();
    history.forward();
  }, [history]);

  return {
    canBack: kannZurueck(verlauf, index),
    canForward: kannVor(verlauf, index),
    back,
    forward,
  };
}
