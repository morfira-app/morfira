import { ALARM_EMPFAENGER_MAX } from '@morfira/zod-schemas';

/**
 * **The recipient list of the operational alarms** (ADR 0465). Until
 * then there was exactly **one** address (`ops.alertEmail`, ADR 0047) — if that one person was out, nobody
 * noticed the alarm. Now a list in `ops.alertEmails` (JSON), created by migration 273 from the old
 * value. `ops.alertEmail` stays as a **mirror of the first entry**: an older backend
 * (rollback) keeps reading it and at least alerts this address.
 *
 * The list is read; if it is missing (an instance before migration 273, a test that only sets the
 * old form), the old address counts as the only entry.
 */

export const ALARM_EMPFAENGER_KEY = 'ops.alertEmails';
export const ALARM_EMAIL_ALT_KEY = 'ops.alertEmail';

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export function istAlarmAdresse(email: string): boolean {
  return EMAIL_RE.test(email) && email.length <= 254;
}

/** Pure: drop duplicate addresses (case-insensitive), drop empty ones, order stays. */
export function eindeutigeAdressen(adressen: readonly string[]): string[] {
  const gesehen = new Set<string>();
  const ergebnis: string[] = [];
  for (const roh of adressen) {
    const adresse = roh.trim();
    const schluessel = adresse.toLowerCase();
    if (!adresse || gesehen.has(schluessel)) continue;
    gesehen.add(schluessel);
    ergebnis.push(adresse);
  }
  return ergebnis;
}

/**
 * Pure: the list from the two settings. The new form (JSON list) wins; a broken
 * or foreign new form falls back to the old address — better the one address than none.
 */
export function parseAlarmEmpfaenger(neu: string | null, alt: string | null): string[] {
  if (neu !== null) {
    try {
      const wert = JSON.parse(neu) as unknown;
      if (Array.isArray(wert)) {
        return eindeutigeAdressen(wert.filter((v): v is string => typeof v === 'string')).filter(
          istAlarmAdresse
        );
      }
    } catch {
      // falls back to the old form
    }
  }
  const einzeln = alt?.trim() ?? '';
  return einzeln && istAlarmAdresse(einzeln) ? [einzeln] : [];
}

/** The recipient list — via the same reader as any other setting (replaced in tests). */
export async function leseAlarmEmpfaenger(
  getSetting: (key: string) => Promise<string | null>
): Promise<string[]> {
  const [neu, alt] = await Promise.all([
    getSetting(ALARM_EMPFAENGER_KEY),
    getSetting(ALARM_EMAIL_ALT_KEY),
  ]);
  return parseAlarmEmpfaenger(neu, alt);
}

/**
 * Pure: validate an input from the administration — a list of addresses (or, as until ADR 0465, a
 * single one as text). Throws with a sentence that names the wrong address.
 */
export function pruefeAlarmEmpfaenger(eingabe: unknown): string[] {
  const roh =
    eingabe === null
      ? []
      : typeof eingabe === 'string'
        ? [eingabe]
        : Array.isArray(eingabe) && eingabe.every((v) => typeof v === 'string')
          ? (eingabe as string[])
          : null;
  if (roh === null) throw new Error('alertEmails must be a list of email addresses');
  const liste = eindeutigeAdressen(roh);
  const falsch = liste.find((a) => !istAlarmAdresse(a));
  if (falsch !== undefined) throw new Error(`not a valid email address: ${falsch.slice(0, 80)}`);
  if (liste.length > ALARM_EMPFAENGER_MAX) {
    throw new Error(`at most ${ALARM_EMPFAENGER_MAX} alert recipients`);
  }
  return liste;
}
