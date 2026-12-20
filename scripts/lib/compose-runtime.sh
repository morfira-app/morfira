#!/usr/bin/env bash
# Morfira — shared detection of the state of the RUNNING bundle.
#
# WHY THIS EXISTS: the operations scripts had their Compose files and check URLs hard-wired.
# As long as there was exactly one build form, that worked. With the TLS overlay there are two, and both
# assumptions turned out wrong:
#
#   • `upgrade.sh` ran hard-wired with the base Compose — an upgrade thereby took the TLS proxy out
#     and silently reset the instance to HTTP.
#   • Health gate and self-test checked `http://localhost:8081`. Under TLS the port is closed, so
#     ALL checks failed — and `upgrade.sh` then triggered its auto-rollback,
#     including `restore.sh`. A completely healthy upgrade would thereby have rolled the database back to the state of the
#     backup and discarded everything after it.
#
# Both came from the same root: the scripts SET the state instead of READING it. Docker records
# it anyway — on the container, in `com.docker.compose.project.config_files`. This file reads
# it exactly once, so that all scripts get the same answer.
#
# Usage (from a script in the repo root):
#   . scripts/lib/compose-runtime.sh
#   suite_detect_runtime
#   docker compose "${SUITE_COMPOSE_ARGS[@]}" ps
#   curl "${SUITE_CURL_OPTS[@]}" "$SUITE_APPS_URL/api/health"

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

SUITE_BASE_COMPOSE="docker-compose.morfira.yml"
SUITE_TLS_COMPOSE="docker-compose.morfira.tls.yml"

# The Compose project: `name: morfira` in the base Compose. An entry `COMPOSE_PROJECT_NAME` in the
# environment (from the .env) beats it — for `docker compose` itself and therefore here too.
SUITE_PROJECT_STANDARD="morfira"

# Prints the project without writing anything.
suite_projekt_ermitteln() {
  echo "${COMPOSE_PROJECT_NAME:-$SUITE_PROJECT_STANDARD}"
}

# Fixes the project for this run: exported, so that every `docker compose` the script calls uses
# the same one as the detection.
suite_projekt_festlegen() {
  SUITE_PROJECT="$(suite_projekt_ermitteln)"
  export COMPOSE_PROJECT_NAME="$SUITE_PROJECT"
}

SUITE_PROJECT="$(suite_projekt_ermitteln)"

