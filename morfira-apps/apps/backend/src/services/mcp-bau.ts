import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import { mcpTraeger, type McpClient } from '../mcp/client.js';
import { exportApp } from './app-transfer.js';
import { createAppVersionFromSnapshot } from './app-versioning.js';
import { diffAppBundles, type BuildDiff } from './ai/build-diff.js';
import { finishAiRun, startAiRun, type AiRunToolCall } from './ai/ai-runs.js';
import { BAU_VON_AUSSEN_PROMPT } from './aufsicht.js';
import { bauenErlaubt } from './instance-settings.js';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * **Building from outside** (ADR 0427) — the bracket around a build
 * that a foreign agent carries out over many stateless MCP calls.
 *
 * The admin assistant builds in **one** request: create the run, record the state beforehand, tools,
 * diff, checkpoint (`routes/admin/ops.ts`, `buildWithGuardrailsInner`). A foreign agent sends twenty
 * individual calls instead. The **build session** groups them (E32): the first modifying call in an
 * app opens it — with a run (`ai_run`) and a checkpoint — and every further one attaches to it.
 * `build_finish` checks and closes; if the agent forgets that, it closes by itself after
 * {@link BAU_RUHE_MINUTEN} minutes of idle time. So even a forgotten end stays a closed run with a
 * way back.
 */

/** After this much idle time a build session counts as ended (E32). */
export const BAU_RUHE_MINUTEN = 30;

/** A session remembers no more calls than this — a log is not a recording. */
const MAX_AUFRUFE = 200;

/** Inputs longer than this appear shortened in the log (a table definition is large). */
const MAX_EINGABE = 4000;

export interface BauSitzung {
  id: number;
  runId: number | null;
  checkpointId: number | null;
}

/**
 * May this session give an access the build grant (ADR 0427, E30)? Only an instance admin, only for
 * themselves and only with the `mcp.bauen` switch. The level comes from the **session** — without it
 * it is unknown for OIDC and LDAP (P5); so the grant is set here and never guessed.
 */
export async function bauFreigabePruefen(auth: { isAdmin?: boolean }): Promise<void> {
  if (!auth.isAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only instance admins can allow building from outside.'
    ).withMessageKey('serverErrors.mcpBau.adminsOnly');
  }
  if (!(await bauenErlaubt())) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Building from outside is turned off on this instance.'
    ).withMessageKey('serverErrors.mcpBau.disabled');
  }
}

/** A call as the session records it — with a shortened input. */
export function aufrufFuerProtokoll(call: AiRunToolCall): AiRunToolCall {
  const text = JSON.stringify(call.input ?? null);
  return text.length > MAX_EINGABE
    ? { ...call, input: `[truncated: ${text.length} characters]` }
    : call;
}

/**
 * The open build session of this access in this app — or a new one. A session that has been idle
 * longer than {@link BAU_RUHE_MINUTEN} is closed first: the next call starts a new run with a new
 * checkpoint instead of attaching to an old state.
 */
export async function sitzungOeffnen(client: McpClient, appId: number): Promise<BauSitzung> {
  if (client.id == null || !client.person) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Building from outside only works with a personal access.'
    ).withMessageKey('serverErrors.mcpBau.personalAccessOnly');
  }
  const ruhend = await pool.query<{ id: number }>(
    `SELECT id FROM app.mcp_bau_sitzung
      WHERE zugang_id = $1 AND app_id = $2 AND geschlossen IS NULL
        AND zuletzt < now() - make_interval(mins => $3)`,
    [client.id, appId, BAU_RUHE_MINUTEN]
  );
  for (const r of ruhend.rows) await sitzungSchliessen(r.id, 'ruhe');

  const offen = await offeneSitzung(client.id, appId);
  if (offen) return offen;

  // Run and checkpoint **before** the first tool — as with the assistant (ADR 0120, 0041).
  const runId = await startAiRun({
    appId,
    username: client.person,
    kind: 'builder',
    prompt: `${BAU_VON_AUSSEN_PROMPT} (${mcpTraeger(client)})`,
    budget: 0,
  });
  const vorher = await exportApp(appId);
  const ts = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const checkpoint = await createAppVersionFromSnapshot(
    appId,
    vorher,
    `⟳ Vor Bau von außen ${ts}`,
    `Automatischer Checkpoint vor einem Bau über MCP (${mcpTraeger(client)}, ADR 0427).`,
    client.person
  );
  const neu = await pool.query<{ id: number }>(
    `INSERT INTO app.mcp_bau_sitzung (zugang_id, app_id, run_id, checkpoint_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING RETURNING id`,
    [client.id, appId, runId, checkpoint.id]
  );
  const id = neu.rows[0]?.id;
  if (id != null) return { id, runId, checkpointId: checkpoint.id };

  // Two first calls at the same time: the other one won. Discard our run and checkpoint.
  await pool.query('DELETE FROM app.application_version WHERE id = $1', [checkpoint.id]);
  await finishAiRun(runId, { durationMs: 0, stopReason: 'doppelt' });
  const andere = await offeneSitzung(client.id, appId);
  if (!andere) {
    throw new AppError(409, 'CONFLICT', 'Build session could not be opened.').withMessageKey(
      'serverErrors.mcpBau.sessionNotOpened'
    );
  }
  return andere;
}

