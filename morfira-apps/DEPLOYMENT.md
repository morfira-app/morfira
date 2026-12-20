<!-- translated from DEPLOYMENT.de.md, sha256:5a6b27790897 -->
**English** · [Deutsch](DEPLOYMENT.de.md)

# DEPLOYMENT.md

Production deployment of Morfira (G8). Dev operation (pnpm dev + Compose only for the DB)
stays unchanged — see `CLAUDE.md` → _Commands_.

## Production stack (Docker Compose)

```bash
# 1. Provide the required env (e.g. .env next to docker-compose.prod.yml, see the matrix below)
# 2. Build + start the stack
docker compose -f docker-compose.prod.yml up -d --build
# Frontend: http://<host>:${HTTP_PORT:-8080} — all /api routes are proxied internally to the backend
```

Components:

| Service    | Image/source                                    | Purpose                                                                                                          |
| ---------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `db`       | `postgres:16-alpine` + named volume             | Database (healthcheck `pg_isready`)                                                                              |
| `migrate`  | `apps/backend/Dockerfile`, stage **build**      | One-off `pnpm db:migrate` run before the backend starts (`service_completed_successfully`)                       |
| `backend`  | `apps/backend/Dockerfile`, stage **runtime**    | Express API :3001, non-root, healthcheck `GET /api/health`; resource storage as a volume under `/data/resources` |
| `frontend` | `apps/frontend/Dockerfile` (Vite build → nginx) | Static SPA + `/api` proxy (separate SSE block for `/api/stream`: `proxy_buffering off`, 1 h read timeout)        |

**Order/readiness:** `db` healthy → `migrate` succeeded → `backend` healthy → `frontend`.

**Seeding help content:** After `pnpm db:migrate`, run `pnpm help:seed` once — it fills `app.help_doc` idempotently from `docs/help/<category>/<type>.md` (only creates missing entries; `--force` overwrites). Runtime admin edits to the help persist in the DB (in the `db` volume) and can be written back to the versioned `.md` files via `pnpm help:export`.

The **startup guard** in the backend (`services/startup-checks.ts`, tested) refuses to start in
`NODE_ENV=production` and lists **all** problems if required values are missing or still set to
dev defaults.

**Behind your own reverse proxy/TLS:** keep the `frontend` port internal and point your own proxy
at `frontend:80`; `CORS_ORIGIN`/`FRONTEND_URL`/`OIDC_REDIRECT_URI` then carry the public https URL.

## Configuration matrix

**Required in production** (startup guard or `:?` check in compose):