# Sets: SUITE_COMPOSE_FILES (array), SUITE_COMPOSE_ARGS (array with -f), SUITE_TLS_ACTIVE,
#        SUITE_APPS_URL, SUITE_CORE_URL, SUITE_CURL_OPTS (array).
suite_detect_runtime() {
  local cid labels f
  SUITE_COMPOSE_FILES=()
  SUITE_BAUFORM_UNEINS=false
  suite_projekt_festlegen

  # Ask ALL running containers, not only the youngest. Until 2026-10-24
  # `docker ps … | head -1` decided — and a single container that someone had created without the overlays
  # reset two upgrades in a row to the bare base Compose: the
  # Apps backend lost the address of the validation service (e-invoices “nicht geprüft”, not validated) and a
  # proxy tier (`TRUST_PROXY_HOPS`), the frontends their port binding. No health check saw it.
  labels=""
  for cid in $(docker ps -q --filter "label=com.docker.compose.project=$SUITE_PROJECT" 2>/dev/null); do
    labels+="$(docker inspect "$cid" \
      --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' 2>/dev/null || true)"$'\n'
  done
  # `printf '%s\n'` WITH a newline: without it `read` discards the last -- with a single
  # Compose file the only -- line. The detection would then come back empty and a `docker compose`
  # without any `-f` would bring up a completely different build form.
  while read -r f; do
    [[ -f "$f" ]] || continue # file from another checkout ⇒ not usable here
    SUITE_COMPOSE_FILES+=("$f")
  done < <(printf '%s\n' "$labels" | suite_bauformen_vereinen)

  if printf '%s\n' "$labels" | suite_bauform_ohne_traeger; then
    SUITE_BAUFORM_UNEINS=true
    t compose_runtime.bauform_uneins "${SUITE_COMPOSE_FILES[*]}" >&2
  fi

  # Nothing is running (first installation, everything stopped) ⇒ base Compose as the only safe assumption.
  [[ ${#SUITE_COMPOSE_FILES[@]} -gt 0 ]] || SUITE_COMPOSE_FILES=("$SUITE_BASE_COMPOSE")

  SUITE_COMPOSE_ARGS=()
  SUITE_TLS_ACTIVE=false
  for f in "${SUITE_COMPOSE_FILES[@]}"; do
    SUITE_COMPOSE_ARGS+=(-f "$f")
    [[ "$f" == "$SUITE_TLS_COMPOSE" ]] && SUITE_TLS_ACTIVE=true
  done

  suite_detect_urls
}

# Unites the build forms of all running containers into the most complete one. Input (stdin): one line
# per container with the label `config_files` (comma-separated paths). Output: one line per file, only
# the file name.
#
# WHY THE UNION AND NOT A MAJORITY: an overlay is never missing on only part of the containers
# on purpose — whoever switches it off removes its services along with it. A container with FEWER files
# is therefore the stray one (a `docker compose up` by hand without `-f`), not the authoritative one. The
# order comes from the longest list — base Compose first, overlays after, as when
# creating —, missing files of other containers are appended at the end in their own order.
suite_bauformen_vereinen() {
  local zeile f laengste="" n max=-1
  local -a zeilen=() ergebnis=()
  while IFS= read -r zeile; do
    zeile="$(_suite_bauform_dateinamen "$zeile")"
    [[ -n "$zeile" ]] || continue
    zeilen+=("$zeile")
    n="$(tr -cd ',' <<<"$zeile" | wc -c)"
    if (( n > max )); then max=$n; laengste="$zeile"; fi
  done
  [[ ${#zeilen[@]} -gt 0 ]] || return 0
  for zeile in "$laengste" "${zeilen[@]}"; do
    while read -r f; do
      [[ -n "$f" ]] || continue
      [[ " ${ergebnis[*]} " == *" $f "* ]] || ergebnis+=("$f")
    done < <(tr ',' '\n' <<<"$zeile")
  done
  printf '%s\n' "${ergebnis[@]}"
}

# Success (0) if NO container carries the united build form completely (stdin as above). That
# individual containers carry less is normal: switching on an overlay recreates only the services
# that it changes — the TLS proxy keeps its old list afterwards. Questionable is only a union
# that never existed that way (two containers each with a different overlay): then it is assembled, not read.
suite_bauform_ohne_traeger() {
  local labels gesamt max
  labels="$(cat)"
  gesamt="$(printf '%s\n' "$labels" | suite_bauformen_vereinen | sed '/^$/d' | wc -l)"
  max="$(printf '%s\n' "$labels" | while IFS= read -r z; do _suite_bauform_dateinamen "$z"; done \
          | sed '/^$/d' | awk -F, 'NF > m { m = NF } END { print m + 0 }')"
  (( gesamt > max ))
}

# A label (`/path/a.yml,/path/b.yml`) ⇒ `a.yml,b.yml` — another checkout of the same project
# counts as the same build form.
_suite_bauform_dateinamen() {
  local f
  tr ',' '\n' <<<"$1" | while read -r f; do
    [[ -z "$f" ]] || basename "$f"
  done | paste -sd, -
}

# The addresses under which the bundle is reachable FROM THIS MACHINE.
suite_detect_urls() {
  SUITE_CURL_OPTS=()
  local site="${MORFIRA_SITE:-}"
  if [[ "${SUITE_TLS_ACTIVE:-false}" == "true" && -n "$site" ]]; then
    SUITE_APPS_URL="https://${site}"
    SUITE_CORE_URL="https://${site}/core"
    # -k: with an internal CA the certificate is not trustworthy on the host. What is checked is the
    # reachability of the service, not the chain of trust -- the browser import clears that up.
    # --resolve: sends the request to this machine, even if the name (still) points elsewhere.
    SUITE_CURL_OPTS=(-k --resolve "${site}:443:127.0.0.1")
  else
    SUITE_APPS_URL="http://localhost:${APPS_HTTP_PORT:-8081}"
    # Also on the open port Core lies under `/core` — the same address as behind the proxy.
    # The frontend has carried the prefix itself since 2026-09-19 (vite `base`, nginx), so that one
    # image serves both setups; the root redirects there.
    SUITE_CORE_URL="http://localhost:${CORE_HTTP_PORT:-8091}/core"
  fi
}

# Restarts the two nginx frontends so that they re-resolve their backends. Call after EVERY
# step that recreates a backend (`up -d` with a changed environment or new image,
# `--force-recreate`).
#
# WHY: nginx resolves `apps-backend` or `backend` ONCE at startup and remembers the IP. A
# recreated backend often gets a new one — the unchanged frontend keeps proxying to the dead one
# and answers with 502, although every container reports "healthy". `upgrade.sh` caught this since
# 2026-09-20, the other scripts did not: on 2026-10-24 `enable-einvoice.sh` switched on the
# validation service, reported “✅ aktiv” (active) — and the Apps API answered live with 502.
#
# Arguments: everything that stands before the Compose subcommand (`-f …` and `--env-file …`). A
# failure does not abort the calling script; it is reported.
suite_frontends_neu_aufloesen() {
  if docker compose "$@" restart apps-frontend core-frontend >/dev/null 2>&1; then
    t compose_runtime.frontends_neu
  else
    t compose_runtime.frontends_fehler
  fi
}
