import type { FileParser, FileParserOption } from './types.js';

/**
 * File parser registry (plugin architecture). Format → parser; the import service dispatches only
 * via this registry (no `switch` per format). Parsers register via side-effect import
 * in `index.ts`.
 */
const parsers = new Map<string, FileParser>();

export function registerFileParser(parser: FileParser): void {
  parsers.set(parser.format, parser);
}

export function getFileParser(format: string): FileParser | undefined {
  return parsers.get(format);
}

/**
 * Available formats (for the admin format selection).
 *
 * `binary` travels along because the caller has to know it: a binary format expects the content
 * base64-encoded (convention from `FileParser.binary`). Without this information the UI could not
 * read a chosen file correctly — xlsx was practically unreachable via the import dialog.
 *
 * `options` travels along for the same reason: the import dialog builds its setting fields from it,
 * instead of carrying a branch per format. A new parser brings its own switches.
 */
export function listFileFormats(): Array<{
  format: string;
  label: string;
  binary: boolean;
  options: FileParserOption[];
}> {
  return [...parsers.values()].map((p) => ({
    format: p.format,
    label: p.label,
    binary: p.binary === true,
    options: p.options ?? [],
  }));
}
