/**
 * The formula language of the platform (ADR 0049, ADR 0310) — pure, without `eval`, for browser and server.
 * Tokenizer → recursive-descent parser → evaluator; functions live in a registry
 * (`registerFormulaFunction`), a new function is an entry, not a parser change.
 *
 * Two contexts, one grammar:
 *
 * - `zellen` — the spreadsheet, unchanged since ADR 0049: references `A1` and `A1:B5`,
 *   separator `,` or `;`, decimal point, an empty cell counts as 0, dividing by 0 is `#DIV/0!`.
 * - `werte` — named values instead of cells (today the `computed` element, later the fields of a
 *   table). What applies there is what has been decided:
 *   arguments only with `;`, decimal comma or point (E2); **empty stays empty** as in SQL, also
 *   dividing by 0 yields empty (E3); text compares case-insensitively (E4, in both contexts).
 *
 * Function names are valid in German as in English (`WENN` = `IF`, E1); internally and in the registry
 * they are English. Deliberately no off-the-shelf part: HyperFormula is GPL/commercially
 * dual-licensed (license rule), `expr-eval` had open reports without a fixed version.
 */

export type FormelKontext = 'zellen' | 'werte';

export type FormulaValue = number | string | boolean | null;

export interface FormulaError {
  error: '#REF!' | '#DIV/0!' | '#NAME?' | '#VALUE!' | '#CYCLE!' | '#ERROR!';
}

export type CellResult = FormulaValue | FormulaError;

export function isFormulaError(v: unknown): v is FormulaError {
  return typeof v === 'object' && v !== null && 'error' in v;
}

/** Syntax error with position in the source (0-based), so that an editor can show it. */
export class FormelSyntaxFehler extends Error {
  constructor(
    message: string,
    readonly stelle: number
  ) {
    super(message);
    this.name = 'FormelSyntaxFehler';
  }
}

/** `B7` → `{ row: 6, col: 1 }` (0-based); invalid references → null. */
export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref.toUpperCase());
  if (!m) return null;
  const letters = m[1]!;
  let col = 0;
  for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = parseInt(m[2]!, 10);
  if (row < 1) return null;
  return { row: row - 1, col: col - 1 };
}

/**
 * German function names and truth values → English name of the registry (E1). Applies in
 * both contexts; whoever learned `=SUMME(A1:A3)` in German Excel writes it the same way here.
 */
export const FORMEL_ALIASE: Readonly<Record<string, string>> = {
  WENN: 'IF',
  UND: 'AND',
  ODER: 'OR',
  NICHT: 'NOT',
  ISTLEER: 'ISBLANK',
  SUMME: 'SUM',
  MITTELWERT: 'AVERAGE',
  ANZAHL: 'COUNT',
  ANZAHL2: 'COUNTA',
  RUNDEN: 'ROUND',
  REST: 'MOD',
  VERKETTEN: 'CONCAT',
  TEXTKETTE: 'CONCAT',
  WAHR: 'TRUE',
  FALSCH: 'FALSE',
};

function kanonisch(name: string): string {
  const upper = name.toUpperCase();
  return FORMEL_ALIASE[upper] ?? upper;
}

// ── Tokenizer ────────────────────────────────────────────────────────────────

type Token = (
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'sep' }
) & { at: number };

function tokenize(src: string, kontext: FormelKontext): Token[] {
  const tokens: Token[] = [];
  // In `werte` `,` never separates arguments, so it may be a decimal character (E2).
  const zahl = kontext === 'werte' ? /^\d*[.,]?\d+/ : /^\d*\.?\d+/;
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    const at = i;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const naechstes = src[i + 1] ?? '';
    const dezimal = ch === '.' || (kontext === 'werte' && ch === ',');
    if (/[0-9]/.test(ch) || (dezimal && /[0-9]/.test(naechstes))) {
      const m = zahl.exec(src.slice(i))!;
      tokens.push({ kind: 'num', value: Number(m[0].replace(',', '.')), at });
      i += m[0].length;
      continue;
    }
    if (ch === '"') {
      // `""` inside a text is a quotation mark (Excel notation).
      let out = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new FormelSyntaxFehler('unterminated string', at);
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            out += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        out += src[i];
        i++;
      }
      tokens.push({ kind: 'str', value: out, at });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      tokens.push({ kind: 'ident', value: m[0], at });
      i += m[0].length;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', at });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', at });
      i++;
      continue;
    }
    if (ch === ';' || (kontext === 'zellen' && ch === ',')) {
      tokens.push({ kind: 'sep', at });
      i++;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') {
      tokens.push({ kind: 'op', value: two, at });
      i += 2;
      continue;
    }
    const ops = kontext === 'zellen' ? '+-*/^&=<>:' : '+-*/^&=<>';
    if (ops.includes(ch)) {
      tokens.push({ kind: 'op', value: ch, at });
      i++;
      continue;
    }
    throw new FormelSyntaxFehler(`unexpected character '${ch}'`, at);
  }
  return tokens;
}

