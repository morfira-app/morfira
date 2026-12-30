import type { BuilderProblem } from './builder-problems.js';
import { containerKinder } from './container-kinder.js';
import { formFieldName } from './form-fields.js';
import {
  imMenue,
  menueIconSchluessel,
  menueSeitenOhneIcon,
  type MenueSeite,
} from './menue-icons.js';
import { OVERLAY_ELEMENT_TYPES } from './overlay-rows.js';
import { KOPF_TYPEN } from './seiten-kopf.js';
import {
  auswahlMitKennungen,
  formatAusFeld,
  spaltenTabelle,
  type FormatFeld,
  type FormatHinweis,
} from './spalten-format.js';

/**
 * Interface linter (ADR 0486).
 *
 * The design linter (ADR 0089) sees the grid — where an element stands. These rules see **how it
 * looks**: columns with raw values, lists without an empty text, tiles without a click target, deleting as the only
 * row action. All purely computed over the stored configuration, without an image and without a model.
 *
 * **Level "hint" (`severity: 'info'`), never warning:** every rule has legitimate exceptions (a
 * master-data table with nine columns, a tile that only informs). That is why they run in the
 * Problems panel and in `check_app` (there under `surface`, without driving up `totalProblems`), but
 * **not** in the self-repair (`findBuildIssues`): a repair task "Tile without a click target"
 * drove the model to a guessed target and — for a finding it does not want to fix — into the
 * loop (lesson from the UI-rule loops, ADR 0391 "Do not loop"). A guard in
 * `builder-validate.test.ts` pins this down.
 *
 * **Similar things are combined:** one message per table ("3 columns without a format: …"), per
 * tile row, per link target — not per column. Otherwise a master-data page would get twenty hints.
 *
 * **Context instead of reloading:** whatever goes beyond the layout — the app's data model for the
 * field rules, the look generation, the pages of the menu — is passed in by the caller as
 * {@link OberflaechenKontext}. If a part is missing, exactly the rules that need it stay silent;
 * none guesses.
 */

/** An element of the page, as far as the rules read it. In the bundle `id` is the index of the element. */
export interface OberflaechenElement {
  id: number;
  type: string;
  ref?: string | null;
  config?: unknown;
  dataSource?: unknown;
}

