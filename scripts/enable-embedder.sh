#!/usr/bin/env bash
# Morfira — switch on the local embedding service (overlay `docker-compose.morfira.embedder.yml`).
#
# WHY: the installer choice “local (souverän)” (local, sovereign) so far required a service that the bundle did not
# bring along — whoever chose it and ran nothing alongside got an error message at the seed instead of
# a knowledge base. This script switches a RUNNING instance over:
# model and address into the `.env`, the service added, then report the knowledge base to Core.
#
# WHICH MODEL: default `intfloat/multilingual-e5-small` — measured on the own data
# (spike V3): 9.7 s per 100 sections, MIT license, 1.7 GB in the service. `BAAI/bge-m3` is more accurate
# (MRR 0.715 versus 0.604), but needs thirteen times the compute time — selectable as `--model`.
#
# A FILLED KNOWLEDGE BASE DOES NOT SWITCH BY ITSELF: Core rejects the switch with 409 and
# requires a move (ADR-022) that re-embeds everything. The script says so and aborts nothing.
#
#   Usage: scripts/enable-embedder.sh [--model <name>] [--mem <limit>] [--no-up]
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env}"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
OVERLAY="docker-compose.morfira.embedder.yml"
MODEL="${CORE_EMBED_MODEL:-intfloat/multilingual-e5-small}"
MEM="${CORE_EMBED_MEM:-}"
DO_UP=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --model) MODEL="$2"; shift 2 ;;
    --mem)   MEM="$2"; shift 2 ;;
    --no-up) DO_UP=false; shift ;;
    -h|--help) sed -n '2,${/^[^#]/q;p}' "$0"; exit 0 ;;
    *) t enable_embedder.argument_unbekannt "$1"; exit 1 ;;
  esac
done

[[ -f "$ENV_FILE" ]] || { t enable_embedder.env_fehlt "$ENV_FILE"; exit 1; }
[[ -f "$OVERLAY" ]] || { t enable_embedder.overlay_fehlt "$OVERLAY"; exit 1; }
case "$ENV_FILE" in /*) _env_src="$ENV_FILE" ;; *) _env_src="./$ENV_FILE" ;; esac
# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "$_env_src"

# READ the build form of the running bundle, do not set it — like upgrade.sh and the seed.
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
# shellcheck disable=SC1091
. scripts/lib/core-provision.sh
suite_detect_runtime

# Attach the overlay to the active composition if it is not yet part of it. After that the runtime
# detection carries it along by itself: it reads the files from the container labels.
ARGS=("${SUITE_COMPOSE_ARGS[@]}")
schon_dabei=false
for a in "${ARGS[@]}"; do [[ "$a" == "$OVERLAY" ]] && schon_dabei=true; done
[[ "$schon_dabei" == "true" ]] || ARGS+=(-f "$OVERLAY")

t enable_embedder.einstellungen "$ENV_FILE"
suite_env_set "$ENV_FILE" CORE_EMBEDDER local
# Compose-internal, not via the host: Core addresses the service as `embedder` in the `core-net`.
suite_env_set "$ENV_FILE" CORE_EMBED_BASE "http://embedder:80/v1"
suite_env_set "$ENV_FILE" CORE_EMBED_MODEL "$MODEL"
[[ -n "$MEM" ]] && suite_env_set "$ENV_FILE" CORE_EMBED_MEM "$MEM"
t enable_embedder.gesetzt "$MODEL"

if [[ "$DO_UP" != "true" ]]; then
  t enable_embedder.start_uebersprungen "docker compose ${ARGS[*]} --env-file $ENV_FILE up -d"
  exit 0
fi

# FULL `up -d`, not only the new service: Core must get the overlay environment. That
# services which the overlay does not change keep their old file list no longer hurts — the
# runtime detection unites the lists of ALL containers (scripts/lib/compose-runtime.sh, since
# 2026-10-25; before, a single one decided, and the order of the containers determined the build form).
t enable_embedder.titel_hochfahren
docker compose "${ARGS[@]}" --env-file "$ENV_FILE" up -d
# The Core backend has been recreated with CORE_EMBED_BASE — the Core frontend must re-resolve.
suite_frontends_neu_aufloesen "${ARGS[@]}" --env-file "$ENV_FILE"

t enable_embedder.titel_gesundheit
OK=false
for i in $(seq 1 90); do
  zustand="$(docker compose "${ARGS[@]}" --env-file "$ENV_FILE" ps embedder \
              --format '{{.State}} {{.Health}}' 2>/dev/null || true)"
  case "$zustand" in
    *healthy*)    OK=true; break ;;
    # A restart loop is not “not ready yet”, but an error — the same lesson as
    # with the proxy on 2026-08-13: otherwise the script waits minutes for something that is long since settled.
    *estarting*)  echo ""; t enable_embedder.neustartschleife
                  docker compose "${ARGS[@]}" --env-file "$ENV_FILE" logs embedder --tail 15 2>&1 \
                    | sed 's/^/   /' | tail -8
                  exit 1 ;;
  esac
  t enable_embedder.warte "$i" 90 "$zustand"; sleep 10
done

if [[ "$OK" != "true" ]]; then
  t enable_embedder.nicht_gesund "docker compose ${ARGS[*]} logs embedder --tail 50"
  exit 1
fi
t enable_embedder.gesund

# Register the knowledge base: creates it, switches an EMPTY one — a filled one never (ADR-022).
t enable_embedder.titel_wissensbasis
suite_ensure_knowledge_collection || true

echo ""
t enable_embedder.aktiv "$MODEL"
