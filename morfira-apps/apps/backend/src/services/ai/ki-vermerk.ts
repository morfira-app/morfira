import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AI_MAIL_NOTICE_KEY, getInstanceSetting } from '../instance-settings.js';
import { KI_AUSFUEHRENDE } from '../records/ki-herkunft.js';
import { betriebsSprache, text } from '../texte/index.js';
import { aktuellerNachweis } from './cost-bearer.js';
import { KI_SCHRITTE } from './ki-nutzung.js';

/**
 * **A note at the end of e-mails an AI had a hand in** (ADR 0618, README limitation “what an AI writes
 * into … e-mails is not marked as AI text”, decision D10).
 *
 * A mail carries the note when
 *  - an assistant or a foreign agent executes the run that sends it (`ausfuehrend`), or
 *  - the action or workflow that sends it contains an AI step — anywhere in it, not only on the
 *    path this run took: the rule has to be one a business can read off the editor.
 *
 * The instance can switch the note off (`ai.mail_notice = off`); from the factory it is on. Mails
 * the product sends on its own behalf (alerts, the daily digest) never pass through here.
 */

/** Is the note switched on for this instance? */
export async function kiVermerkAn(): Promise<boolean> {
  return (await getInstanceSetting(AI_MAIL_NOTICE_KEY)) !== 'off';
}

/** Does this definition (action or workflow config) contain an AI step — at any depth? */
export function enthaeltKiSchritt(config: unknown): boolean {
  if (Array.isArray(config)) return config.some(enthaeltKiSchritt);
  if (!config || typeof config !== 'object') return false;
  const o = config as Record<string, unknown>;
  if (typeof o['type'] === 'string' && KI_SCHRITTE.has(o['type'])) return true;
  return Object.values(o).some(enthaeltKiSchritt);
}

/** Is the run that is sending right now executed by an assistant or a foreign agent? */
function vonKiAusgefuehrt(): boolean {
  return KI_AUSFUEHRENDE.includes(aktuellerNachweis().ausfuehrend ?? '');
}

async function definitionMitKi(tabelle: 'application_action' | 'workflow', ids: number[]) {
  if (ids.length === 0) return false;
  const res = await pool.query<{ config: unknown }>(
    `SELECT config FROM app.${tabelle} WHERE id = ANY($1)`,
    [ids]
  );
  return (res?.rows ?? []).some((r) => enthaeltKiSchritt(r.config));
}

/**
 * The note is an addition: if it cannot be determined (the definition cannot be read), the mail goes
 * out without it. A mail that fails because of its footnote would be the worse outcome.
 */
async function ohneAusfall(frage: () => Promise<boolean>): Promise<boolean> {
  try {
    return await frage();
  } catch (err) {
    logger.warn({ err }, 'AI note for an e-mail could not be determined — sent without it');
    return false;
  }
}

/**
 * Does a mail sent by this action run get the note? `actionIds` is the chain of actions being
 * executed (`StepContext.invokeStack`): an AI step in the calling action counts for the mail a
 * sub-action sends.
 */
export async function kiVermerkFuerAktion(actionIds: number[] | undefined): Promise<boolean> {
  return ohneAusfall(async () => {
    if (!(await kiVermerkAn())) return false;
    return vonKiAusgefuehrt() || (await definitionMitKi('application_action', actionIds ?? []));
  });
}

/** Does a mail sent by this workflow run get the note? */
export async function kiVermerkFuerWorkflow(workflowId: number): Promise<boolean> {
  return ohneAusfall(async () => {
    if (!(await kiVermerkAn())) return false;
    return vonKiAusgefuehrt() || (await definitionMitKi('workflow', [workflowId]));
  });
}

/** HTML text of the note: the characters that would end a text node, nothing else. */
function html(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The body with the note appended — in the instance's language: the recipient is outside, and the
 * person who triggered the run may read another language than the business writes in.
 */
export function mitKiVermerk(body: string, istHtml: boolean): string {
  const vermerk = text(betriebsSprache(), 'betrieb.mailKiVermerk');
  return istHtml
    ? `${body}\n<p style="color:#666;font-size:12px">${html(vermerk)}</p>`
    : `${body.replace(/\s+$/, '')}\n\n-- \n${vermerk}\n`;
}