export interface OberflaechenPlatz {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OberflaechenLayouts {
  default?: { items?: readonly OberflaechenPlatz[] };
}

/** What the rules may know beyond the page — every part optional. */
export interface OberflaechenKontext {
  /** Look generation of the app (`optikGeneration(theme)`, ADR 0474). Missing: 1. */
  generation?: number;
  /**
   * The fields per table of the data model (`collection` → fields). Without them the rules
   * "Auswahl ohne Plakette" (select without badge), "Spalte ohne Format" (column without format),
   * "Auswahl mit Kennungen" (select with identifiers) and "Verweis als Schlüssel" (reference shown as
   * its key) stay silent.
   */
  felder?: ReadonlyMap<string, readonly FormatFeld[]>;
  /**
   * The key field per table (`collection` → field name, `null` without one). A table without a key
   * field names its records by an assigned identifier; the rule “Spalte zeigt technischen Schlüssel”
   * (column shows a technical key) needs to know that and stays silent for a table that is missing here.
   */
  keyFields?: ReadonlyMap<string, string | null>;
  /** The app's database schema (`application.db_schema`) — SQL sources name `<schema>.<table>`. */
  dbSchema?: string | null;
  /** The page's UI rules — their `navigate` targets can also choose a tab. */
  uiRules?: readonly unknown[];
  /** For the menu rule (ADR 0480): all pages of the app and the address of this page. */
  menue?: { seiten: readonly MenueSeite[]; seite: string };
}

/** The rule reports from this many always-visible columns (see ADR 0486, section thresholds). */
export const SPALTEN_HOECHSTENS = 8;

/** A combined message names at most this many names; the rest is added as a number. */
const NAMEN_MAX = 6;

const KACHEL_TYPEN = new Set(['kpi', 'metric-group']);

type Konfig = Record<string, unknown>;

function konfig(wert: unknown): Konfig {
  return wert && typeof wert === 'object' && !Array.isArray(wert) ? (wert as Konfig) : {};
}

function text(wert: unknown): string {
  return typeof wert === 'string' ? wert.trim() : '';
}

function name(el: OberflaechenElement): string {
  return el.ref || el.type;
}

/** "a, b, c" — at most {@link NAMEN_MAX} names, followed by " … (+n)". */
function liste(namen: readonly string[]): string {
  const kopf = namen.slice(0, NAMEN_MAX).join(', ');
  return namen.length > NAMEN_MAX ? `${kopf} … (+${namen.length - NAMEN_MAX})` : kopf;
}

function hinweis(
  id: string,
  messageKey: string,
  messageParams: Record<string, string | number>,
  targetId?: number
): BuilderProblem {
  return {
    id,
    severity: 'info',
    messageKey,
    messageParams,
    ...(targetId !== undefined ? { targetId } : {}),
  };
}

// ── SQL sources: which column is which field? ───────────────────────────────────────────────────────

/** An output column of a SQL query: its expression and — if unambiguous — the field behind it. */
export interface SqlSpalte {
  ausdruck: string;
  feld?: { collection: string; name: string };
}

const SQL_SCHLUESSELWOERTER = new Set([
  'where',
  'on',
  'join',
  'left',
  'right',
  'inner',
  'outer',
  'cross',
  'full',
  'natural',
  'group',
  'order',
  'limit',
  'offset',
  'having',
  'window',
  'fetch',
  'for',
  'using',
  'lateral',
  'union',
  'tablesample',
]);

/** Comments out, strings to `''` — after that one can count parentheses and commas. */
function sqlEntschaerft(query: string): string {
  return query
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

/** The text at the top parenthesis level; every parenthesis with its content becomes `()`. */
function obersteEbene(sql: string): string {
  let tiefe = 0;
  let aus = '';
  for (const z of sql) {
    if (z === '(') {
      if (tiefe === 0) aus += '(';
      tiefe++;
    } else if (z === ')') {
      tiefe = Math.max(0, tiefe - 1);
      if (tiefe === 0) aus += ')';
    } else if (tiefe === 0) aus += z;
  }
  return aus;
}

/** Splits at commas of the top level. */
function teileOben(sql: string): string[] {
  const teile: string[] = [];
  let tiefe = 0;
  let akt = '';
  for (const z of sql) {
    if (z === '(') tiefe++;
    else if (z === ')') tiefe = Math.max(0, tiefe - 1);
    if (z === ',' && tiefe === 0) {
      teile.push(akt);
      akt = '';
    } else akt += z;
  }
  teile.push(akt);
  return teile.map((t) => t.trim()).filter((t) => t !== '');
}

const BEZEICHNER = '"?([A-Za-z_][A-Za-z0-9_]*)"?';

/**
 * Which output column of a SQL query shows which field — **only where it is unambiguous**: a column
 * that outputs a field unchanged (`r.datum`, `r.betrag AS summe`, `*`), from a table of the app that
 * stands at the top level in the `FROM`/`JOIN`. An expression (`to_char(…)`, `a || b`, `x::date`) has no
 * field, only its expression. Queries with `WITH` or `UNION` return `null`: there, without a
 * parser, one cannot say safely where a column comes from — better not to report than to guess.
 */
export function sqlSpalten(
  query: string,
  tabellen: ReadonlySet<string>,
  dbSchema?: string | null
): Map<string, SqlSpalte> | null {
  const sql = sqlEntschaerft(query).trim();
  if (/^\s*with\b/i.test(sql) || /\bunion\b/i.test(sql)) return null;
  const oben = obersteEbene(sql);
  const select = /^\s*select\s+(?:distinct\s+(?:on\s*\(\)\s*)?)?/i.exec(oben);
  if (!select) return null;
  // The list runs up to the first `FROM` of the top level — in `sql` with the content of the parentheses.
  const fromOben = /\bfrom\b/i.exec(oben);
  const ende = fromOben ? positionInVoll(sql, fromOben.index) : sql.length;
  const start = positionInVoll(sql, select[0].length);
  const auswahl = teileOben(sql.slice(start, ende));

  // Tables of the top level: `FROM|JOIN [schema.]tabelle [AS] [alias]`.
  const alias = new Map<string, string>();
  const tabRe = new RegExp(
    `\\b(?:from|join)\\s+(?:only\\s+)?(?:${BEZEICHNER}\\.)?${BEZEICHNER}(?:\\s+(?:as\\s+)?${BEZEICHNER})?`,
    'gi'
  );
  let anzahlTabellen = 0;
  for (const m of fromOben ? oben.slice(fromOben.index).matchAll(tabRe) : []) {
    anzahlTabellen++;
    const [, schema, tabelle, kurz] = m;
    if (!tabelle) continue;
    // A schema names the table unambiguously — only the app's counts; without a known schema none.
    if (schema && schema !== dbSchema) continue;
    if (!tabellen.has(tabelle)) continue;
    alias.set(tabelle, tabelle);
    if (kurz && !SQL_SCHLUESSELWOERTER.has(kurz.toLowerCase())) alias.set(kurz, tabelle);
  }
  // A parenthesis in the FROM (subquery, LATERAL) is a table without a name, a comma another one.
  if (fromOben) {
    const fromTeil = oben
      .slice(fromOben.index)
      .split(/\b(?:where|group|order|limit|having|window|offset)\b/i)[0]!;
    anzahlTabellen += (fromTeil.match(/\(\)|,/g) ?? []).length;
  }
  const einzige = anzahlTabellen === 1 && alias.size > 0 ? [...alias.values()][0] : undefined;

  const aus = new Map<string, SqlSpalte>();
  const spalteRe = new RegExp(
    `^(?:${BEZEICHNER}\\.)?${BEZEICHNER}(?:\\s+(?:as\\s+)?${BEZEICHNER})?$`,
    'i'
  );
  const sternRe = new RegExp(`^(?:${BEZEICHNER}\\.)?\\*$`);
  for (const teil of auswahl) {
    const stern = sternRe.exec(teil);
    if (stern) {
      const tabelle = stern[1] ? alias.get(stern[1]) : einzige;
      // `*` outputs every field under its name — as a placeholder for all fields of the table.
      if (tabelle)
        aus.set(`*${tabelle}`, { ausdruck: teil, feld: { collection: tabelle, name: '*' } });
      continue;
    }
    const m = spalteRe.exec(teil);
    if (m) {
      const [, vor, spalte, umbenannt] = m;
      const tabelle = vor ? alias.get(vor) : einzige;
      const ausgabe = umbenannt ?? spalte!;
      aus.set(
        ausgabe,
        tabelle
          ? { ausdruck: teil, feld: { collection: tabelle, name: spalte! } }
          : { ausdruck: teil }
      );
      continue;
    }
    // An expression: its name is the word after the last `AS` of the top level.
    const benannt = new RegExp(`\\bas\\s+${BEZEICHNER}\\s*$`, 'i').exec(obersteEbene(teil));
    if (benannt?.[1]) aus.set(benannt[1], { ausdruck: teil });
  }
  return aus;
}

/** The place in `voll` that corresponds to the place `i` in `obersteEbene(voll)`. */
function positionInVoll(voll: string, i: number): number {
  let tiefe = 0;
  let o = 0;
  for (let v = 0; v < voll.length; v++) {
    if (o >= i && tiefe === 0) return v;
    const z = voll[v];
    if (z === '(') {
      if (tiefe === 0) o++;
      tiefe++;
    } else if (z === ')') {
      tiefe = Math.max(0, tiefe - 1);
      if (tiefe === 0) o++;
    } else if (tiefe === 0) o++;
  }
  return voll.length;
}

/** An expression that returns text — then the column is already formatted (`to_char`, `a || ' €'`). */
const TEXT_AUSDRUCK =
  /\bto_char\s*\(|\|\||\bformat\s*\(|\bconcat(?:_ws)?\s*\(|::\s*(?:text|varchar)\b|^''(?:\s|$)/i;

/** A heading or a column name that names a currency. */
const NENNT_WAEHRUNG = /€|\beur\b|\beuro\b/i;
const NAME_NENNT_WAEHRUNG = /(^|_)(eur|euro)($|_)/i;

// ── Columns of a table ─────────────────────────────────────────────────────────────────────────────

interface Spalte {
  field?: unknown;
  title?: unknown;
  formatter?: unknown;
  format?: unknown;
  visible?: unknown;
  computed?: unknown;
  responsivePriority?: unknown;
  edit?: unknown;
}

function spaltenVon(c: Konfig): Spalte[] {
  const spalten = c['columns'];
  return Array.isArray(spalten)
    ? spalten.filter((s): s is Spalte => !!s && typeof s === 'object')
    : [];
}

const sichtbar = (s: Spalte) => s.visible !== false;
/** A statement about the format — `null` is one too ("no format", ADR 0404). */
const hatFormat = (s: Spalte) => s.formatter !== undefined || s.format !== undefined;
const spaltenName = (s: Spalte) => text(s.title) || text(s.field);

/** The data-model field behind a column — directly for `record`, for SQL only if unambiguous. */
function feldDerSpalte(
  s: Spalte,
  quelle: { tabelle: string | null; sql: Map<string, SqlSpalte> | null },
  kontext: OberflaechenKontext
): FormatFeld | undefined {
  const feld = text(s.field);
  if (!feld || s.computed !== undefined) return undefined;
  const ausTabelle = (collection: string, name: string) =>
    kontext.felder?.get(collection)?.find((f) => f.name === name);
  if (quelle.tabelle) return ausTabelle(quelle.tabelle, feld);
  if (!quelle.sql) return undefined;
  const direkt = quelle.sql.get(feld)?.feld;
  if (direkt && direkt.name !== '*') return ausTabelle(direkt.collection, direkt.name);
  for (const [schluessel, sp] of quelle.sql) {
    if (schluessel.startsWith('*') && sp.feld) {
      const f = ausTabelle(sp.feld.collection, feld);
      if (f) return f;
    }
  }
  return undefined;
}

/** What the format rule misses on a column: `money`, `percent` or `datetime` — otherwise `null`. */
function fehlendesFormat(
  s: Spalte,
  feld: FormatFeld | undefined,
  sql: Map<string, SqlSpalte> | null
): string | null {
  if (hatFormat(s) || !sichtbar(s) || s.computed !== undefined) return null;
  const nenntWaehrung = NENNT_WAEHRUNG.test(text(s.title));
  if (feld) {
    const typ = formatAusFeld(feld).formatter?.type;
    if (typ === 'money' || typ === 'percent' || typ === 'datetime') return typ;
    // A number without a unit in the data model whose heading nevertheless names a currency ("Preis (€)").
    return feld.type === 'number' && nenntWaehrung ? 'money' : null;
  }
  // SQL without an unambiguous field: only a currency that the heading or name **names**, and only if
  // the expression does not return text. A date the rule does not recognize here — `to_char(…) AS datum`
  // is already formatted text, and without the column's type every date hint would be a guess.
  const feldName = text(s.field);
  if (!sql || !feldName) return null;
  const ausdruck = sql.get(feldName)?.ausdruck;
  if (ausdruck === undefined || TEXT_AUSDRUCK.test(ausdruck.trim())) return null;
  return nenntWaehrung || NAME_NENNT_WAEHRUNG.test(feldName) ? 'money' : null;
}

/** A field name or a label that names a state. */
const ZUSTAND = /status|zustand|ergebnis|dringlich|priorit|phase/i;

/**
 * Does a badge belong on this select? Yes for a **state** (`status`, `zustand`, `ergebnis`,
 * `dringlichkeit` … — the guide: "Status immer Plakette", i.e. always a badge for status) and for values that look like **identifiers**
 * (`in_arbeit`: the badge with `labels` is the way to a readable display). A category
 * with readable values ("Satteldach", "Privat") reads well as text, a unit ("Stk", "kg") or
 * a tax rate ("7", "19") as a badge even worse (AP 1.4, conclusion d) — no hint.
 */
export function plaketteErwartet(feld: FormatFeld): boolean {
  if (feld.type !== 'select') return false;
  return (
    ZUSTAND.test(feld.name) || ZUSTAND.test(feld.label ?? '') || auswahlMitKennungen(feld) !== null
  );
}

/**
 * Does the column put the stored value on the screen? A link with its own label, a hand-written label
 * per value and the short identifier (someone chose it on purpose) do not.
 */
function showsStoredValue(s: Spalte): boolean {
  const format = konfig(s.formatter ?? s.format);
  const params = konfig(format['params']);
  return (
    sichtbar(s) &&
    format['type'] !== 'shortId' &&
    text(params['labelField']) === '' &&
    text(params['labelTemplate']) === '' &&
    Object.keys(konfig(params['labels'])).length === 0
  );
}

/**
 * Does this field store the assigned identifier of another record (ADR 0639)? Only if the target table
 * is known and has **no** key field — with one, the reference holds an article or customer number that
 * people read. Unknown tables (another app, not loaded yet) stay silent.
 */
function storesTechnicalKey(feld: FormatFeld | undefined, kontext: OberflaechenKontext): boolean {
  if (feld?.type !== 'reference') return false;
  return kontext.keyFields?.get(text(feld.reference?.collection)) === null;
}

/** What stands on a card: without `cardFields` every column, otherwise only the named ones (ADR 0392). */
function onCard(s: Spalte, opts: Konfig): boolean {
  const names = (key: string) => (Array.isArray(opts[key]) ? (opts[key] as unknown[]) : []);
  if (names('cardFields').length === 0) return true;
  return [opts['cardTitle'], ...names('cardBadges'), ...names('cardFields')].includes(s.field);
}

function tabellenHinweise(
  el: OberflaechenElement,
  kontext: OberflaechenKontext,
  aus: BuilderProblem[]
): void {
  const c = konfig(el.config);
  const opts = konfig(c['options']);
  const spalten = spaltenVon(c);
  const karten = opts['cards'] === true;
  const tabelle = spaltenTabelle(el.dataSource);
  const quelle = konfig(el.dataSource);
  const sql =
    !tabelle && quelle['type'] === 'sql' && typeof quelle['query'] === 'string' && kontext.felder
      ? sqlSpalten(quelle['query'], new Set(kontext.felder.keys()), kontext.dbSchema)
      : null;
  const n = name(el);

  // 1) State or identifier without a badge — `record` sources and SQL columns that output a field unchanged
  //    (there the field is as surely known as with `record`).
  if ((tabelle || sql) && !karten) {
    const ohne = spalten.filter((s) => {
      if (!sichtbar(s) || hatFormat(s)) return false;
      const feld = feldDerSpalte(s, { tabelle, sql }, kontext);
      return !!feld && plaketteErwartet(feld);
    });
    if (ohne.length > 0) {
      aus.push(
        hinweis(
          `surface-select-badge:${el.id}`,
          'problems.surfaceSelectWithoutBadge',
          { element: n, count: ohne.length, columns: liste(ohne.map(spaltenName)) },
          el.id
        )
      );
    }
  }

  // 1b) A reference shown as its key: “sample-7” or a UUID where users look for the order. Cards count too —
  //     a card shows the same cell.
  if (tabelle || sql) {
    const keys = spalten.filter(
      (s) =>
        showsStoredValue(s) &&
        (!karten || onCard(s, opts)) &&
        storesTechnicalKey(feldDerSpalte(s, { tabelle, sql }, kontext), kontext)
    );
    if (keys.length > 0) {
      aus.push(
        hinweis(
          `surface-reference-keys:${el.id}`,
          'problems.surfaceReferenceKeys',
          { element: n, count: keys.length, columns: liste(keys.map(spaltenName)) },
          el.id
        )
      );
    }
  }

  // 2) Money, percent, date without a format.
  if (!karten && (tabelle || sql)) {
    const fehlend = spalten
      .map((s) => ({
        s,
        typ: fehlendesFormat(s, feldDerSpalte(s, { tabelle, sql }, kontext), sql),
      }))
      .filter((x): x is { s: Spalte; typ: string } => x.typ !== null);
    if (fehlend.length > 0) {
      aus.push(
        hinweis(
          `surface-format:${el.id}`,
          'problems.surfaceColumnsWithoutFormat',
          {
            element: n,
            count: fehlend.length,
            columns: liste(fehlend.map((x) => `${spaltenName(x.s)} → ${x.typ}`)),
          },
          el.id
        )
      );
    }
  }

  // 2b) An amount without a currency: the field is named like money (`einheitspreis`, `netto_gesamt`), but names
  //     a currency neither in `unit` nor in the label — the same detection as when building
  //     (`geld_ohne_einheit`, ADR 0477). The column shows "0,65" instead of "0,65 €" (plan §2.3), even with
  //     the format `number`. Only with a field from the data model; a suffix with a currency counts as a statement.
  if (!karten && (tabelle || sql)) {
    const ohneWaehrung = spalten.filter((s) => {
      if (!sichtbar(s) || s.computed !== undefined) return false;
      const f = konfig(s.formatter ?? s.format);
      const typ =
        typeof (s.formatter ?? s.format) === 'string' ? (s.formatter ?? s.format) : f['type'];
      if (hatFormat(s) && typ !== 'number') return false;
      if (/€|eur/i.test(text(konfig(f['params'])['suffix']))) return false;
      if (NENNT_WAEHRUNG.test(text(s.title))) return false;
      const feld = feldDerSpalte(s, { tabelle, sql }, kontext);
      return !!feld && formatAusFeld(feld).hinweis?.art === 'geld_ohne_einheit';
    });
    if (ohneWaehrung.length > 0) {
      aus.push(
        hinweis(
          `surface-currency:${el.id}`,
          'problems.surfaceMoneyWithoutCurrency',
          { element: n, count: ohneWaehrung.length, columns: liste(ohneWaehrung.map(spaltenName)) },
          el.id
        )
      );
    }
  }

  // 3) Too many columns that always show — `responsivePriority` may yield, hidden ones do not count.
  if (!karten) {
    const immer = spalten.filter(
      (s) => sichtbar(s) && typeof s.responsivePriority !== 'number'
    ).length;
    if (immer > SPALTEN_HOECHSTENS) {
      aus.push(
        hinweis(
          `surface-columns:${el.id}`,
          'problems.surfaceManyColumns',
          { element: n, count: immer, max: SPALTEN_HOECHSTENS },
          el.id
        )
      );
    }
  }

  // 4) No empty text: an empty list then only says "Keine Daten", not what that means.
  if (text(opts['emptyText']) === '') {
    aus.push(
      hinweis(
        `surface-empty:${el.id}`,
        'problems.surfaceListWithoutEmptyText',
        { element: n },
        el.id
      )
    );
  }

  // 5) Deleting as the only row action: in every row, red, only "Datensatz löschen" stands.
  //    Exception that the guide already named (`design.feinschliff #6`, ADR 0496): master data that is edited in
  //    the cell, with deleting only as a symbol — there the row itself is the
  //    work step, and a red button no longer stands there.
  const aktionen = Array.isArray(opts['rowActions']) ? (opts['rowActions'] as unknown[]) : [];
  const editing = konfig(opts['editing']);
  const inDerZelle =
    text(editing['saveBuiltin']) !== '' ||
    editing['saveActionId'] !== undefined ||
    spalten.some((s) => s.edit !== undefined && s.edit !== null && s.edit !== false);
  const nurSymbol = aktionen.every((a) => konfig(a)['iconOnly'] === true);
  if (
    aktionen.length > 0 &&
    aktionen.every((a) => konfig(a)['builtin'] === 'record_delete') &&
    !(inDerZelle && nurSymbol)
  ) {
    aus.push(
      hinweis(
        `surface-delete-only:${el.id}`,
        'problems.surfaceDeleteOnlyRowAction',
        { element: n },
        el.id
      )
    );
  }
}

// ── Tiles ──────────────────────────────────────────────────────────────────────────────────────────

interface Kachel {
  /** Element (for `metric-group` the element of the group). */
  el: OberflaechenElement;
  name: string;
  c: Konfig;
}

/** The tiles of an element: the `kpi` itself, one per metric of a `metric-group`. */
function kachelnVon(el: OberflaechenElement): Kachel[] {
  const c = konfig(el.config);
  if (el.type === 'kpi') return [{ el, name: text(c['label']) || name(el), c }];
  const metriken = Array.isArray(c['metrics']) ? (c['metrics'] as unknown[]) : [];
  return metriken.map((m, i) => {
    const mc = konfig(m);
    return { el, name: text(mc['label']) || `${name(el)}[${i}]`, c: mc };
  });
}

const hatUnterzeile = (k: Kachel) =>
  text(k.c['subtitle']) !== '' || text(k.c['subtitleColumn']) !== '';
const hatZiel = (k: Kachel) => text(k.c['url']) !== '';

/** Thresholds with a free color and without a tone — they only color the digit (ADR 0484). */
function farbSchwellenOhneTon(k: Kachel): boolean {
  const schwellen = Array.isArray(k.c['thresholds']) ? (k.c['thresholds'] as unknown[]) : [];
  const mitFarbe = schwellen.some((s) => text(konfig(s)['color']) !== '');
  const mitTon = schwellen.some((s) => text(konfig(s)['tone']) !== '');
  return mitFarbe && !mitTon;
}

/** Source and value column — two tiles with the same key show the same number. */
function wertSchluessel(k: Kachel): string | null {
  const spalte = text(k.c['valueColumn']);
  // Without a source of its own the tile reads a value of the page — two such are not "the same number".
  if (!spalte || !k.el.dataSource) return null;
  return `${JSON.stringify(normalisiert(k.el.dataSource ?? null))}|${spalte}`;
}

/** A source for comparing: whitespace in queries collapsed, keys sorted. */
function normalisiert(wert: unknown): unknown {
  if (typeof wert === 'string') return wert.replace(/\s+/g, ' ').trim();
  if (Array.isArray(wert)) return wert.map(normalisiert);
  if (wert && typeof wert === 'object') {
    return Object.fromEntries(
      Object.keys(wert as Konfig)
        .sort()
        .map((k) => [k, normalisiert((wert as Konfig)[k])])
    );
  }
  return wert;
}

function kachelHinweise(
  elemente: readonly OberflaechenElement[],
  plaetze: readonly OberflaechenPlatz[],
  generation: number,
  aus: BuilderProblem[]
): void {
  const byId = new Map(elemente.map((e) => [e.id, e]));
  // Rows = same top edge in the grid; a metrics group is a row by itself.
  const zeilen = new Map<string, Kachel[]>();
  for (const p of [...plaetze].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const el = byId.get(p.elementId);
    if (!el || !KACHEL_TYPEN.has(el.type)) continue;
    const schluessel = el.type === 'kpi' ? `y${p.y}` : `g${el.id}`;
    zeilen.set(schluessel, [...(zeilen.get(schluessel) ?? []), ...kachelnVon(el)]);
  }
  for (const [schluessel, kacheln] of zeilen) {
    if (kacheln.length === 0) continue;
    const erste = kacheln[0]!.el.id;
    const namen = liste(kacheln.map((k) => k.name));
    // 6a) No tile of the row leads anywhere: the number invites a click, and nothing happens.
    if (!kacheln.some(hatZiel)) {
      aus.push(
        hinweis(
          `surface-tiles-target:${schluessel}`,
          'problems.surfaceTilesWithoutTarget',
          { elements: namen, count: kacheln.length },
          erste
        )
      );
    }
    // 6b) Mixed with and without a subline: the tiles stand at different heights and look forgotten.
    const mit = kacheln.filter(hatUnterzeile).length;
    if (mit > 0 && mit < kacheln.length) {
      aus.push(
        hinweis(
          `surface-tiles-subtitle:${schluessel}`,
          'problems.surfaceTilesMixedSubtitle',
          {
            elements: liste(kacheln.filter((k) => !hatUnterzeile(k)).map((k) => k.name)),
            with: mit,
            count: kacheln.length,
          },
          erste
        )
      );
    }
    // 6c) Free threshold colors instead of a tone — only from generation 2, where the tone tints the tile.
    const farbig = kacheln.filter(farbSchwellenOhneTon);
    if (generation >= 2 && farbig.length > 0) {
      aus.push(
        hinweis(
          `surface-tiles-color:${schluessel}`,
          'problems.surfaceTileColorThresholds',
          { elements: liste(farbig.map((k) => k.name)), count: farbig.length },
          farbig[0]!.el.id
        )
      );
    }
  }

  // 6d) Two tiles of the same page show the same value of the same source.
  const gesehen = new Map<string, Kachel>();
  for (const el of elemente) {
    if (!KACHEL_TYPEN.has(el.type)) continue;
    for (const k of kachelnVon(el)) {
      const s = wertSchluessel(k);
      if (s === null) continue;
      const vorher = gesehen.get(s);
      if (!vorher) {
        gesehen.set(s, k);
        continue;
      }
      aus.push(
        hinweis(
          `surface-tiles-same:${el.id}:${k.name}`,
          'problems.surfaceTileDuplicateValue',
          { element: k.name, other: vorher.name, column: text(k.c['valueColumn']) },
          el.id
        )
      );
    }
  }
}

// ── Anchors on tabs ────────────────────────────────────────────────────────────────────────────────

/** A name in the anchor as in `TabsElement` (`urlKey`). */
const ANKER_NAME = /^[A-Za-z0-9_-]+$/;

/** All `url` values under a node (link, tile, button target, page-header action, UI rule). */
function urlsUnter(knoten: unknown, aus: string[] = []): string[] {
  if (Array.isArray(knoten)) for (const k of knoten) urlsUnter(k, aus);
  else if (knoten && typeof knoten === 'object') {
    for (const [k, v] of Object.entries(knoten as Konfig)) {
      if (k === 'url' && typeof v === 'string') aus.push(v.trim());
      else urlsUnter(v, aus);
    }
  }
  return aus;
}

/**
 * The pairs of an anchor (`#reiter=maengel&tage=7`) — like `ankerPaare` in the frontend
 * (`page-viewer/seiten-anker.ts`), without `URLSearchParams` (the package computes without DOM types).
 */
export function ankerPaare(anker: string): Array<[string, string]> {
  const roh = anker.startsWith('#') ? anker.slice(1) : anker;
  const lies = (t: string) => {
    try {
      return decodeURIComponent(t.replace(/\+/g, ' '));
    } catch {
      return t;
    }
  };
  return roh
    .split('&')
    .filter((t) => t !== '')
    .map((t) => {
      const i = t.indexOf('=');
      return i < 0 ? [lies(t), ''] : [lies(t.slice(0, i)), lies(t.slice(i + 1))];
    });
}

/**
 * Does `wert` choose a tab? The same rule as `reiterIndex` in the frontend (`tabs/reiter-wahl.ts`,
 * ADR 0483): first the identifier `key`, then the position from 1. A guard in the frontend compares both.
 */
export function reiterBekannt(tabs: readonly unknown[], wert: string): boolean {
  const gesucht = wert.trim();
  if (gesucht === '') return false;
  if (tabs.some((t) => text(konfig(t)['key']) === gesucht)) return true;
  if (!/^\d+$/.test(gesucht)) return false;
  const n = Number(gesucht);
  return n >= 1 && n <= tabs.length;
}

function ankerHinweise(
  elemente: readonly OberflaechenElement[],
  uiRules: readonly unknown[],
  aus: BuilderProblem[]
): void {
  const reiter = new Map<string, unknown[][]>();
  for (const el of elemente) {
    if (el.type !== 'tabs') continue;
    const c = konfig(el.config);
    const urlKey = text(c['urlKey']);
    if (!ANKER_NAME.test(urlKey)) continue;
    const tabs = Array.isArray(c['tabs']) ? (c['tabs'] as unknown[]) : [];
    reiter.set(urlKey, [...(reiter.get(urlKey) ?? []), tabs]);
  }
  const quellen: Array<{ wo: string; id?: number; knoten: unknown }> = [
    ...elemente.map((el) => ({ wo: name(el), id: el.id, knoten: el.config })),
    ...uiRules.map((r, i) => ({ wo: `UI-Regel ${i + 1}`, knoten: r })),
  ];
  const gemeldet = new Set<string>();
  for (const q of quellen) {
    for (const url of urlsUnter(q.knoten)) {
      // Only a target on **this** page: it consists of the anchor alone. Placeholders are resolved only by the
      // runtime — the rule stays silent.
      if (!url.startsWith('#') || url.includes('${')) continue;
      for (const [ankerName, wert] of ankerPaare(url)) {
        const kennung = `${q.wo}|${ankerName}=${wert}`;
        if (gemeldet.has(kennung)) continue;
        const listen = reiter.get(ankerName);
        if (!listen) {
          gemeldet.add(kennung);
          aus.push(
            hinweis(
              `surface-anchor-name:${q.id ?? q.wo}:${ankerName}`,
              'problems.surfaceAnchorUnknownName',
              { element: q.wo, anchor: url, name: ankerName },
              q.id
            )
          );
        } else if (!listen.some((tabs) => reiterBekannt(tabs, wert))) {
          gemeldet.add(kennung);
          aus.push(
            hinweis(
              `surface-anchor-tab:${q.id ?? q.wo}:${ankerName}=${wert}`,
              'problems.surfaceAnchorUnknownTab',
              { element: q.wo, anchor: url, name: ankerName, value: wert },
              q.id
            )
          );
        }
      }
    }
  }
}

// ── Page ───────────────────────────────────────────────────────────────────────────────────────────

/** A button that only leads elsewhere — like a link. */
function istNavigationsKnopf(el: OberflaechenElement): boolean {
  if (el.type !== 'button') return false;
  return konfig(konfig(el.config)['action'])['type'] === 'navigate';
}

/**
 * Hints on the interface of a page (ADR 0486). Pure; `elements` are the elements of the page,
 * `layouts.default.items` their places (for tile rows and the question of what stands in the grid).
 */
export function collectOberflaechenHinweise(
  elements: readonly OberflaechenElement[],
  layouts: OberflaechenLayouts,
  kontext: OberflaechenKontext = {}
): BuilderProblem[] {
  const aus: BuilderProblem[] = [];
  const generation = kontext.generation ?? 1;
  const plaetze = layouts.default?.items ?? [];

  for (const el of elements) if (el.type === 'table') tabellenHinweise(el, kontext, aus);
  kachelHinweise(elements, plaetze, generation, aus);

  // 7) Page made only of links: a collection page that the menu can already do as a folder (P9, AP 2.5).
  const kinder = containerKinder(elements.map((el) => ({ config: el.config })));
  const imRaster = elements.filter(
    (el) => !kinder.has(el.id) && !OVERLAY_ELEMENT_TYPES.has(el.type)
  );
  const verweise = imRaster.filter((el) => el.type === 'link' || istNavigationsKnopf(el));
  const sonst = imRaster.filter((el) => !verweise.includes(el) && !KOPF_TYPEN.has(el.type));
  if (verweise.length >= 2 && sonst.length === 0) {
    aus.push(
      hinweis(
        'surface-links-only',
        'problems.surfaceLinksOnlyPage',
        { count: verweise.length },
        verweise[0]!.id
      )
    );
  }

  // 8) Menu page without an icon in the mixed menu (ADR 0480) — here for the page being edited.
  if (kontext.menue) {
    const befund = menueSeitenOhneIcon(kontext.menue.seiten).find(
      (b) => b.slug === kontext.menue!.seite
    );
    if (befund) {
      const menue = kontext.menue.seiten.filter(imMenue);
      const mitIcon = menue.length - menueSeitenOhneIcon(kontext.menue.seiten).length;
      aus.push(
        hinweis('surface-menu-icon', menueIconSchluessel(befund), {
          page: befund.title,
          withIcon: mitIcon,
          total: menue.length,
          ...(befund.icon ? { icon: befund.icon } : {}),
        })
      );
    }
  }

  // 9) Select field with identifiers — on the element that shows it (table with a `record` source,
  //    form of a table). App-wide per field `check_app` reports it (`auswahlFelderMitKennungen`).
  if (kontext.felder) {
    for (const el of elements) {
      const felder = kennungsFelderAmElement(el, { ...kontext, felder: kontext.felder });
      if (felder.length === 0) continue;
      aus.push(
        hinweis(
          `surface-select-codes:${el.id}`,
          'problems.surfaceSelectCodes',
          {
            element: name(el),
            fields: liste(felder.map((h) => `${h.feld} (${(h.werte ?? []).join(', ')})`)),
          },
          el.id
        )
      );
    }
  }

  // 10) Anchor on a tab that does not exist.
  ankerHinweise(elements, kontext.uiRules ?? [], aus);

  // 12) Chart with fixed series colors in generation 2: set colors win against the accent
  //     (ADR 0475) — the chart stays blue in an amber-colored app.
  if (generation >= 2) {
    for (const el of elements) {
      if (el.type !== 'chart') continue;
      const c = konfig(el.config);
      const reihen = Array.isArray(c['datasetColumns']) ? (c['datasetColumns'] as unknown[]) : [];
      const fest =
        reihen.some((r) => text(konfig(r)['color']) !== '') ||
        (Array.isArray(konfig(c['options'])['colors']) &&
          (konfig(c['options'])['colors'] as unknown[]).length > 0);
      if (fest) {
        aus.push(
          hinweis(
            `surface-chart-colors:${el.id}`,
            'problems.surfaceChartFixedColors',
            { element: name(el) },
            el.id
          )
        );
      }
    }
  }

  return aus;
}

/** The select fields with identifiers that an element shows — without those it labels itself. */
function kennungsFelderAmElement(
  el: OberflaechenElement,
  kontext: OberflaechenKontext & { felder: ReadonlyMap<string, readonly FormatFeld[]> }
): FormatHinweis[] {
  const c = konfig(el.config);
  const felder = kontext.felder;
  if (el.type === 'table') {
    // The same mapping column → field as rule 1: `record` source or unambiguous SQL column.
    const tabelle = spaltenTabelle(el.dataSource);
    const quelle = konfig(el.dataSource);
    const sql =
      !tabelle && quelle['type'] === 'sql' && typeof quelle['query'] === 'string'
        ? sqlSpalten(quelle['query'], new Set(felder.keys()), kontext.dbSchema)
        : null;
    if (!tabelle && !sql) return [];
    const aus: FormatHinweis[] = [];
    const gemeldet = new Set<string>();
    for (const s of spaltenVon(c)) {
      if (!sichtbar(s)) continue;
      const feld = feldDerSpalte(s, { tabelle, sql }, kontext);
      const h = feld ? auswahlMitKennungen(feld) : null;
      if (!h || gemeldet.has(h.feld)) continue;
      // If the column labels every identifier itself (`formatter.params.labels`), it reads readably.
      const labels = konfig(konfig(konfig(s.formatter)['params'])['labels']);
      if ((h.werte ?? []).every((w) => text(labels[w]) !== '')) continue;
      gemeldet.add(h.feld);
      aus.push(h);
    }
    return aus;
  }
  if (el.type === 'record-form') {
    const tabelle = text(c['collection']);
    const schema = tabelle ? (felder.get(tabelle) ?? []) : [];
    // With its own field list the form shows only those — and brings its own choice values.
    const eigene = Array.isArray(c['fields']) ? (c['fields'] as unknown[]) : null;
    return schema
      .filter((f) => {
        if (!eigene) return true;
        // A plain name counts as well: it takes the choice values from the data model (ADR 0641).
        const e = eigene.find((x) => formFieldName(x) === f.name);
        return e !== undefined && !Array.isArray(konfig(e)['options']);
      })
      .map(auswahlMitKennungen)
      .filter((h): h is FormatHinweis => h !== null);
  }
  return [];
}

/** A select field with identifiers in the data model — the app-wide finding for `check_app`. */
export interface KennungsFeld {
  collection: string;
  feld: string;
  werte: string[];
}

/** App-wide: all select fields of the data model that store identifiers (E7, stage 1). */
export function auswahlFelderMitKennungen(
  felder: ReadonlyMap<string, readonly FormatFeld[]>
): KennungsFeld[] {
  const aus: KennungsFeld[] = [];
  for (const [collection, liste] of felder) {
    for (const f of liste) {
      const h = auswahlMitKennungen(f);
      if (h) aus.push({ collection, feld: f.name, werte: h.werte ?? [] });
    }
  }
  return aus;
}

/**
 * A rule of the interface linter as `check_app` tells it to the assistant (ADR 0491): **one**
 * way per rule (`fix`, English like all tool texts), plus the item in the guide where it
 * stands. The details — which columns, which target — are in the `messageParams` of the findings;
 * the way is not repeated per finding.
 */
export interface OberflaechenRegel {
  messageKey: string;
  fix: string;
  /** The item of the design help where the rule stands — `design.feinschliff #4` or similar. */
  leitfaden: string;
}

/**
 * The rules in the order in which `check_app` names them — **what disturbs most first**:
 * a click that does nothing; identifiers and raw values that users read; lists that say nothing when empty;
 * then operation (row action, tile target, collection page), then measure and color. The panel texts
 * (`problems.*` in the language files) say the same for humans.
 */
export const OBERFLAECHEN_REGELN: readonly OberflaechenRegel[] = [
  {
    messageKey: 'problems.surfaceAnchorUnknownName',
    leitfaden: 'design.feinschliff #8',
    fix: 'The target "#<name>=<key>" (messageParams.anchor) selects no tab: no tabs element of this page has that urlKey. update_element: set urlKey on the intended tabs element, or correct the url.',
  },
  {
    messageKey: 'problems.surfaceAnchorUnknownTab',
    leitfaden: 'design.feinschliff #8',
    fix: 'The target selects no tab: the tabs element with that urlKey has no tab with this key (nor that position). update_element: set tabs[].key on the intended tab, or correct the url.',
  },
  {
    messageKey: 'problems.surfaceReferenceKeys',
    leitfaden: 'design.feinschliff #1',
    fix: 'Columns (messageParams.columns) show the technical key of a referenced record ("sample-7", a UUID). update_element: on a record source set dataSource.resolveReferences: true and let the column show "<field>_label" instead of the field (the reference field needs a display field: define_collection, reference.display); on an SQL source JOIN the target table and select its display column. Keep the key itself only as a hidden column (visible: false) if creating a row needs it.',
  },
  {
    messageKey: 'problems.surfaceSelectCodes',
    leitfaden: 'design.feinschliff #1',
    fix: 'Select fields storing codes (messageParams.fields) are shown raw. Keep stored values of existing data; on a table column, update_element: formatter { "type": "badge" } with params.labels { "<code>": "<readable text>" }. In NEW fields define readable options ("In Arbeit", not "in_arbeit").',
  },
  {
    messageKey: 'problems.surfaceSelectWithoutBadge',
    leitfaden: 'design.feinschliff #2',
    fix: 'Columns (messageParams.columns) show a state or codes as plain text. update_element: formatter { "type": "badge" } on them, coloured by meaning with params.colors { "<value>": "gut" | "warnung" | "kritisch" | "info" }; for codes add params.labels { "<value>": "<readable text>" }.',
  },
  {
    messageKey: 'problems.surfaceColumnsWithoutFormat',
    leitfaden: 'design.feinschliff #3',
    fix: 'Columns (messageParams.columns, "name → format") show raw values. update_element: set the formatter named after the arrow — { "type": "money" }, { "type": "percent", "params": { "factor": false } } or { "type": "datetime", "params": { "dateStyle": "medium" } } — and align: "right" for numbers. On an SQL source only you can set it.',
  },
  {
    messageKey: 'problems.surfaceMoneyWithoutCurrency',
    leitfaden: 'design.feinschliff #3',
    fix: 'Columns (messageParams.columns) are named like amounts of money but show no currency ("0,65" instead of "0,65 €"). If they are money, update_element: formatter { "type": "money" } on them (or give the field unit "€" via define_collection — new columns and forms then derive it). If they are not money, leave them.',
  },
  {
    messageKey: 'problems.surfaceListWithoutEmptyText',
    leitfaden: 'design.feinschliff #4',
    fix: 'update_element: set options.emptyText — one sentence that says what an empty list means here ("Keine offenen Mängel — alles erledigt."), in the user\'s language.',
  },
  {
    messageKey: 'problems.surfaceDeleteOnlyRowAction',
    leitfaden: 'design.feinschliff #6',
    fix: 'record_delete is the only row action. update_element: add the next work step as a row action (e.g. navigate "Öffnen") and keep deleting beside it as an icon (iconOnly: true) — or move deleting into the edit form/dialog (record-form allowDelete). Do not remove deleting without a replacement; on plain master data edited in the cell, iconOnly: true on the delete action is enough.',
  },
  {
    messageKey: 'problems.surfaceTilesWithoutTarget',
    leitfaden: 'design.feinschliff #8',
    fix: 'No tile of the row (messageParams.elements) has a click target. update_element: give the tile that leads to an action a url (a page with filter, e.g. "/${app.APP_SLUG}/auftraege?status=offen", or "#<urlKey>=<tab key>" for a tab of this page). Do not invent targets: a tile that leads to no action is left out (delete_element).',
  },
  {
    messageKey: 'problems.surfaceLinksOnlyPage',
    leitfaden: 'design.seiten-anatomie #5',
    fix: 'This page only lists links. Use the menu as the folder instead: set_navigation with parentId = this page for the target pages; then remove the link elements.',
  },
  {
    messageKey: 'problems.surfaceManyColumns',
    leitfaden: 'design.feinschliff #5',
    fix: 'messageParams.count columns are always visible (hint above messageParams.max). update_element: keep at most seven — hide minor columns (visible: false) or let them give way on narrow screens (responsivePriority, higher = hidden first; with options.responsive: true).',
  },
  {
    messageKey: 'problems.surfaceTileColorThresholds',
    leitfaden: 'design.feinschliff #8',
    fix: 'Thresholds of these tiles (messageParams.elements) set a free color. update_element: replace color with tone ("gut" | "warnung" | "kritisch" | "info") in thresholds — from optics generation 2 the tone tints the whole tile.',
  },
  {
    messageKey: 'problems.surfaceChartFixedColors',
    leitfaden: 'design.feinschliff #9',
    fix: 'The chart sets fixed colours (datasetColumns[].color or options.colors). update_element: remove them — without them the chart follows the app accent (first series) and a neutral tone (second).',
  },
  {
    messageKey: 'problems.surfaceTilesMixedSubtitle',
    leitfaden: 'design.feinschliff #8',
    fix: 'Some tiles of the row have a subtitle, these (messageParams.elements) do not. update_element: give every tile of the row a subtitle/subtitleColumn, or remove them all.',
  },
  {
    messageKey: 'problems.surfaceTileDuplicateValue',
    leitfaden: 'design.feinschliff #8',
    fix: 'Two tiles (messageParams.element, messageParams.other) read the same column from the same source. Remove one (delete_element) or give it a different statement (update_element).',
  },
];

const REGEL_NACH_SCHLUESSEL = new Map(OBERFLAECHEN_REGELN.map((r) => [r.messageKey, r]));

/** The rule for a finding — `undefined` for a key that the linter does not assign. */
export function oberflaechenRegel(messageKey: string): OberflaechenRegel | undefined {
  return REGEL_NACH_SCHLUESSEL.get(messageKey);
}

/** Rank of a rule in {@link OBERFLAECHEN_REGELN} — unknown ones at the back. */
export function oberflaechenRang(messageKey: string): number {
  const i = OBERFLAECHEN_REGELN.findIndex((r) => r.messageKey === messageKey);
  return i < 0 ? OBERFLAECHEN_REGELN.length : i;
}

/** How to fix a select field with identifiers — the app-wide finding in `check_app`. */
export function kennungsFeldFix(f: KennungsFeld): string {
  return (
    `${f.collection}.${f.feld} stores codes (${f.werte.join(', ')}). Existing data keeps them — show them readable with ` +
    'formatter.params.labels on table columns; value meanings in the data-model editor are maintained by a human. ' +
    'For NEW fields define readable options ("In Arbeit", not "in_arbeit") — design.feinschliff #1.'
  );
}
