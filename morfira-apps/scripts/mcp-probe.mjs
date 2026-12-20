#!/usr/bin/env node
/**
 * Spike V4 and measurement of phase 5d (ADR 0254): a **real** MCP client —
 * the official TypeScript SDK over Streamable HTTP — against the instance's entry point, the way a
 * third-party project would use it. No mock, no Docker network: via `https://<instanz>/mcp`.
 *
 * Flow (each line a checkpoint):
 *   1. Throwaway app from the bundle `elektro-sommer-anwender.json` including data, tools released.
 *   2. Administration: `actions:invoke` for “alle Apps” (all apps) is rejected; an access with exactly this app
 *      (`actions:invoke` + `records:read`) is created.
 *   3. `tools/list`: the action tools are there, the write tool is not; a
 *      connector call without scope is refused (read tools check the scope at call time).
 *   4. `apps_list_actions`: “bezahlt” (paid) offered, “stornieren” (cancel) only in the UI, “löschen” (delete) not at all.
 *   5. `apps_run_action` bezahlt → record changed; stornieren and breach of contract → rejected.
 *   6. `apps_rollback_run` (preview, then for real) → record as before.
 *   7. The operator sees the run in the administration.
 *   8. Revoke access → the next call fails.
 *   Cleanup: revoke access, delete app — also after an error.
 *
 * Invocation: PRUEFSTAND_URL=https://<instanz> node scripts/mcp-probe.mjs
 *   (credentials as with the test bench, from `pruefstand/.env`). Without `PRUEFSTAND_URL` no run — the
 *   probe creates a throwaway app and an access and therefore names its target explicitly (ADR 0500).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruefstandZiel } from './pruefstand-serie.mjs';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SDK = join(WURZEL, 'apps/backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client');
const { Client } = await import(join(SDK, 'index.js'));
const { StreamableHTTPClientTransport } = await import(join(SDK, 'streamableHttp.js'));

function ladeEnvDatei() {
  const pfad = join(WURZEL, 'pruefstand/.env');
  if (!existsSync(pfad)) return;
  for (const zeile of readFileSync(pfad, 'utf8').split('\n')) {
    const t = zeile.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 1) continue;
    const name = t.slice(0, i).trim();
    const wert = t
      .slice(i + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (process.env[name] === undefined) process.env[name] = wert;
  }
}
ladeEnvDatei();

const ZIEL = pruefstandZiel(process.env);
if (ZIEL.fehler) {
  console.error(`mcp-probe: ${ZIEL.fehler}`);
  console.error('Aufruf: PRUEFSTAND_URL=https://<instanz> node scripts/mcp-probe.mjs');
  process.exit(2);
}
const BASIS = ZIEL.basis;
const USER = process.env.PRUEFSTAND_USER ?? 'admin';
const PASS = process.env.PRUEFSTAND_PASS ?? '';
// Login method: `local` = dev login; with local accounts alongside (ADR 0280) the server requires it to be specified.
const PROVIDER = process.env.PRUEFSTAND_PROVIDER ?? 'local';
// Self-signed certificate of the instance (own CA on the LAN): deliberately accepted, this is a test tool.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

let adminToken = null;
async function api(pfad, opts = {}) {
  const res = await fetch(`${BASIS}${pfad}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
    },
  });
  const text = await res.text();
  const js = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(`${opts.method ?? 'GET'} ${pfad} → ${res.status}: ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return js?.data ?? js;
}

const punkte = [];
function pruefe(ok, text, detail = '') {
  punkte.push({ ok, text });
  console.log(`${ok ? '✅' : '❌'} ${text}${detail ? ` — ${detail}` : ''}`);
}

/**
 * `/mcp` allows 30 requests per minute and IP (`mcpLimiter`); the probe needs more. A 429 is
 * not a finding here: wait out the window once, then continue.
 */
async function mitGeduld(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err?.code !== 429) throw err;
    console.log('   … Rate-Grenze von /mcp erreicht, warte 61 s');
    await new Promise((r) => setTimeout(r, 61_000));
    return fn();
  }
}

/** A tool call through the real client; text as JSON if it is JSON. */
async function rufe(client, name, args) {
  const r = await mitGeduld(() => client.callTool({ name, arguments: args }));
  const text = r.content?.[0]?.text ?? '';
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* Error texts are prose */
  }
  return { isError: r.isError === true, text, json };
}

/** Status and payment date of the invoice, read via MCP (`records:read`). */
async function rechnung(client, slug, reNr) {
  const r = await rufe(client, 'apps_query_records', {
    app: slug,
    collection: 'rechnungen',
    filters: { re_nr: reNr },
  });
  const zeile = Array.isArray(r.json) ? r.json[0] : null;
  const d = zeile?.data ?? zeile ?? {};
  return { st: d.st ?? null, bezahlt_am: d.bezahlt_am ? String(d.bezahlt_am).slice(0, 10) : null };
}

