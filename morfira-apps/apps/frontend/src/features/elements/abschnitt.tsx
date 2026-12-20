import { createContext, useContext, type ReactNode } from 'react';
import type { PageElement } from '@morfira/types';
import {
  abschnittBauform,
  abschnittskarteAktiv,
  type AbschnittBauform,
} from '@morfira/builder-shared';
import { useOptikGeneration } from '../shell/optik-generation.js';

/**
 * The section card (ADR 0479).
 *
 * **One surface for every data surface.** From look generation 2, table, chart, tabs,
 * tile, form, calendar, task list and the workflow building blocks stand on the same card —
 * which types is in `ABSCHNITTSKARTE_TYPEN` (`@morfira/builder-shared`), when it applies, in
 * `abschnittskarteAktiv`. This file holds the appearance: the tokens, the classes and the
 * grandfathering of generation 1.
 *
 * **Tokens instead of fixed values — read with a fallback at the consumer.** No class here sets a
 * token; each **reads** it with the value of the style “sachlich” (plain) as fallback
 * (`bg-[var(--abschnitt-flaeche,var(--surface))]`). The style control (AP 2.4) sets the tokens for
 * “weich” (soft) on the app wrapper (`appearanceToCssVars`) — then it swaps values, not classes. Deliberately
 * no declaration on the attribute `data-optik-generation`: A custom property that points via `var()` at
 * `--surface` would be computed where it is declared — under the dark panel of the
 * appearance preview (`.dark` below the attribute) the light surface would stand (lesson from
 * ADR 0475). The fallback at the consumer computes on the element itself.
 *
 * **Grandfathering in one place.** Elements that already had a card of their own fetch its
 * surface classes from here (`useEigeneKarte`): Generation 1 gets the old class **literally**,
 * generation 2 the tokens. Guard: `abschnittskarte-tokens.test.ts` (every token has a consumer,
 * no element of the list carries the old surface itself).
 */

/**
 * The tokens of the card and of the page background — name, fallback (= style “sachlich”),
 * meaning. The guard checks that every name is read in the classes below with
 * exactly this fallback.
 */
export const ABSCHNITT_TOKENS = [
  { name: '--abschnitt-flaeche', rueckfall: 'var(--surface)', bedeutung: 'Grund der Karte' },
  {
    name: '--abschnitt-rahmen',
    rueckfall: '1px solid var(--edge)',
    bedeutung: 'Rahmen der Karte als `border`-Kurzform („weich“: `none`)',
  },
  { name: '--abschnitt-rundung', rueckfall: '6px', bedeutung: 'Eckenrundung der Karte' },
  { name: '--abschnitt-schatten', rueckfall: 'none', bedeutung: 'Schatten der Karte' },
  {
    name: '--abschnitt-innenabstand',
    rueckfall: '16px',
    bedeutung:
      'Abstand des Inhalts zum Rand; die Kopfzeile nimmt drei Viertel davon nach oben/unten',
  },
  { name: '--abschnitt-titel-groesse', rueckfall: '15px', bedeutung: 'Schriftgröße des Titels' },
  { name: '--abschnitt-titel-gewicht', rueckfall: '600', bedeutung: 'Schriftgewicht des Titels' },
  { name: '--abschnitt-titel-farbe', rueckfall: 'var(--content)', bedeutung: 'Farbe des Titels' },
  {
    name: '--seitengrund',
    rueckfall: 'var(--surface-sunken)',
    bedeutung: 'Grund der Seite, von dem sich die Karte abhebt',
  },
] as const;

/** Surface, border, rounding, shadow — the card itself. */
export const ABSCHNITT_FLAECHE =
  'bg-[var(--abschnitt-flaeche,var(--surface))] [border:var(--abschnitt-rahmen,1px_solid_var(--edge))] rounded-[var(--abschnitt-rundung,6px)] [box-shadow:var(--abschnitt-schatten,none)]';
