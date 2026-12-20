#!/usr/bin/env bash
# Morfira — switch on HTTPS (TLS overlay, docs/HTTPS.md).
#
# Without TLS, credentials and session tokens travel unencrypted through the network, and the browser
# blocks all APIs that require a secure context. This script switches a running
# instance over: it asks for the name under which it should be reachable, takes along the settings that depend on it
# (CORS/frontend URL/OIDC return path) and brings the stack up again.
#
#   Usage: scripts/enable-tls.sh [--site <name>] [--email <address>] [--no-up]
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=".env"

# Read the build form of the running bundle instead of setting it -- shared with upgrade.sh and the
# self-test, so that the three do not drift apart. Decisive here: the prod overlay sets
# AUTH_PROVIDER to oidc and blocks the local login. Whoever installed without prod would no longer get in after
# a forced prod start.
# shellcheck disable=SC1091
. "$(dirname "$0")/lib/compose-runtime.sh"
BASE="$SUITE_BASE_COMPOSE"
TLS="$SUITE_TLS_COMPOSE"

# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
[[ -f "$ENV_FILE" ]] || { t enable_tls.env_fehlt "$ENV_FILE"; exit 1; }
# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"

SITE="${MORFIRA_SITE:-}"
EMAIL="${MORFIRA_TLS_EMAIL:-}"
DO_UP=true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --site) SITE="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --no-up) DO_UP=false; shift ;;
    *) t enable_tls.argument_unbekannt "$1"; exit 1 ;;
  esac
done

if [[ -z "$SITE" ]]; then
  t enable_tls.frage_name_hilfe
  read -r -p "$(t enable_tls.frage_name) " SITE
fi
[[ -n "$SITE" ]] || { t enable_tls.kein_name; exit 1; }

# A dot AND not a pure IP ⇒ treat as a domain. The distinction decides whether an
# ACME address makes sense; Caddy makes that call itself at runtime anyway.
IS_DOMAIN=false
if [[ "$SITE" == *.* && ! "$SITE" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then IS_DOMAIN=true; fi

if [[ "$IS_DOMAIN" == "true" && -z "$EMAIL" ]]; then
  read -r -p "$(t enable_tls.frage_email) " EMAIL
fi

set_env() { # set_env KEY VALUE
  # Quoted where necessary (scripts/lib/env-file.sh) — name and email come from an input.
  local rendered escaped
  rendered="$(suite_env_value "$2")" || exit 1
  escaped="$(printf '%s' "$rendered" | sed 's/[&|\\]/\\&/g')"
  if grep -q "^$1=" "$ENV_FILE"; then
    # Separator `|`, because values contain slashes (URLs).
    sed -i "s|^$1=.*|$1=$escaped|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$1" "$rendered" >> "$ENV_FILE"
  fi
}

BASE_URL="https://$SITE"
t enable_tls.titel_env
set_env MORFIRA_SITE "$SITE"
set_env MORFIRA_TLS_EMAIL "$EMAIL"
# These three depend on the external address. If they stay at http://…:8081, the browser rejects
# every API response as a foreign origin and the OIDC return path lands nowhere — the classic
# “after the TLS switch the login no longer works” case.
set_env APPS_CORS_ORIGIN "$BASE_URL"
if grep -q '^OIDC_REDIRECT_URI=' "$ENV_FILE"; then
  set_env OIDC_REDIRECT_URI "$BASE_URL/api/auth/oidc/callback"
  t enable_tls.oidc_rueckweg "$BASE_URL/api/auth/oidc/callback"
fi
t enable_tls.env_gesetzt "$SITE" "$BASE_URL"

# The active composition + TLS overlay on top. The overlay is filtered out first,
# so that a repeated call does not append the same file twice.
suite_detect_runtime
ACTIVE_FILES=()
for f in "${SUITE_COMPOSE_FILES[@]}"; do
  [[ "$f" == "$TLS" ]] || ACTIVE_FILES+=("$f")
done
COMPOSE_ARGS=()
for f in "${ACTIVE_FILES[@]}"; do COMPOSE_ARGS+=(-f "$f"); done
COMPOSE_ARGS+=(-f "$TLS")
t enable_tls.zusammensetzung "${ACTIVE_FILES[*]}" "$TLS"

if [[ "$DO_UP" == "false" ]]; then
  t enable_tls.start_uebersprungen "docker compose ${COMPOSE_ARGS[*]} up -d"
  exit 0
fi

t enable_tls.titel_hochfahren
docker compose "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" up -d
suite_frontends_neu_aufloesen "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"

t enable_tls.titel_gesundheit
OK=false
for i in $(seq 1 40); do
  # Against $SITE, not against localhost: Caddy serves only the configured name. A request
  # to https://localhost would find no matching site block and fail, although the proxy
  # runs flawlessly — the guard would then report an error that does not exist.
  # `--resolve` sends it to this machine anyway, even if the name (still) points elsewhere.
  # -k: with an internal CA the certificate is not yet trustworthy here — what is checked is
  # reachability over TLS, not the chain of trust (the browser import clears that up).
  if curl -fsSk --resolve "$SITE:443:127.0.0.1" "https://$SITE/api/health" >/dev/null 2>&1; then
    OK=true; break
  fi

  # A restart loop is not “not ready yet”, but an error. Without this check
  # the script waits 200 seconds for a proxy whose state was settled after five seconds — and
  # the frontend ports are already closed in the meantime. This is exactly how a typo in the
  # Caddyfile on 2026-08-13 turned into three minutes of downtime.
  if [[ "$(docker compose "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" ps tls-proxy \
            --format '{{.State}}' 2>/dev/null)" == *estarting* ]]; then
    echo ""
    t enable_tls.proxy_neustartschleife
    docker compose "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" logs tls-proxy --tail 15 2>&1 \
      | grep -iE 'error|fehler' | tail -5 | sed 's/^/   /'
    echo ""
    t enable_tls.zurueck_http "docker compose $(for f in "${ACTIVE_FILES[@]}"; do printf -- '-f %s ' "$f"; done)up -d"
    exit 1
  fi
  t enable_tls.warte "$i" 40; sleep 5
done

if [[ "$OK" == "true" ]]; then
  echo ""
  t enable_tls.https_aktiv "$BASE_URL"
  [[ "$IS_DOMAIN" == "false" ]] && t enable_tls.eigene_ca \
    "docker compose ${COMPOSE_ARGS[*]} cp tls-proxy:/data/caddy/pki/authorities/local/root.crt ./morfira-root.crt"
  exit 0
fi

t enable_tls.keine_antwort
t enable_tls.logs "docker compose ${COMPOSE_ARGS[*]} logs tls-proxy --tail 50"
t enable_tls.zurueck_http "docker compose $(for f in "${ACTIVE_FILES[@]}"; do printf -- '-f %s ' "$f"; done)up -d"
exit 1
