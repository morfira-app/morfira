<!-- translated from SECRETS-ROTATION.de.md, sha256:1daa726821cf -->
**English** · [Deutsch](SECRETS-ROTATION.de.md)

# Secrets and key rotation (on-prem)

> ROADMAP block 3.5. On-prem means secrets age and must be rotatable. This runbook covers
> **all** secrets of the bundle. **Make a backup before every rotation:** [`scripts/backup.sh`](../scripts/backup.sh).

Generate new values (like `bootstrap.sh`/`install.sh`):

```bash
openssl rand -hex 32                       # JWT_SECRET, COOKIE_SECRET, SECRETS_KEY, CORE_API_KEY, CORE_ADMIN_KEY
openssl rand -base64 32 | tr '+/' '-_'     # CORE_ENCRYPTION_KEY (Fernet)
```

A changed value is applied by recreating the affected service with the new `.env`:

```bash
# Dev:  -f docker-compose.morfira.yml      Prod: additionally -f docker-compose.morfira.prod.yml
docker compose -f docker-compose.morfira.yml [-f docker-compose.morfira.prod.yml] --env-file .env up -d <service>
```

---

## Class A — operations/auth keys (no re-encryption)

Replace the value in the `.env` → recreate the service. No encrypted data is affected.

| Key | Recreate service | Effect / cascade |
|---|---|---|
| `JWT_SECRET` (Apps) | `apps-backend` | **All sessions become invalid** → users must sign in again. |
| `COOKIE_SECRET` (Apps) | `apps-backend` | Only in-flight OIDC login transactions abort (short-lived). |
| `CORE_API_KEY` (Core gateway) | `core-backend` **+** `apps-backend` | apps-backend uses it as the gateway bearer (`AI_OPENAI_API_KEY`); **cascade:** Core administration and Knowledge hold it as an app secret — the restart of `apps-backend` writes the new value into it by itself (before `listen`, Apps ADR 0451). If a key with `act_as` (`APPS_AI_BACKEND_KEY`) is set, **it** counts as the `CORE_API_KEY` of the built-in parts. |
| `CORE_ADMIN_KEY` (Core admin) | `core-backend` **+** `apps-backend` | **Cascade:** Core administration holds it encrypted — the restart of `apps-backend` writes the new value into it by itself (Apps ADR 0451). |
| `APPS_SMTP_OAUTH2_CLIENT_SECRET` (mail sending via OAuth2, Apps ADR 0438) | `apps-backend` | First create the new secret at the identity provider, then swap; the next send fetches a new token with it (the storage key contains the fingerprint of the secret). An **expired** secret is shown by the operations check only once a send has failed because of it since the last start (`tokenGescheitert`) — not before, and not after a restart; so keep the expiry date in a calendar. Setup: [`MAIL-OAUTH2-M365.md`](./MAIL-OAUTH2-M365.md). |

> Example cascade after a `CORE_ADMIN_KEY`/`CORE_API_KEY` rotation (no admin token needed):
> ```bash
> docker compose … --env-file .env up -d core-backend apps-backend
> scripts/core-einrichten.sh   # waits for the reconciliation and says whether a key is missing
> ```
>
> The backend compares the value before writing: a restart without rotation changes nothing and
> leaves no audit entry; the pages stay untouched. If a key is missing in the `.env`,
> the operations check reports it (“Core administration and Knowledge match this version”).

## Class B — encryption keys (re-encryption required)

Both halves encrypt stored secrets with **one** master key. If the key is rotated
**without** re-encrypting the existing data, that data is unreadable. Safe procedure (no code,
no risk): **rotate the key → set the affected secrets again** (this encrypts them with the
new key). The operator knows the plaintexts anyway (API keys etc.).

### `SECRETS_KEY` (Apps, AES-256-GCM → `application_secret`)

Affected: all encrypted app secrets (among others the Core keys of the Core admin app).

1. Replace `SECRETS_KEY` in the `.env` → recreate `apps-backend`.
2. Set every app secret again: Core admin → `scripts/seed-core-admin.sh`; the rest via **Admin – app →
   Connections → Secrets** (or `POST /api/admin/apps/:id/secrets`).

> Until step 2 is complete, **decrypting** the old secrets fails (the app function
> that uses the secret errors out) — the data itself stays untouched.

Also encrypted with `SECRETS_KEY`: the renewal tokens of **connected accounts** of REST APIs
(“OAuth2 with connected account”, Apps ADR 0442). They cannot be set again, only fetched again: after
the change, every such REST API reports “Reconnect required” (also in the operations check) — in the list
of REST APIs, click **Reconnect** once for each (`docs/CONNECTOR-OAUTH2-KONTO.md`).

### `CORE_ENCRYPTION_KEY` (Core, Fernet → `llm_models.api_key_encrypted`, `mcp_servers.auth_encrypted`, `api_keys`)

Affected: LLM provider keys, MCP auth, hashed/encrypted API keys. A model **without** a decryptable
key stays usable (only the cloud call fails) — a controlled degradation, no data loss.

1. Replace `CORE_ENCRYPTION_KEY` in the `.env` → recreate `core-backend`.
2. Enter the affected keys again: **Models** page (`api_key`, write-only) / **MCP** / **API keys** —
   via the Core admin app or Core's admin API.

> **Zero-downtime alternative (not built, option):** Fernet supports `MultiFernet` (decrypt with old +
> new key, encrypt with the new one). That would be a code extension of the `CryptoService`
> plus a one-time re-encryption run over the columns above — only needed if the “enter again”
> procedure (above) is not practical.

## Cloud/provider keys (e.g. OpenAI)

These exist as a value at the **external** provider — rotation = **revoke it there** (operator action,
not automatable in the bundle), then replace the value here:

1. **Revoke/regenerate** the key at the provider (e.g. the OpenAI dashboard).
2. Replace `CORE_OPENAI_API_KEY` in the `.env` (or empty it if you switch to a local model,
   see [`LOKALES-MODELL.md`](./LOKALES-MODELL.md)) → recreate `core-backend`.

With a local model, the risk of a cloud key disappears entirely.

## Checklist

1. `scripts/backup.sh` (rollback point).
2. Generate a new value, replace it in the `.env`.
3. Recreate the affected services (`… up -d <service>`).
4. Class B / cascades: set secrets again (`seed-core-admin.sh`, Secrets/Models page).
5. Check function (`validation/smoke.mjs`; Core admin page pulls data; LLM call works).
