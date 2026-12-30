/**
 * What an app created from a template **contains**, in the language of the person who creates it (ADR 0640).
 *
 * The pages of a template stay bilingual in the created app (`$i18n`, ADR 0026). Its content cannot: a
 * select field stores one value, an action writes one message, a query returns one word. Content is therefore
 * translated once, when the app is created, with one table per language: string of the template → what
 * stands in its place.
 *
 * **One table and not a translation per place,** because one value stands at many places at once: `Fällig` is
 * an option of the field, its default, a value in the sample rows, the key of a badge color, the condition
 * of a row action and a literal in `WHERE status = 'Fällig'`. The table is applied to all of them, so every
 * comparison that holds in the language of the template holds in every other one.
 *
 * **Names are never translated:** tables, fields, columns, references, events, roles, page addresses. What is
 * content is listed below (`FIXED_PLACES`, and by key for the free JSON of elements, rules, steps and
 * reports); a string anywhere else is a name. The guard `template-content-shipped.test.ts` holds this list
 * against the shipped templates: a word left behind at a new kind of place turns it red.
 */
import { TEXT_KEYS, isProse, isText, textTokens } from './sichtbare-texte.js';

/** One language of a template's content: string of the template → what stands in its place. */
export type ContentTable = Record<string, string>;

/** The content of a template in further languages, as the bundle carries it (`translations`). */
export interface ContentTranslations {
  /** The language the bundle itself is written in. */
  from: string;
  /** Per further language its table. A string without an entry stays as it is. */
  to: Record<string, ContentTable>;
}

/** How a string is read: as a whole, or only its literals (SQL, formula), or its query values (address). */
type Reading = 'text' | 'sql' | 'formula' | 'address';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const isI18n = (v: unknown): boolean => isObj(v) && isObj(v['$i18n']);

/** A position in a list, in a path. */
const ENTRY = '[]';

// ── Where content stands ─────────────────────────────────────────────────────

/** The parts of a bundle with a fixed shape: path (`|` = one of, `*` = any key) → how it is read. */
const FIXED_PLACES: readonly (readonly [path: string, as: Reading])[] = [
  ['application/name', 'text'],
  ['application/meta/description', 'text'],
  ['roles/[]/label', 'text'],
  ['variables/[]/value|description', 'text'],
  ['stylesheets/[]/name|description', 'text'],
  ['actions|reports/[]/name|description', 'text'],
  ['savedQueries/[]/description', 'text'],
  ['savedQueries/[]/sql', 'sql'],
  ['recordSchemas/[]/synonyms/[]', 'text'],
  ['recordSchemas/[]/fields/[]/synonyms/[]', 'text'],
  ['recordSchemas/[]/fields/[]/default', 'text'],
  ['recordSchemas/[]/fields/[]/options/[]', 'text'],
  ['recordSchemas/[]/fields/[]/auto/assignOn/values/[]', 'text'],
  ['recordSchemas/[]/lock/values/[]', 'text'],
  ['recordSchemas/[]/transitions/*/*/[]', 'text'],
  ['recordSchemas/[]/rules|groupRules/[]/message', 'text'],
  ['recordSchemas/[]/rules|groupRules/[]/when|check', 'formula'],
  ['sampleRecords/[]/rows/[]/*', 'text'],
];
const FIXED = FIXED_PLACES.map(
  ([path, as]) => [path.split('/').map((s) => s.split('|')), as] as const
);

/** The parts of a bundle that are free JSON; inside them the key says what a string is. */
const FREE_PARTS: ReadonlySet<string> = new Set(['pages', 'fragments', 'actions', 'reports']);

/** Texts and values, by the key they stand under — alone or as a list. */
const CONTENT_KEYS: ReadonlySet<string> = new Set([
  ...TEXT_KEYS,
  // What stands around a number: the unit of a metric or a form field.
  'prefix',
  'suffix',
  // What an action says, sends and names its file; what a view is for (assistant).
  'body',
  'message',
  'subject',
  'filename',
  'purpose',
  // Report: column header, list items. Its page header and footer have the slots `left`, `center`, `right`.
  'header',
  'items',
  'center',
  // The two sides of a branch.
  'left',
  'right',
  // Values: of a condition, a filter, a chart row, a form field.
  'value',
  'values',
  'options',
  'default',
  'defaultValue',
]);

/** Objects whose entries are values: `{ status: 'offen' }`. */
const VALUE_BAGS: ReadonlySet<string> = new Set(['params', 'data', 'filters', 'payload', 'vars']);

/** Objects whose **keys** are values: a color or a label per value. */
const KEYED_BY_VALUE: ReadonlySet<string> = new Set([
  'colors',
  'labels',
  'valueMeanings',
  'resourceColors',
]);

const SQL_KEYS: ReadonlySet<string> = new Set(['query', 'sql']);
const ADDRESS_KEYS: ReadonlySet<string> = new Set(['url', 'itemUrl', 'href']);

/** In a bundle actions and reports are referenced by name (`_actionName`, `_submitActionName`, `_reportName`). */
const NAME_REFERENCE = /^_(?:actionName|[a-z]+ActionName|reportName)$/;

