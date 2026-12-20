import { geltenderTon, type Ton, type TonSchwelle } from '@morfira/builder-shared';
import { resolveRowTemplate, sanitizeUrl } from '../table/formatters.js';

/**
 * The rules of the tile, second version (ADR 0484) — pure, so that they can be
 * checked without a DOM. Read by `KpiElement` and, per metric, by `MetricGroupElement`.
 */

/** The new, optional entries of a tile — the same on the `kpi` and on every metric of the group. */
export interface KachelAngaben {
  /** Icon `"<set>:<name>"` (as with page icons and table actions). Visible from generation 2 on. */
  icon?: string;
  /** Subtitle: fixed text, may contain `${row.<column>}`. In every generation, if set. */
  subtitle?: string;
  /** Column of the source whose value is the subtitle (behind a set `subtitle`). */
  subtitleColumn?: string;
  /** Fixed tone; thresholds with `tone` take precedence. Visible from generation 2 on. */
  tone?: string;
  /** Click target: page (`/app/seite?filter=…`), parameters of the same page (`?x=1`) or tab (`#reiter=…`). */
  url?: string;
  thresholds?: TonSchwelle[];
}

/** A value as the text of the subtitle — numbers in the language of the interface, empty stays empty. */
function alsText(wert: unknown, zahl: (n: number) => string): string {
  if (wert === null || wert === undefined) return '';
  if (typeof wert === 'number') return Number.isFinite(wert) ? zahl(wert) : '';
  return String(wert);
}

/**
 * The subtitle of a tile — or `null`.
 *
 * **A tile never shows the same value twice** (in the mockup, “49.385 €” stood as the number and in
 * the subtitle, spike V3): if the subtitle reads the column of the tile number — as `subtitleColumn` or as
 * `${row.<value column>}` in the text —, it is dropped entirely. Another value that happens to be the
 * same size (“4 offen · in 4 Projekten” — 4 open · in 4 projects) it leaves in place: the same number does not mean the same statement.
 */
export function kachelUnterzeile(
  angaben: Pick<KachelAngaben, 'subtitle' | 'subtitleColumn'>,
  row: Record<string, unknown>,
  wertSpalte: string,
  zahl: (n: number) => string
): string | null {
  const text = typeof angaben.subtitle === 'string' ? angaben.subtitle : '';
  const spalte = typeof angaben.subtitleColumn === 'string' ? angaben.subtitleColumn.trim() : '';
  if (spalte !== '' && spalte === wertSpalte) return null;
  const verweise = [...text.matchAll(/\$\{row\.([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
  if (verweise.includes(wertSpalte)) return null;
  // Numbers in the template in the language of the interface — `resolveRowTemplate` would write them raw.
  const zeile = Object.fromEntries(
    verweise.map((name) => [name, alsText(row[name!], zahl)])
  ) as Record<string, unknown>;
  const teile = [
    text !== '' ? resolveRowTemplate(text, zeile).trim() : '',
    spalte !== '' ? alsText(row[spalte], zahl).trim() : '',
  ].filter((t) => t !== '');
  return teile.length > 0 ? teile.join(' ') : null;
}

/** The tone of the tile — from the thresholds, otherwise the fixed one (ADR 0484). */
export function kachelTon(
  wert: number,
  angaben: Pick<KachelAngaben, 'tone' | 'thresholds'>
): Ton | null {
  return geltenderTon(wert, angaben.tone, angaben.thresholds);
}

/** Where a click target leads — decides who navigates. */
export type KachelZielArt = 'anker' | 'seite' | 'extern';

/**
 * The click target, resolved and checked (the same check as link and link formatter, ADR 0173) —
 * or `null` without a target or with an invalid one.
 *
 * - `anker` (`#reiter=maengel`): a tab (or another anchor state) of **this** page — via
 *   `springeZuAnker` (ADR 0483): foreign pairs in the anchor stay, no router, no fetch. A plain
 *   `<a href="#…">` replaced the whole anchor.
 * - `seite` (`/app/seite?status=offen`, `?x=1`): via the navigation of the elements (`navigate`, like
 *   button and UI rule) — page parameters are passed raw (ADR 0136).
 * - `extern` (`https://…`, `mailto:`): the browser.
 */
export function kachelZiel(
  url: string | undefined,
  aufloesen: (s: string) => string
): { href: string; art: KachelZielArt } | null {
  if (typeof url !== 'string' || url.trim() === '') return null;
  const aufgeloest = aufloesen(url.trim());
  // A placeholder that did not resolve is not a target — otherwise the tile would lead nowhere.
  if (aufgeloest.includes('${')) return null;
  const sicher = sanitizeUrl(aufgeloest);
  if (sicher === null) return null;
  if (sicher.startsWith('#')) return sicher.length > 1 ? { href: sicher, art: 'anker' } : null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(sicher)) return { href: sicher, art: 'extern' };
  return { href: sicher, art: 'seite' };
}

/** Minimum width of a tile of the metric group from generation 2 on (px) — below that the row breaks. */
export const KACHEL_MINDESTBREITE = 200;

/**
 * Columns of the metric group from generation 2 on — **measured at the element**, not at the window: all in
 * one row as long as every tile stays at least {@link KACHEL_MINDESTBREITE} wide; otherwise
 * half (4 → 2, 3 → 2, 6 → 3), otherwise one. Never 3 + 1: a half row would look forgotten.
 * Without a measurement (`breite` 0), the configured number.
 */
export function kennzahlenSpalten(
  eingestellt: number,
  breite: number,
  luecke = 12,
  mindest = KACHEL_MINDESTBREITE
): number {
  const n = Math.max(1, Math.floor(eingestellt));
  if (!(breite > 0)) return n;
  const passt = (k: number) => (breite - (k - 1) * luecke) / k >= mindest;
  if (passt(n)) return n;
  const halb = Math.ceil(n / 2);
  if (halb < n && passt(halb)) return halb;
  return 1;
}
