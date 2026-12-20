/**
 * **The outline of Whole instance › Benachrichtigungen** (notifications; ADR 0465) —
 * a mixed entry (ADR 0461): tabs of the apps and pages of the Core administration in **one**
 * bar, like “Betrieb” (`betrieb-gliederung.ts`) and “KI-Modelle” (`ki-modelle-gliederung.ts`).
 *
 * - **Empfänger & Alarme** (apps): the recipient list of the operations alarms, test mail, operator and the
 *   thresholds — until ADR 0465 a box under “Betrieb › Selbstüberwachung”.
 * - **Wer bekommt was?** (apps): a read-only overview across both worlds.
 * - **Kanäle im Core**, **Event-Regeln** (pages of the bundle, location from `BESTANDTEIL_SEITEN_ORTE`). The
 *   channels are deprecated for mail — Morfira delivers Core's events itself (E6 a).
 *
 * The “Kontakte” page is dropped (no dispatch read it, F4); its old address leads to “Empfänger & Alarme”.
 */

/** The apps' tabs in “Benachrichtigungen” — one component each in `AdminBenachrichtigungenPage`. */
export type BenachrichtigungsReiter = 'empfaenger' | 'wer-bekommt-was';

/** The i18n key of the name per app tab. */
export const BENACHRICHTIGUNGS_REITER_TITEL: Readonly<Record<BenachrichtigungsReiter, string>> = {
  empfaenger: 'benachrichtigungen.reiter.empfaenger',
  'wer-bekommt-was': 'benachrichtigungen.reiter.werBekommtWas',
};

/**
 * All tabs in display order — tabs of the apps or locations of a built-in part (entry
 * `notifications`). “Empfänger & Alarme” first: the operations check jumps there on
 * `alarmEmpfaenger`, and without recipients nothing arrives.
 */
export const BENACHRICHTIGUNGS_REITER: readonly string[] = [
  'empfaenger',
  'wer-bekommt-was',
  'channels',
  'event-rules',
];

/** Is the key an app tab in “Benachrichtigungen” (and not a location of a built-in part)? */
export function istBenachrichtigungsReiter(key: string): key is BenachrichtigungsReiter {
  return Object.prototype.hasOwnProperty.call(BENACHRICHTIGUNGS_REITER_TITEL, key);
}
