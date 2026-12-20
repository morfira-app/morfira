import type { SeedRecord } from '../../records/record-store.js';
import { registerFileParser } from '../registry.js';
import { FileParseError, optionBool, optionString, type FileParserOptions } from '../types.js';

/**
 * CSV parser (close to RFC 4180): first row = header (field names), every further row = one record.
 * Handles quoted fields with embedded separators, line breaks and doubled quotes (`""`).
 * Tested in `file-parsers.test.ts`.
 *
 * **Separator and quote character are options** (see `FileParserOption`): the comma was
 * hard-wired, and a German Excel CSV separates with a semicolon — it ended up as **one** column
 * in the table, without any error arising anywhere. `auto` detects the character from the header
 * row; whoever knows better switches it.
 */

/** Technical identifier → character. A free value (option `allowCustom`) travels unchanged. */
const DELIMITERS: Record<string, string> = {
  comma: ',',
  semicolon: ';',
  tab: '\t',
  pipe: '|',
};

const QUOTES: Record<string, string> = {
  double: '"',
  single: "'",
  none: '',
};

/** Resolve the character of an option: known identifier, otherwise the first character of the raw value. */
function resolveChar(value: string, table: Record<string, string>, fallback: string): string {
  if (value in table) return table[value] as string;
  return value.length > 0 ? (value[0] as string) : fallback;
}

/**
 * Guess the separator from the first row: counting happens **outside** quotes, so that
 * a semicolon in the text ("Meier; Söhne") does not tip the result. On a tie the order of the
 * candidates wins — comma before semicolon before tab before pipe.
 */
export function detectDelimiter(text: string, quote: string): string {
  const line = firstLineOutsideQuotes(text, quote);
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = countOutsideQuotes(line, candidate, quote);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function firstLineOutsideQuotes(text: string, quote: string): string {
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote && c === quote) inQuotes = !inQuotes;
    else if (!inQuotes && (c === '\n' || c === '\r')) return text.slice(0, i);
  }
  return text;
}

function countOutsideQuotes(line: string, needle: string, quote: string): number {
  let inQuotes = false;
  let count = 0;
  for (const c of line) {
    if (quote && c === quote) inQuotes = !inQuotes;
    else if (!inQuotes && c === needle) count++;
  }
  return count;
}

/** Column name for the headerless variant: `feld_1`, `feld_2`, … (stable, token-capable). */
function positionalName(index: number): string {
  return `feld_${index + 1}`;
}

export function parseCsv(text: string, options?: FileParserOptions): SeedRecord[] {
  const quote = resolveChar(optionString(options, 'quote', 'double'), QUOTES, '"');
  const delimiterOption = optionString(options, 'delimiter', 'auto');
  const delimiter =
    delimiterOption === 'auto'
      ? detectDelimiter(text, quote)
      : resolveChar(delimiterOption, DELIMITERS, ',');
  const hasHeader = optionBool(options, 'header', true);
  const trim = optionBool(options, 'trim', true);

  const rows = parseCsvRows(text, delimiter, quote);
  if (rows.length === 0) {
    throw new FileParseError('empty', 'csv: the file contains no rows');
  }

  const clean = (value: string): string => (trim ? value.trim() : value);
  const first = rows[0]!;
  const header = hasHeader ? first.map(clean) : first.map((_, i) => positionalName(i));

  if (hasHeader) {
    if (header.every((h) => h.length === 0)) {
      throw new FileParseError('bad_header', 'csv: the first row carries no field names', {
        row: 1,
      });
    }
    const seen = new Set<string>();
    for (const [index, name] of header.entries()) {
      if (!name) continue;
      if (seen.has(name)) {
        throw new FileParseError('bad_header', `csv: duplicate field name '${name}'`, {
          row: 1,
          column: index + 1,
          context: name,
        });
      }
      seen.add(name);
    }
  }

  const records: SeedRecord[] = [];
  for (let i = hasHeader ? 1 : 0; i < rows.length; i++) {
    const cells = rows[i]!;
    // Skip empty rows (a single empty field).
    if (cells.length === 1 && clean(cells[0] ?? '') === '') continue;

    // More fields than column names almost always means: wrong separator or an unescaped
    // separator in the text. Silently truncating would mean losing data without saying so —
    // the location is the actual information here.
    if (cells.length > header.length) {
      throw new FileParseError(
        'row_length',
        `csv: row ${i + 1} has ${cells.length} fields, the header has ${header.length}`,
        {
          row: i + 1,
          expected: header.length,
          actual: cells.length,
          context: cells.slice(0, 4).join(delimiter === '\t' ? ' ⇥ ' : delimiter),
        }
      );
    }

    const data: Record<string, unknown> = {};
    header.forEach((field, idx) => {
      if (field) data[field] = clean(cells[idx] ?? '');
    });
    records.push({ data });
  }
  return records;
}

/** Splits CSV text into a grid of rows × cells (state machine, quote-aware). */
function parseCsvRows(text: string, delimiter: string, quote: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoteStartedAtRow = 0;
  // Remove BOM.
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inQuotes) {
      if (c === quote) {
        if (src[i + 1] === quote) {
          field += quote;
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (quote && c === quote) {
      inQuotes = true;
      quoteStartedAtRow = rows.length + 1;
    } else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      // Treat \r\n as one line break.
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }

  // An open quote swallows the rest of the file — without a message the result would look
  // like "one row with a lot of text".
  if (inQuotes) {
    throw new FileParseError('unterminated_quote', `csv: unterminated quote (${quote})`, {
      row: quoteStartedAtRow,
      context: quote,
    });
  }

  // Flush the last field/row if there is no trailing newline.
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

registerFileParser({
  format: 'csv',
  label: 'CSV',
  parse: parseCsv,
  options: [
    {
      key: 'delimiter',
      type: 'select',
      default: 'auto',
      choices: ['auto', 'comma', 'semicolon', 'tab', 'pipe'],
      allowCustom: true,
    },
    { key: 'quote', type: 'select', default: 'double', choices: ['double', 'single', 'none'] },
    { key: 'header', type: 'boolean', default: true },
    { key: 'trim', type: 'boolean', default: true },
  ],
});
