import { FormelSyntaxFehler, formelFeldStellen, parseFormula, type FormelNode } from './formel.js';

/**
 * The formula language in the database (ADR 0405): type checking
 * against the fields of a table and translation to PostgreSQL — for rules on the record that apply
 * as `CHECK` on **every** write path.
 *
 * The meaning is that of the context `werte` (`formel.ts`), and the translation reproduces it:
 * empty stays empty, dividing by 0 yields empty (`NULLIF`), text compares case-insensitively
 * (`lower(…) COLLATE "C"`, so that `<` also sorts in the same order as in the browser),
 * `RUNDEN` rounds the half up like `Math.round` (Postgres rounded negative halves away from 0).
 * What **cannot** be expressed identically is rejected by the type check instead of being calculated
 * differently: comparing text with a number, calculating with points in time, `MIN`/`MAX` over empty
 * values. With a **date** it calculates in whole days (ADR 0411): date ± number is a date, date − date
 * a number — a deadline like “within 28 days after issue” needs no helper field anymore. The guard
 * for that is a corpus that calculates every formula in the browser **and** in a real Postgres
 * (`formel-sql-korpus-pg.test.ts`).
 *
 * **Empty text is empty:** the browser reads `""` as empty (`formel.ts`, `var`), but a text column
 * can carry `''`. So the translation reads text fields as `NULLIF(spalte, '')`, writes the
 * empty literal as `NULL` and the result of `&`/`CONCAT` as `NULLIF(…, '')` — no text expression
 * is ever `''` in SQL, and `ISTLEER` means `IS NULL` everywhere.
 *
 * Identifiers and text literals are inserted by the caller (`SqlBausteine`) — the database's quote
 * rules live in one place (`collection-table.ts`, `pg.escapeLiteral`), not here.
 */

export type FormelTyp = 'zahl' | 'text' | 'wahrheit' | 'datum' | 'zeitpunkt';

/** A field as the formula sees it: name and type. */
export interface FormelFeld {
  name: string;
  typ: FormelTyp;
}

/** The formula type of a field type of the data model — `null` if a rule cannot read the field. */
export function formelTypVonFeld(type: string): FormelTyp | null {
  switch (type) {
    case 'number':
      return 'zahl';
    case 'text':
    case 'select':
    case 'reference':
      return 'text';
    case 'boolean':
      return 'wahrheit';
    case 'date':
      return 'datum';
    case 'datetime':
      return 'zeitpunkt';
    default:
      return null;
  }
}

export type FormelBefundCode =
  | 'syntax'
  | 'unbekanntes_feld'
  | 'feldtyp'
  | 'typ'
  | 'funktion'
  | 'argumente'
  | 'kein_wahrheitswert';

export interface FormelBefund {
  code: FormelBefundCode;
  /** Message at the API boundary (English like every API message; the UI translates via `code`). */
  meldung: string;
  stelle?: number;
  feld?: string;
  funktion?: string;
}

export type FormelPruefung =
  | { ok: true; typ: FormelTyp; felder: string[] }
  | { ok: false; befunde: FormelBefund[] };

/** Functions that exist in the database exactly as in the browser (English names, E1). */
export const FORMEL_SQL_FUNKTIONEN = [
  'IF',
  'AND',
  'OR',
  'NOT',
  'ISBLANK',
  'TRUE',
  'FALSE',
  'ROUND',
  'ABS',
  'MOD',
  'CONCAT',
] as const;

/** A written-out whole number (`2`, `-1`) — `null` for anything else. */
function ganzeZahl(node: FormelNode | undefined): number | null {
  if (!node) return null;
  if (node.type === 'num' && Number.isInteger(node.value)) return node.value;
  if (node.type === 'unary' && node.op === '-') {
    const n = ganzeZahl(node.operand);
    return n === null ? null : -n;
  }
  return null;
}

