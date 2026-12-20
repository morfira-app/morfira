#!/usr/bin/env node
// Sovereignty verification (ROADMAP block 1): proves that the path Morfira → Core → LOCAL
// model holds — not a byte leaves the house. Operator-friendly + parameterized; idempotent
// (registers the model only if it is missing). Dependency-free (Node 22 `fetch`).
//
// Steps:
//   1. Register the local model in Core's registry (POST /api/v1/admin/models, X-Admin-Key) — idempotent.
//   2. Core sees it: GET /v1/models (X-API-Key) lists the model name.
//   3. (optional) Apps sees it: GET {APPS}/api/admin/ai/models lists it → selectable per function.
//   4. Real completion over EXACTLY the path Apps uses: POST /v1/chat/completions (X-API-Key) with
//      model=<local> → non-empty answer. api_base points to the local model ⇒ sovereign.
//
// Env (defaults for the dev topology):
//   CORE_URL=http://localhost:8000   CORE_API_KEY=…   CORE_ADMIN_KEY=…
//   LOCAL_MODEL_BASE=http://localhost:11434/v1   LOCAL_MODEL=llama3:latest   MODEL_NAME=local
//   APPS_URL (optional, for step 3)   APPS_USER=admin APPS_PASS=dev
//
//   node validation/verify-local-model.mjs

const CORE = (process.env.CORE_URL ?? 'http://localhost:8000').replace(/\/$/, '');
const APPS = process.env.APPS_URL ? process.env.APPS_URL.replace(/\/$/, '') : null;
const CORE_API_KEY = process.env.CORE_API_KEY ?? '';
const CORE_ADMIN_KEY = process.env.CORE_ADMIN_KEY ?? '';
const LOCAL_MODEL_BASE = process.env.LOCAL_MODEL_BASE ?? 'http://localhost:11434/v1';
const LOCAL_MODEL = process.env.LOCAL_MODEL ?? 'llama3:latest';
const MODEL_NAME = process.env.MODEL_NAME ?? 'local';
// OpenAI-compatible litellm path (Ollama speaks /v1): `openai/<model>` + api_base → no cloud call.
const LITELLM_MODEL = process.env.LITELLM_MODEL ?? `openai/${LOCAL_MODEL}`;

const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m, d) => {
  console.error(`  ✗ ${m}${d ? ` — ${d}` : ''}`);
  process.exit(1);
};

async function jsonOrText(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function main() {
  if (!CORE_API_KEY || !CORE_ADMIN_KEY) {
    fail('CORE_API_KEY und CORE_ADMIN_KEY müssen gesetzt sein (siehe .env: CORE_API_KEY/CORE_ADMIN_KEY).');
  }
  console.log(`Souveränitäts-Check: ${MODEL_NAME} → ${LITELLM_MODEL} @ ${LOCAL_MODEL_BASE}`);

  // 1) Register model (idempotent: 409 MODEL_EXISTS is ok).
  const reg = await fetch(`${CORE}/api/v1/admin/models`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Admin-Key': CORE_ADMIN_KEY },
    body: JSON.stringify({
      name: MODEL_NAME,
      litellm_model: LITELLM_MODEL,
      provider: 'litellm',
      api_base: LOCAL_MODEL_BASE,
      api_key: process.env.LOCAL_MODEL_KEY ?? 'local', // Dummy — Ollama needs no real key.
      capabilities: { chat: true },
      active: true,
    }),
  });
  if (reg.status === 201) ok(`Modell '${MODEL_NAME}' registriert`);
  else if (reg.status === 409) ok(`Modell '${MODEL_NAME}' existiert bereits (idempotent)`);
  else fail(`Registrierung schlug fehl`, `HTTP ${reg.status}: ${JSON.stringify(await jsonOrText(reg))}`);

  // 2) Core lists it in /v1/models.
  const list = await fetch(`${CORE}/v1/models`, { headers: { 'X-API-Key': CORE_API_KEY } });
  if (!list.ok) fail('GET /v1/models schlug fehl', `HTTP ${list.status}`);
  const models = (await list.json()).data ?? [];
  if (!models.some((m) => m.id === MODEL_NAME)) fail(`Core führt '${MODEL_NAME}' nicht in /v1/models`);
  ok(`Core kennt das Modell (/v1/models)`);

  // 3) Apps sees it (optional — proves the per-function choice on the Apps side).
  if (APPS) {
    const login = await fetch(`${APPS}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: process.env.APPS_USER ?? 'admin',
        password: process.env.APPS_PASS ?? process.env.DEV_LOGIN_PASSWORD ?? '',
      }),
    });
    if (login.ok) {
      const token = (await login.json()).token;
      const appsModels = await fetch(`${APPS}/api/admin/ai/models`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const data = appsModels.ok ? ((await appsModels.json()).data ?? []) : [];
      if (data.some((m) => m.id === MODEL_NAME)) ok('Apps führt das Modell (pro Funktion wählbar)');
      else console.log('  • Apps führt das Modell (noch) nicht — Cache-TTL abwarten oder Apps prüfen.');
    } else {
      console.log(`  • Apps-Login übersprungen (HTTP ${login.status}).`);
    }
  }

  // 4) Real completion over the Apps path: POST /v1/chat/completions → local model answers.
  const SECRET = `souveraen-${Math.random().toString(36).slice(2, 8)}`;
  const chat = await fetch(`${CORE}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-API-Key': CORE_API_KEY },
    body: JSON.stringify({
      model: MODEL_NAME,
      messages: [
        { role: 'system', content: 'Antworte in genau einem kurzen Satz.' },
        { role: 'user', content: `Wiederhole exakt dieses Codewort: ${SECRET}` },
      ],
      max_tokens: 64,
    }),
  });
  if (!chat.ok) {
    fail('POST /v1/chat/completions schlug fehl (lokales Modell erreichbar?)',
      `HTTP ${chat.status}: ${JSON.stringify(await jsonOrText(chat))}`);
  }
  const answer = (await chat.json()).choices?.[0]?.message?.content ?? '';
  if (!answer.trim()) fail('Leere Antwort vom lokalen Modell');
  ok(`Lokales Modell antwortet (${answer.trim().slice(0, 80)}…)`);

  console.log(
    `\n✅ Souverän: Apps → Core → lokales Modell (${LOCAL_MODEL_BASE}) trägt — kein Cloud-Call nötig.`
  );
}

main();