async function offeneSitzung(zugangId: number, appId: number): Promise<BauSitzung | null> {
  const r = (
    await pool.query<{ id: number; run_id: number | null; checkpoint_id: number | null }>(
      `UPDATE app.mcp_bau_sitzung SET zuletzt = now()
        WHERE zugang_id = $1 AND app_id = $2 AND geschlossen IS NULL
        RETURNING id, run_id, checkpoint_id`,
      [zugangId, appId]
    )
  ).rows[0];
  return r ? { id: r.id, runId: r.run_id, checkpointId: r.checkpoint_id } : null;
}

/** Attaches a call to the session — capped, never throwing (a log does not topple a build). */
export async function aufrufMerken(sitzungId: number, call: AiRunToolCall): Promise<void> {
  try {
    await pool.query(
      `UPDATE app.mcp_bau_sitzung
          SET aufrufe = CASE WHEN jsonb_array_length(aufrufe) < $3 THEN aufrufe || $2::jsonb
                             ELSE aufrufe END,
              zuletzt = now()
        WHERE id = $1`,
      [sitzungId, JSON.stringify([aufrufFuerProtokoll(call)]), MAX_AUFRUFE]
    );
  } catch (err) {
    logger.warn({ err }, 'mcp_bau_sitzung: Aufruf nicht gemerkt');
  }
}

export interface Abschluss {
  runId: number | null;
  appId: number | null;
  diff: BuildDiff | null;
  /** Version of the checkpoint — `null` if nothing changed (then it is discarded). */
  checkpointVersion: number | null;
  aufrufe: number;
}

/**
 * Closes a session **once** (the condition `geschlossen IS NULL` is in the `UPDATE`) and fills in the
 * run: tools, duration, reason, checkpoint. If nothing changed, the checkpoint is discarded — a
 * version without a difference is noise in the version list.
 */
export async function sitzungSchliessen(
  sitzungId: number,
  schluss: 'fertig' | 'ruhe' | 'entzogen'
): Promise<Abschluss | null> {
  const row = (
    await pool.query<{
      run_id: number | null;
      app_id: number | null;
      checkpoint_id: number | null;
      aufrufe: AiRunToolCall[];
      begonnen: Date;
    }>(
      `UPDATE app.mcp_bau_sitzung SET geschlossen = now(), schluss = $2
        WHERE id = $1 AND geschlossen IS NULL
        RETURNING run_id, app_id, checkpoint_id, aufrufe, begonnen`,
      [sitzungId, schluss]
    )
  ).rows[0];
  if (!row) return null;

  let diff: BuildDiff | null = null;
  let checkpointVersion: number | null = null;
  let checkpointId = row.checkpoint_id;
  if (row.app_id != null && checkpointId != null) {
    try {
      const cp = (
        await pool.query<{ version: number; snapshot: AppBundle }>(
          'SELECT version, snapshot FROM app.application_version WHERE id = $1',
          [checkpointId]
        )
      ).rows[0];
      if (cp) {
        diff = diffAppBundles(cp.snapshot, await exportApp(row.app_id));
        if (diff.hasChanges) {
          checkpointVersion = cp.version;
        } else {
          await pool.query('DELETE FROM app.application_version WHERE id = $1', [checkpointId]);
          checkpointId = null;
        }
      }
    } catch (err) {
      // The app has been deleted in the meantime, or the export fails: the run is closed anyway.
      logger.warn({ err }, 'mcp_bau_sitzung: Diff beim Schließen nicht möglich');
    }
  }
  const aufrufe = Array.isArray(row.aufrufe) ? row.aufrufe : [];
  await finishAiRun(row.run_id, {
    iterations: aufrufe.length,
    toolCalls: aufrufe,
    durationMs: Date.now() - new Date(row.begonnen).getTime(),
    stopReason: schluss,
    reply: diff ? diffText(diff) : DIFF_WORTE.de.nichts,
    ...(checkpointId != null ? { checkpointId } : {}),
  });
  return { runId: row.run_id, appId: row.app_id, diff, checkpointVersion, aufrufe: aufrufe.length };
}