// ── Parser (Rekursivabstieg) ─────────────────────────────────────────────────

export type FormelNode =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'bool'; value: boolean }
  | { type: 'ref'; row: number; col: number }
  | { type: 'range'; r1: number; c1: number; r2: number; c2: number }
  | { type: 'var'; name: string }
  | { type: 'call'; name: string; args: FormelNode[] }
  | { type: 'binary'; op: string; left: FormelNode; right: FormelNode }
  | { type: 'unary'; op: string; operand: FormelNode };

class Parser {
  private pos = 0;
  constructor(
    private tokens: Token[],
    private kontext: FormelKontext,
    private laenge: number
  ) {}

  parse(): FormelNode {
    const node = this.comparison();
    const rest = this.peek();
    if (rest) throw new FormelSyntaxFehler('trailing input', rest.at);
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private fehler(message: string): FormelSyntaxFehler {
    return new FormelSyntaxFehler(message, this.peek()?.at ?? this.laenge);
  }

  private takeOp(...ops: string[]): string | null {
    const t = this.peek();
    if (t && t.kind === 'op' && ops.includes(t.value)) {
      this.pos++;
      return t.value;
    }
    return null;
  }

  private comparison(): FormelNode {
    let left = this.concat();
    for (;;) {
      const op = this.takeOp('=', '<>', '<', '<=', '>', '>=');
      if (!op) return left;
      left = { type: 'binary', op, left, right: this.concat() };
    }
  }

  private concat(): FormelNode {
    let left = this.additive();
    for (;;) {
      const op = this.takeOp('&');
      if (!op) return left;
      left = { type: 'binary', op, left, right: this.additive() };
    }
  }

  private additive(): FormelNode {
    let left = this.multiplicative();
    for (;;) {
      const op = this.takeOp('+', '-');
      if (!op) return left;
      left = { type: 'binary', op, left, right: this.multiplicative() };
    }
  }

  private multiplicative(): FormelNode {
    let left = this.power();
    for (;;) {
      const op = this.takeOp('*', '/');
      if (!op) return left;
      left = { type: 'binary', op, left, right: this.power() };
    }
  }

  private power(): FormelNode {
    const left = this.unary();
    if (this.takeOp('^')) {
      // Right-associative (2^3^2 = 2^(3^2)), as is usual in spreadsheets.
      return { type: 'binary', op: '^', left, right: this.power() };
    }
    return left;
  }

  private unary(): FormelNode {
    const op = this.takeOp('-', '+');
    if (op) return { type: 'unary', op, operand: this.unary() };
    return this.primary();
  }

  private primary(): FormelNode {
    const t = this.peek();
    if (!t) throw this.fehler('unexpected end of formula');
    if (t.kind === 'num') {
      this.pos++;
      return { type: 'num', value: t.value };
    }
    if (t.kind === 'str') {
      this.pos++;
      return { type: 'str', value: t.value };
    }
    if (t.kind === 'lparen') {
      this.pos++;
      const inner = this.comparison();
      if (this.peek()?.kind !== 'rparen') throw this.fehler('missing )');
      this.pos++;
      return inner;
    }
    if (t.kind === 'ident') {
      this.pos++;
      if (this.peek()?.kind === 'lparen') {
        this.pos++;
        const args: FormelNode[] = [];
        if (this.peek()?.kind !== 'rparen') {
          args.push(this.comparison());
          while (this.peek()?.kind === 'sep') {
            this.pos++;
            args.push(this.comparison());
          }
        }
        if (this.peek()?.kind !== 'rparen') throw this.fehler('missing )');
        this.pos++;
        return { type: 'call', name: kanonisch(t.value), args };
      }
      const wort = kanonisch(t.value);
      if (wort === 'TRUE') return { type: 'bool', value: true };
      if (wort === 'FALSE') return { type: 'bool', value: false };
      if (this.kontext === 'werte') return { type: 'var', name: t.value };
      return this.zellbezug(t);
    }
    throw new FormelSyntaxFehler('unexpected token', t.at);
  }

  private zellbezug(t: Token & { kind: 'ident' }): FormelNode {
    const ref = parseCellRef(t.value);
    if (!ref) throw new FormelSyntaxFehler(`unknown identifier '${t.value}'`, t.at);
    // Bereich `A1:B5`?
    if (this.takeOp(':')) {
      const t2 = this.peek();
      if (!t2 || t2.kind !== 'ident') throw this.fehler('invalid range');
      const ref2 = parseCellRef(t2.value);
      if (!ref2) throw new FormelSyntaxFehler('invalid range', t2.at);
      this.pos++;
      return {
        type: 'range',
        r1: Math.min(ref.row, ref2.row),
        c1: Math.min(ref.col, ref2.col),
        r2: Math.max(ref.row, ref2.row),
        c2: Math.max(ref.col, ref2.col),
      };
    }
    return { type: 'ref', row: ref.row, col: ref.col };
  }
}

/** Parses the formula source (without a leading `=`); throws `FormelSyntaxFehler`. */
export function parseFormula(src: string, kontext: FormelKontext = 'zellen'): FormelNode {
  return new Parser(tokenize(src, kontext), kontext, src.length).parse();
}

/**
 * Where a formula in the context `werte` names a field — name and position in the text. Function names (before
 * `(`) and `WAHR`/`FALSCH` are not fields. Serves renaming, which otherwise leaves the text word for word
 * as it is; throws like `parseFormula` on a character that the language does not know.
 */
export function formelFeldStellen(src: string): Array<{ name: string; at: number }> {
  const tokens = tokenize(src, 'werte');
  const out: Array<{ name: string; at: number }> = [];
  tokens.forEach((t, i) => {
    if (t.kind !== 'ident' || tokens[i + 1]?.kind === 'lparen') return;
    const wort = kanonisch(t.value);
    if (wort === 'TRUE' || wort === 'FALSE') return;
    out.push({ name: t.value, at: t.at });
  });
  return out;
}

// ── Funktions-Registry ───────────────────────────────────────────────────────

/**
 * Arguments arrive normalized: per parameter the flat list of values (ranges expanded).
 * The context says whether “empty” counts as 0 (`zellen`) or stays empty (`werte`, E3).
 */
type FormulaFunction = (args: CellResult[][], kontext: FormelKontext) => CellResult;

const functionRegistry = new Map<string, FormulaFunction>();

export function registerFormulaFunction(name: string, fn: FormulaFunction): void {
  functionRegistry.set(name.toUpperCase(), fn);
}

/** The English names of the registry, sorted; German names are in `FORMEL_ALIASE`. */
export function listFormulaFunctions(): string[] {
  return [...functionRegistry.keys()].sort();
}

/** First error instance in the arguments (errors propagate through functions). */
function firstError(args: CellResult[][]): FormulaError | null {
  for (const arg of args) for (const v of arg) if (isFormulaError(v)) return v;
  return null;
}

function istLeer(v: CellResult): boolean {
  return v === null || v === '';
}

function numbersOf(args: CellResult[][]): number[] {
  const out: number[] = [];
  for (const arg of args) {
    for (const v of arg) {
      if (typeof v === 'number') out.push(v);
      else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
        out.push(Number(v));
      }
      // Empty cells/strings/bools are ignored as in Excel aggregates.
    }
  }
  return out;
}

