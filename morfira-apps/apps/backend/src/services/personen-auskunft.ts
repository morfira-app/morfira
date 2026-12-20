import { pool } from '../db/pool.js';
import { TABELLEN_DER_PERSON } from './assistent-auskunft.js';

/**
 * **Where is data about this person?** — across all apps (ADR 0617, README limitation “there is no
 * disclosure ‘which data exists about this person’ across all apps”, fixed 2026-12).
 *
 * A business that receives a request for information (GDPR Art. 15) has to know where to look. Until
 * now the search worked per app only. This service answers with **places, not contents** (decision
 * D11, the model is the checklist on leaving, ADR 0573): per app and table the keys of the records
 * whose text contains the search term, and per fixed place — account, roles, logs, the assistant's
 * data — how many rows carry the login name. The admin then reads the records in the app itself,
 * with the rights that apply there.
 *
 * What it is not:
 *  - **Not a proof of absence.** A hit is a text match in the search table (`<schema>._suche`, the
 *    text of all field values of a record): other spellings, a reference to a person record (stored
 *    as its key), old values in history, recycle bin and archive are not found.
 *  - **No look into the assistant's memory and conversations.** ADR 0578 rules that out for admins;
 *    they are counted, nothing more. The person reads them in their own disclosure.
 */

/** At most this many record keys per table go into the answer; the count is the true one up to the cap. */
export const AUSKUNFT_SCHLUESSEL_JE_TABELLE = 50;
/** A table with more matches than this is reported as "more than" — the term is then too general. */
export const AUSKUNFT_TREFFER_OBERGRENZE = 1000;
/** Below this the trigram index does not carry and every schema would be scanned in full. */
export const AUSKUNFT_BEGRIFF_MIN = 3;

export interface AuskunftTabelle {
  collection: string;
  /** Number of matching records, capped at {@link AUSKUNFT_TREFFER_OBERGRENZE}. */
  anzahl: number;
  /** `true`: there are more than `anzahl`. */
  mehr: boolean;
  /** The first keys, in order — enough to find the records in the app. */
  schluessel: string[];
}

export interface AuskunftApp {
  appId: number;
  name: string;
  slug: string;
  tabellen: AuskunftTabelle[];
}

/** A fixed place that carries login names, with the number of rows for this one. */
export interface AuskunftOrt {
  /** Stable identifier — the interface names it in the person's language. */
  ort: string;
  anzahl: number;
}

export interface PersonenAuskunft {
  begriff: string | null;
  login: string | null;
  /** Apps with at least one match, by name. */
  apps: AuskunftApp[];
  /** Fixed places with at least one row for `login`. Empty without a login. */
  orte: AuskunftOrt[];
  /** Apps whose search table could not be read (name) — the answer is incomplete for them. */
  nichtGelesen: string[];
  erstelltAm: string;
}

/**
 * The fixed places: table and column that carry a login name. Identifiers are constants of this
 * file, never input. Counted, not listed — some of these rows are other people's work that merely
 * names the person.
 */
const ORTE: ReadonlyArray<{ ort: string; tabelle: string; spalte: string }> = [
  { ort: 'konto', tabelle: 'user_account', spalte: 'login' },
  { ort: 'rollen', tabelle: 'app_role_member', spalte: 'principal' },
  { ort: 'zugriffsanfragen', tabelle: 'application_access_request', spalte: 'username' },
  { ort: 'audit', tabelle: 'audit_log', spalte: 'username' },
  { ort: 'auditVerantwortlich', tabelle: 'audit_log', spalte: 'verantwortlich' },
  { ort: 'historie', tabelle: 'application_record_history', spalte: 'changed_by' },
  {
    ort: 'historieVerantwortlich',
    tabelle: 'application_record_history',
    spalte: 'verantwortlich',
  },
  { ort: 'kiLaeufe', tabelle: 'ai_run', spalte: 'username' },
  { ort: 'kiGespraeche', tabelle: 'ai_conversation', spalte: 'username' },
  { ort: 'kiVerbrauch', tabelle: 'ai_usage', spalte: 'bearer' },
  { ort: 'benachrichtigungen', tabelle: 'application_notification', spalte: 'recipient' },
  { ort: 'ansichten', tabelle: 'application_saved_view', spalte: 'owner' },
  { ort: 'aktionslaeufe', tabelle: 'application_action_run', spalte: 'started_by' },
  { ort: 'ablauflaeufe', tabelle: 'workflow_run', spalte: 'started_by' },
  { ort: 'agentenZugaenge', tabelle: 'mcp_client', spalte: 'besitzer' },
  { ort: 'vorlagen', tabelle: 'aktion_vorlage', spalte: 'fuer_person' },
];

