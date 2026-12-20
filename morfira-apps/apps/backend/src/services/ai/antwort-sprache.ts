import type { ContextTree } from '@morfira/types';
import { instanceDefaultLocale, normalizeLocale } from '../locale.js';

/**
 * **The answer language of a model** (Mehrsprachigkeit AP9). Every prompt, tool description and tool
 * result a model reads is English — one language for the model, stable across instances. What the
 * model writes for a person is in **that person's** language, and the prompt says so explicitly
 * ("Answer in German.") instead of "in the language of the question": a short or mixed question
 * does not tell the language, and an English prompt would pull the answer into English.
 *
 * The language comes from the person (`spracheVon(username)`, `resolveLocale(req)`) or, without
 * one, from the instance (`betriebsSprache()`). These helpers only turn a language code into the
 * sentence for the prompt — they never decide whose language it is.
 */

const NAMEN = new Intl.DisplayNames('en', { type: 'language' });

/**
 * Pure: the English name of a language code (`de` → `German`, `en-GB` → `English`). The backend
 * keeps no list of languages (ADR 0589) — `Intl` knows the names; an unknown code means English,
 * the language every instance can be addressed in.
 */
export function sprachName(sprache: string): string {
  const code = normalizeLocale(sprache);
  if (!code) return 'English';
  try {
    const name = NAMEN.of(code);
    return name && name.toLowerCase() !== code ? name : 'English';
  } catch {
    return 'English';
  }
}

/** Pure: the prompt sentence for an answer to a person — `Answer in German.` */
export function antwortIn(sprache: string): string {
  return `Answer in ${sprachName(sprache)}.`;
}

/**
 * Pure: the prompt sentence for content the model creates for people — labels, page titles,
 * help texts, notifications, summaries.
 */
export function inhalteIn(sprache: string): string {
  return `Write all labels and texts the user will see in ${sprachName(sprache)}.`;
}

/**
 * The language of a run from its context tree: `sys.LOCALE` (set from the request, ADR 0589),
 * otherwise the instance default — a scheduled run or a webhook has no person with a browser.
 */
export function spracheAusKontext(context: Pick<ContextTree, 'sys'> | undefined): string {
  return normalizeLocale(context?.sys?.LOCALE) ?? instanceDefaultLocale();
}
