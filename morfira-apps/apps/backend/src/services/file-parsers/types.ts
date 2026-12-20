import type { SeedRecord } from '../records/record-store.js';

/**
 * File parser seam (plugin architecture, analogous to the connector/secrets/step registry). A
 * structured file format is data: a registered parser that translates raw file text into a
 * list of seed records (for the app record store, ADR 0030) — **no** special case in the
 * import service. A new format type (xlsx, gedcom, …) = new parser + `registerFileParser`.
 */

/** Input type of a parser option — the UI builds its field from it. */
export type FileParserOptionType = 'select' | 'text' | 'boolean' | 'number';

/**
 * A setting that a parser understands — **declared**, not hard-wired in the import dialog.
 *
 * The occasion is an everyday one: a German Excel CSV separates with a semicolon. The parser only knew
 * comma, so every row ended up as **one** column in the table — without an error, because formally
 * the file was readable. A switch for that belongs to the format, and thus to the parser: if the
 * selection lived in the dialog, it would be wrong again for the next format (`if (format === 'csv')` in the UI
 * is exactly the special case this seam avoids).
 *
 * Labels are **not** here, but as i18n keys in the UI
 * (`importOptions.<format>.<key>`) — the server delivers technology, not language (rule 14).
 */
export interface FileParserOption {
  /** Key in the `options` object of the import call. */
  key: string;
  type: FileParserOptionType;
  /** Default when the caller specifies nothing. */
  default?: string | boolean | number;
  /** Allowed values for `select` — technical identifiers that the UI translates. */
  choices?: string[];
  /** May free text stand instead of a choice value? (exotic separator) */
  allowCustom?: boolean;
}

/** Options chosen by the caller; the parser ignores unknown keys. */
export type FileParserOptions = Record<string, string | number | boolean>;

/**
 * Error when reading a file — **with a location**.
 *
 * An import used to fail with a sentence like "json: expected an array of objects": correct,
 * but without a place and without a next step. `code` names the case (the UI translates it
 * and appends a recommendation for action), `row`/`column` say where, `context` shows the spot.
 */
export class FileParseError extends Error {
  constructor(
    public readonly code: FileParseErrorCode,
    message: string,
    public readonly detail: {
      /** 1-based row in the file (header row = 1). */
      row?: number;
      /** 1-based column or field number. */
      column?: number;
      expected?: number | string;
      actual?: number | string;
      /** Excerpt of the offending spot, shortened. */
      context?: string;
    } = {}
  ) {
    super(message);
    this.name = 'FileParseError';
  }
}

export type FileParseErrorCode =
  /** The file contains no usable row. */
  | 'empty'
  /** Header row is missing, empty or carries duplicate field names. */
  | 'bad_header'
  /** A row has more/fewer fields than the header row — almost always the wrong separator. */
  | 'row_length'
  /** Quote not closed. */
  | 'unterminated_quote'
  /** Structure does not fit the format (JSON not an object array, XLSX without a sheet …). */
  | 'bad_structure'
  /** The file itself is not readable (broken XLSX, invalid JSON). */
  | 'unreadable'
  /** The file would be too large unpacked (XLSX over the limit, ADR 0176). */
  | 'too_large';

export interface FileParser {
  /** Format key (e.g. 'csv', 'json'); at the same time the `format` value in the import call. */
  format: string;
  /** Human-readable label for the format selection in the admin UI. */
  label: string;
  /** Binary format: `text` arrives base64-encoded (convention of the callers, e.g. xlsx). */
  binary?: boolean;
  /** Settings this format knows — the UI renders them generically. */
  options?: FileParserOption[];
  /** Translates raw file text into seed records; throws `FileParseError` on invalid content. */
  parse(text: string, options?: FileParserOptions): SeedRecord[] | Promise<SeedRecord[]>;
}

/** Option value with the parser's default — `undefined`/empty falls back to `fallback`. */
export function optionString(
  options: FileParserOptions | undefined,
  key: string,
  fallback: string
): string {
  const raw = options?.[key];
  if (raw === undefined || raw === null || raw === '') return fallback;
  return String(raw);
}

export function optionBool(
  options: FileParserOptions | undefined,
  key: string,
  fallback: boolean
): boolean {
  const raw = options?.[key];
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  return String(raw).toLowerCase() === 'true';
}

export function optionNumber(
  options: FileParserOptions | undefined,
  key: string,
  fallback: number
): number {
  const raw = options?.[key];
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}
