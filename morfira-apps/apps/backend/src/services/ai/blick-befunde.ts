/**
 * What a look at a page means (ADR 0396): from the raw values of the “Blick” (look) service the
 * findings that the build assistant can fix — as concise text that every model reads.
 *
 * Judging happens here, not in the service: what a finding is is Morfira knowledge (a filling element
 * scrolls inside on purpose, a button under 44 px only bothers on a finger), the service only measures.
 */

/** The response of the service (`apps/blick`, `BlickErgebnis`). */
export interface BlickErgebnis {
  bereit: boolean;
  ms: number;
  konsole: string[];
  apiFehler: string[];
  fuellend: string[];
  quellenFehler: Array<{ ref: string; art: string; detail?: string }>;
  roh: {
    elemente: Array<{ ref: string; hoehe: number; leerUnten: number; innenVerdeckt: number }>;
    seitenHoehe: number;
    fensterHoehe: number;
    kleineZiele: KleinesZiel[];
    wortUmbrueche: string[];
    /** Missing for services before ADR 0410. */
    angeschnitten?: Angeschnitten[];
    /** Missing for services before ADR 0501. */
    eingeklappt?: Eingeklappt[];
  };
  /** The reduced photo of the visible area — only on request (ADR 0490). */
  foto?: { mediaType: string; base64: string; breite: number; hoehe: number; bytes: number };
  /** Why there is none despite the request. */
  fotoFehler?: string;
}

/** A button that is only partly visible (`apps/blick`, `Angeschnitten`, ADR 0410). */
export interface Angeschnitten {
  name: string;
  breite: number;
  sichtbar: number;
  grund: 'scrollt' | 'abgeschnitten' | 'text';
  wo: 'zeile' | 'kopf' | 'sonst';
  ref?: string;
}

/** A table with columns only in the detail row (`apps/blick`, `Eingeklappt`, ADR 0501). */
export interface Eingeklappt {
  ref: string;
  sichtbar: string[];
  verborgen: string[];
}

/** A tap target under 44 px (`apps/blick`, `KleinesZiel`). Kind and place are missing for older services. */
export interface KleinesZiel {
  name: string;
  breite: number;
  hoehe: number;
  art?: 'knopf' | 'feld';
  wo?: 'zeile' | 'kopf' | 'sonst';
  ref?: string;
}

export type Ansicht = 'desktop' | 'tablet';

export interface BlickBefund {
  art:
    | 'leerflaeche'
    | 'doppeltes_scrollen'
    | 'innen_verdeckt'
    | 'kleines_ziel'
    | 'kleines_feld'
    | 'wortumbruch'
    | 'angeschnitten'
    | 'spalten_verborgen'
    | 'spalten_eingeklappt'
    | 'quelle_gescheitert'
    | 'konsolenfehler'
    | 'api_fehler'
    | 'nicht_fertig';
  ref?: string;
  text: string;
}

/**
 * From this much whitespace on it is a finding: a whole grid row including spacing (60 + 8 px). Only then
 * can the element be shortened by one row. In the walkthrough, 61 px stood empty under almost every page header
 * — the content needed 67 px, one row less would have been 60. A finding the
 * assistant cannot fix would only make it repeat `layout_page` (demo finding A9).
 */
const LEER_AB = 68;

