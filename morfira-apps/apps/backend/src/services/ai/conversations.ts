import { pool } from '../../db/pool.js';

/**
 * Conversation persistence of the two assistants (ADR 0086 for the admin assistant, ADR 0101 for
 * the user assistant). A thread belongs to the one who conducted it — every read/write query
 * binds (id, username); there is deliberately no team access.
 *
 * **`kind` separates the two worlds** (migration 130): `builder` are build threads (with `build`:
 * diff/checkpoint/open points, so that the revert button survives a reload), `assistant` are
 * user threads (with `calls`: which view was read — the evidence). Without this separation
 * an administrator would see their build threads in the thread list of the user panel.
 */

export interface StoredChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Build addition of the admin assistant (diff/checkpoint/usage). */
  build?: unknown;
  /** Evidence of the user assistant: which view was read, how many rows came back. */
  calls?: unknown;
  /** User assistant (ADR 0253): run and data balance, if it changed data. */
  lauf?: unknown;
  /** What the run read (ADR 0600): arguments and hit counts, no rows. */
  belege?: unknown;
  /** User assistant (ADR 0600, Phase 4): the run the evidence belongs to (`lauf` carries data changes). */
  belegeLauf?: unknown;
  /**
   * The one bar: who answered — the user assistant of an
   * app (`app`, scope “this app”) or the personal assistant in Core (`core`; older entries: none).
   */
  maschine?: 'app' | 'core';
  /** With `maschine: 'app'`: the app the answer is about. */
  app?: { id: number; slug: string };
}

/**
 * `persoenlich` is the thread with the personal assistant (ADR 0547) — it belongs to no app
 * (`app_id` NULL): the assistant is the same across all apps.
 */
export type ConversationKind = 'builder' | 'assistant' | 'persoenlich';

/** Upper limit per thread — keeps the JSONB row bounded (the oldest entries fall out). */
const MAX_STORED_MESSAGES = 200;

/** Title = first user message, cut to list width. */
function deriveTitle(messages: StoredChatMessage[]): string {
  const first = messages.find((m) => m.role === 'user')?.content ?? '';
  const line = first.replace(/\s+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export interface ConversationSummary {
  id: number;
  appId: number | null;
  title: string;
  updatedAt: string;
}

export async function listConversations(
  username: string,
  appId: number | null,
  kind: ConversationKind = 'builder'
): Promise<ConversationSummary[]> {
  // IS NOT DISTINCT FROM: the app-free chat (appId null) lists only app-free threads — not all.
  const res = await pool.query(
    `SELECT id, app_id, title, updated_at FROM app.ai_conversation
     WHERE username = $1 AND app_id IS NOT DISTINCT FROM $2 AND kind = $3
     ORDER BY updated_at DESC LIMIT 20`,
    [username, appId, kind]
  );
  return res.rows.map((r) => {
    const row = r as Record<string, unknown>;
    return {
      id: row['id'] as number,
      appId: (row['app_id'] as number | null) ?? null,
      title: row['title'] as string,
      updatedAt: String(row['updated_at']),
    };
  });
}

export async function getConversation(
  username: string,
  id: number,
  kind: ConversationKind = 'builder'
): Promise<{
  id: number;
  appId: number | null;
  title: string;
  messages: StoredChatMessage[];
} | null> {
  const res = await pool.query(
    `SELECT id, app_id, title, messages FROM app.ai_conversation
     WHERE id = $1 AND username = $2 AND kind = $3`,
    [id, username, kind]
  );
  const row = res.rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: row['id'] as number,
    appId: (row['app_id'] as number | null) ?? null,
    title: row['title'] as string,
    messages: (row['messages'] as StoredChatMessage[]) ?? [],
  };
}

export async function deleteConversation(
  username: string,
  id: number,
  kind: ConversationKind = 'builder'
): Promise<boolean> {
  const res = await pool.query(
    'DELETE FROM app.ai_conversation WHERE id = $1 AND username = $2 AND kind = $3 RETURNING id',
    [id, username, kind]
  );
  return res.rows.length > 0;
}

/**
 * Persists a chat turn: appends to an existing thread (only one's own — foreign
 * or vanished IDs create a NEW thread instead of failing; the chat must never die
 * of its logging) or starts a new one. Returns the thread ID.
 */
/**
 * Does the thread belong to a different app scope than the request? `false` if it does not exist (for this
 * user) — then `appendTurn` creates a new one anyway. Needed before the run: a
 * thread from another app would bring that app's history along as context (demo finding L1/A13).
 */
export async function conversationInOtherScope(
  username: string,
  conversationId: number,
  appId: number | null,
  kind: ConversationKind = 'builder'
): Promise<boolean> {
  const res = await pool.query<{ app_id: number | null }>(
    'SELECT app_id FROM app.ai_conversation WHERE id = $1 AND username = $2 AND kind = $3',
    [conversationId, username, kind]
  );
  const row = res.rows[0];
  return row !== undefined && (row.app_id ?? null) !== appId;
}

/**
 * The app of a build thread that began **without** an app and was attached to the app its run created
 * (GL2, ADR 0501) — `null` if the thread belongs to no app or does not exist.
 */
export async function appDesFadens(
  username: string,
  conversationId: number
): Promise<number | null> {
  const res = await pool.query<{ app_id: number | null }>(
    "SELECT app_id FROM app.ai_conversation WHERE id = $1 AND username = $2 AND kind = 'builder'",
    [conversationId, username]
  );
  return res.rows[0]?.app_id ?? null;
}

/**
 * Attaches an app-free build thread to the app its run created (GL2, ADR 0501). In the
 * GaLaBau demo the assistant said “let's continue in the same thread”, but whoever opened the new app faced
 * an empty panel — the panel there shows the latest thread **of the app**. Only a thread that does not yet
 * belong to an app.
 */
export async function fadenAnApp(
  username: string,
  conversationId: number,
  appId: number
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE app.ai_conversation SET app_id = $1, updated_at = now()
      WHERE id = $2 AND username = $3 AND kind = 'builder' AND app_id IS NULL`,
    [appId, conversationId, username]
  );
  return (res.rowCount ?? 0) > 0;
}

export async function appendTurn(
  username: string,
  appId: number | null,
  conversationId: number | null,
  newMessages: StoredChatMessage[],
  kind: ConversationKind = 'builder'
): Promise<number> {
  if (conversationId !== null) {
    // Only a thread of the SAME app scope is continued (U2): a thread of another app (or
    // an app-free one) would otherwise silently get the turn of a foreign app appended.
    const cur = await pool.query(
      `SELECT messages FROM app.ai_conversation
       WHERE id = $1 AND username = $2 AND kind = $3 AND app_id IS NOT DISTINCT FROM $4`,
      [conversationId, username, kind, appId]
    );
    const row = cur.rows[0] as { messages: StoredChatMessage[] } | undefined;
    if (row) {
      const merged = [...(row.messages ?? []), ...newMessages].slice(-MAX_STORED_MESSAGES);
      await pool.query(
        `UPDATE app.ai_conversation SET messages = $1, updated_at = now()
         WHERE id = $2 AND username = $3 AND kind = $4`,
        [JSON.stringify(merged), conversationId, username, kind]
      );
      return conversationId;
    }
  }
  const res = await pool.query<{ id: number }>(
    `INSERT INTO app.ai_conversation (app_id, username, title, messages, kind)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      appId,
      username,
      deriveTitle(newMessages),
      JSON.stringify(newMessages.slice(-MAX_STORED_MESSAGES)),
      kind,
    ]
  );
  return res.rows[0]!.id;
}
