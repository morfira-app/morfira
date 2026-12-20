<!-- translated from BETRIEBSHANDBUCH.de.md, sha256:deea42f04a14 -->
**English** · [Deutsch](BETRIEBSHANDBUCH.de.md)

# Morfira Core — operations manual

> As of 2026-06-11 (phase 10). Audience: operations/administration.

## 1. Start & stop

| Environment | Command |
|---|---|
| Infrastructure (dev) | `docker compose up -d postgres` (pgvector/pg16, port 5432) |
| Backend (dev) | `cd backend && uv run uvicorn app.main:app --reload` (port 8000) |
| Frontend (dev) | `cd frontend && npm run dev` (port 5173, proxy → 8000) |
| **Production** | `cp .env.production.example .env` (set the required values!) → `docker compose -f docker-compose.prod.yml up -d --build` → frontend at `http://<host>:8080` |

**Production stack** (`docker-compose.prod.yml`): postgres (volume `pgdata`) → backend (multi-stage image, non-root user, runs migrations itself, no public port) → frontend (unprivileged Nginx: SPA + proxy for `/api`, `/v1`, `/health`; `proxy_buffering off` for SSE). All services have health checks, resource limits and `no-new-privileges`. Compose reads the required values from the root `.env` and aborts if values are missing (`${VAR:?}`); the backend startup guard applies in addition. Release build including gates: `scripts/release.sh <version>`.

Backend startup order (lifespan): logging → **startup guard** → Alembic migrations (only with `AUTO_MIGRATE=true` — in the bundle, the one-off service `core-migrate` migrates instead, as the owner role, ADR-045) → settings/plugin seeds → caches → background tasks (source sync, heartbeats, cleanup).

## 2. Configuration

**Bootstrap (`backend/.env`, requires a restart):** `DATABASE_URL`, `ENCRYPTION_KEY` (+ `ENCRYPTION_KEY_PREVIOUS` during a rotation), `API_KEY`, `ADMIN_API_KEY`, `BOOTSTRAP_KEYS_ENABLED`, `SUITE_VERSION`, `API_HOST/PORT`, `ENVIRONMENT`, `AUTO_MIGRATE`, `PLUGINS_DIR`, `CORS_ORIGINS`, pool sizes. Template: `backend/.env.example`.

**Runtime (DB table `settings`, effective immediately):** everything else — maintainable in the frontend under *Settings* or via `PUT /api/v1/admin/settings/{key}`. Categories: security (rate limits, SSRF whitelist), llm, gateway, knowledge (retriever, HNSW), tools, agents, autonomy (heartbeat, SMTP, approvals), maintenance (retention), logging.

### Startup guard (production)

With `ENVIRONMENT=production`, the backend refuses to start and lists **all** problems together if: `API_KEY`/`ADMIN_API_KEY` are still dev defaults or placeholders (`change-me…`) or shorter than 32 characters, `ENCRYPTION_KEY` is missing or a placeholder, `DATABASE_URL` points to SQLite, or `CORS_ORIGINS` contains a `*`.

## 3. Security in operation

- **Approvals:** Agent actions that write externally (e.g. `email_send`) wait as `pending` in the approval inbox (frontend → Autonomy). They run only after approval — via the requesting agent's heartbeat or immediately via “Run approved”. Expiry after `approval_ttl_hours`.
- **Audit trail:** Every approval status change appears as a JSON entry of the `core.audit` logger in the stdout log — log aggregation should retain this logger (the DB rows are cleaned up after `approval_retention_days`).
- **Auth monitoring:** Wrong (not missing) API keys are logged at level **CRITICAL** (`auth failed: INVALID key …`) — base alerting on that.
- **Secrets:** LLM keys/MCP headers are stored Fernet-encrypted in the DB; tool arguments are redacted in `tool_executions` (masking of key/token/secret/password fields). Keep `ENCRYPTION_KEY` safe — without it, stored secrets are unusable.
- **Rotating keys (K6):** Both bootstrap keys can be replaced without setting up the instance again.
  - *`ENCRYPTION_KEY`* — **three stages, and the order is mandatory:** (1) set the new key as `ENCRYPTION_KEY` and the old one as `ENCRYPTION_KEY_PREVIOUS`, restart; the system then reads both and writes with the new one. (2) `POST /api/v1/admin/operations/reencrypt` — rewrites the existing data; repeatable, an aborted run is simply started again. If the response reports `unreadable` entries, a secret there is encrypted with a third, unknown key — **do not continue then**, but enter the value again. (3) Only when the run was clean: remove `ENCRYPTION_KEY_PREVIOUS` and restart. The operations report (*Operations* in the Core console) warns as long as stage 3 is pending.
  - *`ADMIN_API_KEY`/`API_KEY`* — keys managed in the database (*Settings → API keys*) win in the provider chain anyway. Once one is set up **and tested**, `BOOTSTRAP_KEYS_ENABLED=false` switches off the key from the environment. The switch is hard: if you flip it without a working DB key, you lock yourself out and must revert the `.env`. The operations report (check `keys`) shows beforehand how many managed **admin** keys exist — only one of them is a way back (ADR-065).