const VERGLEICH = new Set(['=', '<>', '<', '<=', '>', '>=']);
const RECHNEN = new Set(['+', '-', '*', '/', '^']);
const DATUM_RE = /^\d{4}-\d{2}-\d{2}$/;

class Pruefer {
  readonly befunde: FormelBefund[] = [];
  readonly felder = new Set<string>();
  /** The result per node — the translation needs it (text compares differently from a number). */
  readonly typen = new Map<FormelNode, FormelTyp>();

  constructor(private readonly bekannt: ReadonlyMap<string, FormelTyp | null>) {}

  private fehler(b: FormelBefund): null {
    this.befunde.push(b);
    return null;
  }

  typ(node: FormelNode): FormelTyp | null {
    const t = this.typOhneMerken(node);
    if (t) this.typen.set(node, t);
    return t;
  }

  private typOhneMerken(node: FormelNode): FormelTyp | null {
    switch (node.type) {
      case 'num':
        return 'zahl';
      case 'str':
        return 'text';
      case 'bool':
        return 'wahrheit';
      case 'var': {
        if (!this.bekannt.has(node.name)) {
          return this.fehler({
            code: 'unbekanntes_feld',
            feld: node.name,
            meldung: `field '${node.name}' is not declared`,
          });
        }
        this.felder.add(node.name);
        const t = this.bekannt.get(node.name) ?? null;
        if (!t) {
          return this.fehler({
            code: 'feldtyp',
            feld: node.name,
            meldung: `field '${node.name}' cannot be used in a rule (only text, number, yes/no, date, timestamp, choice and reference fields)`,
          });
        }
        return t;
      }
      case 'ref':
      case 'range':
        return this.fehler({ code: 'syntax', meldung: 'cell references are not allowed here' });
      case 'unary': {
        const t = this.typ(node.operand);
        if (t && t !== 'zahl') {
          return this.fehler({ code: 'typ', meldung: `'${node.op}' needs a number, got ${t}` });
        }
        return t ? 'zahl' : null;
      }
      case 'binary':
        return this.binaer(node);
      case 'call':
        return this.aufruf(node);
    }
  }

  private binaer(node: FormelNode & { type: 'binary' }): FormelTyp | null {
    const l = this.typ(node.left);
    const r = this.typ(node.right);
    if (!l || !r) return node.op === '&' ? 'text' : VERGLEICH.has(node.op) ? 'wahrheit' : null;
    if (node.op === '&') return 'text';
    if (RECHNEN.has(node.op)) {
      // Date in whole days (ADR 0411): deadline = ausgestellt_am + 28, duration = ende - beginn.
      if (node.op === '+' || node.op === '-') {
        if (l === 'datum' && r === 'zahl') return 'datum';
        if (node.op === '+' && l === 'zahl' && r === 'datum') return 'datum';
        if (node.op === '-' && l === 'datum' && r === 'datum') return 'zahl';
      }
      if (l !== 'zahl' || r !== 'zahl') {
        return this.fehler({
          code: 'typ',
          meldung: `'${node.op}' needs two numbers, got ${l} and ${r} — with a date: date + days, date - days, date - date (days between); timestamps cannot be calculated with`,
        });
      }
      return 'zahl';
    }
    // Comparison: same types — a date also with a text literal “YYYY-MM-DD”.
    if (l === r) return 'wahrheit';
    const datumLiteral = (t: FormelTyp, other: FormelNode) =>
      t === 'datum' && other.type === 'str' && DATUM_RE.test(other.value);
    if (datumLiteral(l, node.right) || datumLiteral(r, node.left)) return 'wahrheit';
    return this.fehler({
      code: 'typ',
      meldung: `'${node.op}' compares ${l} with ${r} — compare values of the same kind (a date with a date or "YYYY-MM-DD")`,
    });
  }