type Path = readonly string[];

/** How the string at a path is read, or `null` if it is a name. */
function readingAt(path: Path): Reading | null {
  for (const [pattern, as] of FIXED) {
    if (
      pattern.length === path.length &&
      pattern.every((any, i) => any.includes('*') || any.includes(path[i]!))
    ) {
      return as;
    }
  }
  if (!FREE_PARTS.has(path[0]!)) return null;
  const inList = path.at(-1) === ENTRY;
  const key = inList ? path.at(-2)! : path.at(-1)!;
  if (CONTENT_KEYS.has(key)) return 'text';
  if (inList) return null;
  if (SQL_KEYS.has(key)) return 'sql';
  if (ADDRESS_KEYS.has(key)) return 'address';
  if (NAME_REFERENCE.test(key)) return 'text';
  const holder = path.at(-2);
  // The name of a step and of a UI rule is what a person reads in the editor.
  if (key === 'name') return path.at(-3) === 'nodes' || holder === 'rule' ? 'text' : null;
  // The parameters of a formatter are settings (`currency`), those of an action are values.
  return VALUE_BAGS.has(holder!) && path.at(-3) !== 'formatter' ? 'text' : null;
}

/** Whether the keys of the object at a path are values. */
function keysAreContent(path: Path): boolean {
  if (path[0] === 'recordSchemas' && path.at(-2) === 'transitions') return true;
  return KEYED_BY_VALUE.has(path.at(-1) ?? '');
}

/** Every string at a content place through `read`; `$i18n` nodes and names stay as they are. */
function mapContent(
  node: unknown,
  read: (text: string, as: Reading, path: Path) => string,
  path: Path = []
): unknown {
  if (typeof node === 'string') {
    const as = readingAt(path);
    return as ? read(node, as, path) : node;
  }
  if (Array.isArray(node)) return node.map((v) => mapContent(v, read, [...path, ENTRY]));
  if (!isObj(node) || isI18n(node)) return node;
  const keyed = keysAreContent(path);
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      keyed ? read(key, 'text', [...path, '{}']) : key,
      mapContent(value, read, [...path, key]),
    ])
  );
}

// ── Literals in SQL and formulas, values in an address ───────────────────────

/** The default of a token: `${params.ansicht|alle}` → `alle`. A default ends at the first `}`. */
const mapTokenDefaults = (token: string, map: (literal: string) => string): string =>
  token.replace(/^(\$\{[^|}]*\|)([^}]*)\}$/, (whole, head: string, value: string) => {
    const next = map(value);
    return next.includes('}') ? whole : `${head}${next}}`;
  });

/**
 * The string literals (`'…'`) of an SQL text through `map`, and the defaults of its tokens. Comments, quoted
 * identifiers, `$tag$…$tag$` and `E'…'` stay as they are. The text around the literals is unchanged.
 */
export function mapSqlLiterals(sql: string, map: (literal: string) => string): string {
  const parts =
    /--[^\n]*|\/\*[\s\S]*?\*\/|\$([A-Za-z_]*)\$[\s\S]*?\$\1\$|\$\{[^}]*\}|"(?:[^"]|"")*"|\b[eE]'(?:[^'\\]|\\.|'')*'|'(?:[^']|'')*'/g;
  return sql.replace(parts, (part) => {
    if (part.startsWith('${')) return mapTokenDefaults(part, map);
    if (!part.startsWith("'")) return part;
    return `'${map(part.slice(1, -1).replace(/''/g, "'")).replace(/'/g, "''")}'`;
  });
}

/** The string literals (`"…"`) of a formula (ADR 0405) through `map`. */
export function mapFormulaLiterals(formula: string, map: (literal: string) => string): string {
  return formula.replace(
    /"((?:[^"]|"")*)"/g,
    (_, inner: string) => `"${map(inner.replace(/""/g, '"')).replace(/"/g, '""')}"`
  );
}

/**
 * The values of the query part of an address inside the app through `map`: `?filter=offen#liste=mhd` →
 * `offen`. An address with a scheme (`https:`) belongs to someone else and stays as it is.
 */
