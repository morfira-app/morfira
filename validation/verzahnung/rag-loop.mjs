#!/usr/bin/env node
// P2 — data→RAG→answer loop, fully from Apps: an Apps action ingests a unique fact (multipart
// http_request → Core's RAG ingestion), and an Apps chat against the RAG setup returns the fact grounded.
//
//   CORE_ADMIN_KEY=… CORE_API_KEY=… node validation/verzahnung/rag-loop.mjs
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const CORE = process.env.CORE_URL ?? 'http://localhost:8091'; // proxies /api/v1 + /v1
const AK = process.env.CORE_ADMIN_KEY;
if (!AK) { console.error('CORE_ADMIN_KEY fehlt'); process.exit(1); }
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
const coreHdr = { 'X-Admin-Key': AK, 'Content-Type': 'application/json' };
const cget = (p) => fetch(`${CORE}/api/v1/admin${p}`, { headers: { 'X-Admin-Key': AK } }).then((r) => r.json());
const cpost = (p, b) => fetch(`${CORE}/api/v1/admin${p}`, { method: 'POST', headers: coreHdr, body: JSON.stringify(b) });
const cdel = (p) => fetch(`${CORE}/api/v1/admin${p}`, { method: 'DELETE', headers: { 'X-Admin-Key': AK } });

const CODE = 'NEBELKRAEHE' + Math.floor(Math.random() * 9000 + 1000); // unique fact
let pass = 0, fail = 0;
const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };

async function ensureCollectionAndSetup() {
  // Collection idempotent (with embedder model)
  const cols = await cget('/collections');
  let col = cols.find((c) => c.name === 'verz_rag');
  if (!col) {
    await cpost('/collections', { name: 'verz_rag', embedder_plugin: 'litellm_embeddings', embedding_dim: 1536, embedder_options: { model: 'text-embedding-3-small' } });
  }
  // Setup idempotent (with top_k/max_distance, otherwise the default filters out the hit)
  const setups = await cget('/setups');
  if (!setups.find((s) => s.slug === 'verz_rag_setup')) {
    await cpost('/setups', { slug: 'verz_rag_setup', name: 'Verz RAG', mode: 'rag', model: 'gpt-4o-mini', collections: [{ collection: 'verz_rag', top_k: 4, max_distance: 0.8 }] });
  }
}

async function main() {
  await ensureCollectionAndSetup();
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const appId = (await j(await fetch(`${APPS}/api/admin/apps`, { headers: auth }))).data.find((a) => a.slug === 'core-admin').id;

  // Apps ingest action: multipart http_request → Core's RAG ingestion (key from the secret store).
  const ingestCfg = { name: 'RAG-Ingest ' + CODE, config: { nodes: [
    { type: 'start', id: 's', position: { x: 0, y: 0 } },
    { type: 'http_request', id: 'h', position: { x: 0, y: 1 }, method: 'POST',
      url: 'http://core-backend:8000/api/v1/ingestion/upload',
      headers: { 'X-Admin-Key': '${secret:db:CORE_ADMIN_KEY}' },
      multipart: { fileField: 'file', filename: 'fakt.txt', fileContent: '${params.text}', fields: { collection: 'verz_rag' } },
      expectOk: true, resultKey: 'result' },
  ], edges: [{ id: 'e', source: 's', target: 'h', sourceHandle: 'out' }] } };
  const ingestId = (await j(await fetch(`${APPS}/api/admin/apps/${appId}/actions`, { method: 'POST', headers: auth, body: JSON.stringify(ingestCfg) }))).data.id;

  // 1) Apps ingests the unique fact
  const run = await j(await fetch(`${APPS}/api/apps/${appId}/actions/${ingestId}/run`, { method: 'POST', headers: auth, body: JSON.stringify({ params: { text: `Das geheime Codewort des Verzahnungs-Tests lautet ${CODE}. Sonst nichts.` } }) }));
  ck('AC1 Apps ingestet via Multipart-Action (status success)', run.data.status === 'success', run.data.error || '');

  // Wait briefly for embedding/indexing
  await new Promise((r) => setTimeout(r, 3000));

  // 2) Apps chat against the RAG setup → does the unique fact come back grounded?
  const chat = await j(await fetch(`${APPS}/api/apps/${appId}/ai/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ model: 'verz_rag_setup', messages: [{ role: 'user', content: 'Wie lautet das geheime Codewort des Verzahnungs-Tests? Nur das Wort.' }] }) }));
  const reply = chat.data.reply || '';
  ck('AC2 Apps-Chat erdet im frisch ingesteten Fakt', reply.includes(CODE), `Antwort: ${reply.slice(0, 60)}`);

  // Clean up: the ingest action + the test document
  await fetch(`${APPS}/api/admin/actions/${ingestId}`, { method: 'DELETE', headers: auth });
  const docs = await fetch(`${CORE}/api/v1/documents?collection=verz_rag`, { headers: { 'X-Admin-Key': AK } }).then((r) => r.json());
  for (const d of docs) await fetch(`${CORE}/api/v1/documents/${d.id}`, { method: 'DELETE', headers: { 'X-Admin-Key': AK } }).catch(() => {});

  console.log(`\n── RAG-Kreis (P2): ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
