/**
 * Since app schemas phase 3 (Apps ADR 0211, O1) a collection comes into being only **explicitly** — as a
 * table `<db_schema>.<collection>` with fixed columns. A form, an action or a webhook
 * that writes into a collection without a schema fails; so does a field the schema does not know
 * (`unknown field`). The build scripts therefore create every collection together with **all** fields that
 * anyone will write later (form, `upsert_record`, webhook) — before the first write.
 *
 *   await defineCollection(APPS, auth, appId, 'antraege', [
 *     { name: 'titel', type: 'text', required: true },
 *     { name: 'status', type: 'text' },
 *   ]);
 *
 * `auth` is the headers with bearer token and `Content-Type: application/json`.
 */
export async function defineCollection(base, auth, appId, collection, fields) {
  const r = await fetch(
    `${base}/api/admin/apps/${appId}/records/schemas/${encodeURIComponent(collection)}`,
    { method: 'PUT', headers: auth, body: JSON.stringify({ fields }) }
  );
  if (!r.ok) throw new Error(`defineCollection(${collection}): ${r.status} ${await r.text()}`);
  return (await r.json()).data;
}
