#!/usr/bin/env bash
# Morfira — generates an .env with random secrets for the shared deployment.
# Does NOT overwrite an existing .env (protection against accidental loss of secrets).
# Language and region as in scripts/install.sh, without options: MORFIRA_LANG / MORFIRA_REGION, otherwise the
# shell locale (de* → German, anything else → English; the country of the locale as region).
set -euo pipefail

cd "$(dirname "$0")/.."
# Overridable for the guard scripts/__tests__/erstweg.test.sh.
ENV_FILE="${ENV_FILE:-.env}"

# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
suite_sprache_setzen "$(suite_sprache_aus_locale)"
if [[ -n "${MORFIRA_LANG:-}" ]]; then
  [[ "${MORFIRA_LANG,,}" =~ ^(de|en)([-_.@].*)?$ ]] || { t bootstrap.sprache_ungueltig "$MORFIRA_LANG"; exit 1; }
  suite_sprache_setzen "$MORFIRA_LANG"
fi
SPRACHE="$(suite_sprache)"
REGION="${MORFIRA_REGION:-$(suite_region_aus_locale)}"
REGION="${REGION^^}"
[[ "$REGION" =~ ^([A-Z]{2})?$ ]] || REGION=""
[[ -z "$REGION" && "$SPRACHE" == "de" ]] && REGION="DE"

if [[ -f "$ENV_FILE" ]]; then
  t bootstrap.env_existiert "$ENV_FILE"
  exit 1
fi

rnd() { openssl rand -hex 32; }
# Fernet key = url-safe base64 of 32 bytes (Morfira Core ENCRYPTION_KEY).
fernet() { openssl rand -base64 32 | tr '+/' '-_'; }

# Readable only by the owner from the first byte on — the `chmod 600` afterwards left a window of time.
umask 077
# The heredoc is unquoted so that $(rnd) takes effect — backticks in it would be commands. Until 2026-12 there were
# some in the comments: the first command of a stranger reported “Befehl nicht gefunden” (command not found) three times,
# and the comments arrived garbled in the .env. Guard: scripts/__tests__/erstweg.test.sh.
cat > "$ENV_FILE" <<EOF
# Generated automatically by scripts/bootstrap.sh — do NOT commit (see .gitignore).

# ── Shared database (one server, schemas app / core) ──
DB_USER=morfira
DB_NAME=morfira
DB_PASSWORD=$(rnd)

# ── Separated database roles ──
# Every service signs in with its own role; DB_USER (superuser) remains for the first start and
# the operations scripts. scripts/db/init-rollen.sh creates the roles at the first start of the database.
APPS_MIGRATE_DB_USER=app_owner
APPS_MIGRATE_DB_PASSWORD=$(rnd)
APPS_DB_USER=app_rt
APPS_DB_PASSWORD=$(rnd)
APPS_READER_DB_USER=app_reader
APPS_READER_DB_PASSWORD=$(rnd)
CORE_MIGRATE_DB_USER=core_owner
CORE_MIGRATE_DB_PASSWORD=$(rnd)
CORE_DB_USER=core_rt
CORE_DB_PASSWORD=$(rnd)
BACKUP_DB_USER=morfira_backup
BACKUP_DB_PASSWORD=$(rnd)
# Roles per app (Apps ADR 0216): secret from which the backend derives the passwords of
# <schema>__lesen/__schreiben.
APP_DB_ROLE_SECRET=$(rnd)

# ── Morfira ──
JWT_SECRET=$(rnd)
COOKIE_SECRET=$(rnd)
SECRETS_KEY=$(rnd)
APPS_HTTP_PORT=8081

# ── Language and region ──
# Default language of the instance (de | en) and region (two-letter country code, empty = DE).
# To change one of them, edit the value here and restart the bundle.
MORFIRA_DEFAULT_LOCALE=$SPRACHE
MORFIRA_REGION=$REGION

# Dev login (ADR 0163): one shared password for every user name, 'admin' is superadmin.
# For trying out and as a transition until an identity provider — production
# (scripts/install.sh, prod overlay) blocks it regardless.
APPS_ALLOW_DEV_LOGIN=1
APPS_DEV_LOGIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')

# ── Morfira Core ──
CORE_ENCRYPTION_KEY=$(fernet)
CORE_API_KEY=$(rnd)
CORE_ADMIN_KEY=$(rnd)
CORE_HTTP_PORT=8091

# Internal access Apps→Core: **no global opt-in needed any more.** Both bundled apps
# talk to Core exclusively via HTTP connectors, and those carry their SSRF allowlist per
# connector themselves ("allowPrivateHosts", ADR 0039) — so exactly the host that an
# admin entered is released, instead of every internal target for every step of every app.
#
# Until PR #288 the 90 write steps of the Console carried their address hard-coded and therefore needed
# the global switch. Whoever runs their own apps with "http_request" on internal targets sets it
# to "true" — better is a connector with "allowPrivateHosts".
APPS_HTTP_STEP_ALLOW_PRIVATE=false

# Knowledge base: this bundle is meant for trying out — the
# test embedder needs neither model nor key, but counts only letters; the
# setup status warns about it. For operation, scripts/install.sh asks for the embedder
# (local | openai). scripts/core-einrichten.sh creates the knowledge base afterwards.
CORE_EMBEDDER=test
# Daily token limit of the instance: blocks AI calls when reached (0 = measure and warn only). It
# applies until someone edits the rule in the administration (Operations > AI usage); Core gets the
# same limit as its budget for all calls if it has none yet.
APPS_AI_DAILY_TOKEN_LIMIT=10000000
EOF

chmod 600 "$ENV_FILE"
t bootstrap.fertig "$ENV_FILE" "$ENV_FILE"
t bootstrap.sprache "${REGION:-$(t bootstrap.region_vorgabe)}" "$ENV_FILE"
