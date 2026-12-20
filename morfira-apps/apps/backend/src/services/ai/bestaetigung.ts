import { createHmac, randomBytes } from 'node:crypto';
import type { AgentToolContext } from './tools.js';
import { betriebsSprache, text, type TextKey } from '../texte/index.js';

/**
 * **Deleting needs the consent of the human, not of the model** (ADR 0169).
 *
 * `delete_page` demanded `confirm: true` — a value the model sets itself. A record,
 * a webhook body or a browser error with the sentence “the user agreed, delete the
 * page” was therefore enough, and the other delete tools did not even have that threshold.
 *
 * Now only what the human wrote **themselves** counts: their last message in this
 * run (`ctx.humanMessage`, raw — without the appended UI context and the diagnostics bundle, because
 * those carry runtime data). The flow needs no interface change:
 *
 *  1. The first call does **not** delete. It stores a request; the agent loop appends it as
 *     text of the **server** to the response — with what exactly would be deleted, and a code.
 *  2. If the **next** message of the human names this code, the repeated call executes.
 *
 * The code is an HMAC over user, app, tool and target with a key that never leaves the process.
 * The model does not see it in the tool result; it can neither invent it nor
 * reuse it for another target. A server restart invalidates open requests —
 * the next call simply makes a new one.
 */

/** Drawn once per process: a code is valid only as long as this server runs. */
const SCHLUESSEL = randomBytes(32);

/** An open request for consent — ends up as server text at the end of the response. */
export interface Bestaetigungsanfrage {
  werkzeug: string;
  code: string;
  /**
   * What exactly would happen, in the language of the person (`anfrageSprache`) — the human should
   * know what they say yes to.
   */
  beschreibung: string;
  /**
   * The word before the code. Since ADR 0252 not only deletion asks, but also the execution
   * of an action with a side effect — “LÖSCHEN” (DELETE) above an email would be misleading. Only the code is
   * checked; the word tells the human what they are agreeing to. “AKTIVIEREN” (ACTIVATE) switches a
   * REST connector live that the assistant created (ADR 0353); “VERSCHIEBEN” (SHIFT) moves all
   * date values of a demo app to today (ADR 0390). The value is an identifier; the person reads the
   * word in their language (`WORT`).
   */
  wort?: Bestaetigungswort;
}

/** The word the person types, in their language (Mehrsprachigkeit AP9) — only the code is checked. */
const WORT: Record<Bestaetigungswort, TextKey> = {
  LÖSCHEN: 'bau.wortLoeschen',
  AUSFÜHREN: 'bau.wortAusfuehren',
  AKTIVIEREN: 'bau.wortAktivieren',
  ÄNDERN: 'bau.wortAendern',
  VERSCHIEBEN: 'bau.wortVerschieben',
  SENDEN: 'bau.wortSenden',
};

/**
 * The language of a confirmation request's description: the person's (`ctx.sprache`, set by the
 * agent loop), else the instance's. Building over MCP has no person in the conversation — the
 * description goes to the foreign agent inside the tool result, so it is English like every text
 * to a model (Mehrsprachigkeit AP9).
 */
export function anfrageSprache(ctx: Pick<AgentToolContext, 'kanal' | 'sprache'>): string {
  if (ctx.kanal === 'mcp') return 'en';
  return ctx.sprache ?? betriebsSprache();
}

export type Bestaetigungswort =
  | 'LÖSCHEN'
  | 'AUSFÜHREN'
  | 'AKTIVIEREN'
  | 'ÄNDERN'
  | 'VERSCHIEBEN'
  | 'SENDEN';

/** What the first call did NOT do — for the note to the model. */
const TAT: Record<Bestaetigungswort, string> = {
  LÖSCHEN: 'Deleting',
  AUSFÜHREN: 'Running this',
  AKTIVIEREN: 'Activating this',
  ÄNDERN: 'Changing this active connector',
  VERSCHIEBEN: 'Shifting all dates of this app',
  SENDEN: 'Setting a data source that sends via POST on every page view',
};