  private aufruf(node: FormelNode & { type: 'call' }): FormelTyp | null {
    const name = node.name;
    const args = node.args.map((a) => this.typ(a));
    const anzahl = (min: number, max: number) => {
      if (node.args.length < min || node.args.length > max) {
        this.fehler({
          code: 'argumente',
          funktion: name,
          meldung: `${name} takes ${min === max ? min : `${min}–${max}`} argument(s), got ${node.args.length}`,
        });
        return false;
      }
      return true;
    };
    const alle = (typ: FormelTyp) => {
      args.forEach((t, i) => {
        if (t && t !== typ) {
          this.fehler({
            code: 'typ',
            funktion: name,
            meldung: `${name}: argument ${i + 1} must be ${typ}, got ${t}`,
          });
        }
      });
    };
    switch (name) {
      case 'IF': {
        if (!anzahl(2, 3)) return null;
        if (args[0] && args[0] !== 'wahrheit') {
          this.fehler({
            code: 'kein_wahrheitswert',
            funktion: name,
            meldung: `IF: the condition must be true/false, got ${args[0]}`,
          });
        }
        const [, dann, sonst] = args;
        if (dann && sonst && dann !== sonst) {
          return this.fehler({
            code: 'typ',
            funktion: name,
            meldung: `IF: both branches must be of the same kind, got ${dann} and ${sonst}`,
          });
        }
        return dann ?? sonst ?? null;
      }
      case 'AND':
      case 'OR':
        if (!anzahl(1, 30)) return null;
        alle('wahrheit');
        return 'wahrheit';
      case 'NOT':
        if (!anzahl(1, 1)) return null;
        alle('wahrheit');
        return 'wahrheit';
      case 'ISBLANK':
        if (!anzahl(1, 1)) return null;
        return 'wahrheit';
      case 'TRUE':
      case 'FALSE':
        if (!anzahl(0, 0)) return null;
        return 'wahrheit';
      case 'ROUND': {
        if (!anzahl(1, 2)) return null;
        alle('zahl');
        const stellen = node.args[1];
        if (stellen && ganzeZahl(stellen) === null) {
          // In the database an empty number of decimal places is empty, in the browser 0 — a fixed number is unambiguous.
          this.fehler({
            code: 'argumente',
            funktion: name,
            meldung:
              'ROUND: the number of digits must be a whole number written out, e.g. ROUND(x; 2)',
          });
        }
        return 'zahl';
      }
      case 'ABS':
        if (!anzahl(1, 1)) return null;
        alle('zahl');
        return 'zahl';
      case 'MOD':
        if (!anzahl(2, 2)) return null;
        alle('zahl');
        return 'zahl';
      case 'CONCAT':
        if (!anzahl(1, 30)) return null;
        return 'text';
      default:
        return this.fehler({
          code: 'funktion',
          funktion: name,
          meldung: `function ${name} is not available in rules — available: ${FORMEL_SQL_FUNKTIONEN.join(', ')}`,
        });
    }
  }
}

function parse(text: string): { node: FormelNode } | { befund: FormelBefund } {
  try {
    return { node: parseFormula(text.trim().replace(/^=/, ''), 'werte') };
  } catch (e) {
    if (e instanceof FormelSyntaxFehler) {
      return { befund: { code: 'syntax', meldung: e.message, stelle: e.stelle } };
    }
    throw e;
  }
}

function pruefe(
  text: string,
  felder: readonly FormelFeld[] | ReadonlyMap<string, FormelTyp | null>
): { node: FormelNode; pruefer: Pruefer; typ: FormelTyp | null } | { befunde: FormelBefund[] } {
  const p = parse(text);
  if ('befund' in p) return { befunde: [p.befund] };
  const bekannt =
    felder instanceof Map
      ? felder
      : new Map((felder as readonly FormelFeld[]).map((f) => [f.name, f.typ] as const));
  const pruefer = new Pruefer(bekannt);
  const typ = pruefer.typ(p.node);
  if (pruefer.befunde.length > 0) return { befunde: pruefer.befunde };
  return { node: p.node, pruefer, typ };
}

