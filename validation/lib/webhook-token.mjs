/**
 * Since Apps ADR 0179 a webhook token exists only as a hash (`webhook_token_hash`) — the
 * column `webhook_token` no longer exists, and the plaintext is nowhere. If the AI has built a
 * webhook action, the check therefore fetches a **fresh** token the same way
 * as the action editor (“neu erzeugen”, regenerate); the old one becomes invalid, which bothers nobody here.
 *
 *   const token = await webhookTokenOf(APPS, auth, db, appId);   // '' ⇒ no webhook action
 *
 * `db` is the psql helper of the respective script (`-tAc`, output trimmed).
 */
export async function webhookTokenOf(base, auth, db, appId) {
  const actionId = db(
    `SELECT id FROM app.application_action WHERE app_id = ${Number(appId)} AND webhook_token_hash IS NOT NULL ORDER BY id DESC LIMIT 1`
  );
  if (!actionId) return '';
  const r = await fetch(`${base}/api/admin/actions/${actionId}/webhook`, { method: 'POST', headers: auth });
  if (!r.ok) throw new Error(`webhookTokenOf(${appId}): ${r.status} ${await r.text()}`);
  return (await r.json()).data.webhookToken ?? '';
}
