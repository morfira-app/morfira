#!/usr/bin/env bash
# Morfira — switch on the validation service for e-invoices (overlay `docker-compose.morfira.einvoice.yml`).
#
# WHY: the step `e_invoice` (Apps ADR 0315) produces XRechnung and CII even without a validation service —
# but then reports “nicht geprüft” (not validated). Whoever sends invoices to customers wants the verdict that the
# customer's invoice receipt also passes: the KoSIT validator (ADR 0316). This script attaches the overlay to
# the RUNNING composition; from then on every upgrade carries it along by itself.
#
# NO ENTRY IN THE .env NEEDED: the overlay sets EINVOICE_VALIDATOR_URL on the Apps backend itself.
#
#   Usage: scripts/enable-einvoice.sh [--mem <limit>] [--no-up]
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env}"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
OVERLAY="docker-compose.morfira.einvoice.yml"
MEM="${EINVOICE_VALIDATOR_MEM:-}"
DO_UP=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mem)   MEM="$2"; shift 2 ;;
    --no-up) DO_UP=false; shift ;;
    -h|--help) sed -n '2,${/^[^#]/q;p}' "$0"; exit 0 ;;
    *) t enable_einvoice.argument_unbekannt "$1"; exit 1 ;;
  esac
done

[[ -f "$ENV_FILE" ]] || { t enable_einvoice.env_fehlt "$ENV_FILE"; exit 1; }
[[ -f "$OVERLAY" ]] || { t enable_einvoice.overlay_fehlt "$OVERLAY"; exit 1; }
case "$ENV_FILE" in /*) _env_src="$ENV_FILE" ;; *) _env_src="./$ENV_FILE" ;; esac
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "$_env_src"

# READ the build form of the running bundle, do not set it — like upgrade.sh and enable-embedder.sh.
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
# shellcheck disable=SC1091
. scripts/lib/core-provision.sh # suite_env_set
suite_detect_runtime

ARGS=("${SUITE_COMPOSE_ARGS[@]}")
schon_dabei=false
for a in "${ARGS[@]}"; do [[ "$a" == "$OVERLAY" ]] && schon_dabei=true; done
[[ "$schon_dabei" == "true" ]] || ARGS+=(-f "$OVERLAY")

if [[ -n "$MEM" ]]; then
  suite_env_set "$ENV_FILE" EINVOICE_VALIDATOR_MEM "$MEM"
  t enable_einvoice.mem_gesetzt "$MEM"
fi

if [[ "$DO_UP" != "true" ]]; then
  t enable_einvoice.start_uebersprungen "docker compose ${ARGS[*]} --env-file $ENV_FILE up -d --build"
  exit 0
fi

# FULL `up -d`, not only the new service: the Apps backend must restart — only then
# does it carry EINVOICE_VALIDATOR_URL. From then on the runtime detection carries the overlay along: it unites
# the file lists of all running containers, so the validation service carries it in any case.
t enable_einvoice.titel_hochfahren
docker compose "${ARGS[@]}" --env-file "$ENV_FILE" up -d --build
# The Apps backend has been recreated — without this step the API answers with 502 (2026-10-24).
suite_frontends_neu_aufloesen "${ARGS[@]}" --env-file "$ENV_FILE"

t enable_einvoice.titel_gesundheit
OK=false
for i in $(seq 1 30); do
  zustand="$(docker compose "${ARGS[@]}" --env-file "$ENV_FILE" ps einvoice-validator \
              --format '{{.State}} {{.Health}}' 2>/dev/null || true)"
  case "$zustand" in
    *healthy*)    [[ "$zustand" != *unhealthy* ]] && { OK=true; break; } ;;
    *estarting*)  t enable_einvoice.neustartschleife
                  docker compose "${ARGS[@]}" --env-file "$ENV_FILE" logs einvoice-validator --tail 15 2>&1 \
                    | sed 's/^/   /' | tail -8
                  exit 1 ;;
  esac
  t enable_einvoice.warte "$i" 30 "$zustand"; sleep 5
done

if [[ "$OK" != "true" ]]; then
  t enable_einvoice.nicht_gesund "docker compose ${ARGS[*]} logs einvoice-validator --tail 50"
  exit 1
fi
echo ""
t enable_einvoice.aktiv
