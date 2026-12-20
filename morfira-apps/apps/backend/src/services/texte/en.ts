import type { TextKey } from './de.js';
import { ASSISTENT_EN } from './en/assistent.js';
import { BAU_EN } from './en/bau.js';
import { BETRIEB_EN } from './en/betrieb.js';
import { BUDGET_EN } from './en/budget.js';
import { HEUTE_EN } from './en/heute.js';
import { INHALT_EN } from './en/inhalt.js';
import { WISSEN_EN } from './en/wissen.js';

/** Server texts in English — the same keys as `de.ts` (ADR 0592). */
export const EN: Record<TextKey, string> = {
  ...BETRIEB_EN,
  ...HEUTE_EN,
  ...ASSISTENT_EN,
  ...BAU_EN,
  ...BUDGET_EN,
  ...INHALT_EN,
  ...WISSEN_EN,
};
