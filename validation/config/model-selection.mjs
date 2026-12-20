#!/usr/bin/env node
// MODEL SELECTION INSTEAD OF HARD-WIRING: proves that Apps picks the AI model from a SETTING (list
// from Core's /v1/models), not from the hard-wired AI_MODEL env. Conclusive: a nonexistent
// default model makes an AI build FAIL, a valid one does not → the setting controls, not the env.
//
//   node model-selection.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };

let auth;
const get = async (p) => (await j(await fetch(`${APPS}${p}`, { headers: auth }))).data;
const put = async (p, b) => fetch(`${APPS}${p}`, { method: 'PUT', headers: auth, body: JSON.stringify(b) });

async function buildOk() {
  // A mini build through the builder agent (uses the default model). Success = the agent called a tool.
  const slug = 'model-probe-' + Math.random().toString(36).slice(2, 8);
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug, name: 'Model Probe' }) }))).data.id;
  const r = await fetch(`${APPS}/api/admin/ai-agent/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ appId, messages: [{ role: 'user', content: 'Lege eine leere Seite "p" (slug "p") an.' }] }) });
  if (!r.ok) return false;
  const d = (await r.json()).data;
  return Array.isArray(d.toolCalls) && d.toolCalls.length > 0;
}

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  let pass = 0; let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };

  // 1) Model list comes from Core
  const models = await get('/api/admin/ai/models');
  const names = models.map((m) => m.id);
  console.log('Modelle aus Core:', names.join(', ') || '(keine)');
  ck('AC1 Modell-Liste aus Cores /v1/models', names.length >= 1, `${names.length} Modelle`);
  const valid = names[0];

  // 2) Set default + read back (setting, not env)
  await j(await put('/api/admin/ai/default-model', { model: valid }));
  const def1 = (await get('/api/admin/ai/default-model')).model;
  ck('AC2 Standardmodell als Einstellung gespeichert', def1 === valid, `default ${def1}`);

  // 3) CONCLUSIVE: nonexistent default model → build fails (so the setting controls, not the env)
  await j(await put('/api/admin/ai/default-model', { model: 'kein-echtes-modell-xyz' }));
  const brokenBuild = await buildOk();
  ck('AC3 ungültiges Standardmodell → Bau scheitert (Einstellung steuert)', brokenBuild === false);

  // 4) Back to valid → build works (no env coincidence)
  await j(await put('/api/admin/ai/default-model', { model: valid }));
  const goodBuild = await buildOk();
  ck('AC4 gültiges Standardmodell → Bau klappt', goodBuild === true);

  console.log(`\n── Modell-Auswahl: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
