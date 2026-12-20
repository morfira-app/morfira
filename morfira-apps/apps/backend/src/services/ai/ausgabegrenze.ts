import { AppError } from '../../middleware/error-handler.js';
import type { LlmChatResult } from './providers/types.js';

/**
 * A reply cut off at the output limit is never used silently (ADR 0496, follow-up
 * app look C6).
 *
 * The drivers have reported `truncated` since ADR 0492 — only the image verdict read it. Every other
 * caller took the text as it came: the AI condition of a workflow read an empty “JA/NEIN” (yes/no) as
 * NO, the enrichment of a table filled rows with `null`, a reworded note ended in the middle of
 * the sentence. Whoever **keeps calculating** with the reply (JSON, decision, text that goes into a note, a
 * variable or an email) calls this and fails loudly — with the sentence that says what to do. Where a
 * **human** reads the reply (chat, summary), it stays and is marked.
 *
 * The error code is `AI_REPLY_UNREADABLE` (502, “not in the requested form”, ADR 0247) with
 * `details.ausgabegrenze` — no new code: the interface already explains it, and the remedy is in the
 * text.
 */
export function verlangeGanzeAntwort<T extends LlmChatResult>(
  r: T,
  wo: string,
  maxTokens?: number
): T {
  if (!r.truncated) return r;
  const rest = 'it is not used. Raise the limit or send less at once.';
  const details = { ausgabegrenze: true, ...(maxTokens !== undefined ? { maxTokens } : {}) };
  if (maxTokens !== undefined) {
    throw new AppError(
      502,
      'AI_REPLY_UNREADABLE',
      `${wo}: The model's reply ended at the output limit (${maxTokens} tokens) and is incomplete — ${rest}`,
      details
    ).withMessageKey('serverErrors.ausgabegrenze.limitTokens', { wo, maxTokens });
  }
  throw new AppError(
    502,
    'AI_REPLY_UNREADABLE',
    `${wo}: The model's reply ended at the output limit (the connection default) and is incomplete — ${rest}`,
    details
  ).withMessageKey('serverErrors.ausgabegrenze.limitDefault', { wo });
}