function aggregate(fn: (nums: number[]) => number): FormulaFunction {
  return (args) => {
    const err = firstError(args);
    if (err) return err;
    return fn(numbersOf(args));
  };
}

/** Function with a number as its first argument; if it is empty in `werte`, the result is empty. */
function einzahlig(fn: (value: number, args: CellResult[][]) => CellResult): FormulaFunction {
  return (args, kontext) => {
    const err = firstError(args);
    if (err) return err;
    const first = args[0] ?? [];
    if (kontext === 'werte' && first.length === 1 && istLeer(first[0]!)) return null;
    const value = numbersOf([first])[0];
    if (value === undefined) return { error: '#VALUE!' };
    return fn(value, args);
  };
}

/** The truth values of the arguments; empty ones count as unknown in `werte`, not at all in `zellen`. */
function wahrheiten(args: CellResult[][], kontext: FormelKontext): (boolean | null)[] {
  const out: (boolean | null)[] = [];
  for (const arg of args) {
    for (const v of arg) {
      if (isFormulaError(v)) continue;
      if (istLeer(v)) {
        if (kontext === 'werte') out.push(null);
        continue;
      }
      out.push(isTruthy(v));
    }
  }
  return out;
}

registerFormulaFunction(
  'SUM',
  aggregate((n) => n.reduce((a, b) => a + b, 0))
);
registerFormulaFunction(
  'AVERAGE',
  aggregate((n) => (n.length === 0 ? 0 : n.reduce((a, b) => a + b, 0) / n.length))
);
registerFormulaFunction(
  'MIN',
  aggregate((n) => (n.length === 0 ? 0 : Math.min(...n)))
);
registerFormulaFunction(
  'MAX',
  aggregate((n) => (n.length === 0 ? 0 : Math.max(...n)))
);
registerFormulaFunction(
  'COUNT',
  aggregate((n) => n.length)
);
registerFormulaFunction('COUNTA', (args) => {
  const err = firstError(args);
  if (err) return err;
  let count = 0;
  for (const arg of args) for (const v of arg) if (!istLeer(v)) count++;
  return count;
});
registerFormulaFunction(
  'ABS',
  einzahlig((value) => Math.abs(value))
);
registerFormulaFunction(
  'ROUND',
  einzahlig((value, args) => {
    const digits = numbersOf([args[1] ?? []])[0] ?? 0;
    const factor = 10 ** Math.trunc(digits);
    return Math.round(value * factor) / factor;
  })
);
// Remainder like Excel: sign of the divisor (`REST(-1;4)` = 3). Dividing by 0 like `/`: in `werte`
// empty (E3), in `zellen` `#DIV/0!`; an empty divisor is empty in `werte`, 0 in `zellen`.
registerFormulaFunction('MOD', (args, kontext) => {
  const err = firstError(args);
  if (err) return err;
  const first = args[0] ?? [];
  const second = args[1] ?? [];
  if (
    kontext === 'werte' &&
    ((first.length === 1 && istLeer(first[0]!)) || (second.length === 1 && istLeer(second[0]!)))
  ) {
    return null;
  }
  const value = numbersOf([first])[0] ?? 0;
  const d = numbersOf([second])[0] ?? 0;
  if (d === 0) return kontext === 'werte' ? null : { error: '#DIV/0!' };
  return value - d * Math.floor(value / d);
});
registerFormulaFunction('CONCAT', (args) => {
  const err = firstError(args);
  if (err) return err;
  let out = '';
  for (const arg of args) for (const v of arg) out += v === null ? '' : String(v);
  return out;
});
// Logic in three values (`werte`): false beats unknown, unknown beats true — like SQL.
registerFormulaFunction('AND', (args, kontext) => {
  const err = firstError(args);
  if (err) return err;
  const w = wahrheiten(args, kontext);
  if (w.length === 0) return kontext === 'werte' ? null : { error: '#VALUE!' };
  if (w.includes(false)) return false;
  return w.includes(null) ? null : true;
});
registerFormulaFunction('OR', (args, kontext) => {
  const err = firstError(args);
  if (err) return err;
  const w = wahrheiten(args, kontext);
  if (w.length === 0) return kontext === 'werte' ? null : { error: '#VALUE!' };
  if (w.includes(true)) return true;
  return w.includes(null) ? null : false;
});
registerFormulaFunction('NOT', (args, kontext) => {
  const err = firstError(args);
  if (err) return err;
  const v = args[0]?.[0] ?? null;
  if (istLeer(v)) return kontext === 'werte' ? null : true;
  return !isTruthy(v as FormulaValue);
});
registerFormulaFunction('ISBLANK', (args) => {
  const err = firstError(args);
  if (err) return err;
  return istLeer(args[0]?.[0] ?? null);
});
registerFormulaFunction('TRUE', () => true);
registerFormulaFunction('FALSE', () => false);

