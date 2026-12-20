/**
 * Since app schemas phase 3 (Apps ADR 0211) every collection is a table `<db_schema>.<collection>`
 * — the shared `app.application_record` no longer exists (`application_record_alt`, for one
 * version). Check queries of the validation resolve the table through this, instead of hard-coding schema
 * names (the name depends on the abbreviation and falls back to `_2` on a collision).
 *
 *   collectionTable(db, appId, 'antraege')  →  "ki_extraktion"."antraege"
 *   collectionTable(db, appId)              →  the app's only collection (otherwise abort)
 *
 * `db` is the psql helper of the respective script (`-tAc`, output trimmed).
 */
const ident = (s) => `"${String(s).replaceAll('"', '""')}"`;
const literal = (s) => `'${String(s).replaceAll("'", "''")}'`;

export function collectionTable(db, appId, collection) {
  const schema = db(`SELECT db_schema FROM app.application WHERE id = ${Number(appId)}`);
  if (!schema) throw new Error(`collectionTable: App ${appId} hat kein db_schema`);
  let name = collection;
  if (!name) {
    const all = db(
      `SELECT string_agg(collection, ',' ORDER BY collection) FROM app.application_record_schema WHERE app_id = ${Number(appId)}`
    );
    const list = all ? all.split(',') : [];
    if (list.length !== 1) {
      throw new Error(`collectionTable: App ${appId} hat ${list.length} Collections (${all}) — bitte Collection angeben`);
    }
    name = list[0];
  }
  return `${ident(schema)}.${ident(name)}`;
}

/** The app ID for an abbreviation (for checks that go through the abbreviation). */
export function appIdBySlug(db, slug) {
  return db(`SELECT id FROM app.application WHERE slug = ${literal(slug)}`);
}
