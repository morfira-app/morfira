#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Morfira — return path from the product to the host (Apps ADR 0519, spike V3)
#
# The reverse of the host reports (`scripts/lib/host-meldung.sh`): the Apps backend stores an
# **order** as `<BACKUP_DIR>/auftraege/<job>.json`; this script picks it up with `docker exec`,
# deletes it in the process and runs only jobs from a **fixed list** — without parameters, without commands from
# the file. That way the backend can **request** a job, but never run code on the host; it
# does not need a Docker socket in the container.
#
# Every run first writes a **heartbeat** (host report `rueckweg`). If it is missing, the
# operations check says "Rückweg meldet sich nicht" (return path not responding) and the backend accepts no order — a path that hangs on
# an absolute path otherwise fails silently at the next move (spike V3, side finding).
# The result of an order goes back as host report `auftrag-<job>`.
#
# Known jobs:
#   neustart   restart all running containers of the bundle and wait for health
#   (update    deliberately not: needs the release chain)
#
# Runs every minute through a systemd user timer (set up with: scripts/enable-rueckweg.sh).
# Configuration through env: APPS_CONTAINER (target), NEUSTART_WARTEN_S (deadline for health, 300).
# ---------------------------------------------------------------------------
set -uo pipefail
cd "$(dirname "$0")/.."

# shellcheck source=lib/host-meldung.sh
. scripts/lib/host-meldung.sh
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

NEUSTART_WARTEN_S="${NEUSTART_WARTEN_S:-300}"
PAUSE_S="${PAUSE_S:-5}"
# The fixed list. A new job is an entry here **and** a function `job_<name>` below **and**
# an entry in `HOST_AUFTRAEGE` in the backend.
JOBS=(neustart)

log() { echo "[$(date '+%F %T')] $*"; }
jt() { host_meldung_text "$1"; } # JSON string; `t` is the text catalog
jetzt() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }

ZIEL="$(host_meldung_container)"
if [[ -z "$ZIEL" ]]; then
  log "$(t rueckweg.kein_container)"
  exit 0
fi

# 1. Heartbeat — before everything else, so that a hanging order cannot prevent it.
host_meldung_schreiben "$ZIEL" rueckweg "{\"job\":\"rueckweg\",\"ok\":true,\"at\":\"$(jetzt)\"}" ||
  log "$(t rueckweg.lebenszeichen_fehler)"

# 2. Pick up an order: read and delete in the same step — it runs at most once.
#    The job name comes from JOBS, never from the volume.
auftrag_holen() {
  docker exec "$ZIEL" sh -c \
    'f="${BACKUP_DIR:-/data/backups}/auftraege/'"$1"'.json"; [ -f "$f" ] && cat "$f" && rm -f -- "$f"'
}

# Identifier from the order — only for matching in the result, never executed.
kennung_aus() {
  printf '%s' "$1" | grep -o '"kennung":"[0-9a-f-]\{1,40\}"' | head -n1 | cut -d'"' -f4
}

ergebnis() {
  local job="$1" ok="$2" detail="$3" kennung="$4"
  host_meldung_schreiben "$ZIEL" "auftrag-$job" \
    "{\"job\":\"auftrag-$job\",\"ok\":$ok,\"at\":\"$(jetzt)\",\"detail\":$(jt "$detail"),\"werte\":{\"kennung\":$(jt "$kennung")}}" ||
    log "$(t rueckweg.ergebnis_fehler "$job")"
}

# --- Jobs (fixed list) -------------------------------------------------------------------------
job_neustart() {
  local projekt ids c zustand i ungesund=""
  projekt="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$ZIEL" 2>/dev/null)"
  [[ -n "$projekt" ]] || { t rueckweg.projekt_unbekannt; return 1; }
  ids="$(docker ps -q --filter "label=com.docker.compose.project=$projekt")"
  [[ -n "$ids" ]] || { t rueckweg.keine_container "$projekt"; return 1; }
  # shellcheck disable=SC2086
  docker restart $ids >/dev/null || { t rueckweg.restart_gescheitert; return 1; }
  for ((i = 0; i * PAUSE_S < NEUSTART_WARTEN_S; i++)); do
    ungesund=""
    for c in $ids; do
      zustand="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$c" 2>/dev/null)"
      [[ "$zustand" == healthy || "$zustand" == running ]] || ungesund="$ungesund $c:$zustand"
    done
    if [[ -z "$ungesund" ]]; then
      t rueckweg.neustart_gesund "$(wc -w <<<"$ids")"
      return 0
    fi
    sleep "$PAUSE_S"
  done
  t rueckweg.nicht_gesund "$NEUSTART_WARTEN_S" "${ungesund:0:300}"
  return 1
}

for job in "${JOBS[@]}"; do
  inhalt="$(auftrag_holen "$job" 2>/dev/null)" || continue
  [[ -n "$inhalt" ]] || continue
  kennung="$(kennung_aus "$inhalt")"
  log "$(t rueckweg.auftrag "$job" "${kennung:-$(t rueckweg.ohne_kennung)}")"
  if detail="$("job_$job" 2>&1)"; then
    ergebnis "$job" true "$detail" "$kennung"
    log "$(t rueckweg.auftrag_erledigt "$job" "$detail")"
  else
    ergebnis "$job" false "$detail" "$kennung"
    log "$(t rueckweg.auftrag_gescheitert "$job" "$detail")"
  fi
done
exit 0
