/**
 * **Recipes for the first agent** (Apps ADR 0595).
 *
 * Whoever builds an agent for the first time faces ten tabs and does not know which three entries
 * are enough. A recipe is a starting point for a typical case: role, working instructions, the
 * shape of the result and a sensible schedule. The guided setup creates an **ordinary** agent from
 * it — afterwards nothing ties it to the recipe, and the workspace edits it like any other.
 *
 * The definition of an agent lives in Core; a recipe is only the
 * text the setup sends there. It is code, not data: three cases that every small business has, not
 * a catalog somebody maintains.
 *
 * **What a model reads is English** (Core ADR-112): role and instructions are written in English
 * and Core names the answer language at runtime. Title, description and the example task are for
 * people — they live in the language files of the interface (`agenten.rezepte.<key>.*`).
 */

export interface AgentenRezept {
  /** Stable identifier — the interface finds its texts by it. */
  key: string;
  /** Suggested name of the agent (lowercase letters, digits, hyphen). */
  name: string;
  /** Role: who the agent is. */
  profile_md: string;
  /** Working instructions: how it proceeds. */
  playbook_md: string;
  /** Shape of the answer, where a workflow is to process it; empty = free text. */
  output_schema: Record<string, unknown>;
  /** A schedule that fits the case — a suggestion; a human switches it on. */
  cron: string;
  /** Without the tools of an app the recipe has nothing to read. */
  brauchtApp: boolean;
}

export const AGENTEN_REZEPTE: readonly AgentenRezept[] = [
  {
    key: 'mahnlauf',
    name: 'mahnwesen',
    profile_md:
      'You handle dunning for this business. You read open, overdue invoices through the tools ' +
      'of the app and draft one polite reminder per customer. You never send anything yourself.',
    playbook_md:
      '1. List the views and tables of the app and find the invoices.\n' +
      '2. Read the invoices that are open and past their due date. Look them up every time — ' +
      'never answer from memory: an invoice may have been paid since.\n' +
      '3. Group them by customer. For each customer write one reminder that names every overdue ' +
      'invoice with number, amount and due date. Polite on the first reminder, firmer after that.\n' +
      '4. Return the drafts. If there is nothing overdue, say so and return an empty list.\n' +
      'Do not invent customers, amounts or dates. If a value is missing, leave the invoice out ' +
      'and say which one.',
    output_schema: {
      type: 'object',
      properties: {
        reminders: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              customer: { type: 'string' },
              invoices: { type: 'string' },
              amount: { type: 'number' },
              text: { type: 'string' },
            },
            required: ['customer', 'text'],
          },
        },
      },
      required: ['reminders'],
    },
    cron: '0 7 * * 1',
    brauchtApp: true,
  },
  {
    key: 'bestellvorschlag',
    name: 'bestellung',
    profile_md:
      'You prepare purchase proposals for this business. You read stock levels and minimum ' +
      'stocks through the tools of the app and propose what to reorder. A human places the order.',
    playbook_md:
      '1. List the views and tables of the app and find articles, stock and suppliers.\n' +
      '2. Read every article whose stock is below its minimum stock. Look it up every time.\n' +
      '3. For each of them propose a quantity that brings the stock back to the minimum plus a ' +
      'reasonable reserve, and name the supplier if the data has one.\n' +
      '4. If the app offers an action for an order or an order proposal, propose it with ' +
      'apps_propose_action — never execute it. Otherwise return the list as text.\n' +
      'Do not invent articles, quantities or prices. If nothing is below minimum, say so.',
    output_schema: {},
    cron: '0 6 * * 1-5',
    brauchtApp: true,
  },
  {
    key: 'wochenbericht',
    name: 'wochenbericht',
    profile_md:
      'You write the weekly report of this business for the person who runs it: what happened ' +
      'this week, what is open, what needs a decision. Short, in plain words, numbers with ' +
      'their source.',
    playbook_md:
      '1. List the views and tables of the app.\n' +
      '2. Read what changed in the last seven days: new and finished orders, open invoices, ' +
      'overdue tasks — whatever this app keeps.\n' +
      '3. Write at most ten sentences in three parts: done, open, needs a decision. Name the ' +
      'view or table each number comes from.\n' +
      'Report only what you read. If a part has nothing, write that it has nothing.',
    output_schema: {},
    cron: '0 16 * * 5',
    brauchtApp: true,
  },
];
