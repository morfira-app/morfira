import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';

import { AppError } from '../middleware/error-handler.js';
import { legeAuswahlAn } from '../services/assistent-auswahl.js';
import { sprachName } from '../services/ai/antwort-sprache.js';
import { spracheVon } from '../services/texte/index.js';
import { legtNurVor } from './action-tools.js';
import { mcpError, mcpJson, type McpResult } from './opt-in.js';
import type { McpClient } from './client.js';

/**
 * **The assistant asks back — with fixed answers** (ADR 0580). If there are two customers named
 * Kaiser, a small model guesses; a clear follow-up question with buttons it gets right more
 * reliably. The tool stores the question with the run, the bar shows the answers as buttons, and a
 * click sends the chosen one as the next question.
 *
 * No effect apart from the storage: the tool is "proposing" ("vorlegend", `morfira/vorlage`, Core ADR-104),
 * so that Core creates no approval for it, and its confirmation does not taint.
 */

export async function askChoiceTool(
  input: { frage: string; antworten: string[] },
  client: McpClient
): Promise<McpResult> {
  if (!legtNurVor(client) || !client.person) {
    return mcpError('Only the personal assistant asks its person follow-up questions.');
  }
  const runId = client.lauf?.runId ?? null;
  if (!runId) return mcpError('Without a run id the follow-up question cannot be shown.');
  try {
    await legeAuswahlAn(client.person, runId, input.frage, input.antworten);
  } catch (err) {
    if (err instanceof AppError) return mcpError(err.message);
    throw err;
  }
  // The question is for the person: in their language (Mehrsprachigkeit AP9).
  const sprache = sprachName(await spracheVon(client.person));
  return mcpJson({
    status: 'gezeigt',
    hinweis:
      'The person sees the answers as buttons below your reply. Now ask the question in one ' +
      `sentence, in ${sprache}, and stop — do not guess any further. Their choice comes as the next message.`,
  });
}

export function registerChoiceTool(server: McpServer, client: McpClient): void {
  if (!legtNurVor(client)) return;
  server.registerTool(
    'apps_ask_choice',
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { 'morfira/vorlage': true },
      description:
        'Asks the person back when something is ambiguous — e.g. two customers with the same ' +
        'name, or unclear which order is meant. Give 2 to 5 short answers the person picks from ' +
        'by button (e.g. "Kaiser family, K-1012", "Kaiser Ltd, K-1031"). Then ask the question in ' +
        'one sentence and stop. Not for yes/no before an action — that is what the approval is for. ' +
        "Question and answers are shown to the person: write them in the person's language.",
      inputSchema: {
        frage: z.string().min(1).max(300).describe('The follow-up question in one sentence'),
        antworten: z
          .array(z.string().min(1).max(120))
          .min(2)
          .max(5)
          .describe('2 to 5 short answers, as the person would say them'),
      },
    },
    async ({ frage, antworten }) => askChoiceTool({ frage, antworten }, client)
  );
}