/**
 * Checks a formula against the fields of a table: notation, unknown fields, types.
 * `felder` may also name fields with `null` as the type — they exist, but a rule cannot
 * read them (multiple selection, JSON).
 */
export function pruefeFormel(
  text: string,
  felder: readonly FormelFeld[] | ReadonlyMap<string, FormelTyp | null>
): FormelPruefung {
  const r = pruefe(text, felder);
  if ('befunde' in r) return { ok: false, befunde: r.befunde };
  return { ok: true, typ: r.typ!, felder: [...r.pruefer.felder] };
}

/** How the translation inserts identifiers and text into SQL — the caller's business. */
export interface SqlBausteine {
  spalte: (name: string) => string;
  text: (wert: string) => string;
}

function zahlLiteral(v: number): string {
  const s = String(v);
  // Postgres understands `1e-7`, not `Infinity` — a formula contains no infinite number.
  return `${s}::numeric`;
}

function sql(node: FormelNode, typen: ReadonlyMap<FormelNode, FormelTyp>, b: SqlBausteine): string {
  const typ = (n: FormelNode) => typen.get(n);
  const s = (n: FormelNode) => sql(n, typen, b);
  switch (node.type) {
    case 'num':
      return zahlLiteral(node.value);
    case 'str':
      return node.value === '' ? 'NULL::text' : b.text(node.value);
    case 'bool':
      return node.value ? 'TRUE' : 'FALSE';
    case 'var':
      return typ(node) === 'text' ? `NULLIF(${b.spalte(node.name)}, '')` : b.spalte(node.name);
    case 'unary':
      return node.op === '-' ? `(-(${s(node.operand)}))` : `(${s(node.operand)})`;
    case 'binary': {
      const l = s(node.left);
      const r = s(node.right);
      switch (node.op) {
        case '&':
          return `NULLIF(concat(${l}, ${r}), '')`;
        case '+':
        case '-': {
          // Date ± whole days, date − date = days (ADR 0411). `trunc` like `Math.trunc` in the browser.
          const lt = typ(node.left);
          const rt = typ(node.right);
          if (lt === 'datum' && rt === 'datum') return `((${l} - ${r})::numeric)`;
          if (lt === 'datum') return `(${l} ${node.op} trunc(${r})::integer)`;
          if (rt === 'datum') return `(${r} + trunc(${l})::integer)`;
          return `(${l} ${node.op} ${r})`;
        }
        case '*':
          return `(${l} ${node.op} ${r})`;
        case '/':
          return `(${l} / NULLIF(${r}, 0))`;
        case '^':
          return `power(${l}, ${r})`;
      }
      const lt = typ(node.left);
      const rt = typ(node.right);
      if (lt === 'text' && rt === 'text') {
        return `(lower(${l}) COLLATE "C" ${node.op} lower(${r}) COLLATE "C")`;
      }
      // Date against “YYYY-MM-DD”: read the literal as a date.
      const alsDatum = (n: FormelNode, t: FormelTyp | undefined, x: string) =>
        t === 'text' && n.type === 'str' ? `${x}::date` : x;
      return `(${alsDatum(node.left, lt, l)} ${node.op} ${alsDatum(node.right, rt, r)})`;
    }
    case 'call': {
      const a = node.args.map(s);
      switch (node.name) {
        case 'IF':
          return `(CASE WHEN ${a[0]} THEN ${a[1]} ELSE ${a[2] ?? 'NULL'} END)`;
        case 'AND':
          return `(${a.join(' AND ')})`;
        case 'OR':
          return `(${a.join(' OR ')})`;
        case 'NOT':
          return `(NOT ${a[0]})`;
        case 'ISBLANK':
          return `(${a[0]} IS NULL)`;
        case 'TRUE':
          return 'TRUE';
        case 'FALSE':
          return 'FALSE';
        case 'ROUND': {
          const n = ganzeZahl(node.args[1]) ?? 0;
          const f = `power(10::numeric, ${n})`;
          return `(floor(${a[0]} * ${f} + 0.5) / ${f})`;
        }
        case 'ABS':
          return `abs(${a[0]})`;
        case 'MOD':
          return `(${a[0]} - ${a[1]} * floor(${a[0]} / NULLIF(${a[1]}, 0)))`;
        case 'CONCAT':
          return `NULLIF(concat(${a.join(', ')}), '')`;
      }
      throw new Error(`no SQL for function ${node.name}`);
    }
    case 'ref':
    case 'range':
      throw new Error('cell references have no SQL');
  }
}