/** Close the open session of an access in an app — `null` if none was open. */
export async function sitzungBeenden(zugangId: number, appId: number): Promise<Abschluss | null> {
  const r = await pool.query<{ id: number }>(
    `SELECT id FROM app.mcp_bau_sitzung
      WHERE zugang_id = $1 AND app_id = $2 AND geschlossen IS NULL`,
    [zugangId, appId]
  );
  const id = r.rows[0]?.id;
  return id == null ? null : sitzungSchliessen(id, 'fertig');
}

/**
 * The words of {@link diffText} per language. The agent reads English (Mehrsprachigkeit AP9); the
 * run's stored reply stays German — Oversight shows it to the person as the build's summary, and a
 * stored text keeps the language it was written in (ADR 0592, open point AP4e).
 */
const DIFF_WORTE = {
  de: {
    nichts: 'Keine Änderung festgestellt.',
    seiten: 'Seiten',
    elemente: 'Elemente',
    tabellen: 'Tabellen',
    aktionen: 'Aktionen',
    berichte: 'Berichte',
    variablen: 'Variablen',
    connectoren: 'Connectoren',
  },
  en: {
    nichts: 'No change found.',
    seiten: 'Pages',
    elemente: 'Elements',
    tabellen: 'Tables',
    aktionen: 'Actions',
    berichte: 'Reports',
    variablen: 'Variables',
    connectoren: 'Connectors',
  },
} as const;

/**
 * What changed, one line per kind — for the run log (`de`) and the reply to the agent (`en`).
 */
export function diffText(d: BuildDiff, sprache: keyof typeof DIFF_WORTE = 'de'): string {
  const w = DIFF_WORTE[sprache];
  if (!d.hasChanges) return w.nichts;
  const teile: string[] = [];
  const art = (name: string, b: { added: string[]; changed: string[]; removed: string[] }) => {
    const z = [
      b.added.length ? `+${b.added.length} (${b.added.slice(0, 5).join(', ')})` : '',
      b.changed.length ? `~${b.changed.length} (${b.changed.slice(0, 5).join(', ')})` : '',
      b.removed.length ? `−${b.removed.length} (${b.removed.slice(0, 5).join(', ')})` : '',
    ].filter(Boolean);
    if (z.length) teile.push(`${name}: ${z.join(' ')}`);
  };
  art(w.seiten, d.pages);
  const e = d.elements;
  if (e.added + e.changed + e.removed > 0) {
    teile.push(`${w.elemente}: +${e.added} ~${e.changed} −${e.removed}`);
  }
  art(w.tabellen, d.collections);
  art(w.aktionen, d.actions);
  art(w.berichte, d.reports);
  art(w.variablen, d.variables);
  art(w.connectoren, d.connectors);
  return teile.join(' · ');
}

/**
 * Closes what should no longer be open: sessions after {@link BAU_RUHE_MINUTEN} minutes of idle time,
 * and sessions of an access that may no longer build (revoked, expired, switch off).
 */
export async function ruhendeSitzungenSchliessen(): Promise<number> {
  const schalter = await bauenErlaubt();
  const r = await pool.query<{ id: number; entzogen: boolean }>(
    `SELECT s.id,
            (NOT $2 OR c.revoked_at IS NOT NULL OR NOT c.is_active
             OR c.bauen_bis IS NULL OR c.bauen_bis <= now()) AS entzogen
       FROM app.mcp_bau_sitzung s JOIN app.mcp_client c ON c.id = s.zugang_id
      WHERE s.geschlossen IS NULL
        AND (s.zuletzt < now() - make_interval(mins => $1)
             OR NOT $2 OR c.revoked_at IS NOT NULL OR NOT c.is_active
             OR c.bauen_bis IS NULL OR c.bauen_bis <= now())`,
    [BAU_RUHE_MINUTEN, schalter]
  );
  for (const s of r.rows) await sitzungSchliessen(s.id, s.entzogen ? 'entzogen' : 'ruhe');
  return r.rows.length;
}

const INTERVALL_MS = 5 * 60_000;
let timer: NodeJS.Timeout | null = null;

/** Checks every five minutes whether build sessions need closing (E32). */
export function initBauSitzungsWaechter(): void {
  if (timer) return;
  timer = setInterval(() => {
    void ruhendeSitzungenSchliessen().catch((err: unknown) =>
      logger.warn({ err: String(err) }, 'Bau-Sitzungen: Durchgang gescheitert')
    );
  }, INTERVALL_MS);
  timer.unref?.();
}

export function stopBauSitzungsWaechter(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
