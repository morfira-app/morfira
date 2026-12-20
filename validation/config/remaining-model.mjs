#!/usr/bin/env node
// PER-FUNCTION MODEL CHOICE — remaining AI functions: ai-chat element + workflow AI steps.
//  (1) ai-chat element: the model chosen in the request reaches Core (invalid → /ai/chat fails).
//  (2) Workflow AI step (ai_completion): the model field round-trips through schema/API/DB.
//
//   node remaining-model.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
let auth;
const post = async (p, b) => (await j(await fetch(`${APPS}${p}`, { method: 'POST', headers: auth, body: JSON.stringify(b) }))).data;
const get = async (p) => (await j(await fetch(`${APPS}${p}`, { headers: auth }))).data;

async function chatStatus(appId, model) {
  const r = await fetch(`${APPS}/api/apps/${appId}/ai/chat`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Sag ok' }], ...(model ? { model } : {}) }),
  });
  return r.ok;
}

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  let pass = 0; let fail = 0;
  const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };

  const slug = 'rest-model-' + Math.random().toString(36).slice(2, 8);
  const appId = (await post('/api/admin/apps', { slug, name: 'Rest Model' })).id;

  // (1) ai-chat element: model travels in the request to Core
  const bad = await chatStatus(appId, 'kein-echtes-modell-xyz');
  ck('AC1 ai-chat: ungültiges Modell → /ai/chat scheitert (reicht bis Core)', bad === false);
  const good = await chatStatus(appId, null);
  ck('AC2 ai-chat: ohne Modell (Standardmodell) → /ai/chat klappt', good === true);

  // (2) Workflow AI step: model round-trips through schema/API/DB
  const wf = await post('/api/admin/workflows', {
    name: 'WF Model ' + slug, triggerType: 'manual',
    config: {
      nodes: [
        { type: 'start', id: 's', position: { x: 0, y: 0 } },
        { type: 'ai_completion', id: 'c', position: { x: 0, y: 1 }, prompt: 'Sag ok', resultKey: 'r', model: 'mein-wf-modell' },
      ],
      edges: [{ id: 'e', source: 's', target: 'c', sourceHandle: 'out' }],
    },
  });
  const fetched = await get(`/api/admin/workflows/${wf.id}`);
  const cNode = fetched.config.nodes.find((n) => n.type === 'ai_completion');
  ck('AC3 Workflow-KI-Step: model round-trippt durch Schema/API/DB', cNode?.model === 'mein-wf-modell', `model=${cNode?.model}`);

  console.log(`\n── Restliche KI-Funktionen (Modellwahl): ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