export function bewerteBlick(e: BlickErgebnis, ansicht: Ansicht): BlickBefund[] {
  const befunde: BlickBefund[] = [];
  if (!e.bereit) {
    befunde.push({
      art: 'nicht_fertig',
      text: 'The page did not report "ready" in time — the measurement may be incomplete.',
    });
  }
  const fuellend = new Set(e.fuellend);
  const seiteScrollt = e.roh.seitenHoehe > e.roh.fensterHoehe + 4;
  for (const el of e.roh.elemente) {
    if (!fuellend.has(el.ref) && el.leerUnten >= LEER_AB) {
      befunde.push({
        art: 'leerflaeche',
        ref: el.ref,
        text: `${el.ref}: ${el.leerUnten}px empty below its content (cell ${el.hoehe}px) — the slot is taller than the element needs; re-run layout_page or move it into a section with partners.`,
      });
    }
    if (el.innenVerdeckt > 0) {
      if (fuellend.has(el.ref) && seiteScrollt) {
        befunde.push({
          art: 'doppeltes_scrollen',
          ref: el.ref,
          text: `${el.ref}: fills the page but ${el.innenVerdeckt}px of it scroll inside while the page scrolls too (double scrolling) — the elements above leave it too little height; put fewer/smaller sections above it or move them beside it.`,
        });
      } else if (!fuellend.has(el.ref)) {
        befunde.push({
          art: 'innen_verdeckt',
          ref: el.ref,
          text: `${el.ref}: ${el.innenVerdeckt}px of its content are only reachable by scrolling inside a ${el.hoehe}px box — give it more height or fill: true.`,
        });
      }
    }
  }
  if (ansicht === 'tablet') befunde.push(...kleineZiele(e.roh.kleineZiele));
  befunde.push(...angeschnitteneKnoepfe(e.roh.angeschnitten ?? []));
  befunde.push(...eingeklappteSpalten(e.roh.eingeklappt ?? []));
  if (e.roh.wortUmbrueche.length > 0) {
    befunde.push({
      art: 'wortumbruch',
      text: `Words broken mid-word (column too narrow): ${e.roh.wortUmbrueche.slice(0, 5).join(', ')} — widen the column or the element.`,
    });
  }
  for (const q of e.quellenFehler) {
    befunde.push({
      art: 'quelle_gescheitert',
      ref: q.ref,
      text: `${q.ref}: data source ${q.art}${q.detail ? ` (${q.detail})` : ''}.`,
    });
  }
  if (e.konsole.length > 0) {
    befunde.push({
      art: 'konsolenfehler',
      text: `Browser console errors: ${e.konsole.slice(0, 3).join(' | ')}`,
    });
  }
  if (e.apiFehler.length > 0) {
    befunde.push({ art: 'api_fehler', text: `Failed API calls: ${e.apiFehler.join(', ')}` });
  }
  return befunde;
}

/**
 * Tap targets that are too small, separated by what helps. Live finding (run 905): one sentence for buttons and
 * fields together made the model call ten form fields “buttons in table rows”. Targets without
 * an element (`ref`) belong to the platform's shell — the assistant cannot change that, so no
 * finding (an unfixable one would only make it repeat, ADR 0391).
 */
function kleineZiele(ziele: KleinesZiel[]): BlickBefund[] {
  const gruppe = (pred: (z: KleinesZiel) => boolean) => {
    const g = ziele.filter((z) => z.ref !== undefined && pred(z));
    const refs = [...new Set(g.map((z) => z.ref!))].join(', ');
    const bsp = g
      .slice(0, 3)
      .map((z) => `"${z.name}" ${z.breite}×${z.hoehe}`)
      .join(', ');
    return { g, refs, bsp };
  };
  const out: BlickBefund[] = [];
  const zeile = gruppe((z) => (z.art ?? 'knopf') === 'knopf' && z.wo === 'zeile');
  if (zeile.g.length > 0) {
    out.push({
      art: 'kleines_ziel',
      text: `${zeile.refs}: ${zeile.g.length} row button(s) under 44px on a tablet (e.g. ${zeile.bsp}) — set options.touch: true on that table, or options.cards: true for a list used by finger.`,
    });
  }
  const knopf = gruppe((z) => (z.art ?? 'knopf') === 'knopf' && z.wo !== 'zeile');
  if (knopf.g.length > 0) {
    out.push({
      art: 'kleines_ziel',
      text: `${knopf.refs}: ${knopf.g.length} button(s)/link(s) under 44px on a tablet (e.g. ${knopf.bsp}) — a button element takes size: "lg" (48px) or "xl"; the buttons above a table ("+ New row", toolbar actions) grow with options.touch: true on that table; a calendar's previous/next/today/view buttons grow with touch: true on the calendar; other controls have no size option.`,
    });
  }
  const filter = gruppe((z) => z.art === 'feld' && z.wo === 'kopf');
  if (filter.g.length > 0) {
    out.push({
      art: 'kleines_feld',
      text: `${filter.refs}: ${filter.g.length} column filter(s) in the table header are under 44px on a tablet (e.g. ${filter.bsp}) — options.touch: true on that table makes them 44px; with options.cards: true the same filters stand above the cards in finger size.`,
    });
  }
  const feld = gruppe((z) => z.art === 'feld' && z.wo !== 'kopf');
  if (feld.g.length > 0) {
    out.push({
      art: 'kleines_feld',
      text: `${feld.refs}: ${feld.g.length} form field(s) under 44px on a tablet (e.g. ${feld.bsp}) — these are input fields, NOT buttons; their height is the platform's and there is no option for it. Do not re-layout for this; mention it only if the page is used by finger.`,
    });
  }
  return out;
}

