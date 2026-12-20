#!/usr/bin/env node
// P6 — Bidirectionality: Apps as a TOOL for Core's agents (MCP, Streamable HTTP). Core = brain, Apps =
// hands. Proves end-to-end: Core connects to the Apps MCP server, discovers the curated tool, and a
// Core agent (tool_calling setup) calls it autonomously → a record is created in an Apps app.
//
//   CORE_ADMIN_KEY=… CORE_API_KEY=… APPS_MCP_TOKEN=… node validation/verzahnung/mcp-bridge.mjs
import { execFileSync, execSync } from 'node:child_process';
import { collectionTable } from '../lib/collection-table.mjs';
const APPS = process.env.APPS_URL ?? 'http://localhost:8081';
const CORE = process.env.CORE_URL ?? 'http://localhost:8091';
const AK = process.env.CORE_ADMIN_KEY, BK = process.env.CORE_API_KEY, MCP = process.env.APPS_MCP_TOKEN;
if (!AK || !BK || !MCP) { console.error('CORE_ADMIN_KEY / CORE_API_KEY / APPS_MCP_TOKEN nötig'); process.exit(1); }
const j = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
const cadm = { 'X-Admin-Key': AK, 'Content-Type': 'application/json' };
const cpost = (p, b) => fetch(`${CORE}/api/v1/admin${p}`, { method: 'POST', headers: cadm, body: JSON.stringify(b) });
const cget = (p) => fetch(`${CORE}/api/v1/admin${p}`, { headers: { 'X-Admin-Key': AK } }).then((r) => r.json());
const cdel = (p) => fetch(`${CORE}/api/v1/admin${p}`, { method: 'DELETE', headers: { 'X-Admin-Key': AK } });
const CODE = 'AGENTCODE' + Math.floor(Math.random() * 9000 + 1000);
let pass = 0, fail = 0;
const ck = (n, ok, d) => { console.log(`${ok ? '✅' : '❌'} ${n}${d ? ` (${d})` : ''}`); ok ? pass++ : fail++; };

async function main() {
  const { token } = await j(await fetch(`${APPS}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }) }));
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const apps = (await j(await fetch(`${APPS}/api/admin/apps`, { headers: auth }))).data;

  // Demo app 'agent-hands' with opt-in AGENT_TOOLS_ENABLED=true (otherwise the MCP server rejects write access)
  const old = apps.find((a) => a.slug === 'agent-hands');
  if (old) await fetch(`${APPS}/api/admin/apps/${old.id}`, { method: 'DELETE', headers: auth });
  const hid = (await j(await fetch(`${APPS}/api/admin/apps`, { method: 'POST', headers: auth, body: JSON.stringify({ slug: 'agent-hands', name: 'Agent Hands' }) }))).data.id;
  await fetch(`${APPS}/api/admin/apps/${hid}/variables`, { method: 'PUT', headers: auth, body: JSON.stringify({ variables: [{ key: 'AGENT_TOOLS_ENABLED', value: 'true' }] }) });

  // Register MCP server in Core (Streamable HTTP, bearer header)
  for (const s of await cget('/mcp-servers')) if (s.name === 'morfira-apps') await cdel(`/mcp-servers/${s.id}`);
  const sid = (await (await cpost('/mcp-servers', { name: 'morfira', transport: 'http', endpoint: 'http://apps-backend:3001/mcp', headers: { Authorization: `Bearer ${MCP}` } })).json()).id;

  // AC1 — Core connects + discovers the curated Apps tool
  const test = await (await cpost(`/mcp-servers/${sid}/test`, {})).json();
  ck('AC1 Core verbindet sich mit dem Apps-MCP-Server + zählt Tools', test.ok === true && test.tools >= 1, JSON.stringify(test));
  const disc = await (await cpost(`/mcp-servers/${sid}/discover`, {})).json();
  const toolName = (disc.tools || []).find((t) => t.includes('apps_create_record'));
  ck('AC1 Tool entdeckt (apps_create_record)', !!toolName, toolName);

  // tool_calling setup with the discovered tool
  for (const s of await cget('/setups')) if (s.slug === 'apps-hands') await cdel(`/setups/${s.id}`);
  await cpost('/setups', { slug: 'apps-hands', name: 'Apps Hands', mode: 'tool_calling', model: 'gpt-4o-mini', tools: [{ tool: toolName }] });

  // AC2 — the Core agent calls the Apps tool autonomously
  await fetch(`${CORE}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${BK}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'apps-hands', messages: [{ role: 'user', content: `Lege in der App 'agent-hands' in der Collection 'tasks' einen Datensatz an. data = {"title":"Vom Core-Agent erstellt","code":"${CODE}"}. Bestätige knapp.` }] }) }).then((r) => r.json());
  await new Promise((r) => setTimeout(r, 1000));

  // AC3 — the record is in the Apps app, written via MCP (changed_by=mcp:core-agent)
  // Arguments as a list instead of a shell string: the table name carries "…" quotation marks.
  const q = (sql) => execFileSync('docker', ['exec', 'morfira-db', 'psql', '-U', 'morfira', '-d', 'morfira', '-tAc', sql], { encoding: 'utf8' }).trim();
  const hit = q(`SELECT count(*) FROM ${collectionTable(q, hid, 'tasks')} t WHERE t::text LIKE '%${CODE}%'`);
  ck('AC2/AC3 Core-Agent legte den Datensatz in Apps an', hit === '1', `Treffer=${hit}`);
  const by = q(`SELECT changed_by FROM app.application_record_history WHERE app_id=${hid} ORDER BY id DESC LIMIT 1`);
  ck('AC3 geschrieben via MCP-Tool (changed_by=mcp:core-agent)', by.includes('mcp:core-agent'), by);

  // Clean up
  for (const s of await cget('/setups')) if (s.slug === 'apps-hands') await cdel(`/setups/${s.id}`);
  await cdel(`/mcp-servers/${sid}`);
  await fetch(`${APPS}/api/admin/apps/${hid}`, { method: 'DELETE', headers: auth });

  console.log(`\n── MCP-Brücke (P6): ${fail === 0 ? 'BESTANDEN' : 'BEFUND'} (${pass}/${pass + fail}) ──`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
