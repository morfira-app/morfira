import { createHash } from 'node:crypto';

import { pool } from '../db/pool.js';
import { logAudit } from '../services/audit-service.js';
import { mcpTraeger, type McpClient } from './client.js';

/**
 * Logs an MCP tool call — **every** one, not just the writing ones.
 *
 * The MCP path was the only way out of the platform that left no trace:
 * `logAudit` appeared nowhere in `mcp/`. For data that leaves the house through a foreign
 * account, that is exactly the first question in an emergency — and the suite's GDPR promise
 * (Art. 5(2)) depends on it.
 *
 * **What does not go in: the data itself.** A log that writes down every row read
 * is a second copy of the data with weaker protection — and it travels into
 * every backup. What is recorded is metrics: how much, how long, whether it was capped.
 *
 * Fault-tolerant like every log (`logAudit` swallows and **counts** write errors,
 * audit S-14) — a logging error must not topple the operation it logs.
 */
export interface McpCallFacts {
  /** Tool-Name, z. B. `apps_query_records`. */
  tool: string;
  /** Numeric app ID, if the call hit an app. */
  appId?: number | null;
  /** What was read — collection or connector name, never a value from it. */
  object?: string | null;
  /** Rows in the result. */
  rows?: number;
  /** Dauer in Millisekunden. */
  ms?: number;
  /** Was it capped at the row cap? A silent cap reads like a full result. */
  truncated?: boolean;
  /** Only for the SQL connector: the query. Masked before writing. */
  query?: string;
  /** `mcp_read` (default) or `mcp_write` — distinguishable at a glance in the log. */
  action?: 'mcp_read' | 'mcp_write';
  /** Rejected attempt — the reason in words (review MCP S-34). */
  abgewiesen?: string;
}

/** Length above which a logged query is shortened — a log is not a query archive. */
const MAX_QUERY_CHARS = 500;

/**
 * Replaces string and number literals of an SQL query with `?`.
 *
 * The query belongs in the log — it is the **question**, and without it one could not later judge
 * what an account fetched. Its literals do not belong in it:
 * `WHERE email = 'anna@kunde.de'` would carry the personal value into a table that is kept
 * for a long time and travels into every backup (the same lesson as audit S-20 in Core).
 *
 * **Honest limit:** a text replacement, not a grammar. It catches the usual forms
 * (single quotes including doubled ones, numbers), but not dollar quoting and no
 * exotic notation. It is the second line of defense behind "metrics instead of data",
 * not the first — the result rows never land in the entry anyway.
 */
export function redactSqlLiterals(sql: string): string {
  // One pass from left to right (review MCP S-32): what begins first wins — a `--`
  // in a literal is text, a `'` in a comment is no literal. Comments are dropped (they
  // would contain values, and a long one would push the query out of the 500 characters); E-strings,
  // dollar quoting and ordinary literals ('O''Brien') become `'?'`.
  const masked = sql
    .replace(
      /\b[Ee]'(?:[^'\\]|\\.|'')*'|\$([A-Za-z_][A-Za-z0-9_]*)?\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g,
      (m) => (m.startsWith('--') || m.startsWith('/*') ? ' ' : "'?'")
    )
    // Standalone numbers — not part of an identifier like `spalte2`.
    .replace(/\b\d+(?:\.\d+)?\b/g, '?');
  return masked.length > MAX_QUERY_CHARS ? `${masked.slice(0, MAX_QUERY_CHARS)}…` : masked;
}

export async function auditMcpCall(client: McpClient, facts: McpCallFacts): Promise<void> {
  const after: Record<string, unknown> = {
    rows: facts.rows ?? 0,
    ms: facts.ms ?? 0,
    truncated: facts.truncated ?? false,
  };
  if (facts.query !== undefined) {
    after['query'] = redactSqlLiterals(facts.query);
    // Length and fingerprint of the **full** query: masking is a text replacement without
    // a grammar, so matching against a later submitted query remains possible (S-32).
    after['queryLength'] = facts.query.length;
    after['queryHash'] = createHash('sha256').update(facts.query).digest('hex').slice(0, 16);
  }
  // Names are not unique (mig. 106) — the account's ID makes the entry attributable.
  if (client.id !== null) after['clientId'] = client.id;
  if (facts.abgewiesen) after['abgewiesen'] = facts.abgewiesen;
  await logAudit(pool, {
    appId: facts.appId ?? null,
    // One spelling for reading and action: name **and** ID (ADR 0420, E9).
    username: mcpTraeger(client),
    action: facts.action ?? 'mcp_read',
    objectType: facts.tool,
    objectId: facts.object ?? null,
    after,
  });
}