/** Innenabstand rundum — Bauform `innen`. */
export const ABSCHNITT_INNEN = 'p-[var(--abschnitt-innenabstand,16px)]';
/**
 * The header row of a flush card (table): top and bottom three quarters of the inner padding (as in the
 * mockup, 12 px), at least as tall as a row with buttons — so that cards with and without buttons
 * start on one line next to each other. **Sideways as wide as the cells** of the table
 * (`--table-cell-px`): The title stands flush above the first column, in every look (the mockup
 * moved first column and title both to 16 px; padding the cells wider would shift the
 * measured column widths).
 */
export const ABSCHNITT_KOPF =
  'px-[var(--table-cell-px,0.75rem)] py-[calc(var(--abschnitt-innenabstand,16px)*0.75)] min-h-[calc(var(--abschnitt-innenabstand,16px)*1.5+1.625rem)]';
/** The title of the card, in heading grade. */
export const ABSCHNITT_TITEL =
  'text-[length:var(--abschnitt-titel-groesse,15px)] leading-5 [font-weight:var(--abschnitt-titel-gewicht,600)] text-[color:var(--abschnitt-titel-farbe,var(--content))]';

/**
 * The surface classes of the elements that already carried a card of their own before ADR 0479 — **literally**,
 * locations noted in the comment. “Improving” them would mean changing existing behavior without a choice (E2).
 */
const GEN1_FLAECHE = {
  /** Kachel, Kennzahlen-Gruppe, Kalender, Aufgabenliste, Freigaben, Workflow-Status/-Interaktion/-Start. */
  karte:
    'bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm',
  /** Datensatz-Formular (`record-form`). */
  formular: 'rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800',
} as const;
export type Gen1Flaeche = keyof typeof GEN1_FLAECHE;

/**
 * Does this subtree already stand on a surface? Then no element in it gets a card (no
 * card in the card). Set by every card and by containers with their own surface (dialog,
 * form container, assistant, container with background/border) — and **not** reset:
 * It applies to all levels below.
 */
const InnerhalbFlaecheKontext = createContext(false);
InnerhalbFlaecheKontext.displayName = 'InnerhalbFlaeche';

/**
 * Is the heading in the head of **this** card? The card sets it, the frame of every element
 * (`ElementWrapper`) resets it — so only the heading of the element itself carries the
 * header row, not that of a child in a tab.
 */
const KartenKopfKontext = createContext(false);
KartenKopfKontext.displayName = 'AbschnittKopf';

/**
 * Does the card on which this subtree stands already indent its content (form `innen`: tabs,
 * chart)? Then a form in it brings no inner padding of its own anymore — otherwise it stood
 * double-indented in the tab —, and a table with the look `card` no second border (ADR 0483,
 * consequence of ADR 0479). A surface below (dialog, container with background …) resets it:
 * It promises no inner padding.
 */
const InnenabstandVonAussenKontext = createContext(false);
InnenabstandVonAussenKontext.displayName = 'InnenabstandVonAussen';

/** Does this subtree stand on a card that already indents it? Possible only from generation 2. */
export function useAufKarteMitInnenabstand(): boolean {
  return useContext(InnenabstandVonAussenKontext);
}

/** Marks a subtree as “stands on a surface” — without an element of its own. */
export function FlaechenBereich({
  aktiv = true,
  children,
}: {
  aktiv?: boolean;
  children: ReactNode;
}) {
  if (!aktiv) return <>{children}</>;
  return (
    <InnerhalbFlaecheKontext.Provider value={true}>
      <InnenabstandVonAussenKontext.Provider value={false}>
        {children}
      </InnenabstandVonAussenKontext.Provider>
    </InnerhalbFlaecheKontext.Provider>
  );
}

/** For `ElementWrapper`: From here on a heading no longer belongs in the head of the outer card. */
export function KartenKopfGrenze({ children }: { children: ReactNode }) {
  return <KartenKopfKontext.Provider value={false}>{children}</KartenKopfKontext.Provider>;
}

