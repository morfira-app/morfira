#!/usr/bin/env bash
# Morfira — production installer (ROADMAP block 2.3). ONE path: generate secrets → ask for operating
# parameters (CORS origin, OIDC, LLM choice) → bring up the hardened prod stack.
#
# Interactive (TTY) OR non-interactive via env (automation/CI):
#   APPS_CORS_ORIGIN=https://morfira.example.com APPS_AUTH_PROVIDER=konten|oidc|ldap \
#   [OIDC_ISSUER=… OIDC_CLIENT_ID=… OIDC_CLIENT_SECRET=…] \
#   LLM_CHOICE=local|openai|later  [LOCAL_MODEL_BASE=… LOCAL_MODEL=…]  CORE_EMBEDDER=local|openai|test|later \
#   [APPS_AI_DAILY_TOKEN_LIMIT=10000000]  [MORFIRA_IMAGES=auto|pull|build]  INSTALL_NONINTERACTIVE=1  scripts/install.sh
#
# Language and region: `--lang de|en` (or MORFIRA_LANG), otherwise from the shell locale (de* → German,
# anything else → English); `--region XX` (or MORFIRA_REGION), otherwise the country of the locale
# (en_US.UTF-8 → US), for German without a country DE, for English without one empty (= DE). The script
# speaks the chosen language and writes MORFIRA_DEFAULT_LOCALE and MORFIRA_REGION into the .env, where every
# other script and the apps read them (scripts/lib/texte.sh).
#
# Sign-in from the factory: local user accounts (`konten`, Apps ADR 0280) — the first account is created by
# scripts/konto-anlegen.sh. The script asks for OIDC only if it is chosen.
#
# Protection: does NOT overwrite an existing .env. It reports success only after a passed
# health check, otherwise it ends with an error code. ENV_FILE, INSTALL_SKIP_UP, INSTALL_HEALTH_TRIES and
# INSTALL_HEALTH_DELAY can be overridden for tests (guard: scripts/__tests__/erstweg.test.sh).
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env}"
BASE="docker-compose.morfira.yml"
PROD="docker-compose.morfira.prod.yml"

# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

# Language: --lang, then MORFIRA_LANG, then the shell locale. Messages before the choice speak the locale.
suite_sprache_setzen "$(suite_sprache_aus_locale)"
LANG_WAHL="${MORFIRA_LANG:-}"
REGION_WAHL="${MORFIRA_REGION:-}"
while (( $# > 0 )); do
  case "$1" in
    --lang|--region)
      [[ $# -ge 2 && -n "$2" ]] || { t install.option_wert_fehlt "$1"; exit 1; }
      if [[ "$1" == "--lang" ]]; then LANG_WAHL="$2"; else REGION_WAHL="$2"; fi
      shift 2 ;;
    --lang=*) LANG_WAHL="${1#--lang=}"; shift ;;
    --region=*) REGION_WAHL="${1#--region=}"; shift ;;
    *) t install.option_unbekannt "$1"; exit 1 ;;
  esac
done
if [[ -n "$LANG_WAHL" ]]; then
  # An explicit choice must name a language Morfira speaks — unlike the locale, which falls back to English.
  [[ "${LANG_WAHL,,}" =~ ^(de|en)([-_.@].*)?$ ]] || { t install.lang_ungueltig "$LANG_WAHL"; exit 1; }
  SPRACHE="$(suite_sprache_normieren "$LANG_WAHL")"
else
  SPRACHE="$(suite_sprache_aus_locale)"
fi
suite_sprache_setzen "$SPRACHE"
if [[ -n "$REGION_WAHL" ]]; then
  [[ "$REGION_WAHL" =~ ^[A-Za-z]{2}$ ]] || { t install.region_ungueltig "$REGION_WAHL"; exit 1; }
  REGION="${REGION_WAHL^^}"
else
  REGION="$(suite_region_aus_locale)"
  # German without a country is almost always Germany; English without one stays empty — the apps
  # then use their default (DE), and the .env shows where to change it.
  [[ -z "$REGION" && "$SPRACHE" == "de" ]] && REGION="DE"
