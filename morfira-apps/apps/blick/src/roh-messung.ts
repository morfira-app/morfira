/**
 * What is measured in the rendered DOM of a Morfira page (ADR 0396). Runs **in the browser**
 * (`page.evaluate`) and must therefore get by without imports and without outer variables.
 *
 * Raw values only — what counts as a finding is decided by the Apps backend: it knows the layout (an
 * element that fills scrolls inside on purpose) and the errors of the data sources.
 */

export interface RohElement {
  /** `data-ref` of the element (only elements with names). */
  ref: string;
  /** Height of the grid cell in px. */
  hoehe: number;
  /** Distance from the bottom edge of the content to the bottom edge of the cell. */
  leerUnten: number;
  /** Largest overhang of an inner scroll box (content taller than its box). */
  innenVerdeckt: number;
  /**
   * The element (or one inside it) shows no data yet because it waits for a selection or a value
   * (`data-wartet`, ADR 0637 addendum) — its empty area says nothing about the layout.
   */
  wartet?: true;
}

/**
 * A tap target that is too small — with kind and place, because the remedy depends on it: a button in a
 * table row becomes large with `options.touch`, a filter field in the table header with `options.cards`,
 * a form field not at all (live finding: the assistant took form fields for row buttons).
 */
export interface KleinesZiel {
  name: string;
  breite: number;
  hoehe: number;
  art: 'knopf' | 'feld';
  /** In a table row or card, in the table header (filter) or elsewhere. */
  wo: 'zeile' | 'kopf' | 'sonst';
  /** `data-ref` of the element it sits in — without one it belongs to the platform shell. */
  ref?: string;
}

/**
 * A button that is only partly visible (ADR 0410, physio demo PH7): of “Nicht erschienen” (no-show) only “N” was visible on the
 * tablet — the row actions sat in a table that scrolls sideways. The size of the
 * button was fine, so the check for small targets saw nothing.
 */
export interface Angeschnitten {
  name: string;
  /** Width of the button and the part of it that is visible, in px. */
  breite: number;
  sichtbar: number;
  /**
   * `scrollt`: an ancestor scrolls sideways, the rest is reachable only by swiping;
   * `abgeschnitten`: an ancestor clips (`overflow: hidden`); `text`: the label is truncated in the
   * button itself; `hoehe`: the grid cell cuts it off at the top or bottom (ADR 0637) — `breite` and
   * `sichtbar` are then heights.
   */
  grund: 'scrollt' | 'abgeschnitten' | 'text' | 'hoehe';
  /** `termin`: a bar in the calendar — its title is shortened by the width of a day. */
  wo: 'zeile' | 'kopf' | 'sonst' | 'termin';
  ref?: string;
}

export interface RohMessung {
  elemente: RohElement[];
  /** Height of the document and of the window — does the page itself scroll? */
  seitenHoehe: number;
  fensterHoehe: number;
  /** Controls under 44 × 44 px. */
  kleineZiele: KleinesZiel[];
  /** Words that stand on two lines in the middle of the word (a hyphen break does not count). */
  wortUmbrueche: string[];
  /** Buttons that are only partly visible (ADR 0410). */
  angeschnitten: Angeschnitten[];
  /** Tables whose columns are partly only in the detail row (ADR 0501, GL3). */
  eingeklappt: Eingeklappt[];
}

/**
 * A table that has moved columns into the expandable detail row on a narrow screen (GL3). The
 * acceptance check reported such pages as “without findings” — on the tablet the offers showed only number and buttons.
 */
export interface Eingeklappt {
  ref: string;
  /** Visible column headers (without the expand and select column). */
  sichtbar: string[];
  /** Headers of the columns that are only in the detail row. */
  verborgen: string[];
}

