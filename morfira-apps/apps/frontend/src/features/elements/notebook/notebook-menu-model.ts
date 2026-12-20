/**
 * Which commands the context menu shows (ADR 0529) — pure, so that the rules are testable. One
 * list per subject; right-click, long press and the menu key all read them. `|` separates
 * groups. What is missing here, the human may not do at this spot — shown and then rejected
 * would be worse than not offered at all.
 */

export interface SeitenLage {
  /** Create pages, rename, change icon and visibility, put into the trash. */
  schreiben: boolean;
  /** Reorder, indent and outdent (phase B). */
  ordnen: boolean;
  /** Move to another section — there is one. */
  verschieben: boolean;
  hoch: boolean;
  runter: boolean;
  einruecken: boolean;
  ausruecken: boolean;
  unterseiten: number;
  favorit: boolean;
  privat: boolean;
}

export type SeitenBefehl =
  | 'open'
  | 'openNewTab'
  | 'newSubpage'
  | 'rename'
  | 'up'
  | 'down'
  | 'indent'
  | 'outdent'
  | 'moveTo'
  | 'favorite'
  | 'icon'
  | 'copyLink'
  | 'visibility'
  | 'trashBlock'
  | 'trash'
  | 'expandAll'
  | 'collapseAll';

export function seitenBefehle(
  l: SeitenLage,
  klappbar: { auf: boolean; zu: boolean }
): (SeitenBefehl | '|')[] {
  const out: (SeitenBefehl | '|')[] = ['open', 'openNewTab', '|'];
  if (l.schreiben) out.push('newSubpage', 'rename', '|');
  if (l.ordnen) {
    if (l.hoch) out.push('up');
    if (l.runter) out.push('down');
    if (l.einruecken) out.push('indent');
    if (l.ausruecken) out.push('outdent');
  }
  if (l.schreiben && l.verschieben) out.push('moveTo');
  out.push('|', 'favorite');
  if (l.schreiben) out.push('icon');
  out.push('copyLink');
  if (l.schreiben) out.push('visibility');
  if (klappbar.auf || klappbar.zu) {
    out.push('|');
    if (klappbar.auf) out.push('expandAll');
    if (klappbar.zu) out.push('collapseAll');
  }
  if (l.schreiben) {
    out.push('|');
    if (l.unterseiten > 0) out.push('trashBlock');
    out.push('trash');
  }
  return aufraeumen(out);
}

export interface AbschnittLage {
  /** Create pages. */
  schreiben: boolean;
  /** Create sections, rename, order, color — not at the place of work. */
  ordnen: boolean;
  mails: boolean;
  hoch: boolean;
  runter: boolean;
  /** Empty — also without subsections; only then does Core let it be removed. */
  leer: boolean;
}

export type AbschnittBefehl =
  | 'newPage'
  | 'newSubsection'
  | 'rename'
  | 'up'
  | 'down'
  | 'color'
  | 'icon'
  | 'mail'
  | 'expandAll'
  | 'collapseAll'
  | 'remove';

/** `null` = the top level: there is only create and collapse. */
export function abschnittBefehle(
  l: AbschnittLage,
  klappbar: { auf: boolean; zu: boolean },
  oben = false
): (AbschnittBefehl | '|')[] {
  const out: (AbschnittBefehl | '|')[] = [];
  if (l.schreiben) out.push('newPage');
  if (!oben && l.ordnen) {
    out.push('newSubsection', 'rename', '|');
    if (l.hoch) out.push('up');
    if (l.runter) out.push('down');
    out.push('|', 'color', 'icon');
  }
  if (l.mails) out.push('|', 'mail');
  if (klappbar.auf || klappbar.zu) {
    out.push('|');
    if (klappbar.auf) out.push('expandAll');
    if (klappbar.zu) out.push('collapseAll');
  }
  if (!oben && l.ordnen && l.leer) out.push('|', 'remove');
  return aufraeumen(out);
}

/** No separator at the start, at the end or doubled. */
function aufraeumen<T extends string>(liste: (T | '|')[]): (T | '|')[] {
  const out: (T | '|')[] = [];
  for (const x of liste) {
    if (x === '|' && (out.length === 0 || out.at(-1) === '|')) continue;
    out.push(x);
  }
  while (out.at(-1) === '|') out.pop();
  return out;
}

/** What the notebook menu “⋯” in the header of the sections needs to know. */
export interface NotizbuchLage {
  /** Visibility is selectable — not if the element fixes it. */
  filterWaehlbar: boolean;
  /** Create pages in this notebook (import, mail) — not at the place of work. */
  anlegen: boolean;
}

export type NotizbuchBefehl =
  | 'showAll'
  | 'showPrivate'
  | 'showShared'
  | 'favorites'
  | 'recent'
  | 'import'
  | 'mail';

/**
 * Commands that concern the whole notebook: what is displayed (visibility, quick access) and
 * what is rarely needed (import, filing mail). They used to stand as a bar below the
 * sections and took 117 px from them; the quick access could not be switched off at all.
 */
export function notizbuchBefehle(l: NotizbuchLage): (NotizbuchBefehl | '|')[] {
  const out: (NotizbuchBefehl | '|')[] = [];
  if (l.filterWaehlbar) out.push('showAll', 'showPrivate', 'showShared', '|');
  out.push('favorites', 'recent');
  if (l.anlegen) out.push('|', 'import', 'mail');
  return aufraeumen(out);
}
