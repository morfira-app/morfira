/**
 * **Server texts in German** — what reaches a person without passing through the browser: e-mail, push,
 * bell notifications, operations alerts, the handover, the language instruction of a model (ADR 0592).
 * Everything with a browser is translated in the frontend (ADR 0591); this catalog stays small.
 *
 * Keys are grouped by sender (`betrieb.…`, `heute.…`, `assistent.…`, `bau.…`, `budget.…`), one file each in `de/` and `en/`; placeholders `{{name}}` take raw values — numbers
 * and dates are formatted by the caller with `zahl`/`datum` in the recipient's language and region.
 * `en.ts` must have exactly the same keys (the type demands it) and the same placeholders (the guard
 * `server-texte.test.ts` checks them).
 */
import { ASSISTENT } from './de/assistent.js';
import { BAU } from './de/bau.js';
import { BETRIEB } from './de/betrieb.js';
import { BUDGET } from './de/budget.js';
import { HEUTE } from './de/heute.js';
import { INHALT } from './de/inhalt.js';
import { WISSEN } from './de/wissen.js';

/** One file per sender group — so the groups can be written side by side. */
export const DE = {
  ...BETRIEB,
  ...HEUTE,
  ...ASSISTENT,
  ...BAU,
  ...BUDGET,
  ...INHALT,
  ...WISSEN,
} as const;

export type TextKey = keyof typeof DE;
