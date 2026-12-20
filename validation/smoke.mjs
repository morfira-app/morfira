#!/usr/bin/env node
// Suite smoke test (ROADMAP block 4.6 / 7): proves in one run that the bundled on-prem product
// comes up AND the seam Morfira → Core holds — without an LLM key, hence deterministically green/red and
// suitable as a CI gate (`validation.yml`). Dependency-free (Node 22 `fetch`).
//
// Checked:
//   1. Apps frontend answers (bundle half A reachable).
//   2. Dev login + `/api/apps` → Apps backend + DB hold (schema `app`).
//   3. `/api/admin/ai/models` → Apps proxies Core's `/v1/models` (half B + the OpenAI-compatible seam,
//      exactly the timeout-hardened `listModels` path). Returns models AND setups (distinguished by kind).
//
//   APPS_URL (default http://localhost:8081), login admin/dev (compose default = development).
//   node validation/smoke.mjs   → prints ✓/✗ per step, exit 1 on the first failure.

const APPS = (process.env.APPS_URL ?? 'http://localhost:8081').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 10_000);

/** fetch with timeout — a hanging backend must not block the smoke forever. */
async function http(path, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${APPS}${path}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function ok(msg) {
  console.log(`  ✓ ${msg}`);
}
function fail(msg, detail) {
  console.error(`  ✗ ${msg}${detail ? ` — ${detail}` : ''}`);
  process.exit(1);
}

async function main() {
  console.log(`Suite-Smoke gegen ${APPS}`);

  // 1) Apps frontend reachable.
  try {
    const res = await http('/');
    if (!res.ok) return fail('Apps-Frontend antwortet nicht 2xx', `HTTP ${res.status}`);
    ok('Apps-Frontend erreichbar');
  } catch (err) {
    return fail('Apps-Frontend nicht erreichbar', err instanceof Error ? err.message : String(err));
  }

  // 2) Dev login → token (top-level `token`).
  let token;
  try {
    const res = await http('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: process.env.DEV_LOGIN_PASSWORD, provider: 'local' }),
    });
    if (!res.ok) return fail('Dev-Login schlug fehl', `HTTP ${res.status}`);
    const body = await res.json();
    token = body.token ?? body.data?.token;
    if (!token) return fail('Login-Antwort ohne Token');
    ok('Dev-Login (admin) liefert Token');
  } catch (err) {
    return fail('Login-Request fehlgeschlagen', err instanceof Error ? err.message : String(err));
  }
  const auth = { authorization: `Bearer ${token}` };

  // 3) Apps backend + DB: app list.
  try {
    const res = await http('/api/apps', { headers: auth });
    if (!res.ok) return fail('GET /api/apps schlug fehl', `HTTP ${res.status}`);
    const body = await res.json();
    const apps = body.data ?? body;
    if (!Array.isArray(apps)) return fail('GET /api/apps liefert kein Array');
    ok(`Apps-Backend + DB tragen (${apps.length} App(s))`);
  } catch (err) {
    return fail('GET /api/apps fehlgeschlagen', err instanceof Error ? err.message : String(err));
  }

  // 4) Seam Apps → Core: the Apps backend proxies Core's /v1/models (half B reachable).
  try {
    const res = await http('/api/admin/ai/models', { headers: auth });
    if (!res.ok) return fail('GET /api/admin/ai/models schlug fehl (Core nicht erreichbar?)', `HTTP ${res.status}`);
    const body = await res.json();
    const models = body.data ?? body;
    if (!Array.isArray(models)) return fail('Modell-Liste ist kein Array');
    const setups = models.filter((m) => m.kind === 'setup').length;
    ok(`Naht Apps→Core trägt: ${models.length} Eintrag/Einträge (davon ${setups} Setup(s))`);
  } catch (err) {
    return fail('Apps→Core /v1/models fehlgeschlagen', err instanceof Error ? err.message : String(err));
  }

  console.log('\nSmoke OK — das Bündel ist hochgefahren und die Apps→Core-Naht trägt.');
}

main();