export function mapAddressValues(address: string, map: (value: string) => string): string {
  const [, path = '', query = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/s.exec(address) ?? [];
  if (!query || /^[a-z][a-z\d+.-]*:/i.test(path)) return address;
  const mapped = query.replace(/=([^&]*)/g, (whole, raw: string) => {
    if (raw.includes('${')) return `=${mapTokenDefaults(raw, map)}`;
    let value: string;
    try {
      value = decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch {
      return whole;
    }
    const next = map(value);
    return next === value ? whole : `=${encodeURIComponent(next)}`;
  });
  return `${path}${mapped}${hash}`;
}

const READERS: Record<Reading, (text: string, map: (s: string) => string) => string> = {
  text: (text, map) => map(text),
  sql: mapSqlLiterals,
  formula: mapFormulaLiterals,
  address: mapAddressValues,
};

/** The bundle with its content through a table. Names, page texts (`$i18n`) and the input stay unchanged. */
export function translateContent<T extends object>(bundle: T, table: ContentTable): T {
  const map = (s: string): string => (Object.hasOwn(table, s) ? table[s]! : s);
  return mapContent(bundle, (text, as) => READERS[as](text, map)) as T;
}

/**
 * The table for a language, by the same rule as an `$i18n` node: the language itself, else the default
 * language, else the one the template is written in (`undefined` — nothing to translate).
 */
export function contentTable(
  translations: ContentTranslations,
  locale: string,
  defaultLocale: string
): ContentTable | undefined {
  for (const language of [locale, defaultLocale]) {
    if (language === translations.from) return undefined;
    if (Object.hasOwn(translations.to, language)) return translations.to[language];
  }
  return undefined;
}

// ── What needs a translation ─────────────────────────────────────────────────

/**
 * A literal that no person reads: a code (`MTK`, `BT-126`), a color, an ISO or number format, an interval, a
 * time zone. `DD.MM.YYYY` is none of them — a German date order in an English text.
 */
const TECHNICAL_LITERAL =
  /^(?:[A-Z0-9-]{1,5}|B[TG]-\d+|#[0-9a-f]{3,8}|YYYY(?:-MM(?:-DD)?)?|FM[09,.GD]+|[\d\s-]*(?:day|week|month|year)s?(?: - \d+ days?)?|[A-Z][a-z]+\/[A-Z][a-z]+)$/;

/**
 * How a query writes a number into a text: `translate(to_char(n, 'FM999G990 "€"'), ',.', '.,')` gives
 * `1.234 €`. The signs `translate` puts in and a pattern with a currency are content, like `DD.MM.YYYY`: with
 * `',.'` and `'"€"FM999G990'` the same query gives `€1,234`. Written as `1.234 €` into an English text, a
 * thousand euros read as one. (Not `$`: it also ends a pattern and starts a token.)
 */
const NUMBER_NOTATION = /^\.,$|(?!\$)\p{Sc}/u;

const withoutTokens = (text: string): string =>
  text.replace(/\$\{[^}]*\}|\{\{[^}]*\}\}/g, '').trim();

/** A number with a prefix (`DE123456789`) or an e-mail address: the same in every language. */
const isNumberOrAddress = (text: string): boolean =>
  /^[^\s@]+@[^\s@]+$/.test(text) || (/\d/.test(text) && !/\p{Ll}/u.test(text));

/** A string of the content and the kinds of places where it stands. */
export interface ContentString {
  text: string;
  places: string[];
}

/**
 * Every string of a template's content that a table must name: all options of select fields, every text,
 * how a query writes a number, and every literal of a query or formula with a word in it — also a key nobody
 * sees (`'ja'`), because only a person can say that it is one. An entry that names the string itself says so.
 * In the sample rows, what `templateTexts` leaves plain although it reads as prose: names of keys, and values
 * the app compares with.
 */
export function contentStrings(bundle: object): ContentString[] {
  const found = new Map<string, Set<string>>();
  const hasWord = (s: string): boolean => /\p{L}{2}/u.test(withoutTokens(s));
  const counts = (text: string, as: Reading, path: Path): boolean => {
    if (as !== 'text') {
      return NUMBER_NOTATION.test(text) || (hasWord(text) && !TECHNICAL_LITERAL.test(text));
    }
    if (path[0] === 'sampleRecords') return isProse(text);
    if (path[0] === 'recordSchemas' && path.at(-2) === 'options') return /\p{L}/u.test(text);
    return isText(text) && hasWord(text) && !isNumberOrAddress(withoutTokens(text));
  };
  mapContent(bundle, (text, as, path) =>
    READERS[as](text, (part) => {
      // The value of an address is compared with a literal or an option, and is found there.
      if (as !== 'address' && counts(part, as, path)) {
        const places = found.get(part) ?? new Set<string>();
        found.set(part, places.add(path.join('.').replace(/\.\[\]/g, '[]')));
      }
      return part;
    })
  );
  return [...found].map(([text, places]) => ({ text, places: [...places] }));
}

/** What is wrong with a table; three empty lists for a complete one. */
export interface ContentTableGaps {
  /** Content without an entry — in the other language it would stay as it is. */
  missing: ContentString[];
  /** Entries whose string the template no longer contains. */
  unused: string[];
  /** Entries whose translation is empty, or lost or gained a token (`${…}`). */
  broken: string[];
}

/** A table held against the template it belongs to — for the seed script, the translators' tool, the guard. */
export function checkContentTable(bundle: object, table: ContentTable): ContentTableGaps {
  const needed = contentStrings(bundle);
  const names = new Set(needed.map((c) => c.text));
  return {
    missing: needed.filter((c) => !Object.hasOwn(table, c.text)),
    unused: Object.keys(table).filter((text) => !names.has(text)),
    broken: Object.entries(table)
      .filter(([de, to]) => !to.trim() || textTokens(de).join() !== textTokens(to).join())
      .map(([de]) => de),
  };
}