/** Error of a translation — carries the findings of the check. */
export class FormelSqlFehler extends Error {
  constructor(readonly befunde: FormelBefund[]) {
    super(befunde.map((b) => b.meldung).join('; '));
    this.name = 'FormelSqlFehler';
  }
}

/**
 * Translates a formula to PostgreSQL. Throws `FormelSqlFehler` if the check finds something —
 * only what is checked gets translated. `erwartet` requires a result type (a rule: `wahrheit`).
 */
export function formelAlsSql(
  text: string,
  felder: readonly FormelFeld[] | ReadonlyMap<string, FormelTyp | null>,
  bausteine: SqlBausteine,
  erwartet?: FormelTyp
): string {
  const r = pruefe(text, felder);
  if ('befunde' in r) throw new FormelSqlFehler(r.befunde);
  if (erwartet && r.typ !== erwartet) {
    throw new FormelSqlFehler([
      {
        code: 'kein_wahrheitswert',
        meldung: `the formula must give ${erwartet}, it gives ${r.typ}`,
      },
    ]);
  }
  return sql(r.node, r.pruefer.typen, bausteine);
}

/** The fields that a formula names — empty if it is not readable. */
export function formelFelder(text: string): string[] {
  const p = parse(text);
  if ('befund' in p) return [];
  const out = new Set<string>();
  const besuche = (n: FormelNode): void => {
    if (n.type === 'var') out.add(n.name);
    else if (n.type === 'unary') besuche(n.operand);
    else if (n.type === 'binary') {
      besuche(n.left);
      besuche(n.right);
    } else if (n.type === 'call') n.args.forEach(besuche);
  };
  besuche(p.node);
  return [...out];
}

/**
 * The field that a check makes mandatory — `NICHT(ISTLEER(feld))` in any notation —, otherwise
 * `null`. This is how the form recognizes a conditional requirement and can show it on the field (ADR 0405, U13).
 */
export function formelPflichtFeld(text: string): string | null {
  const p = parse(text);
  if ('befund' in p) return null;
  const n = p.node;
  if (n.type !== 'call' || n.name !== 'NOT' || n.args.length !== 1) return null;
  const innen = n.args[0]!;
  if (innen.type !== 'call' || innen.name !== 'ISBLANK' || innen.args.length !== 1) return null;
  const feld = innen.args[0]!;
  return feld.type === 'var' ? feld.name : null;
}

// ── Umbenennen ───────────────────────────────────────────────────────────────

/**
 * Renames fields in a formula — at the places where the formula names a field
 * (`formelFeldStellen`), not by text search (otherwise `menge` would also hit `mengeneinheit`). Everything else
 * stays word for word as the admin wrote it: `NICHT(ISTLEER(grund))` becomes, after renaming,
 * `NICHT(ISTLEER(begruendung))`, not `NOT(ISBLANK(begruendung))`. A formula that cannot be
 * read stays unchanged.
 */
export function formelUmbenennen(
  text: string,
  umbenennungen: ReadonlyArray<{ from: string; to: string }>
): string {
  if ('befund' in parse(text)) return text;
  const neu = new Map(umbenennungen.map((r) => [r.from, r.to]));
  let out = text;
  for (const { name, at } of formelFeldStellen(text).reverse()) {
    const to = neu.get(name);
    if (to === undefined || to === name) continue;
    out = out.slice(0, at) + to + out.slice(at + name.length);
  }
  return out;
}
