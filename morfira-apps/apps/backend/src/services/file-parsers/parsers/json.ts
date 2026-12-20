import type { SeedRecord } from '../../records/record-store.js';
import { registerFileParser } from '../registry.js';
import { FileParseError, optionString, type FileParserOptions } from '../types.js';

/**
 * JSON parser: accepts either an array of objects or `{ records: [...] }`. Each object
 * becomes a record; an optional field `record_key`/`recordKey` in the object is taken over as the natural
 * key (and removed from `data`).
 *
 * The option `path` fetches the array from a deeper place (`data.items`) — the usual shape
 * of an API export, which one would otherwise have to cut open by hand first.
 */

/** Follow a dot path in a JSON value; a missing link ends in `undefined`. */
function atPath(value: unknown, path: string): unknown {
  if (!path.trim()) return value;
  let current = value;
  for (const segment of path.split('.')) {
    const key = segment.trim();
    if (!key) continue;
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function parseJson(text: string, options?: FileParserOptions): SeedRecord[] {
  const trimmed = text.trim();
  if (!trimmed) throw new FileParseError('empty', 'json: the file is empty');

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    // The position from the runtime message ("at position 431") is the only location
    // JSON gives — throwing it away here would mean making the user search.
    throw new FileParseError('unreadable', 'json: the file is not valid JSON', {
      context: err instanceof Error ? err.message : String(err),
    });
  }

  const path = optionString(options, 'path', '');
  const root = atPath(parsed, path);
  if (path && root === undefined) {
    throw new FileParseError('bad_structure', `json: no value at path '${path}'`, {
      context: path,
    });
  }

  const arr = Array.isArray(root)
    ? root
    : root &&
        typeof root === 'object' &&
        Array.isArray((root as Record<string, unknown>)['records'])
      ? ((root as Record<string, unknown>)['records'] as unknown[])
      : null;
  if (!arr) {
    throw new FileParseError(
      'bad_structure',
      'json: expected an array of objects or { records: [...] }'
    );
  }

  return arr.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new FileParseError('bad_structure', 'json: every record must be an object', {
        row: index + 1,
        actual: Array.isArray(item) ? 'array' : typeof item,
      });
    }
    const obj = { ...(item as Record<string, unknown>) };
    const rawKey = obj['record_key'] ?? obj['recordKey'];
    delete obj['record_key'];
    delete obj['recordKey'];
    const rec: SeedRecord = { data: obj };
    if (typeof rawKey === 'string' && rawKey.length > 0) rec.recordKey = rawKey;
    return rec;
  });
}

registerFileParser({
  format: 'json',
  label: 'JSON',
  parse: parseJson,
  options: [{ key: 'path', type: 'text', default: '' }],
});
