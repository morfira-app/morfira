/**
 * AI column fill of the `spreadsheet` element (ADR 0053) — pure building blocks around ONE
 * `POST /api/apps/:appId/ai/chat` call (the same runtime endpoint as ai-chat/ai-summary,
 * `features.ai`-gated and rate-limited on the server). Deliberately no `=AI()` formula:
 * formulas stay deterministic and recalculable for free — AI is an explicit,
 * one-off action of the user on a column.
 *
 * The system prompt (bare JSON array in row order) has lived on the server since ADR 0178
 * (`AI_FILL_SYSTEM_PROMPT`); the call names only the page and the element.
 */

import { AI_RUNTIME_MAX_MESSAGE_CHARS } from '@morfira/zod-schemas';

/** Upper limit of rows per AI fill (token/cost protection). */
export const AI_FILL_MAX_ROWS = 200;

/** User prompt from instruction + row data (only non-empty rows, capped). */
export function buildAiFillUserPrompt(
  instruction: string,
  rows: Record<string, unknown>[]
): string {
  return `Anweisung: ${instruction}\n\nZeilen (${rows.length}):\n${JSON.stringify(rows)}`;
}

/**
 * How many of the rows fit into **one** message (ADR 0176): the server takes at most
 * `AI_RUNTIME_MAX_MESSAGE_CHARS` characters per message. For wide sheets the fill therefore carries
 * fewer than `AI_FILL_MAX_ROWS` rows — the same capping as the row limit, only by length.
 */
export function fitAiFillRows<T extends Record<string, unknown>>(
  instruction: string,
  rows: T[],
  maxChars: number = AI_RUNTIME_MAX_MESSAGE_CHARS
): T[] {
  // Frame calculated with the largest possible row count; per row its JSON plus a comma.
  let laenge = buildAiFillUserPrompt(instruction, []).length + String(rows.length).length;
  let anzahl = 0;
  for (const row of rows) {
    laenge += JSON.stringify(row).length + 1;
    if (laenge > maxChars) break;
    anzahl += 1;
  }
  return rows.slice(0, anzahl);
}

/**
 * Extracts the JSON array from the model answer (tolerates ```json fences and text before/after),
 * coerces entries to strings and caps to `expected`. `null` if no array can be found.
 */
export function parseAiFillReply(reply: string, expected: number): string[] | null {
  const start = reply.indexOf('[');
  const end = reply.lastIndexOf(']');
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(reply.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    return parsed.slice(0, expected).map((v) => (v === null || v === undefined ? '' : String(v)));
  } catch {
    return null;
  }
}