/**
 * Clipped buttons (ADR 0410, physio demo PH7): twice the acceptance reported “nothing
 * cut off” while on the tablet only “N” of “Nicht erschienen” (no-show) was visible. The remedy depends on the
 * reason — a sideways-scrolling table needs space or cards, a shortened label needs a
 * shorter text. As with the small targets only with an element: the assistant cannot change the shell.
 */
function angeschnitteneKnoepfe(liste: Angeschnitten[]): BlickBefund[] {
  const out: BlickBefund[] = [];
  const mitRef = liste.filter((a) => a.ref !== undefined);
  const beispiel = (g: Angeschnitten[]) =>
    g
      .slice(0, 3)
      .map((a) => `"${a.name}" ${a.sichtbar} of ${a.breite}px visible`)
      .join(', ');
  for (const ref of [...new Set(mitRef.map((a) => a.ref!))]) {
    const eigene = mitRef.filter((a) => a.ref === ref);
    const seitlich = eigene.filter((a) => a.grund !== 'text');
    if (seitlich.length > 0) {
      const inZeilen = seitlich.some((a) => a.wo === 'zeile');
      out.push({
        art: 'angeschnitten',
        ref,
        text:
          `${ref}: ${seitlich.length} button(s) only partly visible (e.g. ${beispiel(seitlich)}) — ` +
          (seitlich.some((a) => a.grund === 'scrollt')
            ? 'the element is wider than its slot and scrolls sideways, so a user sees a cut-off label. '
            : 'the element cuts them off. ') +
          (inZeilen
            ? 'Give the table more width, drop or narrow columns, use short/icon-only row actions, or options.cards: true for use by finger. This is NOT fixed by touch or button size.'
            : 'Give the element more width or move the buttons into their own section.'),
      });
    }
    const text = eigene.filter((a) => a.grund === 'text');
    if (text.length > 0) {
      out.push({
        art: 'angeschnitten',
        ref,
        text: `${ref}: ${text.length} button label(s) cut inside the button (e.g. ${beispiel(text)}) — shorten the label or give the column/button more width.`,
      });
    }
  }
  return out;
}

/** Headers that carry no data: expand arrow, selection, actions. */
const KEINE_DATENSPALTE = /^(|aktionen|actions)$/i;

/**
 * Columns that appear only in the detail row (GL3, ADR 0501). The acceptance reported the offers of the
 * GaLaBau demo as “without finding” although on the tablet only number and buttons remained — collapsing is
 * intended (A9), but not if no data column is left next to the first column. Then it is a
 * finding (`spalten_verborgen`); otherwise a hint that stands in the note but triggers no round
 * (`spalten_eingeklappt`) — the ranking may be right, and a round for it would only make it rebuild.
 */
function eingeklappteSpalten(liste: Eingeklappt[]): BlickBefund[] {
  return liste
    .filter((t) => t.verborgen.length > 0)
    .map((t) => {
      const daten = t.sichtbar.filter((k) => !KEINE_DATENSPALTE.test(k));
      const verborgen = t.verborgen.slice(0, 6).join(', ');
      if (daten.length <= 1) {
        return {
          art: 'spalten_verborgen' as const,
          ref: t.ref,
          text:
            `${t.ref}: on this screen only ${daten.length === 1 ? `"${daten[0]}"` : 'no data column'} stays visible — ` +
            `${t.verborgen.length} column(s) sit only in the expandable detail row (${verborgen}). ` +
            'Give the columns that say who/what a row is, or that people edit here, a lower responsivePriority ' +
            '(they stay longer), hide minor ones (visible: false), or use short/icon-only row actions.',
        };
      }
      return {
        art: 'spalten_eingeklappt' as const,
        ref: t.ref,
        text: `${t.ref}: ${t.verborgen.length} column(s) only in the detail row (${verborgen}); visible: ${daten.join(', ')}.`,
      };
    });
}

/** The text for the model: one line per finding, or explicitly “nothing found”. */
export function blickText(pfad: string, ansicht: Ansicht, e: BlickErgebnis): string {
  const befunde = bewerteBlick(e, ansicht);
  const kopf = `${pfad} (${ansicht}, ${e.roh.seitenHoehe}px tall, viewport ${e.roh.fensterHoehe}px):`;
  if (befunde.length === 0) return `${kopf} nothing found.`;
  return [kopf, ...befunde.map((b) => `- ${b.text}`)].join('\n');
}
