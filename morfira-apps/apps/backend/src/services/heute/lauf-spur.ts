import { createHash } from 'node:crypto';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import type { McpClient } from '../../mcp/client.js';

/**
 * **The trace of a run** (ADR 0572): which readers the assistant called with which arguments
 * — the queries that a routine later repeats without a model. Its own module so that the
 * read tools can report them without loading the routines.
 */

/** Tools whose calls form a trace: pure readers that Morfira can execute itself. */
export const SPUR_WERKZEUGE = ['apps_query_records', 'apps_query_view'] as const;
export const SPUR_MAX_SCHRITTE = 8;

export interface SpurSchritt {
  tool: (typeof SPUR_WERKZEUGE)[number];
  args: Record<string, unknown>;
}

/** From the tool calls of a run the trace: only successful readers, at most eight (pure). */
export function spurAus(
  aufrufe: ReadonlyArray<{ tool: string; arguments: unknown; error?: boolean }>
): SpurSchritt[] {
  const spur: Array<SpurSchritt & { ziel: string }> = [];
  for (const a of aufrufe) {
    if (a.error) continue;
    const name = SPUR_WERKZEUGE.find((w) => a.tool === w || a.tool.endsWith(`_${w}`));
    if (!name) continue;
    let args = a.arguments;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        continue;
      }
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) continue;
    const r = args as Record<string, unknown>;
    // Per target the last call counts: a model that corrects itself (first `status = nein`, then
    // right) would otherwise leave its discarded attempt in the trace — which would then find
    // nothing every week (acceptance 2026-12-02).
    const ziel = targetOf(name, r);
    const vorher = spur.findIndex((s) => s.ziel === ziel);
    if (vorher >= 0) spur.splice(vorher, 1);
    spur.push({ tool: name, args: r, ziel });
  }
  return spur.slice(-SPUR_MAX_SCHRITTE).map(({ tool, args }) => ({ tool, args }));
}

/** The target of a reading: tool, app and view or table — one entry per target (pure). */
function targetOf(tool: string, args: Record<string, unknown>): string {
  return `${tool}|${String(args['app'] ?? '')}|${String(args['collection'] ?? args['view'] ?? '')}`;
}

/**
 * Fingerprint of the rows a reading returned — independent of their order (a query without a
 * sort may deliver the same set differently) and without data: 16 hex characters (pure).
 */
export function rowsFingerprint(rows: ReadonlyArray<unknown>): string {
  const each = rows
    .map((r) => createHash('sha1').update(JSON.stringify(r)).digest('hex'))
    .sort()
    .join('');
  return createHash('sha1').update(each).digest('hex').slice(0, 16);
}

/**
 * Remembers what a run of the assistant read via the access on behalf (`lauf_spur`) —
 * with the arguments as the model wrote them, that is with relative date values, and since
 * ADR 0600 with the hit count and the fingerprint of the rows (no data).
 */
export async function merkeSpur(
  client: McpClient,
  tool: (typeof SPUR_WERKZEUGE)[number],
  args: Record<string, unknown>,
  result?: { total: number; rows: ReadonlyArray<unknown> }
): Promise<void> {
  const runId = client.lauf?.runId;
  if (!client.imAuftrag || !client.person || !runId) return;
  try {
    await pool.query(
      'INSERT INTO app.lauf_spur (run_id, person, tool, args, total, abdruck) ' +
        'VALUES ($1, $2, $3, $4, $5, $6)',
      [
        runId,
        client.person,
        tool,
        JSON.stringify(args),
        result?.total ?? null,
        result ? rowsFingerprint(result.rows) : null,
      ]
    );
  } catch (err) {
    logger.warn({ err }, 'routine: Spur nicht gemerkt');
  }
}

export async function spurDesLaufs(runId: string, person: string): Promise<SpurSchritt[]> {
  const { rows } = await pool.query<{ tool: string; args: Record<string, unknown> }>(
    'SELECT tool, args FROM app.lauf_spur WHERE run_id = $1 AND person = $2 ORDER BY id',
    [runId, person]
  );
  return spurAus(rows.map((r) => ({ tool: r.tool, arguments: r.args })));
}

/**
 * **Evidence of an answer** (ADR 0600): what a reading of the run asked
 * and returned — arguments, hit count, fingerprint and the calendar day of the call. No rows: the
 * evidence is read again with today's permissions when the person opens it (E1).
 */
export interface Evidence {
  tool: (typeof SPUR_WERKZEUGE)[number];
  args: Record<string, unknown>;
  /** Hit count at the time of the answer; `null` for a trace written before ADR 0600. */
  total: number | null;
  fingerprint: string | null;
  /** Calendar day of the call (`YYYY-MM-DD`) — relative date values resolve against it (L3). */
  day: string;
}

/** At most this many pieces of evidence per answer — as many as a trace has steps. */
export const EVIDENCE_MAX = SPUR_MAX_SCHRITTE;

/**
 * From the trace rows of a run the evidence: successful readers only, at most eight, in the order
 * of the calls (pure). **Every distinct reading is a piece of evidence** — unlike `spurAus`, which
 * keeps the last call per target: three questions to the same view with different filters are
 * three readings the answer may rest on (spike V3). Only a word-for-word repetition collapses —
 * and a reading **without hits** that the run followed with another reading of the same target
 * with hits: that was an attempt the model corrected (spike V1, three empty entries before the
 * one that counted). An empty reading without such a follow-up stays: “none” is an answer too.
 */
export function evidenceFrom(
  rows: ReadonlyArray<{
    tool: string;
    args: unknown;
    total: number | null;
    abdruck: string | null;
    day: string;
  }>
): Evidence[] {
  const out: Array<Evidence & { target: string }> = [];
  for (const row of rows) {
    const tool = SPUR_WERKZEUGE.find((w) => row.tool === w);
    if (!tool || !row.args || typeof row.args !== 'object' || Array.isArray(row.args)) continue;
    const args = row.args as Record<string, unknown>;
    const target = `${tool}|${JSON.stringify(args)}`;
    const before = out.findIndex((e) => e.target === target);
    if (before >= 0) out.splice(before, 1);
    out.push({ tool, args, total: row.total, fingerprint: row.abdruck, day: row.day, target });
  }
  const korrigiert = (e: Evidence, i: number): boolean =>
    e.total === 0 &&
    out
      .slice(i + 1)
      .some(
        (spaeter) =>
          targetOf(spaeter.tool, spaeter.args) === targetOf(e.tool, e.args) &&
          (spaeter.total ?? 0) > 0
      );
  return out
    .filter((e, i) => !korrigiert(e, i))
    .slice(-EVIDENCE_MAX)
    .map(({ target: _target, ...e }) => e);
}

/** The evidence of a run, read from its trace — the day of the call in the instance's time zone. */
export async function evidenceOfRun(
  runId: string,
  person: string,
  timeZone: string
): Promise<Evidence[]> {
  const { rows } = await pool.query<{
    tool: string;
    args: Record<string, unknown>;
    total: number | null;
    abdruck: string | null;
    day: string;
  }>(
    `SELECT tool, args, total, abdruck, to_char(am AT TIME ZONE $3, 'YYYY-MM-DD') AS day
       FROM app.lauf_spur WHERE run_id = $1 AND person = $2 ORDER BY id`,
    [runId, person, timeZone]
  );
  return evidenceFrom(rows);
}
