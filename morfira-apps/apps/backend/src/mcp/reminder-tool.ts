import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';

import { AppError } from '../middleware/error-handler.js';
import { type NurWenn, ERINNERUNG_TEXT_MAX, legeAn } from '../services/heute/erinnerungen.js';
import { legtNurVor } from './action-tools.js';
import { auditMcpCall } from './audit.js';
import type { McpClient } from './client.js';
import { mcpError, mcpJson, type McpResult } from './opt-in.js';

/**
 * **The assistant reminds its person** (ADR 0571): `apps_create_reminder` creates a reminder **for
 * the person themselves** — only via the account on behalf of someone, never for anyone else, and
 * no effect except on their bell.
 *
 * If the run was tainted (Core ADR-102: it read data or notes), it becomes a
 * **suggestion**: it appears on "Heute" (Today) under "Vorgeschlagen" (Suggested) and only notifies once the person
 * accepts it. The wording of their task travels along (as with proposals, ADR 0562).
 *
 * For Core the tool is "proposing" ("vorlegend", `morfira/vorlage`, Core ADR-104): no Core
 * approval of its own, and its confirmation — only the values the model set itself — does not taint
 * (Core ADR-105, H12).
 */
export async function createReminderTool(
  input: {
    text: string;
    faellig: string;
    bezug?: { app: string; tabelle?: string; schluessel?: string };
    nurWenn?: NurWenn;
  },
  client: McpClient
): Promise<McpResult> {
  if (!legtNurVor(client) || !client.person) {
    return mcpError('Only the personal assistant creates reminders, and only for its person.');
  }
  const vorschlag = (client.lauf?.befleckt.length ?? 0) > 0;
  try {
    const e = await legeAn(client.person, {
      text: input.text,
      faellig: input.faellig,
      bezug: input.bezug ?? null,
      nurWenn: input.nurWenn ?? null,
      quelle: 'assistent',
      vorschlag,
      auftrag: client.lauf?.auftrag ?? null,
    });
    await auditMcpCall(client, {
      tool: 'apps_create_reminder',
      action: 'mcp_write',
      object: `Erinnerung ${e.id}${vorschlag ? ' (Vorschlag)' : ''}`,
      rows: 1,
    });
    return mcpJson({
      reminderId: e.id,
      faelligAm: e.faelligAm,
      ganztags: e.ganztags,
      status: vorschlag ? 'vorgeschlagen' : 'angelegt',
      hinweis: vorschlag
        ? 'Created as a suggestion because you read data or notes before: the person accepts it ' +
          'on the page "Today" under "Suggested" (German interface: "Heute" → "Vorgeschlagen"); ' +
          'until then it does not notify.'
        : "Created. At the time it notifies in the person's notification bell and then stays on " +
          '"Today" under "Due" (German interface: "Heute" → "Fällig") until the person completes it. ' +
          'The person can change or delete it there.',
    });
  } catch (err) {
    if (err instanceof AppError) return mcpError(err.message);
    throw err;
  }
}

export function registerReminderTool(server: McpServer, client: McpClient): void {
  if (!legtNurVor(client)) return;
  server.registerTool(
    'apps_create_reminder',
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      // Like apps_propose_action (Core ADR-104/105): Core creates no approval of its own — it believes the
      // marker only from the server on behalf of someone (Morfira).
      _meta: { 'morfira/vorlage': true },
      description:
        'Creates a reminder for the person themselves ("remind me on Friday about …"). At the time ' +
        'it notifies once in the person\'s notification bell and then stays on their page "Today" ' +
        'until they complete it. Only for the person you are talking to — never for others. "faellig" ' +
        "is a calendar day YYYY-MM-DD (notifies at the person's morning hour) or YYYY-MM-DD HH:MM in " +
        'their local time; work out "Friday" or "tomorrow" yourself. "bezug" optionally names the ' +
        'record it is about. "nurWenn" turns it into a follow-up with a condition ("but only if the ' +
        'offer is still open then"): at the time Morfira looks at the named field; if the condition ' +
        'no longer holds, it lapses without a notification. Read the key and the field name from the ' +
        'data beforehand — never guess one. Write "text" in the person\'s language.',
      inputSchema: {
        text: z
          .string()
          .min(1)
          .max(ERINNERUNG_TEXT_MAX)
          .describe("what to remind of, in the person's words"),
        faellig: z
          .string()
          .describe(
            "YYYY-MM-DD or YYYY-MM-DD HH:MM (the person's local time), e.g. 2026-12-04 09:00"
          ),
        bezug: z
          .object({
            app: z.string().describe('App-slug'),
            tabelle: z.string().optional(),
            schluessel: z.string().optional().describe('record_key of the record'),
          })
          .optional(),
        nurWenn: z
          .object({
            app: z.string().describe('App-slug'),
            tabelle: z.string().describe('table (collection)'),
            schluessel: z.string().describe('record_key of the record'),
            feld: z.string().describe('field name, e.g. status'),
            vergleich: z.enum(['gleich', 'ungleich']).default('gleich'),
            wert: z
              .string()
              .describe('the value at which the reminder still applies, e.g. Angebot'),
          })
          .optional()
          .describe('only remind if the field then still has (does not have) this value'),
      },
    },
    async ({ text, faellig, bezug, nurWenn }) =>
      createReminderTool(
        {
          text,
          faellig,
          ...(bezug
            ? {
                bezug: {
                  app: bezug.app,
                  ...(bezug.tabelle ? { tabelle: bezug.tabelle } : {}),
                  ...(bezug.schluessel ? { schluessel: bezug.schluessel } : {}),
                },
              }
            : {}),
          ...(nurWenn ? { nurWenn: { ...nurWenn, vergleich: nurWenn.vergleich ?? 'gleich' } } : {}),
        },
        client
      )
  );
}
