import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';

import { AppError } from '../middleware/error-handler.js';
import { legeRoutineAn, spurDesLaufs, TAKTE } from '../services/heute/routinen.js';
import { legtNurVor } from './action-tools.js';
import { auditMcpCall } from './audit.js';
import type { McpClient } from './client.js';
import { mcpError, mcpJson, type McpResult } from './opt-in.js';

/**
 * **The assistant proposes a routine** (ADR 0572). "Do this every week" after a successful
 * conversation: `apps_propose_routine` creates a routine in the state **proposed**. Its trace is
 * what the assistant has read **in this run** with `apps_query_records`/`apps_query_view` — from
 * the tool trace, not from a retelling by the model (I7). Only the person can switch it on, on
 * "Heute" (Today) (ADR 0448).
 *
 * Only via the account on behalf of someone, only with a person. For Core "proposing" ("vorlegend", `morfira/vorlage`, Core
 * ADR-104/105): no approval of its own, the confirmation does not taint.
 */
export async function proposeRoutineTool(
  input: {
    titel: string;
    beschreibung: string;
    takt: (typeof TAKTE)[number];
    wochentag?: number;
    monatstag?: number;
    stunde?: number;
  },
  client: McpClient
): Promise<McpResult> {
  if (!legtNurVor(client) || !client.person) {
    return mcpError('Only the personal assistant proposes routines to its person.');
  }
  const runId = client.lauf?.runId;
  const spur = runId ? await spurDesLaufs(runId, client.person) : [];
  if (spur.length === 0) {
    return mcpError(
      'You have not read any data in this run yet. Read it first with apps_query_records or ' +
        'apps_query_view — with relative date values (today, week_start, month_start …) so that the ' +
        'query holds on every day — and propose the routine afterwards.'
    );
  }
  try {
    const r = await legeRoutineAn(
      client.person,
      {
        titel: input.titel,
        wortlaut: input.beschreibung,
        takt: input.takt,
        wochentag: input.wochentag,
        monatstag: input.monatstag,
        stunde: input.stunde,
      },
      {
        quelle: 'assistent',
        stand: 'vorgeschlagen',
        spur,
        auftrag: client.lauf?.auftrag ?? null,
      }
    );
    await auditMcpCall(client, {
      tool: 'apps_propose_routine',
      action: 'mcp_write',
      object: `Routine ${r.id} (vorgeschlagen, ${spur.length} Abfragen)`,
      rows: 1,
    });
    return mcpJson({
      routineId: r.id,
      status: 'vorgeschlagen',
      abfragen: spur.length,
      hinweis:
        'Proposed. The person sees it on their page "Today" under "Routines" (German interface: ' +
        '"Heute" → "Routinen") with what it would report today, and switches it on there ' +
        'themselves. Nothing is switched on yet. If the person also asked for the data itself, ' +
        'give it to them in your reply.',
    });
  } catch (err) {
    if (err instanceof AppError) return mcpError(err.message);
    throw err;
  }
}

export function registerRoutineTool(server: McpServer, client: McpClient): void {
  if (!legtNurVor(client)) return;
  server.registerTool(
    'apps_propose_routine',
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      // Like apps_propose_action (Core ADR-104/105): no Core approval of its own; Core believes the
      // marker only from the server on behalf of someone (Morfira).

      _meta: { 'morfira/vorlage': true },
      description:
        'Proposes a routine to the person ("do this every week"): at the time Morfira then repeats ' +
        'exactly the queries you made in THIS run with apps_query_records/apps_query_view, ' +
        'without a model, and only reports when the result changes. Write date values in them ' +
        'relative (today, today+7, week_start, month_start-1m …). The person switches it on ' +
        'themselves; you do not. "beschreibung": what the routine checks, in one sentence. ' +
        '"wochentag": 1 = Monday … 7 = Sunday (weekly only); "monatstag": 1–28 (monthly only); ' +
        '"stunde": 0–23, default 7. Write "titel" and "beschreibung" in the person\'s language.',
      inputSchema: {
        titel: z.string().min(1).max(120).describe('short name, e.g. "Overdue invoices"'),
        beschreibung: z.string().min(1).max(1000).describe('what the routine checks'),
        takt: z.enum(TAKTE),
        wochentag: z.number().int().min(1).max(7).optional(),
        monatstag: z.number().int().min(1).max(28).optional(),
        stunde: z.number().int().min(0).max(23).optional(),
      },
    },
    async (a) =>
      proposeRoutineTool(
        {
          titel: a.titel,
          beschreibung: a.beschreibung,
          takt: a.takt,
          ...(a.wochentag !== undefined ? { wochentag: a.wochentag } : {}),
          ...(a.monatstag !== undefined ? { monatstag: a.monatstag } : {}),
          ...(a.stunde !== undefined ? { stunde: a.stunde } : {}),
        },
        client
      )
  );
}