fi
t install.sprache "${REGION:-$(t install.region_vorgabe)}"
t install.waehrung

[[ -f "$ENV_FILE" ]] && { t install.env_existiert "$ENV_FILE"; exit 1; }

# Data of another installation on this machine (finding L-Inst1, 2026-12): the project name is fixed
# (`name:` in the compose file), so the volumes of an earlier or second installation belong to the SAME
# project. This run writes new passwords that the existing database does not know — the start then
# failed only in apps-migrate with "password authentication failed". Checked before the first question,
# while nothing is written yet. Not with INSTALL_SKIP_UP: nothing is started then.
if [[ "${INSTALL_SKIP_UP:-0}" != "1" ]] && command -v docker >/dev/null 2>&1; then
  PROJEKT="${COMPOSE_PROJECT_NAME:-$(sed -n 's/^name:[[:space:]]*//p' "$BASE" | head -1)}"
  PROJEKT="${PROJEKT,,}"
  DB_NAME="${DB_CONTAINER_NAME:-morfira-db}"
  REST_VOLUMES="$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJEKT" 2>/dev/null | xargs || true)"
  REST_DB="$(docker ps -aq --filter "name=^/${DB_NAME}\$" 2>/dev/null | xargs || true)"
  if [[ -n "$REST_VOLUMES" || -n "$REST_DB" ]]; then
    t install.reste_titel "$PROJEKT"
    [[ -n "$REST_VOLUMES" ]] && t install.reste_volumes "$REST_VOLUMES"
    [[ -n "$REST_DB" ]] && t install.reste_container "$DB_NAME"
    t install.reste_warum
    t install.reste_weiterarbeiten
    t install.reste_loeschen "$PROJEKT" "$DB_NAME" "${REST_VOLUMES:-…}"
    exit 1
  fi
fi

rnd() { openssl rand -hex 32; }
fernet() { openssl rand -base64 32 | tr '+/' '-_'; }
interactive() { [[ -t 0 && "${INSTALL_NONINTERACTIVE:-0}" != "1" ]]; }

# ask VAR "question" "default" → uses an existing env value, otherwise prompt (interactive) or default.
ask() {
  local var="$1" prompt="$2" def="${3:-}" cur="${!1:-}"
  if [[ -n "$cur" ]]; then printf '%s' "$cur"; return; fi
  if interactive; then read -r -p "$prompt${def:+ [$def]}: " a; printf '%s' "${a:-$def}"; else printf '%s' "$def"; fi
}
# ask_secret VAR "question" → like ask, but the input does not appear on the screen.
ask_secret() {
  local var="$1" prompt="$2" cur="${!1:-}"
  if [[ -n "$cur" ]]; then printf '%s' "$cur"; return; fi
  if interactive; then read -r -s -p "$prompt: " a; echo >&2; printf '%s' "$a"; fi
}

t install.titel
CORS="$(ask APPS_CORS_ORIGIN "$(t install.frage_cors)" "")"
[[ -n "$CORS" ]] || { t install.cors_pflicht; exit 1; }

# Until 2026-12 OIDC was the default — whoever has no identity provider got a bundle that did not
# start. Local accounts need nothing except the first account (scripts/konto-anlegen.sh).
AUTH="$(ask APPS_AUTH_PROVIDER "$(t install.frage_anmeldung)" "konten")"
[[ "$AUTH" =~ ^(konten|oidc|ldap)(,(konten|oidc|ldap))*$ ]] || {
  t install.anmeldung_ungueltig; exit 1; }
ISSUER="${OIDC_ISSUER:-}"; CID="${OIDC_CLIENT_ID:-}"; CSECRET="${OIDC_CLIENT_SECRET:-}"
REDIRECT="${OIDC_REDIRECT_URI:-}"
if [[ ",$AUTH," == *",oidc,"* ]]; then
  ISSUER="$(ask OIDC_ISSUER "$(t install.frage_oidc_issuer)" "")"
  CID="$(ask OIDC_CLIENT_ID "$(t install.frage_oidc_client_id)" "")"
  CSECRET="$(ask_secret OIDC_CLIENT_SECRET "$(t install.frage_oidc_secret)")"
  REDIRECT="$(ask OIDC_REDIRECT_URI "$(t install.frage_oidc_redirect)" "$CORS/api/auth/oidc/callback")"
