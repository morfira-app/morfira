#!/usr/bin/env bash
# Set up Core for Apps — the part of the former seeds that does not happen by itself (Apps ADR 0451).
#
# WHAT NO LONGER HAPPENS HERE: the Core administration (“Core Console”) and Knowledge have come since ADR 0451
# with the version. The Apps backend creates them at startup, raises them when the bundle in the image has
# changed, and writes the Core keys (CORE_ADMIN_KEY, CORE_API_KEY from the .env) as
# app-owned secrets — without admin token, without this script. Until then
# `seed-core-console.sh`/`seed-wissen.sh` did that, and an upgrade never raised the apps.
#
# WHAT HAPPENS HERE (Core work, scripts/lib/core-provision.sh — idempotent, never aborts):
#   • the key `morfira-apps` WITH act_as (APPS_AI_BACKEND_KEY) — without it every Apps user is
#     anonymous to Core (Core ADR-018); if it changes, apps-backend is recreated, and the reconciliation
#     writes the new key into the built-in parts at startup;
#   • the language model according to CORE_LLM (entry in Core's registry, then one test call);
#   • the knowledge base according to CORE_EMBEDDER;
#   • Core's global budget according to APPS_AI_DAILY_TOKEN_LIMIT, if Core has none yet;
#   • the time zone of the daily note.
# After that it waits for the reconciliation of the built-in parts and names its result.
#
# scripts/install.sh calls it itself at the end, scripts/upgrade.sh does the same afterwards. By hand
# you need it after a rotation of the Core keys (docs/SECRETS-ROTATION.md).
#
#   Usage: scripts/core-einrichten.sh      (stack running; .env with CORE_ADMIN_KEY/CORE_API_KEY)
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env}"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

for arg in "$@"; do
  case "$arg" in
    --update)
      t core_einrichten.update_unnoetig
      ;;
    -h|--help) sed -n '2,${/^[^#]/q;p}' "$0"; exit 0 ;;
    *) t core_einrichten.option_unbekannt "$arg"; exit 1 ;;
  esac
done
[[ -f "$ENV_FILE" ]] || { t core_einrichten.env_fehlt "$ENV_FILE"; exit 1; }
# Relative paths without a slash would be searched by `.` via PATH → anchor with ./; absolute ones directly.
case "$ENV_FILE" in /*) _env_src="$ENV_FILE" ;; *) _env_src="./$ENV_FILE" ;; esac
# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "$_env_src"

for _schluessel in CORE_ADMIN_KEY CORE_API_KEY; do
  [[ -n "${!_schluessel:-}" ]] || { t core_einrichten.schluessel_fehlt "$_schluessel" "$ENV_FILE"; exit 1; }
done

# READ the build form of the running bundle — Core address and curl options as in upgrade.sh.
# CORE_URL overrides the detected address (development without Compose).
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
SUITE_CORE_URL="${CORE_URL:-$SUITE_CORE_URL}"
# shellcheck disable=SC1091
. scripts/lib/core-provision.sh
# shellcheck disable=SC1091
. scripts/lib/bestandteile.sh
# shellcheck disable=SC1091
. scripts/lib/health-gate.sh

# Right after the installation Core is often still starting up (it waits for its migration).
suite_wait_healthy 24 5 >/dev/null || t core_einrichten.noch_nicht_bereit

SEIT=1 # every run of the reconciliation counts — except apps-backend restarts here (then only the new one)
t core_einrichten.anschliessen "$SUITE_CORE_URL"
suite_ensure_apps_core_key "$ENV_FILE" || true
if [[ "${SUITE_APPS_KEY_CHANGED:-false}" == "true" ]]; then
  t core_einrichten.neu_erstellen
  SEIT="$(date +%s)"
  if docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" up -d apps-backend >/dev/null 2>&1; then
    suite_frontends_neu_aufloesen "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"
    for _ in $(seq 1 30); do
      curl "${SUITE_CURL_OPTS[@]}" -fsS "$SUITE_APPS_URL/api/health" >/dev/null 2>&1 && break
      sleep 2
    done
    # Only now: the backend writes the new key into the built-in parts BEFORE listen (ADR 0451).
    suite_revoke_old_apps_keys || true
  else
    t core_einrichten.nicht_neu_erstellt
  fi
fi
suite_ensure_language_model || true
suite_ensure_knowledge_collection || true
suite_ensure_daily_timezone || true
suite_ensure_core_budget || true

t core_einrichten.abgleich_abwarten
DB_CT="$(docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" ps -q db 2>/dev/null || true)"
if [[ -z "$DB_CT" ]]; then
  t core_einrichten.keine_datenbank
  exit 0
fi
status=0
suite_bestandteile_abwarten "$DB_CT" "$SEIT" 24 5 || status=$?
case "$status" in
  0) t core_einrichten.ergebnis_ok "$SUITE_BESTANDTEILE_ERGEBNIS" ;;
  *) t core_einrichten.ergebnis_warnung "$SUITE_BESTANDTEILE_ERGEBNIS" ;;
esac
# Tell the human the address under which they call up Morfira (APPS_CORS_ORIGIN, with several the
# first one) — not the one via which this script checks the bundle: after install.sh this used to say
# “http://localhost:8081”, although the instance runs under the LAN address entered.
ANZEIGE_URL="${APPS_CORS_ORIGIN:-$SUITE_APPS_URL}"
ANZEIGE_URL="${ANZEIGE_URL%%,*}"
t core_einrichten.fertig "${ANZEIGE_URL%/}" "${ANZEIGE_URL%/}"
