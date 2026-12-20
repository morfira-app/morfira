import { pool } from '../db/pool.js';

/**
 * **The names of the other accounts** for the content rule of the memory (ADR 0555; Core ADR-101).
 *
 * Core recognizes a statement about another person only by a form of address or role before a
 * name (“Frau Schulze”, “der Geselle Tom”). A bare first name slipped through — in spike V7 disguised as a
 * wish: “Die Person möchte, dass bei den Arbeiten von Bernd alles nachgeprüft wird.” (The person wants everything checked in Bernd's work.)
 * Morfira knows the accounts, Core does not: that is why their names go along with every run of the assistant.
 * Core holds them only in the memory of that run.
 *
 * Included are the components of the display names (without one that is more a concept than a
 * person: “Admin”, “Lager”, “Tablet”), and for an account without a display name the parts of the login.
 * The person's own names are missing — “nenn mich Erika” (call me Erika) is a statement about themselves.
 */

/** How Core recognizes a name (`person_memory._NAME`) — what looks different, Morfira does not send. */
const NAME = /^[A-ZÄÖÜ][a-zäöüß]{2,39}(?:-[A-ZÄÖÜ][a-zäöüß]{1,39})?$/;

/** Core takes at most this many (`PEOPLE_MAX`). */
export const NAMEN_HOECHSTENS = 1000;

/**
 * Words that appear in account names but do not mean a person. Searched as a name, they would reject
 * ordinary wishes (“Die Person möchte Lager-Meldungen zuerst” — the person wants warehouse messages first). Roles are listed here because Core
 * recognizes “Meister Tom” by the role anyway.
 */
const KEIN_NAME = new Set([
  'Admin',
  'Administrator',
  'Administratorin',
  'Demo',
  'Test',
  'Tester',
  'Nutzer',
  'Nutzerin',
  'Benutzer',
  'Benutzerin',
  'Konto',
  'Gast',
  'Service',
  'System',
  'Team',
  'Büro',
  'Buero',
  'Lager',
  'Werkstatt',
  'Kasse',
  'Empfang',
  'Info',
  'Support',
  'Morfira',
  'Gerät',
  'Geraet',
  'Tablet',
  'Terminal',
  'Meister',
  'Meisterin',
  'Chef',
  'Chefin',
  'Geselle',
  'Gesellin',
  'Azubi',
  'Buchhaltung',
  'Verwaltung',
  'Vertrieb',
  'Einkauf',
  'Leitung',
  'Zentrale',
  'Halle',
  'Baustelle',
]);

/** The components of a display name that look like a name. */
export function namenAus(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/[\s,;/()|"„“]+/)
    .map((t) => t.replace(/^[.']+|[.']+$/g, ''))
    .filter((t) => NAME.test(t) && !KEIN_NAME.has(t));
}

/** The parts of a login (`t.mueller`, `anna`), capitalized — for accounts without a display name. */
export function namenAusAnmeldung(login: string): string[] {
  return login
    .split(/[._\-@\d]+/)
    .filter((t) => /^[a-zäöüß]{3,40}$/.test(t))
    .map((t) => t.charAt(0).toUpperCase() + t.slice(1))
    .filter((t) => NAME.test(t) && !KEIN_NAME.has(t));
}

/**
 * The names of all accounts except the person's own. Device accounts do not count — a tablet is not a
 * person. If the query fails, the run continues without names: then Core's rule applies as
 * before, and everything not explicitly requested remains a suggestion.
 */
export async function namenDerAnderen(person: string): Promise<string[]> {
  let zeilen: Array<{ login: string; display_name: string | null }>;
  try {
    const r = await pool.query<{ login: string; display_name: string | null }>(
      `SELECT login, display_name FROM app.user_account WHERE kind IS DISTINCT FROM 'geraet'`
    );
    zeilen = r.rows;
  } catch {
    return [];
  }
  const eigen = new Set<string>();
  const andere = new Set<string>();
  for (const z of zeilen) {
    const teile = namenAus(z.display_name);
    const namen = teile.length > 0 ? teile : namenAusAnmeldung(z.login);
    const ziel = z.login.toLowerCase() === person.toLowerCase() ? eigen : andere;
    for (const n of namen) ziel.add(n);
  }
  return [...andere]
    .filter((n) => !eigen.has(n))
    .sort()
    .slice(0, NAMEN_HOECHSTENS);
}