fi
if [[ ",$AUTH," == *",oidc,"* && ( -z "$ISSUER" || -z "$CID" ) ]]; then
  t install.oidc_unvollstaendig
fi

CHOICE="$(ask LLM_CHOICE "$(t install.frage_llm)" "later")"
OPENAI_KEY="${CORE_OPENAI_API_KEY:-}"
LOCAL_BASE="${LOCAL_MODEL_BASE:-}"
# The model is entered into Core's registry by scripts/core-einrichten.sh at the end (CORE_LLM,
# CORE_LLM_BASE, CORE_LLM_MODEL in the .env). Until 2026-12 the address was asked for and then only
# printed — the registry stayed empty, and the first AI call failed with "Unknown model".
LLM_MODEL=""
# The name under which Apps asks Core for its default model (APPS_AI_BACKEND_MODEL): for a local
# model the fixed registry name `local` (scripts/lib/core-provision.sh), for OpenAI the model name.
APPS_MODEL=""
case "$CHOICE" in
  openai) OPENAI_KEY="$(ask_secret CORE_OPENAI_API_KEY "$(t install.frage_openai_key)")"
          LLM_MODEL="$(ask OPENAI_MODEL "$(t install.frage_openai_modell)" "gpt-4o-mini")"
          APPS_MODEL="$LLM_MODEL" ;;
  local)  LOCAL_BASE="$(ask LOCAL_MODEL_BASE "$(t install.frage_lokales_modell)" "http://host.docker.internal:11434/v1")"
          LLM_MODEL="$(ask LOCAL_MODEL "$(t install.frage_lokales_modell_name)" "qwen2.5:7b-instruct")"
          APPS_MODEL="local" ;;
  later)  : ;;
  *) t install.llm_ungueltig; exit 1 ;;
esac

# Daily token limit of the instance (Apps ADR 0613). From the factory the AI quota only measured and
# warned; a runaway agent or a loop met no limit. The default is generous — the highest day of a
# production instance was 3.6 million tokens — and blocks only what is clearly out of bounds.
# 0 = measure and warn only.
TOKEN_LIMIT="$(ask APPS_AI_DAILY_TOKEN_LIMIT "$(t install.frage_tagesgrenze)" "10000000")"
[[ "$TOKEN_LIMIT" =~ ^[0-9]{1,15}$ ]] || { t install.tagesgrenze_ungueltig; exit 1; }
TOKEN_LIMIT="$((10#$TOKEN_LIMIT))"

# Embedder of the knowledge base: asked like the language model. The
# test embedder counts only letters — it exists for demonstrations and is available only explicitly.
# The choice is applied at the end by scripts/core-einrichten.sh, which creates the knowledge base.
case "$CHOICE" in local) EMBED_DEFAULT=local ;; openai) EMBED_DEFAULT=openai ;; *) EMBED_DEFAULT=later ;; esac
EMBED="$(ask CORE_EMBEDDER "$(t install.frage_embedder)" "$EMBED_DEFAULT")"
EMBED_BASE="${CORE_EMBED_BASE:-}"
EMBED_MODEL="${CORE_EMBED_MODEL:-}"
case "$EMBED" in
  # Default from spike V3, measured on the own data: `multilingual-e5-small` behind the
  # BUNDLED service (docker-compose.morfira.embedder.yml) — 9.7 s per 100 sections, MIT.
  # `bge-m3` is more accurate (MRR 0.715 versus 0.604), but costs thirteen times the compute time;
  # it remains the documented option. Until 2026-09-13 `bge-m3` stood here via an Ollama URL —
  # both the more expensive choice, and Ollama works through batches sequentially (sevenfold runtime).
  local)  EMBED_BASE="$(ask CORE_EMBED_BASE "$(t install.frage_embed_base)" "http://embedder:80/v1")"
          EMBED_MODEL="$(ask CORE_EMBED_MODEL "$(t install.frage_embed_modell)" "intfloat/multilingual-e5-small")" ;;
  openai) EMBED_MODEL="$(ask CORE_EMBED_MODEL "$(t install.frage_openai_embed_modell)" "text-embedding-3-small")"
          [[ -n "$OPENAI_KEY" ]] || t install.openai_key_fehlt ;;
  test|later) : ;;
  *) t install.embedder_ungueltig; exit 1 ;;
