import { ROLE_RANK, type AppRole } from '@morfira/zod-schemas';
import { nenntIdentitaet } from '@morfira/token-resolver';

import { anyProtectedSchema } from '../db/row-scope.js';
import { getUserAppRole } from '../middleware/rbac.js';
import { tabellenMitZeilenregel } from '../services/records/zeilenregeln.js';
import { elementeDerSeiten, type SeitenElement } from '../services/seitenrecht/elemente.js';
import { sichtbareSeiten, type Seitensicht } from '../services/seitenrecht/sichtbar.js';
import { tabellenAngebot } from '../services/seitenrecht/tabellen.js';

/**
 * **A person's agent** (ADR 0423): "Ms. X's agent may do what
 * Ms. X may do." A personal account has no rights of its own; here, on **every** call, what it may do in an app is
 * computed from the person — with the same functions that their session
 * uses. If they lose a role, their agent loses it at the same moment (E18).
 *
 * Two things deliberately differ from the session:
 *
 * - **Never as admin.** Whether someone is a global admin is not in the database but follows per
 *   request from the groups in the token (ADR 0171) — without a session there is none. And even a level
 *   `admin` in the app opens nothing to an agent that an editor may not do (E16, like
 *   `WIE_BEARBEITER` for the projects' accounts).
 * - **No table whose rows are filtered by the person** (E15 b). A data source with
 *   `${user.*}` shows the person only their rows; `apps_query_records` would read the whole table. The agent
 *   reaches such tables only via a released view that carries the filter along — unless the table
 *   has a row rule (ADR 0627): then the database shows the agent the person's rows on every path.
 */

/** The person's level in the app — `null` if they have no role there (then they do not get in). */
export function stufeDerPerson(appId: number, person: string): Promise<AppRole | null> {
  return getUserAppRole(appId, person);
}

/** The pages the person sees — as in their session, only never as global admin. */
export function sichtDerPerson(appId: number, person: string): Promise<Seitensicht> {
  return sichtbareSeiten(appId, { isAdmin: false, username: person });
}

/**
 * May the agent trigger an action with this minimum level? Up to the person's level, at least
 * `editor` (as at the human's route) and never what only a manager may do.
 */
export function darfAlsPerson(stufe: AppRole | null): (minRole: string) => boolean {
  const rang = (r: string) => ROLE_RANK[r as AppRole] ?? 0;
  return (minRole) =>
    minRole !== 'admin' && stufe !== null && rang(stufe) >= Math.max(rang('editor'), rang(minRole));
}

/** What a person's agent may read from an app. */
export interface PersonenTabellen {
  /** Tables that a visible page of the person shows and that are not filtered by them. */
  lesbar: Set<string>;
  /** Tables whose source on a visible page filters by the person — only via a view. */
  nurUeberAnsicht: Set<string>;
}

/** The table of a `record` source that filters by the person — or `''`. */
function gefilterteTabelle(e: SeitenElement): string {
  const ds = e.dataSource;
  if (ds?.['type'] !== 'record' || typeof ds['collection'] !== 'string') return '';
  return nenntIdentitaet(JSON.stringify(ds)) ? ds['collection'].trim() : '';
}

/**
 * Pure: from the elements of the visible pages, what is readable (testable on its own).
 *
 * A table with a row rule (`geschuetzt`, ADR 0627) is not “only via a view”: there the database
 * shows the person their rows, whichever path reads — the filter of a page is presentation (E1).
 */
export function personenTabellenAus(
  elemente: readonly SeitenElement[],
  geschuetzt: ReadonlySet<string> = new Set()
): PersonenTabellen {
  const nurUeberAnsicht = new Set(
    elemente.map(gefilterteTabelle).filter((c) => c !== '' && !geschuetzt.has(c))
  );
  const lesbar = new Set(
    [...tabellenAngebot(elemente).gezeigt].filter((c) => !nurUeberAnsicht.has(c))
  );
  return { lesbar, nurUeberAnsicht };
}

/** What the person may read in this app, from their visible pages (ADR 0166, E15 b). */

export async function personenTabellen(appId: number, person: string): Promise<PersonenTabellen> {
  const [elemente, geschuetzt] = await Promise.all([
    sichtDerPerson(appId, person).then((sicht) => elementeDerSeiten(appId, sicht)),
    anyProtectedSchema() ? tabellenMitZeilenregel(appId) : new Set<string>(),
  ]);
  return personenTabellenAus(elemente, geschuetzt);
}