// ── Auswerter ────────────────────────────────────────────────────────────────

/** Upper limit of expanded range cells per formula (protection against `A1:ZZ99999`). */
const MAX_RANGE_CELLS = 20_000;

/** Where references take their values from: cells (`zellen`) or named values (`werte`). */
export interface FormelUmgebung {
  kontext: FormelKontext;
  getCell?: (row: number, col: number) => CellResult;
  /** `undefined` means: the name does not exist (`#NAME?`); `null` means: it is empty. */
  getVar?: (name: string) => FormulaValue | undefined;
}

function toNumber(v: FormulaValue): number | FormulaError {
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v.trim() === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : { error: '#VALUE!' };
}

function isTruthy(v: FormulaValue): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null) return false;
  return v.trim() !== '' && v.trim().toUpperCase() !== 'FALSE';
}

function compare(
  op: string,
  left: FormulaValue,
  right: FormulaValue,
  kontext: FormelKontext
): boolean {
  if (typeof left === 'number' || typeof right === 'number') {
    const l = toNumber(left);
    const r = toNumber(right);
    if (isFormulaError(l) || isFormulaError(r)) return false;
    if (op === '=') return l === r;
    if (op === '<>') return l !== r;
    if (op === '<') return l < r;
    if (op === '<=') return l <= r;
    if (op === '>') return l > r;
    return l >= r;
  }
  // Equality case-insensitively in both contexts (ADR 0049, E4); the order in `werte`
  // likewise, in `zellen` it stays as it has been since ADR 0049.
  const roh = (v: FormulaValue) => (v === null ? '' : String(v));
  const l = kontext === 'werte' ? roh(left).toLowerCase() : roh(left);
  const r = kontext === 'werte' ? roh(right).toLowerCase() : roh(right);
  if (op === '=') return l.toLowerCase() === r.toLowerCase();
  if (op === '<>') return l.toLowerCase() !== r.toLowerCase();
  if (op === '<') return l < r;
  if (op === '<=') return l <= r;
  if (op === '>') return l > r;
  return l >= r;
}

