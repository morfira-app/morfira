#!/usr/bin/env node
// DEFAULT MODEL PER FUNCTION: proves that the function default applies (before the global default) and reaches
// Core. Conclusive: if I set an INVALID model for the function 'generate', an
// ai_generate run (without its own step model) fails; if I delete the function default, it works (global default).
//
//   node function-model.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
let auth;
const post = async (p, b) => (await j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, body: JSON.stringify(b) }))).data;
const put = async (p, b) => (await j(await fetch(`${APPS}${p}`, { method: 'PUT', headers: auth, body: JSON.stringify(b) }))).data;
const get = async (p) => (await j(await fetch(`${APPS}${p}`, { headers: auth }))).data;

const genAction = () => ({
  nodes: [
    { type: 'start', id: 's', position: { x: 0, y: 0 } },
    { type: 'ai_generate', id: 'g', position: { x: 0, y: 1 }, prompt: 'Sag ok', resultKey: 'r' }, // NO model of its own → function/global default
  ],
  edges: [{ id: 'e', source: 's', target: 'g', sourceHandle: 'out' }],
});

async function runStatus(appId, actionId) {
  const r = await fetch(`${APPS}/api/apps/${appId}/actions/${actionId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: {} }) });
  if (!r.ok) return 'error';
  return ((await r.json()).data?.status) ?? 'error';
}

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  let pass = 0; let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };

  // Global default set to a valid model (fallback)
  const models = await get('/api/admin/ai/models');
  const valid = models[0].id;
  await j(await fetch(`${APPS}/api/admin/ai/default-model`, { method: 'PUT', headers: auth, body: JSON.stringify({ model: valid }) }));

  const slug = 'fn-model-' + Math.random().toString(36).slice(2, 8);
  const appId = (await post('/api/admin/apps', { slug, name: 'Fn Model' })).id;
  const actionId = (await post(`/api/admin/apps/${appId}/actions`, { name: 'Gen', config: genAction() })).id;

  // 1) Function default 'generate' = invalid model → set + read back
  await put('/api/admin/ai/function-models', { fnKey: 'generate', model: 'kein-echtes-fn-modell' });
  const cfg1 = await get('/api/admin/ai/function-models');
  ck('AC1 Funktions-Default gespeichert + ausgelesen', cfg1.functions.generate === 'kein-echtes-fn-modell', `generate=${cfg1.functions.generate}`);

  // 2) CONCLUSIVE: ai_generate (without its own model) → run fails (function default applies + reaches Core)
  const badRun = await runStatus(appId, actionId);
  ck('AC2 Funktions-Default greift → Lauf scheitert (reicht bis Core)', badRun === 'error', `status ${badRun}`);

  // 3) Delete the function default → fallback to the (valid) global default → run works
  await put('/api/admin/ai/function-models', { fnKey: 'generate', model: '' });
  const cfg2 = await get('/api/admin/ai/function-models');
  ck('AC3 Funktions-Default löschbar', cfg2.functions.generate === undefined);
  const goodRun = await runStatus(appId, actionId);
  ck('AC4 ohne Funktions-Default → globaler Default → Lauf klappt', goodRun === 'success', `status ${goodRun}`);

  console.log(`\n── Standardmodell je Funktion: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
