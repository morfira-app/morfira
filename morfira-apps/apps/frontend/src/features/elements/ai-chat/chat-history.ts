import {
  AI_RUNTIME_MAX_MESSAGE_CHARS,
  AI_RUNTIME_MAX_MESSAGES,
  AI_RUNTIME_MAX_TOTAL_CHARS,
} from '@morfira/zod-schemas';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * The history that travels to `/ai/chat/stream` — the most recent messages that fit within the
 * server's limits (ADR 0176).
 *
 * The element sends the whole history along with every question. The server takes at most
 * `AI_RUNTIME_MAX_MESSAGES` messages and `AI_RUNTIME_MAX_TOTAL_CHARS` characters; a long
 * conversation therefore eventually ran into a 400, and the chat was dead until reload. Now
 * the oldest part drops out, as in any chat with limited memory. The newest message
 * always travels along — if it alone is too long, the server should say so.
 *
 * Empty messages (an aborted answer) drop out as well: The server rejects them. The
 * history begins with a question from the user, because models partly reject a history that
 * begins with an answer.
 */
export function trimChatHistory(messages: ChatTurn[]): ChatTurn[] {
  const behalten: ChatTurn[] = [];
  let summe = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || !m.content) continue;
    const neueste = behalten.length === 0;
    if (!neueste) {
      if (behalten.length >= AI_RUNTIME_MAX_MESSAGES) break;
      if (m.content.length > AI_RUNTIME_MAX_MESSAGE_CHARS) break;
      if (summe + m.content.length > AI_RUNTIME_MAX_TOTAL_CHARS) break;
    }
    behalten.unshift({ role: m.role, content: m.content });
    summe += m.content.length;
  }
  while (behalten.length > 1 && behalten[0]?.role !== 'user') behalten.shift();
  return behalten;
}