function q(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

/** `%`, `_` and `\` are characters of the term, not wildcards. */
function muster(begriff: string): string {
  return `%${begriff.replace(/[\\%_]/g, (z) => `\\${z}`)}%`;
}

async function sucheInApp(
  app: { id: number; name: string; slug: string; db_schema: string },
  begriff: string
): Promise<AuskunftApp | null> {
  const da = await pool.query<{ t: string | null }>('SELECT to_regclass($1) AS t', [
    `${q(app.db_schema)}._suche`,
  ]);
  // An app without a table yet has no search table — nothing to find, nothing missing.
  if (!da.rows[0]?.t) return { appId: app.id, name: app.name, slug: app.slug, tabellen: [] };
  const { rows } = await pool.query<{ collection: string; record_key: string }>(
    `SELECT collection, record_key FROM ${q(app.db_schema)}._suche
      WHERE text ILIKE $1 ORDER BY collection, record_key LIMIT $2`,
    [muster(begriff), AUSKUNFT_TREFFER_OBERGRENZE + 1]
  );
  const jeTabelle = new Map<string, string[]>();
  for (const r of rows.slice(0, AUSKUNFT_TREFFER_OBERGRENZE)) {
    const liste = jeTabelle.get(r.collection) ?? [];
    liste.push(r.record_key);
    jeTabelle.set(r.collection, liste);
  }
  const abgeschnitten = rows.length > AUSKUNFT_TREFFER_OBERGRENZE;
  const tabellen: AuskunftTabelle[] = [...jeTabelle.entries()].map(
    ([collection, keys], i, alle) => ({
      collection,
      anzahl: keys.length,
      // The cap cuts in the order of the query — so only the last table can be the incomplete one.
      mehr: abgeschnitten && i === alle.length - 1,
      schluessel: keys.slice(0, AUSKUNFT_SCHLUESSEL_JE_TABELLE),
    })
  );
  return { appId: app.id, name: app.name, slug: app.slug, tabellen };
}

async function zaehleOrte(login: string): Promise<AuskunftOrt[]> {
  const orte: AuskunftOrt[] = [];
  for (const o of ORTE) {
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM app.${q(o.tabelle)} WHERE lower(${q(o.spalte)}) = lower($1)`,
      [login]
    );
    const anzahl = Number(rows[0]?.n ?? 0);
    if (anzahl > 0) orte.push({ ort: o.ort, anzahl });
  }
  // The assistant's own data (ADR 0578): one number over all its tables — never their content.
  let assistent = 0;
  for (const tabelle of TABELLEN_DER_PERSON) {
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM app.${q(tabelle)} WHERE lower(person) = lower($1)`,
      [login]
    );
    assistent += Number(rows[0]?.n ?? 0);
  }
  if (assistent > 0) orte.push({ ort: 'assistent', anzahl: assistent });
  return orte;
}

/**
 * Searches every app for `begriff` and counts the fixed places for `login`. At least one of the two;
 * a term shorter than {@link AUSKUNFT_BEGRIFF_MIN} is the caller's error (the route answers 400).
 */
export async function personenAuskunft(eingabe: {
  begriff?: string | null;
  login?: string | null;
}): Promise<PersonenAuskunft> {
  const begriff = eingabe.begriff?.trim() || null;
  const login = eingabe.login?.trim() || null;
  const apps: AuskunftApp[] = [];
  const nichtGelesen: string[] = [];
  if (begriff) {
    const { rows } = await pool.query<{
      id: number;
      name: string;
      slug: string;
      db_schema: string;
    }>(
      `SELECT id, name, slug, db_schema FROM app.application
        WHERE db_schema IS NOT NULL ORDER BY lower(name), id`
    );
    for (const app of rows) {
      try {
        const treffer = await sucheInApp(app, begriff);
        if (treffer && treffer.tabellen.length > 0) apps.push(treffer);
      } catch {
        // One broken schema must not hide the others — but it must not look searched either.
        nichtGelesen.push(app.name);
      }
    }
  }
  return {
    begriff,
    login,
    apps,
    orte: login ? await zaehleOrte(login) : [],
    nichtGelesen,
    erstelltAm: new Date().toISOString(),
  };
}

/** How many records the answer names — for the audit entry of the request. */
export function auskunftTreffer(a: PersonenAuskunft): { datensaetze: number; orte: number } {
  return {
    datensaetze: a.apps.reduce(
      (s, app) => s + app.tabellen.reduce((t, tab) => t + tab.anzahl, 0),
      0
    ),
    orte: a.orte.reduce((s, o) => s + o.anzahl, 0),
  };
}
