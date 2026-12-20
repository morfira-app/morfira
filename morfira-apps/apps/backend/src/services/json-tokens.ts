import { resolveStructuredTokenValue, resolveTokens } from '@morfira/token-resolver';

/**
 * Token resolution in JSON structures — the basis of the `bodyJson` field.
 *
 * Deliberately lives **outside** the step handlers: it is needed by the `http_request` dispatch of both
 * engines, and a service that imports from a handler would have reversed the direction of dependency.
 * When merging the two dispatch copies the `$fromJson` special handling would otherwise almost have
 * been lost — it is the reason why this function cannot be rebuilt in three lines.
 */

type TokenContext = Parameters<typeof resolveTokens>[1];

/**
 * Resolves tokens in the **string leaves** of a JSON structure (recursively over objects/arrays);
 * numbers/booleans/null stay unchanged. The caller serializes the result with `JSON.stringify`,
 * which safely escapes values with quotes/line breaks (basis of the `bodyJson` field).
 */
export function resolveJsonTokens(
  value: unknown,
  context: TokenContext,
  isAdmin: boolean
): unknown {
  if (typeof value === 'string') {
    // A leaf that is one placeholder for a record or a list carries it as such (ADR 0620) — as
    // text it was “[object Object]”. The value is inserted, not walked: no second resolution.
    return (
      resolveStructuredTokenValue(value, context, isAdmin) ?? resolveTokens(value, context, isAdmin)
    );
  }
  if (Array.isArray(value)) return value.map((v) => resolveJsonTokens(v, context, isAdmin));
  if (value !== null && typeof value === 'object') {
    // `{ "$fromJson": "<token>" }`: parse the resolved token text as JSON and insert it as a **nested
    // object/array** (e.g. a `json` form field for `config`/`secret`/`params`). Empty ⇒
    // `undefined` (the key is dropped by JSON.stringify → server default applies).
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === '$fromJson') {
      // The variable already holds the structure (ADR 0620): nothing to parse.
      const ganz = resolveStructuredTokenValue(
        String((value as Record<string, unknown>)['$fromJson'] ?? ''),
        context,
        isAdmin
      );
      if (ganz !== undefined) return ganz;
      const raw = resolveTokens(
        String((value as Record<string, unknown>)['$fromJson'] ?? ''),
        context,
        isAdmin
      ).trim();
      // Empty OR unresolved ⇒ the key is dropped. A form does not send an empty
      // `json` field at all (`RecordFormElement`: `if (txt === '') continue`) — then
      // the resolution finds no value and leaves the placeholder **standing** (rule 15i, so that
      // a half-filled address fetches nothing). For `$fromJson` a leftover
      // placeholder is not JSON, though, but the same as “not specified”: without this line
      // `"${params.collections}"` traveled to the target as **text**, and Core answered
      // `422 … should be a valid list` — for every optional JSON field that someone left empty.
      if (raw === '' || /\$\{[^}]*\}/.test(raw)) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    // `{ "$ifSet": "<token>" }`: the resolved text as a **string** — or nothing at all if it is
    // empty or the placeholder stayed standing (ADR 0553). For write-only secrets: a
    // form does not send an empty `password` field (“leave empty = unchanged”), the
    // resolution then leaves the placeholder standing — and `"api_key": "${params.api_key}"` wrote
    // the placeholder text as the key to the target. `$fromJson` does not fit here: it reads the value
    // as JSON, a key made of digits would become a number and `null` would delete it.
    if (keys.length === 1 && keys[0] === '$ifSet') {
      const text = resolveTokens(
        String((value as Record<string, unknown>)['$ifSet'] ?? ''),
        context,
        isAdmin
      );
      if (text.trim() === '' || /\$\{[^}]*\}/.test(text)) return undefined;
      return text;
    }
    const out: Record<string, unknown> = {};
    // The key is also token-resolved — allows dynamic fields like `{"${params.field}": …}`
    // (e.g. table inline edit: patch exactly the changed column). Fixed keys stay the same.
    for (const [k, v] of Object.entries(value))
      out[resolveTokens(k, context, isAdmin)] = resolveJsonTokens(v, context, isAdmin);
    return out;
  }
  return value;
}

/**
 * Resolves tokens in a **JSON text**, JSON-appropriately per position (ADR 0173) — the basis
 * of the `dataJson` field of `upsert_record`.
 *
 * Until now the value was inserted first and the text parsed AFTER: `vars.name = 'x","status":"frei'`
 * wrote a field that the form does not provide at all, a `"` in the value broke the action, and
 * `C:\temp` silently became `C:<Tab>emp` (spike V4, ADR 0080). `resolveJsonTokens` does not fit here
 * unchanged: the template is often **not** valid JSON before insertion — the documented form
 * is `dataJson: "${vars.daten}"`, plus numbers without quotes (`{"menge": ${vars.n}}`).
 *
 * So the **position** of the token decides:
 * - **inside a string** (`"…${x}…"`): the value is escaped as string content — it cannot
 *   leave the string.
 * - **free** (`${x}` as the whole value): if the value is by itself a complete JSON value (number,
 *   `true`, an object text as with `${vars.daten}`), it is inserted as such — a complete value
 *   cannot create sibling fields. Otherwise it is inserted as a string. An
 *   unresolved placeholder at a free position stays an error, as before (there `JSON.parse` gave
 *   up) — otherwise the action would silently write the placeholder text.
 */
export function resolveJsonTextTokens(
  template: string,
  context: TokenContext,
  isAdmin: boolean
): string {
  let out = '';
  let inString = false;
  let i = 0;
  while (i < template.length) {
    const ch = template[i]!;
    if (ch === '$' && template[i + 1] === '{') {
      const end = template.indexOf('}', i + 2);
      if (end > i + 2) {
        const token = template.slice(i, end + 1);
        if (!inString) {
          // A record or list at a free position is a complete JSON value by itself (ADR 0620) —
          // like the object text before it, it cannot create sibling fields.
          const ganz = resolveStructuredTokenValue(token, context, isAdmin);
          if (ganz !== undefined) {
            out += JSON.stringify(ganz);
            i = end + 1;
            continue;
          }
        }
        const resolved = resolveTokens(token, context, isAdmin);
        if (inString) {
          out += JSON.stringify(resolved).slice(1, -1);
        } else {
          if (resolved === token) throw new Error(`dataJson: token ${token} is unresolved`);
          out += isCompleteJsonValue(resolved) ? resolved : JSON.stringify(resolved);
        }
        i = end + 1;
        continue;
      }
    }
    if (inString && ch === '\\') {
      // Take over the escape sequence of the template unchanged (also `\"`, which does not end the string).
      out += template.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '"') inString = !inString;
    out += ch;
    i++;
  }
  return out;
}

function isCompleteJsonValue(text: string): boolean {
  if (text.trim() === '') return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
