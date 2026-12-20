#!/usr/bin/env node
// PRODUCT-NATIVE K3: the AI USES an app through the PLATFORM'S OWN runtime agent
// (POST /api/apps/:appId/ai/agent, AL8/ADR 0032) instead of a harness OpenAI loop with makeshift tools.
// The runtime agent's tools come from an installed, active SKILL (record CRUD macros).
//
// Sequence: install+activate skill → the agent receives besucher_erfassen/besucher_liste as tools
// → natural-language orders → the agent calls the skill tools → DB-verified.
//
//   node besucher-runtime-agent.mjs
import { execFileSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const db = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

const SKILL = {
  meta: { key: 'besucher-verwaltung', version: '1.0.0', name: 'Besucher erfassen & lesen', description: 'Record-CRUD-Makros für das Besucher-Register (Laufzeit-Agent-Tools).', author: 'Morfira Validierung' },
  provides: [
    { seam: 'action-step-macro', content: {
        typeKey: 'besucher_erfassen', label: 'Besucher erfassen',
        description: 'Legt einen Besucher (name, firma, grund) im Register an.',
        params: [{ key: 'name', label: 'Name' }, { key: 'firma', label: 'Firma' }, { key: 'grund', label: 'Grund' }],
        body: [{ type: 'upsert_record', collection: 'besucher', data: { name: '${vars.name}', firma: '${vars.firma}', grund: '${vars.grund}' } }],
      } },
    { seam: 'action-step-macro', content: {
        typeKey: 'besucher_liste', label: 'Besucher auflisten',
        description: 'Gibt alle erfassten Besucher zurück.',
        params: [],
        body: [{ type: 'query_records', collection: 'besucher', resultKey: 'rows', limit: 50 }],
      } },
  ],
  requires: ['seam:register:action-step-macro', 'data:write:besucher', 'data:read:besucher'],
  assets: [],
};

let auth;
const post = (p, b) => fetch(`${APPS}${p}`, { method: 'POST', headers: auth, body: JSON.stringify(b) });

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // Clean up + create app
  db("DELETE FROM app.application WHERE slug='besucher-native'");
  db("DELETE FROM app.skill WHERE key='besucher-verwaltung'");
  db("DELETE FROM app.action_step_type_manifest WHERE created_by='skill:besucher-verwaltung'");
  const appId = (await j(await post('/api/admin/apps', { slug: 'besucher-native', name: 'Besucher (nativ)' }))).data.id;

  // Install + activate skill
  const skill = (await j(await post('/api/admin/skills', { manifest: SKILL, source: 'manual' }))).data;
  let act = await post(`/api/admin/skills/${skill.id}/activate`, {});
  if (!act.ok && (await act.clone().text()).match(/approv|governance/i)) {
    await post(`/api/admin/skills/${skill.id}/approve`, {});
    act = await post(`/api/admin/skills/${skill.id}/activate`, {});
  }
  await j(act);
  console.log(`Skill aktiviert (id ${skill.id}); App ${appId}`);

  // Which tools does the runtime agent have now?
  const tools = (await j(await fetch(`${APPS}/api/apps/${appId}/ai/agent/tools`, { headers: auth }))).data;
  const toolNames = tools.map((t) => t.name ?? t.function?.name);
  console.log('Laufzeit-Agent-Tools:', toolNames.join(', '));

  // ── 1) AI RECORDS a visitor through the runtime agent ──
  const r1 = (await j(await post(`/api/apps/${appId}/ai/agent`, { messages: [{ role: 'user', content: 'Erfasse einen Besucher: Anna Schmidt von der Firma ACME GmbH, Grund: Wartung.' }] }))).data;
  console.log(`[ERFASSEN] Tools: ${r1.toolCalls.map((c) => c.name).join(', ')}`);

  // ── 2) AI READS the visitors through the runtime agent ──
  const r2 = (await j(await post(`/api/apps/${appId}/ai/agent`, { messages: [{ role: 'user', content: 'Zeige alle erfassten Besucher mit Name und Firma.' }] }))).data;
  console.log(`[LESEN]    Tools: ${r2.toolCalls.map((c) => c.name).join(', ')}`);
  console.log(`[LESEN]    Antwort: ${(r2.reply ?? '').slice(0, 200)}`);

  // ── Acceptance (DB + agent) ──
  const erfasst = db(`SELECT firma::text FROM ${collectionTable(db, appId, 'besucher')} WHERE name::text='Anna Schmidt'`);
  const usedErfassen = r1.toolCalls.some((c) => c.name === 'besucher_erfassen');
  const usedListe = r2.toolCalls.some((c) => c.name === 'besucher_liste');
  const liestAnna = (r2.reply ?? '').includes('Anna');
  let pass = 0;
  let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };
  console.log('\n── Akzeptanz: Laufzeit-Agent (AL8) nutzt die App über Skill-Tools ──');
  ck('AC1 Agent hat die Skill-Tools (erfassen+liste)', toolNames.includes('besucher_erfassen') && toolNames.includes('besucher_liste'));
  ck('AC2 KI erfasste über besucher_erfassen → in DB', usedErfassen && erfasst === 'ACME GmbH', `firma ${erfasst}`);
  ck('AC3 KI las über besucher_liste (query_records)', usedListe);
  ck('AC4 Agent-Antwort enthält den erfassten Besucher', liestAnna);
  console.log(`\n── Produkt-nativer K3: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
