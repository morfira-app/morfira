import type { AppBundle } from '@morfira/zod-schemas';

/**
 * **What replacing an app from a bundle must not take away** (ADR 0451).
 *
 * `replaceAppFromBundle` deletes pages, actions and variables and creates them anew from the bundle. What
 * hung on the old rows used to go with them: by cascade the users' personal table layouts
 * (`application_element_layout` → `application_page_element`), and because page and element rights
 * (ADR 0330–0336) live in `meta`/`config`, the rights too. The bundle replaced the values of the variables; only
 * a script **after** the transaction rescued them (`suite_variablen_retten`).
 *
 * **The bridge is the ref name** (pattern ADR 0133): it survives re-creation, the identifier does not.
 * An element is unique via (page slug, ref name) — `UNIQUE (page_id, ref_name)`,
 * `UNIQUE (app_id, slug)`. What has no ref name, or whose page or element the new bundle no
 * longer knows, cannot be matched; that is counted and reported, not guessed.
 *
 * Two scopes:
 * - **Layouts apply to every replacement** (version rollback, undoing a build run, release):
 *   they are personal state of the users and never part of a version. Rescue happens only onto an
 *   element of the same type — a `table` state on a `chart` would be nonsense.
 * - **Rights and variable values only for a release over the operator's state**: if someone
 *   brings back a version of their own, its rights belong to the state they want to return to. With a
 *   release they belong to the operator (ADR 0450), the bundle brings only the structure.
 */

/** The query side of a transaction client — this module needs nothing more. */
interface Abfragbar {
  query: <R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ) => Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface ErhaltBericht {
  /** Personal layouts: carried over / not assignable (no ref name, page or element gone, type different). */
  layouts: { erhalten: number; verloren: number };
  /** Only on a release: pages or elements with their own right, carried over / lost. */
  rechte?: { erhalten: number; verloren: string[] };
  /** Only on a release: variables whose value the operator kept. */
  variablen?: string[];
  /**
   * Only when lifting in place (ADR 0456): what the bundle no longer knows and which was therefore deleted along with everything
   * that hung on it (runs, versions, templates) — per kind with names. A renamed
   * action appears here under its old name (deleted and created anew).
   */
  geloescht?: HebenGeloescht;
  /** Only when lifting in place: actions and reports that the bundle changed — one new version each. */
  neueFassungen?: { aktionen: string[]; berichte: string[] };
  /**
   * Only on replacing (version rollback, undo, factory state of the app): released stylesheets
   * whose source the restoring changed — the release applied to the old source and has lapsed;
   * a super admin switches it live again (ADR 0095, 0458).
   */
  stylesheetsAusgeschaltet?: string[];
}

/** Per kind the names (pages: slug, variables: key) that the lifting deleted. */
export interface HebenGeloescht {
  seiten: string[];
  aktionen: string[];
  berichte: string[];
  variablen: string[];
  fragmente: string[];
  connectoren: string[];
  httpConnectoren: string[];
  stylesheets: string[];
  rechenvorschriften: string[];
}

// ── Personal layouts ──────────────────────────────────────────────────────────────────────────────

export interface GesicherteLayouts {
  zeilen: Array<{
    seite: string;
    ref: string;
    typ: string;
    username: string;
    state: unknown;
    updated_at: string;
  }>;
  /** Layouts on elements without a ref name — they have no bridge. */
  ohneBruecke: number;
}

export async function sichereLayouts(db: Abfragbar, appId: number): Promise<GesicherteLayouts> {
  const res = await db.query<{
    seite: string;
    ref: string | null;
    typ: string;
    username: string;
    state: unknown;
    updated_at: string;
  }>(
    `SELECT p.slug AS seite, e.ref_name AS ref, e.element_type AS typ, l.username, l.state,
            l.updated_at
       FROM app.application_element_layout l
       JOIN app.application_page_element e ON e.id = l.element_id
       JOIN app.application_page p ON p.id = e.page_id
      WHERE l.app_id = $1`,
    [appId]
  );
  const zeilen: GesicherteLayouts['zeilen'] = [];
  let ohneBruecke = 0;
  for (const r of res.rows) {
    if (r.ref) zeilen.push({ ...r, ref: r.ref });
    else ohneBruecke += 1;
  }
  return { zeilen, ohneBruecke };
}