/** Is the heading rendered here in the head of a section card? */
export function useImKartenKopf(): boolean {
  return useContext(KartenKopfKontext);
}

export interface AbschnittskarteZustand {
  /** Does the element carry the card? */
  aktiv: boolean;
  bauform: AbschnittBauform | null;
  typ: string;
}

/** Whether this element carries the card — generation, type, opt-out, surface above. */
export function useAbschnittskarte(element: PageElement): AbschnittskarteZustand {
  const generation = useOptikGeneration();
  const innerhalbFlaeche = useContext(InnerhalbFlaecheKontext);
  const typ = element.element_type;
  return {
    aktiv: abschnittskarteAktiv({
      typ,
      config: element.config as Record<string, unknown>,
      generation,
      innerhalbFlaeche,
    }),
    bauform: abschnittBauform(typ),
    typ,
  };
}

/**
 * The card around an element without a surface of its own (form `buendig`/`innen`: table, chart,
 * tabs). Without a card it returns the content **unchanged** — no additional element, so that
 * generation 1 and deselected elements stay pixel-identical.
 */
export function Abschnittskarte({
  karte,
  className = '',
  children,
}: {
  karte: AbschnittskarteZustand;
  className?: string;
  children: ReactNode;
}) {
  if (!karte.aktiv) return <>{children}</>;
  // `innen` (chart, tabs) fills its space — a chart needs the height. `buendig`
  // (table) ends after the last row and grows at most to the edge of its space, beyond that
  // it scrolls inside: A card that stretches a short list to full height would show an empty white
  // surface where before there was page background (like the form, ADR 0261).
  const form = karte.bauform === 'innen' ? `h-full ${ABSCHNITT_INNEN}` : 'max-h-full';
  return (
    <div
      data-abschnitt={karte.typ}
      className={`flex min-h-0 flex-col overflow-hidden ${form} ${ABSCHNITT_FLAECHE} ${className}`.trim()}
    >
      <InnerhalbFlaecheKontext.Provider value={true}>
        <InnenabstandVonAussenKontext.Provider value={karte.bauform === 'innen'}>
          <KartenKopfKontext.Provider value={true}>{children}</KartenKopfKontext.Provider>
        </InnenabstandVonAussenKontext.Provider>
      </InnerhalbFlaecheKontext.Provider>
    </div>
  );
}

/**
 * For elements with a card of their own (form `eigen`/`kacheln`): the surface classes and the marker
 * for their root element. Generation 1 — literally the old surface; generation 2 with card — the
 * tokens; generation 2 without card (deselected or on a surface) — no surface.
 */
export function useEigeneKarte(
  element: PageElement,
  alt: Gen1Flaeche = 'karte'
): {
  aktiv: boolean;
  flaeche: string;
  attribut: { 'data-abschnitt'?: string };
  /** The title class: generation 1 and without card the previous one, with card that of the section card. */
  titel: (bisher: string) => string;
} {
  const generation = useOptikGeneration();
  const karte = useAbschnittskarte(element);
  if (generation < 2) {
    return { aktiv: false, flaeche: GEN1_FLAECHE[alt], attribut: {}, titel: (bisher) => bisher };
  }
  if (!karte.aktiv) {
    return { aktiv: false, flaeche: '', attribut: {}, titel: (bisher) => bisher };
  }
  return {
    aktiv: true,
    flaeche: ABSCHNITT_FLAECHE,
    attribut: { 'data-abschnitt': karte.typ },
    titel: () => ABSCHNITT_TITEL,
  };
}

/** The gen-1 surfaces — only for the guard that looks for them in the elements. */
export const GEN1_FLAECHEN_FUER_WAECHTER: Readonly<Record<Gen1Flaeche, string>> = GEN1_FLAECHE;
