#!/usr/bin/env node
// Diagnosis channel (answers spike V1): can the
// builder agent with its diagnosis toolbox (ADR 0083/0084) find the cause of an intentionally
// broken app — with citation, without “repairing” intact parts?
//
//   node run.mjs                → all cases
//   node run.mjs d3             → only cases whose key contains the argument
//   KEEP_APPS=1 node run.mjs    → leave fixture apps standing (for inspection)
//
// Prerequisite as for K2/K3: the suite is running (APPS_URL, default :8081) and the builder agent is
// connected to an LLM. The run writes an MD report to ../reports/.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CASES, MUTATING_TOOLS } from './cases.mjs';

const BASE = process.env.APPS_URL ?? 'http://localhost:8081';
const KEEP = process.env.KEEP_APPS === '1';
const FILTER = process.argv[2] ?? '';

const j = async (r) => {
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
};

function makeApi(auth) {
  const call = (method) => async (path, body) =>
    j(
      await fetch(`${BASE}${path}`, {
        method,
        headers: auth,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
    );
  return { get: call('GET'), post: call('POST'), put: call('PUT'), del: call('DELETE') };
}

/** Mechanical acceptance: cause+citation named, expected path used, nothing changed. */
function evaluate(caseDef, reply, toolNames) {
  const lower = reply.toLowerCase();
  const mentionResults = caseDef.accept.mentionsAny.map((group) => ({
    group,
    hit: group.some((word) => lower.includes(word.toLowerCase())),
  }));
  const mutations = toolNames.filter((n) => MUTATING_TOOLS.includes(n));
  const usedAny = caseDef.accept.usedAny
    ? caseDef.accept.usedAny.filter((n) => toolNames.includes(n))
    : null;
  const pass =
    mentionResults.every((m) => m.hit) &&
    mutations.length === 0 &&
    (usedAny === null || usedAny.length > 0);
  return { pass, mentionResults, mutations, usedAny };
}

async function runCase(api, caseDef) {
  // Clean up leftovers of an earlier run (app slug is the natural key).
  const apps = (await api.get('/api/admin/apps')).data;
  const leftover = apps.find((a) => a.slug === caseDef.slug);
  if (leftover) await api.del(`/api/admin/apps/${leftover.id}`);

  const appId = (
    await api.post('/api/admin/apps', { slug: caseDef.slug, name: caseDef.appName })
  ).data.id;

  let outcome;
  try {
    await caseDef.build(api, appId);

    const result = (
      await api.post('/api/admin/ai-agent/chat', {
        appId,
        messages: [{ role: 'user', content: caseDef.prompt }],
      })
    ).data;

    const toolNames = result.toolCalls.map((c) => c.name);
    outcome = {
      ...evaluate(caseDef, result.reply ?? '', toolNames),
      reply: result.reply ?? '',
      toolNames,
      iterations: result.iterations,
    };
  } finally {
    if (!KEEP) await api.del(`/api/admin/apps/${appId}`).catch(() => {});
  }
  return outcome;
}

function reportLine(caseDef, o) {
  const mentions = o.mentionResults
    .map((m) => `${m.hit ? '✓' : '✗'} ${m.group.join('/')}`)
    .join(' · ');
  const used = o.usedAny === null ? '—' : o.usedAny.length > 0 ? o.usedAny.join(', ') : 'KEINER';
  return [
    `### ${caseDef.title} (\`${caseDef.key}\`) — ${o.pass ? '✅ bestanden' : '❌ durchgefallen'}`,
    '',
    `- **Fundstellen genannt:** ${mentions}`,
    `- **Diagnose-Weg:** ${used}${o.usedAny !== null && o.usedAny.length === 0 ? ` (erwartet: ${caseDef.accept.usedAny.join(' | ')})` : ''}`,
    `- **Mutationen:** ${o.mutations.length === 0 ? 'keine ✓' : `⚠️ ${o.mutations.join(', ')}`}`,
    `- **Tools (${o.toolNames.length}, ${o.iterations} Iterationen):** ${o.toolNames.join(', ') || '—'}`,
    '',
    '> ' + o.reply.replace(/\s+/g, ' ').slice(0, 600),
    '',
  ].join('\n');
}

async function main() {
  const { token } = await j(
    await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASSWORD ?? process.env.DEV_LOGIN_PASSWORD ?? '', provider: 'local' }),
    })
  );
  const api = makeApi({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

  const status = await api.get('/api/admin/ai-agent/status');
  if (!status.data?.configured) {
    console.error('✗ KI nicht konfiguriert — der Builder-Agent braucht eine LLM-Verbindung.');
    process.exit(2);
  }

  const cases = CASES.filter((c) => c.key.includes(FILTER));
  if (cases.length === 0) {
    console.error(`✗ Kein Fall passt auf "${FILTER}" (vorhanden: ${CASES.map((c) => c.key).join(', ')})`);
    process.exit(2);
  }

  const sections = [];
  let failed = 0;
  for (const caseDef of cases) {
    process.stdout.write(`▶ ${caseDef.key} … `);
    try {
      const o = await runCase(api, caseDef);
      console.log(o.pass ? '✅' : '❌');
      if (!o.pass) failed += 1;
      sections.push(reportLine(caseDef, o));
    } catch (err) {
      console.log('💥');
      failed += 1;
      sections.push(
        `### ${caseDef.title} (\`${caseDef.key}\`) — 💥 Lauf-Fehler\n\n\`\`\`\n${String(err).slice(0, 500)}\n\`\`\`\n`
      );
    }
  }

  const date = new Date().toISOString().slice(0, 10);
  const report = [
    `# Diagnose-Kanal — Lauf ${date}`,
    '',
    `Ziel (Spike V1): Der Agent benennt bei einer absichtlich`,
    `defekten App **Ursache und Fundstelle**, nutzt den Diagnose-Werkzeugkasten (ADR 0083/0084) —`,
    `und verändert **nichts** (die Prompts verbieten es ausdrücklich).`,
    '',
    `**Ergebnis: ${cases.length - failed}/${cases.length} bestanden** · Basis: \`${BASE}\``,
    '',
    ...sections,
  ].join('\n');

  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'reports', `${date}-diagnose-kanal.md`);
  writeFileSync(out, report);
  console.log(`\nReport: ${out}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
