#!/usr/bin/env bash
# Morfira — switch on an outgoing proxy (Apps ADR 0516).
#
# WHY: in networks with a mandatory proxy the bundle reached nothing on the internet — neither external
# AI providers nor update feed, connectors or the control center of a caretaker. Node honors
# `HTTP(S)_PROXY` only with `NODE_USE_ENV_PROXY=1`, and the SSRF protection failed on names that only the
# proxy can resolve (spike V5). The base Compose passes the variables through to the Apps and Core backend
# (anchor `x-ausgehender-proxy`); this script sets them in the `.env` and recreates both.
#
# WHAT NEVER GOES THROUGH THE PROXY: all services of the bundle (fixed in NO_PROXY) and whatever is added with
# --no-proxy (intranet names, separated by commas).
#
# PROXY WITH TLS INTERCEPTION: --ca <file> names its certificate authority (PEM, path on the host).
# Node adds it to the built-in ones. Core (Python) does not get it — it talks outward
# only if an external AI provider is set up; then the CA must go into the Core image.
#
#   Usage: scripts/enable-proxy.sh --proxy http://proxy.kunde.local:3128 [--no-proxy intranet.local]
#                                  [--ca /path/proxy-ca.pem] [--no-up]
#          scripts/enable-proxy.sh --aus [--no-up]
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env}"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
PROXY=""
NO_PROXY_EXTRA=""
CA=""
AUS=false
DO_UP=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --proxy)    PROXY="${2:-}"; shift 2 ;;
    --no-proxy) NO_PROXY_EXTRA="${2:-}"; shift 2 ;;
    --ca)       CA="${2:-}"; shift 2 ;;
    --aus)      AUS=true; shift ;;
    --no-up)    DO_UP=false; shift ;;
    -h|--help)  sed -n '2,${/^[^#]/q;p}' "$0"; exit 0 ;;
    *) t enable_proxy.argument_unbekannt "$1"; exit 1 ;;
  esac
done

if [[ "$AUS" != "true" ]]; then
  [[ -n "$PROXY" ]] || { t enable_proxy.proxy_fehlt; exit 1; }
  # Only http(s), one host, optional port — and no credentials in the address: they would stand in
  # plaintext in the .env and in `docker inspect`. A proxy with sign-in needs a solution of its own.
  [[ "$PROXY" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]] || {
    t enable_proxy.adresse_unbekannt "$PROXY"
    exit 1
  }
  if [[ -n "$NO_PROXY_EXTRA" && ! "$NO_PROXY_EXTRA" =~ ^[A-Za-z0-9.,:*-]+$ ]]; then
    t enable_proxy.no_proxy_ungueltig
    exit 1
  fi
  if [[ -n "$CA" ]]; then
    [[ -f "$CA" ]] || { t enable_proxy.ca_fehlt "$CA"; exit 1; }
    grep -q "BEGIN CERTIFICATE" "$CA" || { t enable_proxy.ca_kein_pem "$CA"; exit 1; }
    CA="$(cd "$(dirname "$CA")" && pwd)/$(basename "$CA")"
  fi
fi

[[ -f "$ENV_FILE" ]] || { t enable_proxy.env_fehlt "$ENV_FILE"; exit 1; }
case "$ENV_FILE" in /*) _env_src="$ENV_FILE" ;; *) _env_src="./$ENV_FILE" ;; esac
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "$_env_src"
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
# shellcheck disable=SC1091
. scripts/lib/core-provision.sh

t enable_proxy.einstellungen "$ENV_FILE"
if [[ "$AUS" == "true" ]]; then
  for k in MORFIRA_HTTPS_PROXY MORFIRA_HTTP_PROXY MORFIRA_NO_PROXY MORFIRA_PROXY_CA; do
    suite_env_set "$ENV_FILE" "$k" ""
  done
  t enable_proxy.aus
else
  suite_env_set "$ENV_FILE" MORFIRA_HTTPS_PROXY "$PROXY"
  suite_env_set "$ENV_FILE" MORFIRA_NO_PROXY "$NO_PROXY_EXTRA"
  suite_env_set "$ENV_FILE" MORFIRA_PROXY_CA "$CA"
  ZUSATZ_DIREKT=""; ZUSATZ_CA=""
  [[ -n "$NO_PROXY_EXTRA" ]] && ZUSATZ_DIREKT="$(t enable_proxy.zusatz_direkt "$NO_PROXY_EXTRA")"
  [[ -n "$CA" ]] && ZUSATZ_CA="$(t enable_proxy.zusatz_ca "$CA")"
  t enable_proxy.gesetzt "$PROXY" "$ZUSATZ_DIREKT" "$ZUSATZ_CA"
fi

if [[ "$DO_UP" != "true" ]]; then
  t enable_proxy.neustart_uebersprungen
  exit 0
fi

suite_detect_runtime
t enable_proxy.titel_backends
docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" up -d apps-backend core-backend
# Recreated backends have new addresses — the nginx frontends must re-resolve.
suite_frontends_neu_aufloesen "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"
echo ""
t enable_proxy.fertig