export function rohMessung(): RohMessung {
  const px = (n: number) => Math.round(n);
  const sichtbar = (el: Element) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0;
  };
  const ERSETZT = new Set([
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'BUTTON',
    'IMG',
    'svg',
    'CANVAS',
    'VIDEO',
  ]);

  const elemente: RohElement[] = [];
  for (const w of document.querySelectorAll<HTMLElement>('[data-ref]')) {
    // Nested elements (in the container) count for themselves, not in the outer frame.
    if (!sichtbar(w) || w.parentElement?.closest('[data-ref]')) continue;
    const zelle = w.getBoundingClientRect();
    // A sticky part (the save bar of a form, ADR 0485) keeps its place in the flow but is painted
    // where it sticks — at the bottom of the screen while the form is taller than it. Its place at the
    // end of the card then looked empty: 86 px under every long form on the tablet (ADR 0636). Measured
    // in its place: `static` for the moment of measuring, then back.
    const klebend = [...w.querySelectorAll<HTMLElement>('*')].filter(
      (k) => getComputedStyle(k).position === 'sticky'
    );
    const vorher = klebend.map((k) => k.style.position);
    for (const k of klebend) k.style.position = 'static';
    let unten = zelle.top;
    for (const k of w.querySelectorAll('*')) {
      if (!sichtbar(k)) continue;
      const pos = getComputedStyle(k).position;
      if (pos === 'absolute' || pos === 'fixed') continue;
      // Only leaves and replaced elements carry content; a frame is as tall as its cell.
      if (k.children.length > 0 && !ERSETZT.has(k.tagName)) continue;
      unten = Math.max(unten, k.getBoundingClientRect().bottom);
    }
    klebend.forEach((k, i) => (k.style.position = vorher[i] ?? ''));
    let innenVerdeckt = 0;
    for (const k of [w, ...w.querySelectorAll('*')]) {
      // A box of at most 1 px shows nothing — it hides on purpose (`sr-only`: the
      // read-aloud text “Kritisch:” (critical) of a tile with tone, 1 × 1 px, `overflow: hidden`). It would have counted
      // as content behind a scroll edge: after polishing the reference apps (tones on
      // tiles and tab counters) 32 of the 38 `innen_verdeckt` of Laden and Arch were such
      // read-aloud texts (ADR 0498).
      if (k.clientWidth <= 1 || k.clientHeight <= 1) continue;
      const s = getComputedStyle(k);
      if (
        ['auto', 'scroll', 'hidden'].includes(s.overflowY) &&
        k.scrollHeight - k.clientHeight > 4
      ) {
        innenVerdeckt = Math.max(innenVerdeckt, k.scrollHeight - k.clientHeight);
      }
    }
    elemente.push({
      ref: w.dataset['ref'] ?? '',
      hoehe: px(zelle.height),
      leerUnten: px(Math.max(0, zelle.bottom - unten)),
      innenVerdeckt: px(innenVerdeckt),
      ...([...w.querySelectorAll<HTMLElement>('[data-wartet]')].some(sichtbar)
        ? { wartet: true as const }
        : {}),
    });
  }

  const name = (k: HTMLElement) => {
    const id = k.getAttribute('id');
    const label = id
      ? document.querySelector(`label[for="${CSS.escape(id)}"]`)
      : k.closest('label');
    const text = k.getAttribute('aria-label') || label?.textContent || '';
    const eigen = k.tagName === 'SELECT' || k.tagName === 'INPUT' ? '' : (k.textContent ?? '');
    return (text || eigen || k.getAttribute('placeholder') || k.tagName.toLowerCase())
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40);
  };
  const kleineZiele: RohMessung['kleineZiele'] = [];
  const bereich = document.querySelector('main') ?? document.body;
  for (const k of bereich.querySelectorAll<HTMLElement>(
    'button, a[href], input:not([type=hidden]), select, textarea, [role=button]'
  )) {
    if (!sichtbar(k) || (k as HTMLButtonElement).disabled) continue;
    const r = k.getBoundingClientRect();
    if (r.height < 44 || r.width < 44) {
      const feld = ['INPUT', 'SELECT', 'TEXTAREA'].includes(k.tagName);
      const ref = k.closest<HTMLElement>('[data-ref]')?.dataset['ref'];
      kleineZiele.push({
        name: name(k),
        breite: px(r.width),
        hoehe: px(r.height),
        art: feld ? 'feld' : 'knopf',
        wo: k.closest('thead')
          ? 'kopf'
          : k.closest('tbody tr, [data-testid="table-card"]')
            ? 'zeile'
            : 'sonst',
        ...(ref ? { ref } : {}),
      });
    }
  }

  // Clipped buttons (ADR 0410): what is visible is what all laterally bounding ancestors up to the
  // element (`data-ref`) leave over. A button entirely outside counts too — it is there only by swiping.
  const eingeklappt: Eingeklappt[] = [];
  for (const t of bereich.querySelectorAll<HTMLElement>('table[data-eingeklappt]')) {
    if (!sichtbar(t)) continue;
    const ref = t.closest<HTMLElement>('[data-ref]')?.dataset['ref'];
    if (!ref) continue;
    eingeklappt.push({
      ref,
      sichtbar: [...t.querySelectorAll<HTMLElement>('thead tr:last-child th')]
        .filter((th) => sichtbar(th))
        .map((th) => (th.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40))
        .filter(Boolean),
      verborgen: (t.dataset['eingeklappt'] ?? '')
        .split(' | ')
        .map((x) => x.trim())
        .filter(Boolean),
    });
  }

  const angeschnitten: Angeschnitten[] = [];
  for (const k of bereich.querySelectorAll<HTMLElement>('button, a[href], [role=button]')) {
    if (!sichtbar(k)) continue;
    const r = k.getBoundingClientRect();
    let links = r.left;
    let rechts = r.right;
    let grund: Angeschnitten['grund'] | null = null;
    const huelle = k.closest('[data-ref]');
    for (let a = k.parentElement; a && a !== document.body; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if (ox !== 'visible') {
        const b = a.getBoundingClientRect();
        const l = b.left + a.clientLeft;
        const rr = l + a.clientWidth;
        if (links < l - 1 || rechts > rr + 1) {
          grund ??= ox === 'auto' || ox === 'scroll' ? 'scrollt' : 'abgeschnitten';
        }
        links = Math.max(links, l);
        rechts = Math.min(rechts, rr);
      }
      if (a === huelle) break;
    }
    const sichtbarBreite = Math.max(0, rechts - links);
    // The label truncated in the button itself (`text-overflow`, fixed width).
    if (
      !grund &&
      k.scrollWidth > k.clientWidth + 2 &&
      getComputedStyle(k).overflowX !== 'visible'
    ) {
      grund = 'text';
    }
    // Cut off in height (ADR 0637): an `xl` button is 64 px tall, its grid row 60. The cell that clips
    // stands **outside** the element (`data-ref`), so `innenVerdeckt` never saw it. Up to the nearest box that
    // scrolls — what lies below its edge is reachable, not cut off.
    let oben = r.top;
    let unten = r.bottom;
    for (let a = k.parentElement; a && a !== document.body; a = a.parentElement) {
      const oy = getComputedStyle(a).overflowY;
      if (oy === 'auto' || oy === 'scroll') break;
      if (oy === 'visible') continue;
      const b = a.getBoundingClientRect();
      oben = Math.max(oben, b.top + a.clientTop);
      unten = Math.min(unten, b.top + a.clientTop + a.clientHeight);
    }
    const sichtbarHoehe = unten - oben;
    if ((!grund || sichtbarBreite >= r.width - 2) && grund !== 'text') {
      // Entirely hidden is folded away on purpose; 2 px are rounding.
      grund = sichtbarHoehe > 0 && sichtbarHoehe < r.height - 2 ? 'hoehe' : null;
    }
    if (!grund) continue;
    const ref = (huelle as HTMLElement | null)?.dataset['ref'];
    angeschnitten.push({
      name: name(k),
      breite: px(grund === 'hoehe' ? r.height : r.width),
      sichtbar: px(
        grund === 'hoehe' ? sichtbarHoehe : grund === 'text' ? k.clientWidth : sichtbarBreite
      ),
      grund,
      wo: k.matches('[data-testid="calendar-bar"]')
        ? 'termin'
        : k.closest('thead')
          ? 'kopf'
          : k.closest('tbody tr, [data-testid="table-card"]')
            ? 'zeile'
            : 'sonst',
      ...(ref ? { ref } : {}),
    });
    if (angeschnitten.length >= 30) break;
  }

  const wortUmbrueche: string[] = [];
  for (const zelle of [...bereich.querySelectorAll('td, dd, th, li')].slice(0, 600)) {
    const walker = document.createTreeWalker(zelle, NodeFilter.SHOW_TEXT);
    let knoten: Node | null;
    while ((knoten = walker.nextNode())) {
      const text = (knoten as Text).data;
      // A word ends at whitespace, hyphen and soft hyphen — breaking there is correct.
      const re = /[^\s\-\u00AD\u2010\u2011]+/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        if (m[0].length < 4) continue;
        const r = document.createRange();
        r.setStart(knoten, m.index);
        r.setEnd(knoten, m.index + m[0].length);
        const zeilen = new Set([...r.getClientRects()].map((x) => Math.round(x.top)));
        if (zeilen.size > 1) {
          wortUmbrueche.push(m[0].slice(0, 30));
          break;
        }
      }
    }
    if (wortUmbrueche.length >= 10) break;
  }

  // The page scrolls in the content area of the app shell, not in the document: the nearest ancestor of the
  // grid that scrolls itself. Without one (embedded page) the document.
  let scroller: Element = document.documentElement;
  for (let a = document.querySelector('[data-ref]')?.parentElement; a; a = a.parentElement) {
    if (['auto', 'scroll'].includes(getComputedStyle(a).overflowY)) {
      scroller = a;
      break;
    }
  }
  return {
    elemente,
    seitenHoehe: px(scroller.scrollHeight),
    fensterHoehe: px(scroller.clientHeight || window.innerHeight),
    kleineZiele: kleineZiele.slice(0, 30),
    wortUmbrueche,
    angeschnitten,
    eingeklappt,
  };
}
