#!/usr/bin/env node
// PER-FUNCTION MODEL CHOICE (ai_* steps): proves that the model chosen on an ai_generate step
// (a) ROUND-TRIPS through schema/API/DB and (b) reaches Core END-TO-END — a nonexistent
// step model makes the run FAIL, without one (default model) it works.
//
//   node step-model.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
let auth;
const post = async (p, b) => (await j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, body: JSON.stringify(b) }))).data;
const put = async (p, b) => (await j(await fetch(`${APPS}${p}`, { method: 'PUT', headers: auth, body: JSON.stringify(b) }))).data;
const get = async (p) => (await j(await fetch(`${APPS}${p}`, { headers: auth }))).data;

const node = (model) => ({
  nodes: [
    { type: 'start', id: 's', position: { x: 0, y: 0 } },
    {
      type: 'ai_generate', id: 'g', position: { x: 0, y: 1 },
      prompt: 'Sag in einem Wort: ok', resultKey: 'r',
      ...(model ? { model } : {}),
    },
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

  const slug = 'step-model-' + Math.random().toString(36).slice(2, 8);
  const appId = (await post('/api/admin/apps', { slug, name: 'Step Model' })).id;

  // 1) Create action with ai_generate step + nonexistent model
  const actionId = (await post(`/api/admin/apps/${appId}/actions`, { name: 'Gen', config: node('kein-echtes-modell-xyz') })).id;

  // 2) ROUND-TRIP: the per-step model is persisted through schema/API/DB
  const fetched = await get(`/api/admin/actions/${actionId}`);
  const genNode = fetched.config.nodes.find((n) => n.type === 'ai_generate');
  ck('AC1 Pro-Step-Modell round-trippt durch Schema/API/DB', genNode?.model === 'kein-echtes-modell-xyz', `model=${genNode?.model}`);

  // 3) CONCLUSIVE: invalid step model → run fails (the model reaches Core)
  const badRun = await runStatus(appId, actionId);
  ck('AC2 ungültiges Step-Modell → Lauf scheitert (reicht bis Core)', badRun === 'error', `status ${badRun}`);

  // 4) Remove step model (⇒ default model) → run works
  await put(`/api/admin/actions/${actionId}`, { name: 'Gen', config: node(null) });
  const goodRun = await runStatus(appId, actionId);
  ck('AC3 ohne Step-Modell (Standardmodell) → Lauf klappt', goodRun === 'success', `status ${goodRun}`);

  console.log(`\n── Pro-Funktion-Modellwahl: ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