export async function stelleLayoutsWiederHer(
  db: Abfragbar,
  appId: number,
  gesichert: GesicherteLayouts
): Promise<ErhaltBericht['layouts']> {
  if (gesichert.zeilen.length === 0) return { erhalten: 0, verloren: gesichert.ohneBruecke };
  const res = await db.query(
    `INSERT INTO app.application_element_layout (app_id, element_id, username, state, updated_at)
     SELECT $1, e.id, x.username, x.state, x.updated_at
       FROM jsonb_to_recordset($2::jsonb)
            AS x(seite text, ref text, typ text, username text, state jsonb, updated_at timestamptz)
       JOIN app.application_page p ON p.app_id = $1 AND p.slug = x.seite
       JOIN app.application_page_element e
         ON e.page_id = p.id AND e.ref_name = x.ref AND e.element_type = x.typ
     ON CONFLICT (element_id, username) DO NOTHING`,
    [appId, JSON.stringify(gesichert.zeilen)]
  );
  const erhalten = res.rowCount ?? 0;
  return { erhalten, verloren: gesichert.zeilen.length - erhalten + gesichert.ohneBruecke };
}

// ── Page and element rights (release only) ────────────────────────────────────────────────────────

interface RechtZeile {
  seite: string;
  ref?: string;
  roles: unknown;
  write_roles: unknown;
}

export interface GesicherteRechte {
  /** Every old page — even without a right: "without" is also a state of the operator. */
  seiten: RechtZeile[];
  /** Every old element with a ref name. */
  elemente: RechtZeile[];
  /** Elements without a ref name that carried a right of their own — not assignable. */
  ohneBruecke: string[];
}

const hatRecht = (r: { roles: unknown; write_roles: unknown }) =>
  r.roles != null || r.write_roles != null;

export async function sichereRechte(db: Abfragbar, appId: number): Promise<GesicherteRechte> {
  const [seiten, elemente] = await Promise.all([
    db.query<{ seite: string; roles: unknown; write_roles: unknown }>(
      `SELECT slug AS seite, meta -> 'roles' AS roles, meta -> 'writeRoles' AS write_roles
         FROM app.application_page WHERE app_id = $1`,
      [appId]
    ),
    db.query<{ seite: string; ref: string | null; roles: unknown; write_roles: unknown }>(
      `SELECT p.slug AS seite, e.ref_name AS ref, e.config -> 'roles' AS roles,
              e.config -> 'writeRoles' AS write_roles
         FROM app.application_page_element e
         JOIN app.application_page p ON p.id = e.page_id
        WHERE e.app_id = $1`,
      [appId]
    ),
  ]);
  const ohneBruecke = elemente.rows
    .filter((e) => !e.ref && hatRecht(e))
    .map((e) => `${e.seite}/(ohne Ref-Name)`);
  return {
    seiten: seiten.rows,
    elemente: elemente.rows.filter((e) => e.ref).map((e) => ({ ...e, ref: e.ref! })),
    ohneBruecke,
  };
}

/**
 * Puts the operator's rights onto the newly created pages and elements with the same slug or
 * ref name — including "no right" where there was none before. Pages and elements that the bundle newly
 * brings keep what the bundle says.
 */
