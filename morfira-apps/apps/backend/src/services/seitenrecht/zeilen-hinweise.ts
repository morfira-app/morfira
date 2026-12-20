import { nenntIdentitaet } from '@morfira/token-resolver';
import type { CollectionRowAccess } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { collectionRowAccess, type CollectionMetaRaw } from '../records/collection-meta.js';
import { elementeDerSeiten, type SeitenElement } from './elemente.js';
import type { RechteHinweis } from './rechte.js';
import { tabellenAngebot } from './tabellen.js';

/**
 * Hints on row access (ADR 0625) for the permissions overview and `check_app` (pure):
 *
 * - **A filter by the person is not a boundary.** A `record` source on a page filters with `${user.*}`
 *   on a table that has no row rule: it shapes this one element; search, selection lists, history
 *   and writing reach every row. Whoever meant “each sees only their own” wants a row rule.
 * - **The people table decides who “me” is.** A page that writes the people table while a rule
 *   relies on it lets whoever writes there assign themselves another person's row (C5) — right for
 *   the managers' staff page, wrong for everybody else's.
 * - **An action with system view** (ADR 0627, E6) sees every row of the app, whoever triggers it —
 *   right for the next free number, worth a look everywhere else. Named as long as the app has a rule.
 * - **A public app shows a protected table empty.** Its visitors are nobody (ADR 0627): a table with
 *   a row rule shows them no row.
 * - **A workflow reads a protected table** (ADR 0629, decision E5): it sees every row; whatever it
 *   hands on to people (tasks, notifications) is its author's responsibility.
 * - **A rule names a person through a people table the app no longer names** (ADR 0629): then nobody
 *   has own rows there — a `warning`, the table shows its people nothing.
 */
export function zeilenHinweise(
  elemente: readonly SeitenElement[],
  regeln: ReadonlyMap<string, CollectionRowAccess>,
  /** The people table — only when a rule points at it by a reference (a login rule does not). */
  personen: string | null,
  weiteres: {
    /** Names of the app's active actions marked “mit Systemsicht”. */
    systemsicht?: readonly string[];
    /** The app is public (`is_public`). */
    oeffentlich?: boolean;
    /** Active workflows and the protected tables of this app they read or write. */
    ablaeufe?: ReadonlyArray<{ name: string; collection: string }>;
    /** Protected tables whose person field points at a table that is not (any more) the people table. */
    ohnePersonen?: readonly string[];
  } = {}
): RechteHinweis[] {
  const out: RechteHinweis[] = [];
  const gemeldet = new Set<string>();
  const einmal = (h: RechteHinweis) => {
    const k = `${h.code}|${h.page ?? ''}|${h.collection ?? ''}|${h.action ?? ''}|${h.workflow ?? ''}`;
    if (gemeldet.has(k)) return;
    gemeldet.add(k);
    out.push(h);
  };

  for (const e of elemente) {
    const ds = e.dataSource;
    if (ds?.['type'] !== 'record' || typeof ds['collection'] !== 'string') continue;
    const tabelle = ds['collection'].trim();
    const geschuetzt = regeln.has(tabelle);
    if (!geschuetzt && nenntIdentitaet(JSON.stringify(ds))) {
      einmal({
        code: 'filter-ohne-zeilenregel',
        severity: 'info',
        page: e.pageSlug,
        element: e.refName ?? e.elementType,
        collection: tabelle,
      });
    }
    if (geschuetzt && weiteres.oeffentlich) {
      einmal({
        code: 'oeffentlich-geschuetzt',
        severity: 'info',
        page: e.pageSlug,
        collection: tabelle,
      });
    }
  }
  if (regeln.size > 0) {
    for (const name of weiteres.systemsicht ?? []) {
      einmal({ code: 'aktion-systemsicht', severity: 'info', action: name });
    }
  }
  for (const a of weiteres.ablaeufe ?? []) {
    if (!regeln.has(a.collection)) continue;
    einmal({
      code: 'ablauf-liest-geschuetzt',
      severity: 'info',
      workflow: a.name,
      collection: a.collection,
    });
  }
  for (const c of weiteres.ohnePersonen ?? []) {
    einmal({ code: 'zeilenregel-ohne-personen', severity: 'warning', collection: c });
  }

  if (personen) {
    for (const e of elemente) {
      const angebot = tabellenAngebot([e]);
      if (angebot.anlegen.has(personen) || angebot.aendern.has(personen)) {
        einmal({
          code: 'personen-tabelle-schreibbar',
          // A hint, not a problem: a page for the staff list that only managers see is right, and a
          // warning would send the build assistant into repairing it.
          severity: 'info',
          page: e.pageSlug,
          collection: personen,
        });
      }
    }
  }
  return out;
}