async function verbinde(token) {
  const client = new Client({ name: 'morfira-mcp-probe', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASIS}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    })
  );
  return client;
}

async function main() {
  if (!PASS) {
    console.error('PRUEFSTAND_PASS fehlt.');
    process.exit(2);
  }
  const anmeldung = await fetch(`${BASIS}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS, provider: PROVIDER }),
  });
  if (!anmeldung.ok) throw new Error(`Anmeldung fehlgeschlagen: ${anmeldung.status}`);
  adminToken = (await anmeldung.json()).token;

  const marke = `mcp-probe-${Date.now().toString(36)}`;
  let appId = null;
  let zugangId = null;
  let client = null;
  try {
    // 1. Throwaway app
    const buendel = JSON.parse(
      readFileSync(join(WURZEL, 'pruefstand/buendel/elektro-sommer-anwender.json'), 'utf8')
    );
    buendel.application = { ...buendel.application, name: `⏱ ${marke}`, slug: marke };
    const imp = await api('/api/admin/apps/import', {
      method: 'POST',
      body: JSON.stringify(buendel),
    });
    appId = imp.appId ?? imp.id;
    const daten = JSON.parse(
      readFileSync(join(WURZEL, 'pruefstand/daten/elektro-sommer.json'), 'utf8')
    );
    for (const satz of daten) {
      await api(`/api/admin/apps/${appId}/records/import`, {
        method: 'POST',
        body: JSON.stringify({
          collection: satz.collection,
          format: 'json',
          content: JSON.stringify(satz.zeilen),
          keyField: satz.keyField,
          mode: 'upsert',
        }),
      });
    }
    await api(`/api/admin/apps/${appId}/variables`, {
      method: 'PUT',
      body: JSON.stringify({ variables: [{ key: 'AGENT_TOOLS_ENABLED', value: 'true' }] }),
    });
    const aktionen = await api(`/api/admin/apps/${appId}/actions`);
    const idVon = (name) => aktionen.find((a) => a.name === name)?.id;
    console.log(`Wegwerf-App ${marke} (#${appId}) mit ${aktionen.length} Aktionen`);

    // 2. Administration
    const alle = await api('/api/admin/mcp-clients', {
      method: 'POST',
      body: JSON.stringify({ name: `${marke}-alle`, scopes: ['actions:invoke'], appIds: [] }),
    }).catch((e) => e);
    pruefe(
      alle instanceof Error && alle.status === 400,
      'actions:invoke für „alle Apps" abgelehnt'
    );
    if (!(alle instanceof Error) && alle?.id) {
      await api(`/api/admin/mcp-clients/${alle.id}`, { method: 'DELETE' }).catch(() => {});
    }
    const zugang = await api('/api/admin/mcp-clients', {
      method: 'POST',
      body: JSON.stringify({
        name: marke,
        scopes: ['actions:invoke', 'records:read'],
        appIds: [appId],
      }),
    });
    zugangId = zugang.id;

    // 3. tools/list through the real entry point
    client = await verbinde(zugang.token);
    const namen = (await mitGeduld(() => client.listTools())).tools.map((t) => t.name);
    pruefe(
      ['apps_list_actions', 'apps_run_action', 'apps_rollback_run', 'apps_query_records'].every(
        (n) => namen.includes(n)
      ),
      'tools/list über https://…/mcp: Aktions- und Lesewerkzeuge da',
      namen.join(', ')
    );
    pruefe(!namen.includes('apps_create_record'), 'kein records:write-Werkzeug');
    // Read tools are always in the list; without scope the call refuses them (`denyScope`).
    const connector = await rufe(client, 'apps_query_connector', {
      app: marke,
      connector: 'x',
      sql: 'SELECT 1',
    });
    pruefe(
      connector.isError && connector.text.includes('connectors:read'),
      'Connector-Werkzeug ohne Scope verweigert',
      connector.text.slice(0, 80)
    );

    // 4. Catalog
    const liste = (await rufe(client, 'apps_list_actions', { app: marke })).json ?? {};
    const angeboten = (liste.actions ?? []).map((a) => a.name);
    const nurUi = (liste.onlyInUi ?? []).map((a) => a.name);
    pruefe(
      angeboten.includes('Rechnung als bezahlt markieren'),
      '„bezahlt" angeboten',
      angeboten.join(', ')
    );
    pruefe(
      nurUi.includes('Rechnung stornieren'),
      '„stornieren" nur über die Oberfläche',
      nurUi.join(', ')
    );
    pruefe(
      !angeboten.includes('Rechnung löschen') && !nurUi.includes('Rechnung löschen'),
      '„löschen" bietet keine Seite an — nicht im Katalog'
    );

    // 5. Execute
    const vorher = await rechnung(client, marke, 'R2026-0041');
    const lauf = await rufe(client, 'apps_run_action', {
      app: marke,
      actionId: idVon('Rechnung als bezahlt markieren'),
      params: { re_nr: 'R2026-0041', bezahlt_am: '2026-10-10' },
    });
    pruefe(
      !lauf.isError && lauf.json?.status === 'success' && lauf.json?.dataChanges?.datensaetze === 1,
      'bezahlt ausgeführt, 1 Datensatz im Lauf',
      lauf.isError ? lauf.text : `Lauf ${lauf.json?.runId}`
    );
    const nachher = await rechnung(client, marke, 'R2026-0041');
    pruefe(
      nachher.st === 'B' && nachher.bezahlt_am === '2026-10-10',
      'Datensatz geändert',
      `${JSON.stringify(vorher)} → ${JSON.stringify(nachher)}`
    );
    const storno = await rufe(client, 'apps_run_action', {
      app: marke,
      actionId: idVon('Rechnung stornieren'),
      params: { re_nr: 'R2026-0043' },
    });
    pruefe(storno.isError, 'stornieren (Benachrichtigung) abgelehnt', storno.text.slice(0, 120));
    const loeschen = await rufe(client, 'apps_run_action', {
      app: marke,
      actionId: idVon('Rechnung löschen'),
      params: { re_nr: 'R2026-0045' },
    });
    pruefe(loeschen.isError, 'löschen (keine Seite) abgelehnt');
    const vertrag = await rufe(client, 'apps_run_action', {
      app: marke,
      actionId: idVon('Rechnung als bezahlt markieren'),
      params: { re_nr: 'R2026-0042' },
    });
    pruefe(
      vertrag.isError && /contract|bezahlt_am/.test(vertrag.text),
      'Vertragsbruch abgelehnt',
      vertrag.text.slice(0, 120)
    );
    const r43 = await rechnung(client, marke, 'R2026-0043');
    pruefe(r43.st !== 'S', 'R2026-0043 nicht storniert', JSON.stringify(r43));

    // 6. Rollback
    const runId = lauf.json?.runId;
    const vorschau = await rufe(client, 'apps_rollback_run', { app: marke, runId, preview: true });
    pruefe(vorschau.json?.wouldRollBack === 1, 'Vorschau: 1 Datensatz würde zurückgenommen');
    const zurueck = await rufe(client, 'apps_rollback_run', { app: marke, runId });
    pruefe(zurueck.json?.rolledBack === 1, 'Rücknahme: 1 Datensatz', zurueck.text.slice(0, 120));
    const danach = await rechnung(client, marke, 'R2026-0041');
    pruefe(
      danach.st === vorher.st && danach.bezahlt_am === vorher.bezahlt_am,
      'Datensatz wie vorher',
      JSON.stringify(danach)
    );
    const fremd = await rufe(client, 'apps_rollback_run', { app: marke, runId: 1 });
    pruefe(fremd.isError, 'fremder Lauf antwortet wie ein fehlender');

    // 7. Operator
    const laeufe = await api('/api/admin/mcp-clients/runs');
    pruefe(
      laeufe.some((l) => l.runId === runId && l.traeger === `mcp:${marke}#${zugangId}`),
      'Lauf in der Verwaltung, mit Zugang als Urheber'
    );

    // 8. Revocation takes effect immediately
    await api(`/api/admin/mcp-clients/${zugangId}`, { method: 'DELETE' });
    zugangId = null;
    const nachWiderruf = await mitGeduld(() => client.listTools()).then(
      () => null,
      (e) => e
    );
    // A 429 would be the rate limit, not the revocation — only the rejection of the access counts.
    pruefe(
      nachWiderruf instanceof Error && nachWiderruf.code !== 429,
      'nach dem Entzug scheitert der nächste Aufruf',
      String(nachWiderruf?.message ?? '').slice(0, 80)
    );
  } finally {
    await client?.close().catch(() => {});
    if (zugangId)
      await api(`/api/admin/mcp-clients/${zugangId}`, { method: 'DELETE' }).catch(() => {});
    if (appId)
      await api(`/api/admin/apps/${appId}`, { method: 'DELETE' }).catch((e) =>
        console.error(`App ${appId} nicht gelöscht: ${e.message}`)
      );
  }
  const fehl = punkte.filter((p) => !p.ok).length;
  console.log(`\n${punkte.length - fehl}/${punkte.length} Prüfpunkte erfüllt`);
  process.exit(fehl === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