- **Email:** `email_send` sends only to domains from `email_domain_whitelist` (empty = blocked) with the hourly limit `email_max_per_hour`; SMTP via `smtp_host/port/from`.

## 4. Background jobs

| Job | Control | Function |
|---|---|---|
| Heartbeats | `heartbeat_tick_s` (0=off, takes effect from the next round without a restart), `heartbeat_max_parallel`; emergency stop for all agents: `agents_enabled=false` (ADR-084); per agent `heartbeat_enabled` + `heartbeat_cron` | 4-phase cycle (messages/dispatch → daily tasks → work on a task → reflection as a **proposal** in `playbook_suggestion`, ADR-085); heartbeat only with a responsible person (`responsible`); running runs: `GET /api/v1/admin/runs/active`, cancel: `POST /api/v1/admin/runs/{id}/cancel`, emergency stop including cancellation: `POST /api/v1/admin/agents/emergency-stop`; manually: frontend “Heartbeat” or `POST /api/v1/admin/heartbeat/{agent}/run` |
| Source sync | `sync_scheduler_interval_s` (0=off); per source `sync_interval_minutes` | incremental import; manually `POST /api/v1/sync/{id}` |
| Cleanup | `cleanup_interval_hours` (0=off) | deletes after retention: `chat_history_retention_days`, `log_retention_days` (api_log + tool_executions), `agent_run_retention_days`, `approval_retention_days` (decided only) |

## 5. Monitoring & diagnostics

- **Frontend:** Dashboard (24h metrics), Monitoring → Agent runs (path, tokens, status, errors) and Logs (in-memory ring buffer, last 1000 entries).
- **API:** `GET /health` (including DB check, for container health checks), `GET /api/v1/admin/stats|runs|logs`.
- **Logs:** JSON on stdout — in production, connect to a log sink; the ring buffer is volatile.
- **Token costs:** `usage` in API responses, `tokens_in/out` in `api_log` and `agent_runs`; daily budget per agent via `max_tokens_per_day` (429 `AGENT_BUDGET_EXCEEDED` when exceeded).

## 6. Backup & restore

The only persistence is PostgreSQL (schema `core`):

```bash
pg_dump -Fc -n core "$DATABASE_URL_SYNC" > core_$(date +%F).dump   # backup
pg_restore -d "$DATABASE_URL_SYNC" --clean core_<datum>.dump          # restore
```

Also back up: `backend/.env` (in particular `ENCRYPTION_KEY` — without it, DB secrets are lost) and the `plugins/` directory if you have custom plugins. Vector partition tables (`chunk_vectors_*`) live in the same schema and are included in the dump.

## 7. Typical failures

| Symptom | Check |
|---|---|
| Start refused (production) | Work through the startup guard's message list |
| Plugin “Error” in the frontend | `last_error` in the plugin list; after the fix “Reload” (code changes need a process restart) |
| MCP tool “not available” | Server “Test” in the frontend; `last_error` on the server; transport plugin `mcp_<transport>` loaded? |
| Agent answers with 429 | Daily token budget exhausted (`max_tokens_per_day`) — check agent_runs |
| Approval is not executed | Status `approved`? Dispatch via heartbeat (agent active?) or “Run approved”; result/`failed` reason on the record |
| Ingestion `failed` | Error text on the document (frontend → Knowledge); embedder plugin loaded? Dimension matching? |
| 503 PROVIDER/EMBEDDER_NOT_AVAILABLE | the corresponding plugin is inactive or failed to load |

## 8. Dependency audit

Run regularly (last on 2026-06-11, no known vulnerabilities):

```bash
cd backend && uv export --no-hashes --no-emit-project -o /tmp/req.txt \
  && uvx pip-audit -r /tmp/req.txt --no-deps --disable-pip
cd frontend && npm audit
```
