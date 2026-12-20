import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Keyboard of a modal dialog (ADR 0449, remainder K1/K2 of the template acceptance): **Escape**
 * closes, **Tab** stays in the dialog (focus trap — before, Tab jumped to the page behind), on
 * opening the focus goes in (to a field with `autoFocus`, otherwise the first operable one), on
 * closing it goes back to the trigger — even if that has been re-rendered meanwhile (via its
 * `id`, Korrekturrunde K5).
 *
 * **Escape discards nothing unasked** (correction round M1): `vorDemSchliessen` (before closing)
 * decides whether to close — a form with unsaved changes asks there via the one safety prompt
 * (`useConfirm`, rule 19d). An Escape that a control **inside** the dialog itself consumes — an
 * open suggestion list (`aria-expanded="true"` on a combobox or popup element, a CodeMirror
 * completion) or a handler that called `preventDefault()` — does not close the dialog.
 *
 * If **another** modal dialog lies on top (the help from the dialog, a safety prompt — both
 * `aria-modal`), this hook does nothing: Escape then belongs to the upper one, and the focus may
 * be there. The dialog itself carries `role="dialog"` and `aria-modal="true"`.
 */

const BEDIENBAR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** The operable elements in the dialog — without hidden ones and collapsed `<details>` content. */
export function bedienbareIn(wurzel: HTMLElement): HTMLElement[] {
  return [...wurzel.querySelectorAll<HTMLElement>(BEDIENBAR)].filter((el) => {
    if (el.closest('[hidden],[inert]')) return false;
    const details = el.parentElement?.closest('details');
    // In a collapsed <details> only its own <summary> is reachable.
    if (details && !details.open && !(el.tagName === 'SUMMARY' && el.parentElement === details))
      return false;
    return true;
  });
}

/** Is another modal dialog open that is not this one and does not contain it? */
function andererDialogOben(eigen: HTMLElement): boolean {
  return [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some(
    (d) => d !== eigen && !d.contains(eigen)
  );
}

/**
 * Has a control in the dialog already claimed this Escape for itself? An open suggestion or
 * selection list closes first; only the next Escape applies to the dialog.
 */
export function escapeVerbraucht(e: KeyboardEvent, wurzel: HTMLElement): boolean {
  if (e.defaultPrevented) return true;
  const ziel = e.target instanceof Element ? e.target : null;
  if (
    ziel?.closest(
      '[role="combobox"][aria-expanded="true"],[aria-haspopup][aria-expanded="true"],[aria-autocomplete][aria-expanded="true"]'
    )
  )
    return true;
  return wurzel.querySelector('.cm-tooltip-autocomplete') !== null;
}

/** Find the trigger again — it may have been re-rendered after closing (K5). */
function ausloeserWieder(vorher: HTMLElement | null): () => HTMLElement | null {
  const testid = vorher?.getAttribute('data-testid') ?? null;
  const id = vorher?.id || null;
  return () => {
    if (vorher && document.contains(vorher)) return vorher;
    if (testid) {
      const el = [...document.querySelectorAll<HTMLElement>('[data-testid]')].find(
        (x) => x.getAttribute('data-testid') === testid
      );
      if (el) return el;
    }
    return id ? document.getElementById(id) : null;
  };
}

export function useDialogFokus(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  opts: {
    aktiv?: boolean;
    /** Before closing via Escape: `false` leaves the dialog open (e.g. after “Abbrechen” (cancel) in the prompt). */
    vorDemSchliessen?: () => boolean | Promise<boolean>;
  } = {}
): void {
  const aktiv = opts.aktiv !== false;
  // The trigger — read on the **first render**, before a field with `autoFocus` in the dialog takes
  // the focus (in the effect it would already be that field, and after closing only `BODY` would remain, K5).
  const [ausloeser] = useState(() =>
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
  );
  const schliessen = useRef(onClose);
  const fragen = useRef(opts.vorDemSchliessen);
  useEffect(() => {
    schliessen.current = onClose;
    fragen.current = opts.vorDemSchliessen;
  });

  // Focus in on opening, back to the trigger on closing.
  useEffect(() => {
    const wurzel = ref.current;
    if (!wurzel) return;
    const vorher = ausloeser && !wurzel.contains(ausloeser) ? ausloeser : null;
    const wieder = ausloeserWieder(vorher && vorher !== document.body ? vorher : null);
    if (!wurzel.contains(document.activeElement)) {
      const ziel =
        wurzel.querySelector<HTMLElement>('[autofocus]') ?? bedienbareIn(wurzel)[0] ?? wurzel;
      if (ziel === wurzel && !wurzel.hasAttribute('tabindex')) wurzel.tabIndex = -1;
      ziel.focus();
    }
    return () => {
      // After the render that removes the dialog (the trigger may be recreated in the process) — and
      // only if the focus is not meanwhile wanted elsewhere (another dialog, a field).
      setTimeout(() => {
        const jetzt = document.activeElement;
        if (jetzt && jetzt !== document.body && document.contains(jetzt)) return;
        wieder()?.focus();
      }, 0);
    };
    // Only on opening/closing — not on every new onClose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!aktiv) return;
    let fragtGerade = false;
    const onKey = (e: KeyboardEvent) => {
      const wurzel = ref.current;
      if (!wurzel || andererDialogOben(wurzel)) return;
      if (e.key === 'Escape') {
        if (escapeVerbraucht(e, wurzel) || fragtGerade) return;
        e.preventDefault();
        const frage = fragen.current;
        if (!frage) {
          schliessen.current();
          return;
        }
        // Where the focus was before the follow-up question — after “Abbrechen” (cancel) it goes back (N2).
        const davor = document.activeElement as HTMLElement | null;
        const antwort = frage();
        // Without changes the question says “yes” right away — then close without a detour.
        if (typeof antwort === 'boolean') {
          if (antwort) schliessen.current();
          return;
        }
        fragtGerade = true;
        void antwort
          .then((ok) => {
            if (ok) {
              schliessen.current();
              return;
            }
            setTimeout(() => {
              const w = ref.current;
              if (!w) return;
              const jetzt = document.activeElement;
              if (jetzt && jetzt !== document.body && w.contains(jetzt)) return;
              const ziel =
                davor && document.contains(davor) && w.contains(davor) ? davor : bedienbareIn(w)[0];
              ziel?.focus();
            }, 0);
          })
          .finally(() => {
            fragtGerade = false;
          });
        return;
      }
      if (e.key !== 'Tab') return;
      const liste = bedienbareIn(wurzel);
      const erstes = liste[0];
      const letztes = liste[liste.length - 1];
      const jetzt = document.activeElement as HTMLElement | null;
      if (!erstes || !letztes) {
        e.preventDefault();
        return;
      }
      if (!jetzt || !wurzel.contains(jetzt)) {
        e.preventDefault();
        (e.shiftKey ? letztes : erstes).focus();
      } else if (e.shiftKey && (jetzt === erstes || jetzt === wurzel)) {
        e.preventDefault();
        letztes.focus();
      } else if (!e.shiftKey && jetzt === letztes) {
        e.preventDefault();
        erstes.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [aktiv, ref]);
}
