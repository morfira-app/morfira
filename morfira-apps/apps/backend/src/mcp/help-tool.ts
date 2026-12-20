import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';
import { HELP_CATEGORIES } from '@morfira/zod-schemas';

import { findHelpDoc, helpLanguage, listHelpDocs } from '../services/help.js';
import { betriebsSprache } from '../services/texte/index.js';
import { mcpJson, mcpText, mcpError, type McpResult } from './opt-in.js';

/**
 * Help system as an MCP knowledge source (ADR 0060): gives external agents the same curated
 * building-block knowledge as the HelpDialog and the builder agent — the index (categories/types/titles)
 * or the full Markdown of a type, read from `app.help_doc` (also contains admin edits).
 *
 * Deliberately WITHOUT per-app opt-in (`resolveOptInApp`): the help is platform documentation without
 * app reference and without instance data — there is no app on which an opt-in could hang. The
 * token gate of the `/mcp` route (ADR 0042) applies unchanged.
 *
 * Language (Mehrsprachigkeit AP6): `language` names the one to read in; without it the instance's
 * (`betriebsSprache`) — an external agent works for no person whose choice we could know. A topic
 * without a version in that language comes in the other one; the index names each entry's `lang`.
 */

// ── Tool handlers (testable on their own) ────────────────────────────────────

export async function helpTool(input: {
  category?: string;
  type?: string;
  language?: string;
}): Promise<McpResult> {
  const lang = helpLanguage(input.language ?? betriebsSprache());
  if (input.category && input.type) {
    const row = await findHelpDoc(input.category, input.type, lang);
    if (!row) {
      return mcpError(
        `No help for ${input.category}/${input.type} — apps_help without arguments lists all types.`
      );
    }
    return mcpText(row.content_md);
  }

  // Index: all types (optionally narrowed to one category), grouped per category.
  const rows = (await listHelpDocs(lang)).filter(
    (r) => !input.category || r.category === input.category
  );
  const index: Record<string, Array<{ type: string; title: string; lang: string }>> = {};
  for (const r of rows) {
    (index[r.category] ??= []).push({ type: r.type_key, title: r.title, lang: r.lang });
  }
  return mcpJson(index);
}

// ── Registration on the MCP server ───────────────────────────────────────────

export function registerHelpTool(server: McpServer): void {
  server.registerTool(
    'apps_help',
    {
      // Pure documentation — read-only (audit S-07: without this declaration Core demands an
      // approval before an agent may read the help).
      annotations: { readOnlyHint: true },
      // ADR 0567 / Core ADR-105: a catalog with texts from the managers, no data — its result
      // does not taint the run in Core. Core believes that only the server on behalf of someone (Morfira).
      _meta: { 'morfira/katalog': true },
      description:
        'Documentation of the Morfira building blocks (page elements, action steps, report blocks, ' +
        'workflow steps): without arguments the type index, with category+type the full help of a ' +
        'type (configuration keys, valid JSON examples, limits, pitfalls). Call it before ' +
        'configuring a building block.',
      inputSchema: {
        category: z.enum(HELP_CATEGORIES).optional().describe('building block category'),
        type: z.string().optional().describe('type key, e.g. "kpi" or "send_email"'),
        language: z
          .string()
          .regex(/^[a-z]{2}$/)
          .optional()
          .describe(
            'Language of the help, e.g. "de" or "en" (default: the instance language). A topic without a version in it comes in the other language.'
          ),
      },
    },
    async (args) => {
      const input: Parameters<typeof helpTool>[0] = {};
      if (args.category !== undefined) input.category = args.category;
      if (args.type !== undefined) input.type = args.type;
      if (args.language !== undefined) input.language = args.language;
      return helpTool(input);
    }
  );
}