esac

# Inputs quoted into the .env (scripts/lib/env-file.sh): an OIDC secret with `$`, `;` or spaces
# used to stand here unquoted and ran as shell code at the next `upgrade.sh`. The assignments
# stand BEFORE the heredoc, so that a value that cannot be stored (with `'`) aborts the installation —
# inside the heredoc the error would go unnoticed.
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
Q_CORS="$(suite_env_value "$CORS")"
Q_AUTH="$(suite_env_value "$AUTH")"
Q_ISSUER="$(suite_env_value "$ISSUER")"
Q_CID="$(suite_env_value "$CID")"
Q_CSECRET="$(suite_env_value "$CSECRET")"
Q_REDIRECT="$(suite_env_value "$REDIRECT")"
Q_OPENAI_KEY="$(suite_env_value "$OPENAI_KEY")"
Q_LLM="$(suite_env_value "$CHOICE")"
Q_LLM_BASE="$(suite_env_value "$([[ "$CHOICE" == "local" ]] && printf '%s' "$LOCAL_BASE")")"
Q_LLM_MODEL="$(suite_env_value "$LLM_MODEL")"
Q_APPS_MODEL="$(suite_env_value "$APPS_MODEL")"
Q_EMBED="$(suite_env_value "$EMBED")"
Q_EMBED_BASE="$(suite_env_value "$EMBED_BASE")"
Q_EMBED_MODEL="$(suite_env_value "$EMBED_MODEL")"
Q_LOCALE="$(suite_env_value "$SPRACHE")"
# Where the images come from (scripts/lib/images.sh). Checked here, before the .env exists — a typo
# should not be noticed only after the file is written.
IMAGES_MODE="${MORFIRA_IMAGES:-auto}"
[[ "$IMAGES_MODE" =~ ^(auto|pull|build)$ ]] || { t install.abbilder_modus_ungueltig; exit 1; }
# A registry or signer of one's own (mirror) must reach upgrade.sh too — it reads the .env.
IMAGE_REPO_LINE=""; IMAGE_SIGNER_LINE=""; IMAGE_UNSIGNED_LINE=""
[[ -n "${MORFIRA_IMAGE_REPO:-}" ]] && IMAGE_REPO_LINE="MORFIRA_IMAGE_REPO=$(suite_env_value "$MORFIRA_IMAGE_REPO")"
[[ -n "${MORFIRA_IMAGE_SIGNER:-}" ]] && IMAGE_SIGNER_LINE="MORFIRA_IMAGE_SIGNER=$(suite_env_value "$MORFIRA_IMAGE_SIGNER")"
[[ "${MORFIRA_IMAGES_UNSIGNED:-0}" == "1" ]] && IMAGE_UNSIGNED_LINE="MORFIRA_IMAGES_UNSIGNED=1"
Q_REGION="$(suite_env_value "$REGION")"

# Readable only by the owner from the first byte on — the `chmod 600` afterwards left a window of time.
umask 077
# Unquoted heredoc: no backticks in it (they ran as commands — guard erstweg.test.sh).
cat > "$ENV_FILE" <<EOF
# Generated by scripts/install.sh (production). Do NOT commit (see .gitignore).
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

# Apps
JWT_SECRET=$(rnd)
COOKIE_SECRET=$(rnd)
SECRETS_KEY=$(rnd)
APPS_HTTP_PORT=8081
APPS_CORS_ORIGIN=$Q_CORS
APPS_AUTH_PROVIDER=$Q_AUTH
OIDC_ISSUER=$Q_ISSUER
OIDC_CLIENT_ID=$Q_CID
OIDC_CLIENT_SECRET=$Q_CSECRET
OIDC_REDIRECT_URI=$Q_REDIRECT