/** The same, loaded for an app — every active page, as its managers see them. */
export async function zeilenHinweiseDerApp(appId: number): Promise<RechteHinweis[]> {
  const [schemas, app, elemente, aktionen, ablaufKnoten] = await Promise.all([
    pool.query<{
      collection: string;
      meta: CollectionMetaRaw;
      fields: Array<{ name?: string; type?: string; reference?: { collection?: string } }> | null;
    }>(`SELECT collection, meta, fields FROM app.application_record_schema WHERE app_id = $1`, [
      appId,
    ]),
    pool.query<{ persons: { collection?: unknown } | null; is_public: boolean | null }>(
      "SELECT meta->'persons' AS persons, is_public FROM app.application WHERE id = $1",
      [appId]
    ),
    elementeDerSeiten(appId, 'alle'),
    pool.query<{ name: string }>(
      `SELECT name FROM app.application_action
        WHERE app_id = $1 AND is_active = true AND config->>'systemView' = 'true' ORDER BY name`,
      [appId]
    ),
    // Workflows belong to no app; their steps name the app they act in (`targetAppId`).
    pool.query<{ name: string; collection: string | null; query: string | null }>(
      `SELECT w.name, n->>'collection' AS collection, coalesce(n->>'query', n->>'sql') AS query
         FROM app.workflow w, jsonb_array_elements(coalesce(w.config->'nodes', '[]'::jsonb)) n
        WHERE w.is_active AND w.geloescht_am IS NULL AND n->>'targetAppId' = $1::text`,
      [appId]
    ),
  ]);
  const p = app.rows[0]?.persons?.collection;
  const personen = typeof p === 'string' && p ? p : null;
  const regeln = new Map<string, CollectionRowAccess>();
  let ueberPersonen = false;
  const ohnePersonen: string[] = [];
  for (const s of schemas.rows) {
    const r = collectionRowAccess(s.meta);
    if (!r) continue;
    regeln.set(s.collection, r);
    // A person field that is a reference must point at the people table the app names today.
    const verweise = [r.see.own?.field, r.change?.own?.field]
      .map((name) => (s.fields ?? []).find((f) => f.name === name))
      .filter((f) => f?.type === 'reference');
    if (verweise.some((f) => f!.reference?.collection !== personen))
      ohnePersonen.push(s.collection);
    // Both places can name a person through the people table (ADR 0628).
    for (const name of [r.see.own?.field, r.change?.own?.field]) {
      const feld = (s.fields ?? []).find((f) => f.name === name);
      if (feld?.type === 'reference' && feld.reference?.collection === personen)
        ueberPersonen = true;
    }
  }
  const ablaeufe: Array<{ name: string; collection: string }> = [];
  for (const k of ablaufKnoten.rows) {
    if (k.collection) ablaeufe.push({ name: k.name, collection: k.collection });
    if (!k.query) continue;
    for (const c of regeln.keys()) {
      if (new RegExp(`(^|[^a-z0-9_])"?${c}"?([^a-z0-9_]|$)`, 'i').test(k.query)) {
        ablaeufe.push({ name: k.name, collection: c });
      }
    }
  }
  return zeilenHinweise(elemente, regeln, ueberPersonen ? personen : null, {
    systemsicht: aktionen.rows.map((a) => a.name),
    oeffentlich: app.rows[0]?.is_public === true,
    ablaeufe,
    ohnePersonen,
  });
}

/** One protected table of the overview of rights (ADR 0629): who sees and who changes its rows. */
export interface ZeilenRecht {
  collection: string;
  rowAccess: CollectionRowAccess;
}

/** The tables of an app with a row rule, for the overview of rights. */
export async function zeilenRechte(appId: number): Promise<ZeilenRecht[]> {
  const res = await pool.query<{ collection: string; meta: CollectionMetaRaw }>(
    `SELECT collection, meta FROM app.application_record_schema
      WHERE app_id = $1 AND meta ? 'rowAccess' ORDER BY collection`,
    [appId]
  );
  return res.rows.flatMap((r) => {
    const rowAccess = collectionRowAccess(r.meta);
    return rowAccess ? [{ collection: r.collection, rowAccess }] : [];
  });
}
