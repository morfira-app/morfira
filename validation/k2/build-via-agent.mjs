#!/usr/bin/env node
// K2 channel: creates the app and has the NL→app builder agent build it from a description
// (create_page + add_element). Prerequisite: the builder agent is connected to an LLM
// (AI_PROVIDER/AI_OPENAI_BASE_URL/AI_OPENAI_API_KEY/AI_MODEL set on the apps-backend).
//
//   node build-via-agent.mjs
import { defineCollection } from '../lib/collection-schema.mjs';

const BASE = process.env.APPS_URL ?? 'http://localhost:8081';
const SLUG = 'besucherregistrierung';

const NL_PROMPT = `In dieser App, baue zwei Seiten:
1) "Besucher erfassen" (slug "besucher-erfassen"): ein record-form für die Collection "besucher"
   mit den Feldern name (text, pflicht), firma (text), grund (text). Die Collection ist schon angelegt.
2) "Übersicht" (slug "uebersicht"): eine table mit Datenquelle { type: "record", collection: "besucher" }.
Lege die Seiten an und füge die Elemente mit add_element hinzu.`;

const j = async (r) => {
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
};

async function main() {
  const { token } = await j(
    await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }),
    })
  );
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const status = await j(await fetch(`${BASE}/api/admin/ai-agent/status`, { headers: auth }));
  if (!status.data?.configured) {
    console.error('✗ KI nicht konfiguriert — apps-backend an ein LLM anbinden (AI_OPENAI_BASE_URL/KEY/MODEL).');
    process.exit(2);
  }

  // Create the app (the agent has no create_app tool — it builds INSIDE an app).
  const appRes = await fetch(`${BASE}/api/admin/apps`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ slug: SLUG, name: 'Besucherregistrierung' }),
  });
  const appId = (await j(appRes)).data.id;
  // Since app schemas phase 3 (Apps ADR 0211) a collection comes into being only explicitly. What is measured
  // here is the agent's page building, not its data model — the collection is ready beforehand.
  await defineCollection(BASE, auth, appId, 'besucher', [
    { name: 'name', type: 'text', required: true },
    { name: 'firma', type: 'text' },
    { name: 'grund', type: 'text' },
  ]);

  // Agent builds the app from the NL description.
  const result = (
    await j(
      await fetch(`${BASE}/api/admin/ai-agent/chat`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ appId, messages: [{ role: 'user', content: NL_PROMPT }] }),
      })
    )
  ).data;

  console.log(`appId=${appId} · iterations=${result.iterations}`);
  console.log('toolCalls:', result.toolCalls.map((c) => c.name).join(', '));
  console.log('reply:', result.reply.slice(0, 300));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