const VERGLEICHE = ['=', '<>', '<', '<=', '>', '>='];

/** A calendar day as a date field carries it — in `werte` `+`/`-` calculates with it in days. */
const ISO_TAG = /^(\d{4})-(\d{2})-(\d{2})$/;
const TAG_MS = 86_400_000;

/** `"2026-11-06"` → days since 1970 (UTC, without time zone); not a calendar day → `null`. */
function tagNummer(v: FormulaValue): number | null {
  if (typeof v !== 'string') return null;
  const m = ISO_TAG.exec(v);
  if (!m) return null;
  const d = new Date(0);
  // `setUTCFullYear` instead of `Date.UTC`: that would read the year 0026 as 1926.
  d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round(d.getTime() / TAG_MS);
}

function tagText(n: number): string {
  const d = new Date(n * TAG_MS);
  const zwei = (x: number) => String(x).padStart(2, '0');
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${zwei(d.getUTCMonth() + 1)}-${zwei(d.getUTCDate())}`;
}

/**
 * Date arithmetic in `werte` (ADR 0411, Physio demo PH6): date ± days yields a date, date − date
 * the days in between. Whole days — a fraction is dropped as in the database (`trunc`).
 * `undefined`: none of the values is a date, calculation proceeds as before.
 */
function datumsRechnung(op: string, l: FormulaValue, r: FormulaValue): CellResult | undefined {
  if (op !== '+' && op !== '-') return undefined;
  const lt = tagNummer(l);
  const rt = tagNummer(r);
  if (lt === null && rt === null) return undefined;
  if (lt !== null && rt !== null) return op === '-' ? lt - rt : { error: '#VALUE!' };
  if (lt !== null && typeof r === 'number' && Number.isFinite(r)) {
    return tagText(lt + (op === '-' ? -1 : 1) * Math.trunc(r));
  }
  if (rt !== null && op === '+' && typeof l === 'number' && Number.isFinite(l)) {
    return tagText(rt + Math.trunc(l));
  }
  return { error: '#VALUE!' };
}

function evaluateNode(node: FormelNode, env: FormelUmgebung): CellResult | CellResult[] {
  const werte = env.kontext === 'werte';
  switch (node.type) {
    case 'num':
      return node.value;
    case 'str':
      return node.value;
    case 'bool':
      return node.value;
    case 'var': {
      const v = env.getVar?.(node.name);
      if (v === undefined) return { error: '#NAME?' };
      return v === '' ? null : v;
    }
    case 'ref':
      return env.getCell ? env.getCell(node.row, node.col) : { error: '#REF!' };
    case 'range': {
      if (!env.getCell) return { error: '#REF!' };
      const size = (node.r2 - node.r1 + 1) * (node.c2 - node.c1 + 1);
      if (size > MAX_RANGE_CELLS) return { error: '#ERROR!' };
      const out: CellResult[] = [];
      for (let r = node.r1; r <= node.r2; r++) {
        for (let c = node.c1; c <= node.c2; c++) out.push(env.getCell(r, c));
      }
      return out;
    }
    case 'call': {
      // Special form IF: evaluate branches lazily — `IF(B1=0;"-";1/B1)` must not fail on the
      // branch not chosen. An empty condition chooses the else branch (like SQL).
      if (node.name === 'IF') {
        if (node.args.length < 2 || node.args.length > 3) return { error: '#VALUE!' };
        const cond = asScalar(evaluateNode(node.args[0]!, env));
        if (isFormulaError(cond)) return cond;
        const branch = isTruthy(cond) ? node.args[1] : node.args[2];
        if (!branch) return null;
        return asScalar(evaluateNode(branch, env));
      }
      const fn = functionRegistry.get(node.name);
      if (!fn) return { error: '#NAME?' };
      const args: CellResult[][] = node.args.map((a) => {
        const v = evaluateNode(a, env);
        return Array.isArray(v) ? v : [v];
      });
      return fn(args, env.kontext);
    }
    case 'unary': {
      const v = asScalar(evaluateNode(node.operand, env));
      if (isFormulaError(v)) return v;
      if (werte && istLeer(v)) return null;
      const n = toNumber(v);
      if (isFormulaError(n)) return n;
      return node.op === '-' ? -n : n;
    }
    case 'binary': {
      const left = asScalar(evaluateNode(node.left, env));
      if (isFormulaError(left)) return left;
      const right = asScalar(evaluateNode(node.right, env));
      if (isFormulaError(right)) return right;
      if (node.op === '&') {
        return `${left === null ? '' : String(left)}${right === null ? '' : String(right)}`;
      }
      // Empty stays empty (E3): calculating and comparing with an empty value yields empty.
      if (werte && (istLeer(left) || istLeer(right))) return null;
      if (VERGLEICHE.includes(node.op)) return compare(node.op, left, right, env.kontext);
      if (werte) {
        const datum = datumsRechnung(node.op, left, right);
        if (datum !== undefined) return datum;
      }
      const l = toNumber(left);
      if (isFormulaError(l)) return l;
      const r = toNumber(right);
      if (isFormulaError(r)) return r;
      let ergebnis: number;
      switch (node.op) {
        case '+':
          ergebnis = l + r;
          break;
        case '-':
          ergebnis = l - r;
          break;
        case '*':
          ergebnis = l * r;
          break;
        case '/':
          if (r === 0) return werte ? null : { error: '#DIV/0!' };
          ergebnis = l / r;
          break;
        case '^':
          ergebnis = l ** r;
          break;
        default:
          return { error: '#ERROR!' };
      }
      if (werte && !Number.isFinite(ergebnis)) return { error: '#VALUE!' };
      return ergebnis;
    }
  }
}

/** A range as a scalar operand (e.g. `A1:B2 + 1`) is a value error, as in Excel. */
function asScalar(v: CellResult | CellResult[]): CellResult {
  return Array.isArray(v) ? { error: '#VALUE!' } : v;
}

/** Evaluates a parsed expression; a range as the overall result is `#VALUE!`. */
export function evaluateFormula(node: FormelNode, env: FormelUmgebung): CellResult {
  return asScalar(evaluateNode(node, env));
}

export type FormelErgebnis =
  | { ok: true; wert: CellResult }
  | { ok: false; meldung: string; stelle: number };

/**
 * Calculates an expression over named values (context `werte`). A leading `=` is allowed —
 * whoever comes from Excel writes it. Unknown names yield `#NAME?`, not a syntax error:
 * the expression is written correctly, only the value is (still) missing.
 */
export function rechneFormel(
  src: string,
  werte: Readonly<Record<string, FormulaValue>>
): FormelErgebnis {
  const text = src.trim().replace(/^=/, '');
  let node: FormelNode;
  try {
    node = parseFormula(text, 'werte');
  } catch (e) {
    if (e instanceof FormelSyntaxFehler) return { ok: false, meldung: e.message, stelle: e.stelle };
    throw e;
  }
  return {
    ok: true,
    wert: evaluateFormula(node, {
      kontext: 'werte',
      getVar: (name) =>
        Object.prototype.hasOwnProperty.call(werte, name) ? werte[name] : undefined,
    }),
  };
}