# ── Language and region ──
# Default language of the instance (de | en), chosen at installation: what people see before they
# choose their own, and the language of the operations scripts. Region: two-letter country code for
# dates, numbers and amounts (empty = DE). Currency: ISO 4217 (empty = EUR).
# To change one of them, edit the value here and restart the bundle (see docs/BACKUP-UPGRADE.md).
MORFIRA_DEFAULT_LOCALE=$Q_LOCALE
MORFIRA_REGION=$Q_REGION
# MORFIRA_CURRENCY=EUR
# Internal access Apps→Core: **no global opt-in needed any more.** Both bundled apps
# talk to Core exclusively via HTTP connectors, and those carry their SSRF allowlist per
# connector themselves ("allowPrivateHosts", ADR 0039) — so exactly the host that an
# admin entered is released, instead of every internal target for every step of every app.
#
# Until PR #288 the 90 write steps of the Console carried their address hard-coded and therefore needed
# the global switch. Whoever runs their own apps with "http_request" on internal targets sets it
# to "true" — better is a connector with "allowPrivateHosts".
APPS_HTTP_STEP_ALLOW_PRIVATE=false

# Core
CORE_ENCRYPTION_KEY=$(fernet)
CORE_API_KEY=$(rnd)
CORE_ADMIN_KEY=$(rnd)
CORE_HTTP_PORT=8091
# LLM: empty = sovereign/local (register model in Core); set = OpenAI opt-in.
CORE_OPENAI_API_KEY=$Q_OPENAI_KEY
# Language model: local | openai | later — scripts/core-einrichten.sh enters it into Core's registry
# and asks it once whether it answers. An entry that exists is never changed from here; change it in
# the administration (AI & Knowledge > AI models > Models in Core).
CORE_LLM=$Q_LLM
CORE_LLM_BASE=$Q_LLM_BASE
CORE_LLM_MODEL=$Q_LLM_MODEL
# The model Apps asks Core for while no default model is set in the administration (empty = the
# default of the bundle).
APPS_AI_BACKEND_MODEL=$Q_APPS_MODEL
# Daily token limit of the instance: blocks AI calls when reached (0 = measure and warn only). It
# applies until someone edits the rule in the administration (Operations > AI usage); Core gets the
# same limit as its budget for all calls if it has none yet.
APPS_AI_DAILY_TOKEN_LIMIT=$TOKEN_LIMIT
# Knowledge base (E5-B): local | openai | test | later — scripts/core-einrichten.sh creates it.
CORE_EMBEDDER=$Q_EMBED
CORE_EMBED_BASE=$Q_EMBED_BASE
CORE_EMBED_MODEL=$Q_EMBED_MODEL
# APPS_AI_BACKEND_KEY is set by scripts/core-einrichten.sh: a Core key with act_as, so that Core sees who asks.

# ── Images ──
# auto: a released version is fetched with its signature checked, anything else is built here.
# pull: fetch or fail. build: always build here. A registry of your own: MORFIRA_IMAGE_REPO,
# MORFIRA_IMAGE_SIGNER, MORFIRA_IMAGES_UNSIGNED=1 (docs/BACKUP-UPGRADE.md).
MORFIRA_IMAGES=$IMAGES_MODE
# The version this instance runs (shown in the administration, compared with the releases);
# scripts/upgrade.sh keeps it current.
SUITE_VERSION=$(git describe --tags --always 2>/dev/null || echo dev)
$IMAGE_REPO_LINE
$IMAGE_SIGNER_LINE
$IMAGE_UNSIGNED_LINE
EOF
chmod 600 "$ENV_FILE"
t install.env_erzeugt "$ENV_FILE"

if [[ "${INSTALL_SKIP_UP:-0}" == "1" ]]; then
  t install.start_uebersprungen
  exit 0
fi

