#!/usr/bin/env bash
# Morfira — switch on dictation (overlay `docker-compose.morfira.diktat.yml`, Apps ADR 0522).
#
# WHY: speak instead of typing in the notebook — with a Whisper model in the own house. The sound goes
# from the browser to the Apps backend and from there to the service `transkription`, which has no network
# egress. This script attaches the overlay to the RUNNING composition; from then on every upgrade carries it
# along by itself.
#
# THE MODEL is not fetched by the service (it does not reach the network), but once by this script via the
# one-off service `diktat-modell` — for this the machine needs internet once when switching on (or the
# configured proxy). After that never again.
#
# WHICH MODEL: default `Systran/faster-whisper-small` (464 MB; measured: 10.7 s of speech in
# 5–7 s on eight cores, 1.2 GB memory). More accurate and slower: `Systran/faster-whisper-medium`
# (then `--mem 5g`). Any model of the hub in CTranslate2 format works.
#
# READ ALOUD (Apps ADR 0575): the same service also reads the answers of the “My assistant” bar aloud, in
# the person's language. The two voices — German `Thorsten-Voice/Piper-Thorsten-CC0` (63 MB, CC0) and
# English `en_US-ljspeech-medium` (64 MB, public domain) — are fetched by the loader right along, in a fixed
# version and against their checksums: 127 MB on top of the model. Whoever only wants to dictate:
# `--ohne-vorlesen`. A second call of this script fetches nothing twice — so the voices also reach an
# instance that already dictates (an instance with only the German voice gets the English one this way).
#
#   Usage: scripts/enable-diktat.sh [--model <name>] [--mem <limit>] [--ohne-vorlesen] [--no-up]
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env}"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
OVERLAY="docker-compose.morfira.diktat.yml"
MODEL="${DIKTAT_MODEL:-}"
MEM="${DIKTAT_MEM:-}"
VORLESEN=""
DO_UP=true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --model) MODEL="$2"; shift 2 ;;
    --mem)   MEM="$2"; shift 2 ;;
    --ohne-vorlesen) VORLESEN=0; shift ;;
    --no-up) DO_UP=false; shift ;;
    -h|--help) sed -n '2,${/^[^#]/q;p}' "$0"; exit 0 ;;
    *) t enable_diktat.argument_unbekannt "$1"; exit 1 ;;
  esac
done

[[ -f "$ENV_FILE" ]] || { t enable_diktat.env_fehlt "$ENV_FILE"; exit 1; }
[[ -f "$OVERLAY" ]] || { t enable_diktat.overlay_fehlt "$OVERLAY"; exit 1; }

case "$ENV_FILE" in /*) _env_src="$ENV_FILE" ;; *) _env_src="./$ENV_FILE" ;; esac
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "$_env_src"
# READ the build form of the running bundle, do not set it — like upgrade.sh and the other enable scripts.
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
# shellcheck disable=SC1091
. scripts/lib/core-provision.sh # suite_env_set
suite_detect_runtime

ARGS=("${SUITE_COMPOSE_ARGS[@]}")
schon_dabei=false
for a in "${ARGS[@]}"; do [[ "$a" == "$OVERLAY" ]] && schon_dabei=true; done
[[ "$schon_dabei" == "true" ]] || ARGS+=(-f "$OVERLAY")

# Into the .env, so that service, loader and backend mean the same model on every later `up`.
if [[ -n "$MODEL" ]]; then
  suite_env_set "$ENV_FILE" DIKTAT_MODEL "$MODEL"
  export DIKTAT_MODEL="$MODEL"
  t enable_diktat.gesetzt DIKTAT_MODEL "$MODEL"
fi
if [[ -n "$MEM" ]]; then
  suite_env_set "$ENV_FILE" DIKTAT_MEM "$MEM"
  export DIKTAT_MEM="$MEM"
  t enable_diktat.gesetzt DIKTAT_MEM "$MEM"
fi

if [[ -n "$VORLESEN" ]]; then
  suite_env_set "$ENV_FILE" DIKTAT_VORLESEN "$VORLESEN"
  export DIKTAT_VORLESEN="$VORLESEN"
  t enable_diktat.ohne_vorlesen "$VORLESEN"
fi
if [[ "$DO_UP" != "true" ]]; then
  t enable_diktat.start_uebersprungen \
    "docker compose ${ARGS[*]} --env-file $ENV_FILE --profile diktat-modell run --rm diktat-modell" \
    "docker compose ${ARGS[*]} --env-file $ENV_FILE up -d"
  exit 0
fi

t enable_diktat.titel_modell
if ! docker compose "${ARGS[@]}" --env-file "$ENV_FILE" --profile diktat-modell run --rm diktat-modell; then
  t enable_diktat.modell_fehlgeschlagen
  exit 1
fi

# FULL `up -d`, not only the new service: the Apps backend must restart — only then
# does it carry TRANSKRIPTION_URL and hang in the network `diktat-net`.
t enable_diktat.titel_hochfahren
docker compose "${ARGS[@]}" --env-file "$ENV_FILE" up -d
# The Apps backend has been recreated — without this step the API answers with 502 (2026-10-24).
suite_frontends_neu_aufloesen "${ARGS[@]}" --env-file "$ENV_FILE"

t enable_diktat.titel_gesundheit
OK=false
for i in $(seq 1 30); do
  zustand="$(docker compose "${ARGS[@]}" --env-file "$ENV_FILE" ps transkription \
              --format '{{.State}} {{.Health}}' 2>/dev/null || true)"
  case "$zustand" in
    *healthy*)    [[ "$zustand" != *unhealthy* ]] && { OK=true; break; } ;;
    *estarting*)  t enable_diktat.neustartschleife
                  docker compose "${ARGS[@]}" --env-file "$ENV_FILE" logs transkription --tail 15 2>&1 \
                    | sed 's/^/   /' | tail -8
                  exit 1 ;;
  esac
  t enable_diktat.warte "$i" 30 "$zustand"; sleep 5
done
if [[ "$OK" != "true" ]]; then
  t enable_diktat.nicht_gesund "docker compose ${ARGS[*]} logs transkription --tail 50"
  exit 1
fi

echo ""
t enable_diktat.aktiv
if [[ "${DIKTAT_VORLESEN:-1}" != "0" ]]; then
  t enable_diktat.vorlesen_aktiv
fi