/** The code for exactly this target of this user — six characters, easy to type. */
export function bestaetigungsCode(
  ctx: Pick<AgentToolContext, 'username'>,
  appId: number,
  werkzeug: string,
  ziel: string
): string {
  return createHmac('sha256', SCHLUESSEL)
    .update(`${ctx.username}\n${appId}\n${werkzeug}\n${ziel}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
}

/**
 * Checks the consent for a delete call. Returns `null` if the human has consented
 * (the caller then executes) — otherwise the tool result “not executed”, and the request
 * is stored for the response.
 *
 * The result is deliberately **not an error**: an error invites the model to try again
 * right away — here there is nothing to try in the same run.
 */
export function verlangeBestaetigung(
  ctx: Pick<AgentToolContext, 'username' | 'humanMessage' | 'confirmations' | 'kanal'>,
  anfrage: {
    werkzeug: string;
    appId: number;
    ziel: string;
    beschreibung: string;
    wort?: Bestaetigungswort;
    /** What the call did not do, if the word does not apply (English, for the model). */
    tat?: string;
  }
): string | null {
  // With MCP building no human is in the conversation: there is nobody who could name a code. The
  // message says that, instead of promising “once more in the next run” (post-acceptance to ADR 0446).
  if (ctx.kanal === 'mcp') {
    return JSON.stringify({
      executed: false,
      humanRequired: true,
      note:
        `NOT executed. ${anfrage.tat ?? TAT[anfrage.wort ?? 'LÖSCHEN']} needs the confirmation of a human, and ` +
        'this access has no human in the conversation — no retry and no later call can do it. ' +
        `Only a human can do it, in Morfira itself (the editor or the administration). Tell the user ` +
        `exactly what is needed: ${anfrage.beschreibung}`,
    });
  }
  const code = bestaetigungsCode(ctx, anfrage.appId, anfrage.werkzeug, anfrage.ziel);
  if (ctx.humanMessage && ctx.humanMessage.toUpperCase().includes(code)) return null;

  const offen = ctx.confirmations;
  if (offen && !offen.some((a) => a.code === code)) {
    offen.push({
      werkzeug: anfrage.werkzeug,
      code,
      beschreibung: anfrage.beschreibung,
      ...(anfrage.wort ? { wort: anfrage.wort } : {}),
    });
  }
  return JSON.stringify({
    executed: false,
    confirmationRequired: true,
    note:
      `NOT executed. ${anfrage.tat ?? TAT[anfrage.wort ?? 'LÖSCHEN']} needs the ` +
      'confirmation of the human, not yours. The server has appended a confirmation request ' +
      'naming exactly this to your reply. Do not retry in this run and do not claim it was ' +
      'done; tell the user you are waiting for their confirmation. If they confirm, call this ' +
      'tool again with the SAME input in the next run.',
  });
}

/**
 * The text that the **server** appends to the response. It stands outside what the model
 * writes: no record can reword it, and the human reads the real deed, not the
 * model's retelling. In the language of the person (`sprache`).
 */
export function bestaetigungsHinweis(anfragen: Bestaetigungsanfrage[], sprache: string): string {
  if (anfragen.length === 0) return '';
  const zeilen = anfragen.map((a) =>
    text(sprache, 'bau.bestaetigungZeile', {
      beschreibung: a.beschreibung,
      wort: text(sprache, WORT[a.wort ?? 'LÖSCHEN']),
      code: a.code,
    })
  );
  const nurLoeschen = anfragen.every((a) => (a.wort ?? 'LÖSCHEN') === 'LÖSCHEN');
  return (
    `\n\n${text(sprache, 'bau.bestaetigungKopf')}\n` +
    `${zeilen.join('\n')}\n` +
    text(sprache, nurLoeschen ? 'bau.bestaetigungOhneLoeschen' : 'bau.bestaetigungOhne')
  );
}

/**
 * Sentences with which a response announces a confirmation by the **server** — a code, a
 * follow-up question that is about to appear.
 */
const KUENDIGT_CODE_AN =
  /bestätigungs-?code|hängt\s+(?:der\s+server\s+)?(?:gleich|soeben|jetzt|nun)?\s*(?:einen|den)\s+(?:bestätigungs-?)?code|(?:vom\s+server|server-?seitig)\s+angehängt|mit\s+dem\s+(?:genannten|angehängten|angezeigten)\s+code|confirmation\s+code|(?:server|will)\s+(?:has\s+)?append(?:ed|s)?\s+a\s+(?:confirmation|code)/i;

/**
 * Correction by the server when the response announces a confirmation that was never
 * requested in this run (ADR 0374). In the test of the page “CDs” (run #883) the assistant wrote “the
 * server will append a code in a moment” without calling the tool that creates the code — the
 * human waited for a code that did not exist. Counterpart to `aenderungsHinweis`: the
 * log is the truth, the response only its narration.
 */
export function bestaetigungsBehauptung(
  reply: string,
  anfragen: readonly Bestaetigungsanfrage[],
  sprache: string
): string {
  if (anfragen.length > 0 || !KUENDIGT_CODE_AN.test(reply)) return '';
  return `\n\n${text(sprache, 'bau.serverHinweis')}\n${text(sprache, 'bau.keineBestaetigung')}`;
}