# If the base URL points to the bundled service, its overlay comes along — otherwise the choice
# “local (souverän)” (local, sovereign) would be incomplete after the installation.
COMPOSE_ARGS=(-f "$BASE" -f "$PROD")
if [[ "$EMBED" == "local" && "$EMBED_BASE" == *"//embedder:"* ]]; then
  COMPOSE_ARGS+=(-f docker-compose.morfira.embedder.yml)
  t install.embedder_mit "$EMBED_MODEL"
fi

t install.titel_start
# A released version is fetched instead of built (scripts/lib/images.sh, MORFIRA_IMAGES): signed
# images under the names Compose gives its own builds. Without a release tag on this commit, or if an
# image does not arrive with a valid signature, it builds as before.
# shellcheck disable=SC1091
. scripts/lib/images.sh
IMAGES_RC=0
suite_images_fetch_or_build "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" || IMAGES_RC=$?
if (( IMAGES_RC != 0 )); then
  t install.abbilder_fehlen "docker compose ${COMPOSE_ARGS[*]} --env-file $ENV_FILE up -d --build"
  exit 1
fi
docker compose "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" up -d --no-build
# On a fresh installation the frontends start after the backends anyway — if the script runs
# again over an existing bundle, however, the backends are recreated (scripts/lib/compose-runtime.sh).
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_frontends_neu_aufloesen "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"

t install.titel_gesundheit
# The only place that may hard-wire its address (exception in the guard compose-runtime.test.sh):
# here the bundle is only just coming into being — there is no running build form to read, and TLS comes only
# later via scripts/enable-tls.sh. All scripts that address a RUNNING bundle read
# their address from scripts/lib/compose-runtime.sh.
VERSUCHE="${INSTALL_HEALTH_TRIES:-40}"
gesund=0
for i in $(seq 1 "$VERSUCHE"); do
  if curl -fsS "http://localhost:${APPS_HTTP_PORT:-8081}/api/health" >/dev/null 2>&1; then
    t install.gesund; gesund=1; break
  fi
  t install.warte "$i" "$VERSUCHE"; sleep "${INSTALL_HEALTH_DELAY:-5}"
done
# Until 2026-12 the script continued here and ended with “Installation abgeschlossen” (installation complete) — even if the
# bundle never became healthy. A stranger then saw success and a page that does not load.
if [[ "$gesund" != "1" ]]; then
  t install.nicht_gesund "$VERSUCHE"
  t install.ursache "docker compose ${COMPOSE_ARGS[*]} --env-file $ENV_FILE logs apps-backend core-backend"
  t install.weiter_nach_korrektur "docker compose ${COMPOSE_ARGS[*]} --env-file $ENV_FILE up -d"
  t install.danach_core
  exit 1
fi

# Set up Core for Apps (key with act_as, knowledge base, time zone) — without admin token. The
# Core administration and Knowledge are created by the Apps backend itself at startup (Apps ADR 0451); the script
# waits for this reconciliation and names its result. An error here does not invalidate the
# installation: the script never aborts, and the operations check shows what is open.
echo ""
t install.titel_core
scripts/core-einrichten.sh || t install.core_unvollstaendig

echo ""
t install.titel_naechste
if [[ ",$AUTH," == *",konten,"* ]]; then
  t install.erstes_konto
  echo "      scripts/konto-anlegen.sh <login> --admin --superadmin"
fi
t install.bestandteile_dabei
if [[ "$EMBED" == "local" && "$EMBED_BASE" == *"//embedder:"* ]]; then
  t install.embedder_laedt
  echo "      scripts/core-einrichten.sh"
fi
if [[ "$CHOICE" == "local" ]]; then
  t install.lokales_modell "$LLM_MODEL" "$LOCAL_BASE"
elif [[ "$CHOICE" == "openai" ]]; then
  t install.openai_gesetzt "$LLM_MODEL"
else
  t install.llm_offen
fi
if (( TOKEN_LIMIT > 0 )); then
  t install.tagesgrenze_gesetzt "$TOKEN_LIMIT"
else
  t install.tagesgrenze_aus
fi
t install.sprache_aendern "$ENV_FILE" "docker compose ${COMPOSE_ARGS[*]} --env-file $ENV_FILE up -d"
t install.fertig "$CORS"
