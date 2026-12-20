import { einheitAlsZusatz, type RasterFeld } from '@morfira/builder-shared';

/**
 * The structure of a record form (ADR 0485) — pure, so that
 * the rule can be checked without a browser.
 *
 * **Two columns by itself.** Until now every form without `layout: 'grid'` was laid out in one column: in the
 * five demo apps 21 of 26, even in cards 380 px wide, and the save button sat below the visible edge at 1440 × 900
 * in 12 of 17 visible forms. From appearance generation 2 on (or with
 * `layout: 'auto'` in every one) the form places short fields side by side as soon as **its field area**
 * is wide enough — measured on the element via a container query, not on the window: the same card
 * stands narrow beside a table on the desktop and wide below it on a tablet.
 *
 * **Long ones across the full width.** Text area, JSON, multi-select, text with a large maximum length or
 * a name that sounds like running text (note, address …), a choice with long values and every long
 * label take the whole row. `fields[].fullWidth` decides explicitly.
 *
 * **Reading order = keyboard order.** The grid flows row by row in field order, without
 * `dense`: a short field before a long one then stands alone in its row, but never jumps
 * forward — the Tab key goes the way the eye reads.
 */

// The rules of the structure have lived in `@morfira/builder-shared` (`formular-aufbau.ts`) since ADR 0491 —
// `layout_page` uses them to calculate the height. Only passed on here so that form and tests stay.
export {
  formularAbschnitte,
  formularArt,
  feldBreiteVoll,
  feldIstLang,
  LANGE_AUSWAHL,
  LANGE_BESCHRIFTUNG,
  LANGER_TEXT,
  ZWEISPALTIG_AB_PX,
  type FormularAbschnitt,
  type FormularArt,
  type FormularGruppe,
  type RasterFeld,
} from '@morfira/builder-shared';

/** The unit on the right in the field and the label under which the field stands. */
export interface FeldZusatz {
  zusatz: string | null;
  beschriftung: string;
}

/**
 * What stands on the right in the field. `fields[].suffix` is an explicit setting and applies in every
 * generation (empty = none). The unit from the data model (`unit`, or money/percent in the
 * label — the same detection as the column format, ADR 0477) only from generation 2: it would take the
 * brackets from the label, and without a choice that would be a different picture.
 */
export function feldZusatz(
  f: RasterFeld & { suffix?: unknown; unit?: string | undefined },
  generation: number
): FeldZusatz {
  const beschriftung = f.label ?? f.name;
  if (typeof f.suffix === 'string') {
    const s = f.suffix.trim();
    return { zusatz: s === '' ? null : s, beschriftung };
  }
  if (generation < 2) return { zusatz: null, beschriftung };
  const e = einheitAlsZusatz({
    name: f.name,
    type: f.type,
    label: f.label,
    ...(f.unit !== undefined ? { unit: f.unit } : {}),
  });
  if (!e) return { zusatz: null, beschriftung };
  return { zusatz: e.zusatz, beschriftung: e.beschriftung ?? beschriftung };
}