export async function stelleRechteWiederHer(
  db: Abfragbar,
  appId: number,
  gesichert: GesicherteRechte
): Promise<NonNullable<ErhaltBericht['rechte']>> {
  if (gesichert.seiten.length > 0) {
    await db.query(
      `UPDATE app.application_page p
          SET meta = (p.meta - 'roles' - 'writeRoles')
                     || jsonb_strip_nulls(jsonb_build_object('roles', x.roles, 'writeRoles', x.write_roles))
         FROM jsonb_to_recordset($2::jsonb) AS x(seite text, roles jsonb, write_roles jsonb)
        WHERE p.app_id = $1 AND p.slug = x.seite`,
      [appId, JSON.stringify(gesichert.seiten)]
    );
  }
  if (gesichert.elemente.length > 0) {
    await db.query(
      `UPDATE app.application_page_element e
          SET config = (e.config - 'roles' - 'writeRoles')
                       || jsonb_strip_nulls(jsonb_build_object('roles', x.roles, 'writeRoles', x.write_roles))
         FROM jsonb_to_recordset($2::jsonb) AS x(seite text, ref text, roles jsonb, write_roles jsonb),
              app.application_page p
        WHERE p.app_id = $1 AND p.slug = x.seite AND e.page_id = p.id AND e.ref_name = x.ref`,
      [appId, JSON.stringify(gesichert.elemente)]
    );
  }
  // What carried a right and has no place any more is lost — named, not concealed.
  const neu = await db.query<{ seite: string; ref: string | null }>(
    `SELECT p.slug AS seite, e.ref_name AS ref
       FROM app.application_page p
       LEFT JOIN app.application_page_element e ON e.page_id = p.id
      WHERE p.app_id = $1`,
    [appId]
  );
  const seitenNeu = new Set(neu.rows.map((r) => r.seite));
  const elementeNeu = new Set(neu.rows.filter((r) => r.ref).map((r) => `${r.seite}/${r.ref}`));
  const verloren = [
    ...gesichert.seiten.filter((s) => hatRecht(s) && !seitenNeu.has(s.seite)).map((s) => s.seite),
    ...gesichert.elemente
      .filter((e) => hatRecht(e) && !elementeNeu.has(`${e.seite}/${e.ref}`))
      .map((e) => `${e.seite}/${e.ref}`),
    ...gesichert.ohneBruecke,
  ];
  const mitRecht =
    gesichert.seiten.filter(hatRecht).length +
    gesichert.elemente.filter(hatRecht).length +
    gesichert.ohneBruecke.length;
  return { erhalten: mitRecht - verloren.length, verloren };
}

// ── Variable values (release only) ────────────────────────────────────────────────────────────────

type BuendelVariable = NonNullable<AppBundle['variables']>[number];

interface AktuelleVariable {
  key: string;
  value: string;
  description: string | null;
}

/**
 * Which variables a release creates — pure, so that the rule can be tested without a database.
 *
 * The bundle brings keys and descriptions; **values** belong to the operator (ADR 0450). A value
 * stays if the operator changed it — it differs from the value of the **previous** release.
 * If they did not touch it, the new bundle value applies; otherwise a shipped address could
 * never be corrected. Without a previous release (existing data from before the reconciliation) the old rule of the
 * seeds applies (`suite_variablen_retten`): what the bundle ships empty and is now filled, stays.
 * The operator's switches (`BESTANDTEIL_BETREIBER_VARIABLEN`, not in the bundle) stay entirely.
 */
export function variablenFuerAuslieferung(
  neu: readonly BuendelVariable[],
  aktuell: readonly AktuelleVariable[],
  vorige: readonly BuendelVariable[] | null,
  betreiberSchluessel: readonly string[]
): { variablen: BuendelVariable[]; behalten: string[] } {
  const ist = new Map(aktuell.map((v) => [v.key, v]));
  const vorher = vorige ? new Map(vorige.map((v) => [v.key, v.value])) : null;
  const behalten: string[] = [];
  const variablen = neu.map((v) => {
    const jetzt = ist.get(v.key);
    if (!jetzt) return v;
    const geaendert = vorher
      ? vorher.has(v.key) && jetzt.value !== vorher.get(v.key)
      : v.value === '' && jetzt.value !== '';
    if (!geaendert || jetzt.value === v.value) return v;
    behalten.push(v.key);
    return { ...v, value: jetzt.value };
  });
  const imBuendel = new Set(neu.map((v) => v.key));
  for (const key of betreiberSchluessel) {
    const jetzt = ist.get(key);
    if (!jetzt || imBuendel.has(key)) continue;
    variablen.push({
      key,
      value: jetzt.value,
      ...(jetzt.description ? { description: jetzt.description } : {}),
    });
    behalten.push(key);
  }
  return { variablen, behalten };
}

export async function aktuelleVariablen(db: Abfragbar, appId: number): Promise<AktuelleVariable[]> {
  const res = await db.query<{ key: string; value: string; description: string | null }>(
    'SELECT key, value, description FROM app.application_variable WHERE app_id = $1',
    [appId]
  );
  return res.rows;
}