| Variable                                                                                                              | Purpose                                                                            | Notes                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_PASSWORD`                                                                                                         | Postgres password                                                                  | compose enforces the value (`:?`); `DB_USER`/`DB_NAME` default to `morfira`                                                                                                                                                                         |
| `JWT_SECRET`                                                                                                          | Signature of the internal session JWT                                              | The guard rejects dev defaults, placeholders (`change-me…`) and values under 32 characters (ADR 0311)                                                                                                                                               |
| `COOKIE_SECRET`                                                                                                       | Signed cookies (OIDC login transaction)                                            | The guard rejects dev defaults, placeholders (`change-me…`) and values under 32 characters (ADR 0311)                                                                                                                                               |
| `CORS_ORIGIN`                                                                                                         | Public frontend origin                                                             | e.g. `https://morfira.example.com`                                                                                                                                                                                                                  |
| `AUTH_PROVIDER`                                                                                                       | Identity source(s) (G3) — a **comma-separated list** is possible (e.g. `konten,oidc`) | `local` is forbidden in production; for production use `konten` (local accounts, ADR 0280), `oidc` and/or `ldap`. With `konten`, create the first account with `scripts/konto-anlegen.sh <login> --admin` (Suite) — without an account nobody can reach the administration. Shared construction-site tablets: in “Accounts”, create an account of the kind **Device**, assign people, set PINs (ADR 0328) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`                                                                 | OIDC provider                                                                      | Required if `AUTH_PROVIDER` contains `oidc` (otherwise the guard reports the provider as unconfigured)                                                                                                                                              |
| `LDAP_URL`, `LDAP_BIND_DN`, `LDAP_BIND_PASSWORD`, `LDAP_SEARCH_BASE`                                                  | LDAP/AD provider (bind + search + bind)                                            | Required if `AUTH_PROVIDER` contains `ldap`; `LDAP_BIND_PASSWORD` via the secrets seam                                                                                                                                                              |
| `LDAP_USER_FILTER`, `LDAP_GROUPS_ATTR`, `LDAP_ADMIN_GROUPS`, `LDAP_DISPLAY_NAME_ATTR`, `LDAP_TLS_REJECT_UNAUTHORIZED` | optional LDAP parameters                                                           | Filter default `(uid={{username}})`; `LDAP_ADMIN_GROUPS` → `isAdmin` (DN/CN match); `…REJECT_UNAUTHORIZED=false` allows self-signed certificates                                                                                                     |
| `AUTH_LABEL_<TYPE>`                                                                                                   | Display name of a provider in the login UI (e.g. `AUTH_LABEL_OIDC="Company SSO"`)  | Default label per type                                                                                                                                                                                                                              |

**Optional / feature-dependent:**

| Variable                                                                                                | Feature                                                                                                                                                                                                                                                                                                                                                                                        | Default                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HTTP_PORT`                                                                                             | Published frontend port                                                                                                                                                                                                                                                                                                                                                                        | `8080`                                                                                                                                                                                         |
| `LOG_LEVEL`                                                                                             | Verbosity of the structured log (ADR 0140/0144: one JSON line per request with `requestId`, `route`, `status`, `durationMs`)                                                                                                                                                                                                                                                                   | `info`; `silent` in tests. `debug` for troubleshooting, `warn` for quiet — failures and slow sources stay visible even then. Log rotation is set by the Compose file (10 MB × 3 per service) |
| `FRONTEND_URL`                                                                                          | Target of the OIDC callback redirect                                                                                                                                                                                                                                                                                                                                                           | `CORS_ORIGIN`                                                                                                                                                                                  |
| `SESSION_TTL_HOURS`                                                                                     | Lifetime of a sign-in (session JWT) in hours, 1–8760 (ADR 0171/0179; in the bundle `APPS_SESSION_TTL_HOURS`). After it expires the user signs in again; there is no background renewal. Admin rights are determined fresh on every request, and “End sessions” (Roles tab) revokes immediately — the lifetime only limits how long a token stolen unnoticed stays valid | `24` (one day; `168` until ADR 0179)                                                                                                                                                           |
| `DEFAULT_LOCALE` | Default language of the instance, two letters (`de`, `en`; ADR 0589; in the bundle `MORFIRA_DEFAULT_LOCALE`). It applies to people with no choice of their own whose browser does not speak a supported language, and to work without a browser (notifications, e-mail). A choice made in the account menu is stored per person and takes precedence. Any other format prevents startup. In the bundle, `scripts/install.sh` writes the value (`--lang de\|en`, otherwise from the shell locale); `scripts/upgrade.sh` adds `de` to an older `.env`. The operations scripts speak the same language | `de` |
| `DEFAULT_REGION` | Region of the instance as a country code (ISO 3166-1, e.g. `DE`, `AT`, `IE`; ADR 0590; in the bundle `MORFIRA_REGION`). It determines how dates and numbers look — together with the person's language (`en` + `DE`: English words, German date, decimal comma). In the bundle, `scripts/install.sh` writes the value (`--region XX`, otherwise the country of the shell locale) | `DE` |
| `DEFAULT_CURRENCY` | Currency of the instance (ISO 4217, e.g. `EUR`, `CHF`; ADR 0590; in the bundle `MORFIRA_CURRENCY`) for amounts without their own currency, also in reports. AI costs have their own setting (ADR 0182) | `EUR` |
| `TRUST_PROXY_HOPS`                                                                                      | Number of proxy hops in front of the backend that append to `X-Forwarded-For` — Express derives from it the client address by which the rate limits count (ADR 0177). Too small: all clients share one limit; too large: the address can be forged via the header. Integers 0–10 only, otherwise the server refuses to start                                                                  | `1` (the frontend's nginx); the Suite TLS overlay sets `2` (Caddy → nginx), in the Suite bundle via `APPS_TRUST_PROXY_HOPS`                                                                    |
| `OIDC_SCOPES` / `OIDC_USERNAME_CLAIM` / `OIDC_GROUPS_CLAIM` / `OIDC_ADMIN_GROUPS` / `OIDC_REDIRECT_URI` | OIDC fine-tuning (the groups→admin mapping is configuration)                                                                                                                                                                                                                                                                                                                                   | `openid profile email` / `preferred_username` / `groups` / empty / derived from the request                                                                                                   |
| `APP_DB_ROLE_SECRET`                                                                                    | Secret (≥ 32 characters) from which the backend derives (HMAC) the passwords of the per-app roles `<schema>__lesen/__schreiben`; authored SQL then runs as the role of its app (ADR 0216). In the bundle, generated by `bootstrap.sh`/`install.sh` or `scripts/db-rollen-umstellen.sh`                                                                                                           | empty → no per-app roles                                                                                                                                                                       |
| `APP_DB_ROLE_CONNECTIONS`                                                                               | Maximum number of simultaneous connections of the per-app roles, **across all apps** (ADR 0216). Anyone above it waits up to 15 s; the warning `App role connection limit reached` appears at most once a minute. Sized against `max_connections` (default 100: Core ≤ 30, Apps 32, 3 reserved)                                                                                                | `20`                                                                                                                                                                                           |
| `DDL_DATABASE_URL`                                                                                      | Sign-in as the owner (`app_owner`) for schemas and tables per app (ADR 0210/0212). In the bundle taken from `APPS_MIGRATE_DB_*`. Test environment with a superuser: the same URL with `?options=-c%20role%3Dapp_owner` — otherwise new tables belong to the superuser, and startup warns (ADR 0497)                                                                                            | empty → `DATABASE_URL`                                                                                                                                                                         |
| `READ_DATABASE_URL` / `BACKUP_DATABASE_URL`                                                             | Separate logins for authored SQL (`app_reader`, pool behind `queryReadOnly`) and for the backup's `pg_dump` (`morfira_backup`) — ADR 0207. In the bundle set from the roles in the `.env`                                                                                                                                                                                                      | empty → `DATABASE_URL`                                                                                                                                                                         |
| `SECRETS_KEY`                                                                                           | `db:` secrets (G1, AES-256-GCM at rest)                                                                                                                                                                                                                                                                                                                                                        | empty → only `env:` secrets usable                                                                                                                                                             |
| `SECRET_ENV_ALLOW`                                                                                      | Environment variables that an `env:` reference may additionally read (comma-separated). Readable without an entry: `APP_SECRET_*` and the product's own references (`ANTHROPIC_API_KEY`, `AI_OPENAI_API_KEY`, `SMTP_PASS`); the core keys (`JWT_SECRET`, `SECRETS_KEY`, `DATABASE_URL` …) never (ADR 0164)                                                                                      | empty                                                                                                                                                                                          |
| `AI_PROVIDER` / `ANTHROPIC_API_KEY` / `AI_MODEL`                                                        | AI features (G2 registry)                                                                                                                                                                                                                                                                                                                                                                      | `anthropic` / empty → AI endpoints answer 503 / `claude-opus-4-8`                                                                                                                              |
| `AI_OPENAI_BASE_URL` / `AI_OPENAI_API_KEY`                                                              | OpenAI-compatible driver (`AI_PROVIDER=openai-compatible`, e.g. Morfira Core as a sovereign backend). **If the driver points to Morfira Core, this key needs the permission scope `act_as` there** — see the box below                                                                                                                                                                         | empty → driver unconfigured (503) / empty (no bearer)                                                                                                                                          |
| `AI_REQUEST_TIMEOUT_S`                                                                                  | Request/idle timeout of the seam to the OpenAI-compatible gateway (504 instead of an endless hang; generous for the VRAM load time of local models)                                                                                                                                                                                                                                            | `120`                                                                                                                                                                                          |
| `AI_AGENT_MAX_TOKENS` / `AI_MAX_TOKENS`                                                                 | `max_tokens` for the agent tool loop and for tool-less chat respectively (OpenAI-compatible driver, environment connection only; stored connections in the form, ADR 0323)                                                                                                                                                                                                                     | `16000` / `1024`                                                                                                                                                                               |
| `SMTP_HOST` (+ `SMTP_PORT/SECURE/USER/PASS/FROM`)                                                       | `send_email` step, operations alerts and test mail (ADR 0047/0377); in the bundle from `APPS_SMTP_*`                                                                                                                                                                                                                                                                                           | empty → step reports an error                                                                                                                                                                  |
| `SMTP_OAUTH2_TOKEN_URL` (+ `SMTP_OAUTH2_CLIENT_ID/CLIENT_SECRET/SCOPE/CLIENT_AUTH`)                     | Sign-in at the SMTP server via OAuth2 client credentials instead of a password (SASL `XOAUTH2`, ADR 0438) — e.g. Microsoft 365, setup: `../docs/MAIL-OAUTH2-M365.md`. With the token address set, `SMTP_USER` (the mailbox address) signs in with the access token, `SMTP_PASS` is not used; `SMTP_OAUTH2_CLIENT_AUTH` = `client_secret_post` (default) or `client_secret_basic`. The host of the token address counts as allowed (also in the internal network). The client secret is **not** a reference of the product: no `env:` reference of an app reads it, not even via `SECRET_ENV_ALLOW`. The operations check reports incomplete settings | empty → password as before                                                                                                                                                                     |
| `STORAGE_PROVIDER`                                                                                      | Storage backend for resource bytes (seam, ADR 0035)                                                                                                                                                                                                                                                                                                                                            | `local` (disk); `s3` for S3/MinIO object storage                                                                                                                                               |
| `RESOURCES_DIR`                                                                                         | Disk storage of the server resources (R5, `STORAGE_PROVIDER=local`; NFS/SAN: point it at the mount)                                                                                                                                                                                                                                                                                            | in the container `/data/resources` (volume)                                                                                                                                                    |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`                                            | S3/MinIO storage                                                                                                                                                                                                                                                                                                                                                                               | Required if `STORAGE_PROVIDER=s3` (startup guard); `S3_SECRET_KEY` via the secrets seam                                                                                                        |
| `S3_PORT`, `S3_USE_SSL`, `S3_REGION`, `S3_PATH_STYLE`                                                   | optional S3 connection parameters                                                                                                                                                                                                                                                                                                                                                              | `S3_USE_SSL=false` for http (dev MinIO); `S3_PATH_STYLE=false` for AWS virtual-host style                                                                                                      |
| `HTTP_STEP_ALLOW_PRIVATE`                                                                               | `http_request` step may call internal targets (intranet APIs) — SSRF guard opt-out                                                                                                                                                                                                                                                                                                             | `false` (private/reserved IP ranges blocked)                                                                                                                                                   |
| `SKILL_TRUSTED_PUBLIC_KEYS` / `SKILL_REQUIRE_APPROVAL`                                                  | Skill provenance (Ed25519, AL4) and the two-person approval gate respectively                                                                                                                                                                                                                                                                                                                  | empty → every skill “unverified” / `false`                                                                                                                                                     |
| `SANDBOX_MAX_WORKERS`                                                                                   | Sandbox workers running at the same time (JS functions, function columns, WASM) in the whole process; others wait up to 10 s, then “sandbox busy” (ADR 0176)                                                                                                                                                                                                                                   | `4`                                                                                                                                                                                            |
| `SSE_MAX_CONNECTIONS_PER_USER`                                                                          | Open `/api/stream` connections per user; above it the oldest is closed (ADR 0176)                                                                                                                                                                                                                                                                                                              | `10`                                                                                                                                                                                           |
| `BESTANDTEILE_ABGLEICH` | Core administration and Knowledge in step with the version (ADR 0451): at startup, reconcile the bundles in the image — create what is missing, update what differs. Only `true`/`1` turns it on; the Suite Compose file sets it, `docker-compose.prod.yml` (Apps without Core) does not | empty → off |
| `BESTANDTEILE_DIR` | Where the bundles are — set by the image itself (`/app/bundles`) | empty → the reconciliation reports an error in the operations check |
| `CORE_INTERNAL_URL` | How the backend reaches Core in the Compose network; the reconciliation rewrites the bundles' dev host to it | `http://core-backend:8000` |
| `CORE_ADMIN_KEY` / `CORE_API_KEY` / `APPS_AI_BACKEND_KEY` / `APPS_AI_BACKEND_BASE_URL` | Core keys that the reconciliation writes as the built-in parts' own `db:` secrets (before `listen`); `APPS_AI_BACKEND_KEY` (with `act_as`) counts as `CORE_API_KEY` as long as no foreign base is set. Never readable via an `env:` reference (ADR 0164) | empty → the operations check reports the missing key |
| `BACKEND_PLUGINS`                                                                                       | Build-time plugins (tier C / AL7): comma-separated module specifiers, hooked into the registries at startup (full in-process code, redeploy)                                                                                                                                                                                                                                                   | empty → no plugins                                                                                                                                                                             |
| `JWT_EXPIRES_IN`                                                                                        | Token lifetime                                                                                                                                                                                                                                                                                                                                                                                 | `7d`                                                                                                                                                                                           |

### Identity towards Morfira Core (`act_as`)

If `AI_OPENAI_BASE_URL` points to Morfira Core, Apps passes **the signed-in user** along with every
call (`X-End-User` + `X-End-User-Groups`, set from the session token). Core uses it to decide per
person which documents may enter retrieval.

Since ADR-018, Core enforces these rights **fail-closed** and accepts a claimed identity only from
keys with the permission scope **`act_as`** — otherwise any key holder could claim an arbitrary group
membership. The Apps→Core key therefore needs it.

**In the bundle this happens on its own** (ADR 0155): `scripts/core-einrichten.sh` (at the end of
`install.sh`) and `scripts/upgrade.sh` create the key `morfira-apps` with `api` + `act_as` via Core's
admin API, write it into the `.env` as `APPS_AI_BACKEND_KEY` and recreate `apps-backend` — which on
startup writes it as `CORE_API_KEY` into the Core administration and Knowledge (ADR 0451). Whether it
worked is shown by the setup status (step “Identity towards Morfira Core”). By hand — for example outside the
bundle — it works like this:

```bash
# create in Core (admin key); the plaintext is shown only once:
curl -X POST "$CORE_URL/api/v1/admin/api-keys" -H "X-Admin-Key: $CORE_ADMIN_KEY" \
     -H 'Content-Type: application/json' \
     -d '{"name":"morfira-apps","scopes":["api","act_as"]}'
# enter the returned key in Apps as AI_OPENAI_API_KEY
```

**Without `act_as`** much keeps working — but Core then ignores the identity: end users see only
documents **without** access restriction, private notes fail with `IDENTITY_REQUIRED`, and even the
attachment of one's own note cannot be retrieved (measured in the Second Brain spike, 2026-09). The
setup status therefore lists this as an open item.

### AI quota (daily limits, ADR 0181)

Apps counts every model call (`ai_usage`, ADR 0180) and checks the rules under
_Operations → AI usage_ **before** every call: daily limits in tokens (optionally costs) for the
whole instance, one app, one cost bearer or one function (e.g. the build agent); the strictest rule
applies. A rule warns from its threshold (operations alert `ops:alert`, e-mail to `ops.alertEmail`,
notice in the AI element) and blocks only with “Block at 100 %” — the call then answers with `429
AI_BUDGET_EXHAUSTED`, and an AI step in an action or workflow fails with this message. The day
begins at midnight in `ai.usage.timezone` (default `Europe/Berlin`, adjustable in the same tab).

**One** instance rule ships, and it only warns (10 million tokens per day) — an existing
installation behaves unchanged until the operator sets limits. With `AI_DAILY_TOKEN_LIMIT` (in the
bundle: `APPS_AI_DAILY_TOKEN_LIMIT`, asked for by `install.sh`), the backend sets this limit on the
instance rule at startup and makes it block; `0` makes it warn only. This applies as long as nobody
has edited the rule in the administration (ADR 0613). The administration's connection test
is counted but never blocked. Global admins are counted but do not fall under a rule for individual
cost bearers.

**The daily budget of the user assistant is one of these rules** (ADR 0183): “Function user assistant,
per cost bearer” — every user has their own limit, 1 million tokens per day by default, blocking, and
it also applies to global admins. The update (migration 156) rewrote the earlier setting
`assistant.daily_turns` (5,000 tokens per turn; `0` yields a disabled rule) and removed it. **This setting
no longer has any effect** — anyone who sets it again via SQL gets a notice in the “AI usage” tab; the
limit is maintained on the rule. An assistant user at the limit receives “Your quota for the assistant today is used up” (`429
AI_BUDGET_EXHAUSTED`).

**A call via `@env/…` (Morfira Core) can fail at two limits:** at Apps' quota
(`429 AI_BUDGET_EXHAUSTED`, before the call) and at Core's own daily budget (Core ADR-013, there per
agent, MCP access or council). This is not double counting — each side keeps its own budget:
Apps limits what its users and apps trigger; Core limits what it answers overall, including for
direct users and third-party MCP access. The two can be told apart by the message: Apps'
block arrives as `429 AI_BUDGET_EXHAUSTED` with scope and usage, Core's block as an error from the provider
(`502`, “OpenAI-compatible provider returned 429 …” with Core's reason).

### AI costs in euros (prices and rates, ADR 0182)

Costs appear where the provider reports them (OpenRouter, in US dollars). For all other paths —
`@env/…` via Core, Anthropic directly, local models — the operator maintains, under _Operations →
AI usage → Prices and rates_, a price per 1 million tokens (per connection and model, `@connection`
alone as the fallback; a local model may cost 0). The amount is stored at the time of the call; a
later price change does not alter past figures. For calls from before prices were maintained there is
the action “Recalculate costs” (preview, follow-up question, audit entry).

Evaluation and limiting happen in the **instance currency** (default EUR, changeable in the same tab).
**The operator maintains exchange rates by hand** (e.g. monthly from the invoice or the ECB
reference rate) — the instance deliberately does not query a rate service on the internet. **As long as
no rate is maintained for a currency, its costs count against no cost limit in euros**; the tab and
the rule say so explicitly. Anyone who sets a euro limit and works via OpenRouter therefore enters
the USD → EUR rate first.

## Health/readiness checks

- `GET /api/health` → `{ status, db, timestamp }` — also checks the DB connection; usable by the Docker
  healthcheck (backend) and orchestration.
- nginx serves `/` statically; the frontend counts as ready as soon as the container is running and the
  backend is healthy (compose `depends_on`).

## Out-of-process plugin services (Agentic Low Code, tier C / AL6)

A **skill** can provide a step via the `remote-step` seam whose logic runs in a **separate service**
(full, language-agnostic code, process-isolated). These plugin services are
**not** part of the Morfira core stack — the operator provides them (single-tenant
philosophy: your own plugin services). At runtime Morfira delegates via the `remote_call` step to
the `serviceUrl` declared in the skill, gated by the capability `net:plugin:<host>`.

- **Contract + reference implementation:** `examples/plugin-service/` (`server.mjs`, plain Node,
  no dependencies) — `GET /health` + `POST /` with `{ step, input, params } → { output }`, optional
  bearer auth (token via the secrets seam from `skill_remote_step.secret_ref`).
- **Compose (optional additional service next to the core stack):**
  ```yaml
  plugin-service:
    image: my-org/morfira-plugin-geocode:1.0.0   # the operator's own service container
    environment: { PLUGIN_TOKEN: ${PLUGIN_TOKEN:?} }   # in apps-backend the same value as APP_SECRET_PLUGIN_TOKEN
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:8080/health"]
      interval: 10s
  ```
  The skill then declares `serviceUrl: http://plugin-service:8080/` + `secretRef: env:APP_SECRET_PLUGIN_TOKEN` (an `env:` reference reads only allowed variables, ADR 0164) — or, better, `db:PLUGIN_TOKEN` from the encrypted store.
- **Security:** the process boundary is the security boundary — a crash/timeout of the plugin service
  only degrades the step (Morfira-side timeout 15 s), never the backend. Internal hosts (Docker network)
  are allowed; the target restriction is the `net:plugin:<host>` capability (operator consent
  when the skill is activated), and in addition the adapter always blocks the link-local/metadata range.

## Build-time plugins (Agentic Low Code, tier C / AL7, optional)

The **escalation tier** for self-hosting operators who trust their **own** code: a
classic in-process npm package (or local ESM module) that is hooked into the
existing registries (`registerStep`/`registerFileParser`/`registerDriver`/…) at backend startup.
Unlike the WASM sandbox (AL5) and the out-of-process service (AL6), this code runs **entirely in the
backend main process without sandbox protection** and needs a redeploy — hence deliberately not the
default path.

- **Activation:** `BACKEND_PLUGINS` = comma-separated module specifiers (npm package name or absolute
  path). They are imported dynamically at startup; a faulty/invalid plugin **stops
  startup** (fail-fast, like the startup guard). Successfully loaded plugins appear in the log.
  ```bash
  BACKEND_PLUGINS="/data/plugins/geocode/index.mjs,@acme/morfira-tsv-import"
  ```
- **Contract + reference:** `examples/build-time-plugin/` — a module with a default export
  `{ key, version, register(api) }`; `register` is handed the curated registration API.
- **Skill relation (optional):** a skill can declare the dependency via the `build-time-plugin` seam
  (diagnostics/audit/capability consensus, `compute:native`); its activation fails if
  the referenced plugin is not loaded. The plugin itself already takes effect by being loaded — a
  skill is not required for that.

## Multi-tenancy (binding decision, G8)

**Morfira is single-tenant per deployment.** One instance (stack of DB + backend + frontend)
serves exactly **one** tenant; separation between tenants happens via **separate
deployments** (own DB, own secrets, own auth provider configuration). Apps within
an instance are separated as before via `app_id` + RBAC (access only with a role, ADR 0299) — that is
app scoping, not tenant separation.

The guardrail for new tables remains: shape them so that a later additive
`tenant_id` layer above `application` would be possible (do not hard-wire globally unique
natural keys where a tenant prefix would be needed). A real multi-tenant layer
is **deliberately not** part of the product until a concrete need justifies it.
