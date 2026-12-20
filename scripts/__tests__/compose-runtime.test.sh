#!/usr/bin/env bash
# Guard for scripts/lib/compose-runtime.sh.
#
# This library decides WHICH Compose files an upgrade uses and AGAINST WHICH
# address it declares itself healthy. Getting both wrong is expensive: the earlier hard-wired setup
# removed the proxy from an HTTPS instance during the upgrade, and the self-test then failed with
# 0/6 — whereupon `upgrade.sh` triggered its auto-rollback including the database restore. A
# healthy upgrade would have rolled the data back to the state of the backup.
#
#   Usage: scripts/__tests__/compose-runtime.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
# The assertions read the German texts; without an .env the scripts would speak English.
export MORFIRA_LANG=de

PASS=0; TOTAL=0
ok()   { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()   { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh

echo "== compose-runtime =="

# --- URL detection without TLS: the evaluation/installation path ---
SUITE_TLS_ACTIVE=false; APPS_HTTP_PORT=8081; CORE_HTTP_PORT=8091; MORFIRA_SITE=""
suite_detect_urls
is "ohne TLS zeigt Apps auf den Host-Port"  "$SUITE_APPS_URL"  "http://localhost:8081"
# With `/core`: since 2026-09-19 the Core frontend sits under this prefix in EVERY operating mode
# — otherwise it would need two images, one for the proxy and one for the port.
is "ohne TLS zeigt Core auf den Host-Port samt /core" "$SUITE_CORE_URL" "http://localhost:8091/core"
is "ohne TLS keine curl-Sonderoptionen"     "${#SUITE_CURL_OPTS[@]}" "0"

# --- Deviating ports are taken over (the operator may choose them freely) ---
APPS_HTTP_PORT=9091; CORE_HTTP_PORT=9092
suite_detect_urls
is "abweichender Apps-Port wird übernommen" "$SUITE_APPS_URL" "http://localhost:9091"
APPS_HTTP_PORT=8081; CORE_HTTP_PORT=8091

# --- URL detection with TLS: ports are closed, everything goes through the proxy ---
SUITE_TLS_ACTIVE=true; MORFIRA_SITE="192.0.2.10"
suite_detect_urls
is "mit TLS zeigt Apps auf den Site-Namen"  "$SUITE_APPS_URL"  "https://192.0.2.10"
# Under TLS, Core hangs off the path /core (Caddy strips the prefix), not off a port of its own.
is "mit TLS liegt Core unter /core"         "$SUITE_CORE_URL"  "https://192.0.2.10/core"
# -k, because the internal CA is not trusted on the host; --resolve, so that the request lands
# here even if the name (still) points elsewhere.
case " ${SUITE_CURL_OPTS[*]} " in
  *" -k "*) ok "mit TLS wird das Zertifikat nicht gegen den Host-Store geprüft" ;;
  *) bad "mit TLS wird das Zertifikat nicht gegen den Host-Store geprüft" "-k enthalten" "${SUITE_CURL_OPTS[*]}" ;;
esac
case " ${SUITE_CURL_OPTS[*]} " in
  *"--resolve"*) ok "mit TLS wird die Anfrage auf diese Maschine gelenkt" ;;
  *) bad "mit TLS wird die Anfrage auf diese Maschine gelenkt" "--resolve enthalten" "${SUITE_CURL_OPTS[*]}" ;;
esac

# --- The most dangerous case: TLS on, but MORFIRA_SITE missing ---
# Then there is no valid HTTPS address. An invented name led to a failure that
# `upgrade.sh` reads as a sick instance — and to a rollback. The fallback to the host port is the
# more harmless answer: it can at most fail wrongly if the port is closed, but it
# does not invent an address.
SUITE_TLS_ACTIVE=true; MORFIRA_SITE=""
suite_detect_urls
is "TLS ohne MORFIRA_SITE fällt auf den Host-Port zurück" "$SUITE_APPS_URL" "http://localhost:8081"

# --- Union of the build forms: the case of 2026-10-24 ---
# A single container without overlays was the youngest — and the old detection (`head -1`) reset
# two upgrades in a row to the bare base Compose: validation service address,
# TRUST_PROXY_HOPS and port binding were missing, no health check saw it.
B=/srv/suite/docker-compose.morfira.yml; T=/srv/suite/docker-compose.morfira.tls.yml
E=/srv/suite/docker-compose.morfira.embedder.yml; R=/srv/suite/docker-compose.morfira.einvoice.yml
vereint() { printf '%s\n' "$@" | suite_bauformen_vereinen | paste -sd' ' -; }
is "ein verirrter Basis-Container als jüngster nimmt keine Overlays weg" \
  "$(vereint "$B" "$B,$T,$E,$R" "$B,$T,$E")" \
  "docker-compose.morfira.yml docker-compose.morfira.tls.yml docker-compose.morfira.embedder.yml docker-compose.morfira.einvoice.yml"
# The base Compose stays first, even if the longest list does not come first: Compose applies
# overlays in the order of the -f.
is "Reihenfolge stammt aus der längsten Liste" \
  "$(vereint "$B,$T" "$B,$T,$E")" \
  "docker-compose.morfira.yml docker-compose.morfira.tls.yml docker-compose.morfira.embedder.yml"
is "Overlays anderer Container werden hinten angehängt" \
  "$(vereint "$B,$T,$E" "$B,$T,$R")" \
  "docker-compose.morfira.yml docker-compose.morfira.tls.yml docker-compose.morfira.embedder.yml docker-compose.morfira.einvoice.yml"
is "Pfade aus einem anderen Checkout zählen als dieselbe Datei" \
  "$(vereint "/alt/docker-compose.morfira.yml,/alt/docker-compose.morfira.tls.yml" "$B,$T")" \
  "docker-compose.morfira.yml docker-compose.morfira.tls.yml"
is "eine einzige Datei ohne Komma geht nicht verloren" "$(vereint "$B")" "docker-compose.morfira.yml"
is "nichts läuft ⇒ leere Antwort (der Aufrufer fällt auf das Basis-Compose zurück)" "$(vereint "")" ""

# A warning is issued only if NO container carries the union. Fewer files on individual
# containers are normal: switching on an overlay recreates only the services it changes.
printf '%s\n' "$B,$T" "$B,$T,$E,$R" "$B" | suite_bauform_ohne_traeger \
  && bad "keine Warnung, wenn ein Container alles trägt" "still" "Warnung" \
  || ok "keine Warnung, wenn ein Container alles trägt"
printf '%s\n' "$B,$T,$E" "$B,$T,$R" | suite_bauform_ohne_traeger \
  && ok "Warnung, wenn die Vereinigung nirgends vollständig läuft" \
  || bad "Warnung, wenn die Vereinigung nirgends vollständig läuft" "Warnung" "still"

# The detection asks ALL containers. A `head -1` on `docker ps` would bring the error back.
if grep -vE '^\s*#' scripts/lib/compose-runtime.sh | grep -cE 'docker ps[^|]*\|\s*head' >/dev/null; then
  bad "die Erkennung fragt alle Container, nicht nur den ersten" "kein head" "docker ps … | head"
else
  ok "die Erkennung fragt alle Container, nicht nur den ersten"
fi

# --- Detection against Docker: always returns at least the base Compose ---
suite_detect_runtime
if [[ ${#SUITE_COMPOSE_FILES[@]} -ge 1 ]]; then
  ok "Erkennung liefert mindestens eine Compose-Datei (${SUITE_COMPOSE_FILES[*]})"
else
  bad "Erkennung liefert mindestens eine Compose-Datei" "≥1" "0 — leer wäre fatal: docker compose ohne -f zöge eine andere Bauform hoch"
fi
for f in "${SUITE_COMPOSE_FILES[@]}"; do
  [[ -f "$f" ]] || { bad "erkannte Datei existiert: $f" "vorhanden" "fehlt"; continue; }
done
ok "alle erkannten Compose-Dateien existieren im Checkout"

# Every detected file must arrive as a -f pair.
is "jede Datei wird zu einem -f-Argument" "${#SUITE_COMPOSE_ARGS[@]}" "$(( ${#SUITE_COMPOSE_FILES[@]} * 2 ))"

# --- No operations script hard-wires its address ---
#
# The library is the ONE place that builds an address from host port or MORFIRA_SITE. Every
# other one that assembles `localhost:$APPS_HTTP_PORT` itself works exactly as long as
# nobody switches on TLS: the overlay closes the frontend ports. seed-core-console.sh did so until
# 2026-09-12 and failed at the login on the HTTPS instance — in the middle of the run, after the
# key part was already through.
# Exception `install.sh`: it waits for health right AFTER the very first `up`. There runs
# nothing whose build form one could read, and TLS comes only later with scripts/enable-tls.sh — the
# address there is the only one that can exist.
VERDRAHTET=""
for f in scripts/*.sh; do
  [[ "$f" == "scripts/lib/"* || "$f" == "scripts/install.sh" ]] && continue
  grep -vE "^\s*#" "$f" | grep -cE "localhost:\\$\{(APPS|CORE)_HTTP_PORT|localhost:(8081|8091)" >/dev/null \
    && VERDRAHTET="$VERDRAHTET $f"
done
if [[ -z "$VERDRAHTET" ]]; then
  ok "kein Betriebsskript baut seine Adresse aus localhost (nur compose-runtime.sh darf das)"
else
  bad "kein Betriebsskript baut seine Adresse aus localhost" "keine Treffer" "$VERDRAHTET"
fi

# --- Project and address ---
# The project is `morfira` unless the environment (from the .env) names another one; it is exported
# so that every `docker compose` of the script uses the same one.
projekt_fall() { # projekt_fall <COMPOSE_PROJECT_NAME or empty> ⇒ project|export
  (
    if [[ -n "$1" ]]; then export COMPOSE_PROJECT_NAME="$1"; else unset COMPOSE_PROJECT_NAME; fi
    suite_projekt_festlegen
    echo "$SUITE_PROJECT|$COMPOSE_PROJECT_NAME"
  )
}
is "no entry ⇒ project morfira, exported" "$(projekt_fall "")" "morfira|morfira"
is "an entry COMPOSE_PROJECT_NAME applies" "$(projekt_fall "eigenes")" "eigenes|eigenes"

SUITE_TLS_ACTIVE=true; MORFIRA_SITE="site.example"; suite_detect_urls
is "MORFIRA_SITE gives the HTTPS address" "$SUITE_APPS_URL" "https://site.example"
is "curl resolves the site name to this machine" "${SUITE_CURL_OPTS[*]}" \
  "-k --resolve site.example:443:127.0.0.1"
MORFIRA_SITE=""

# --- Every script that detects the running bundle reads the .env first ---
# The .env names the Compose project; a script that skips it reaches the default project — on a host
# with a second instance, the other instance (scripts/konto-anlegen.sh until 2026-12-18).
ohne_env=""
for f in scripts/*.sh; do
  if grep -q "suite_detect_runtime" "$f" && ! grep -q "suite_load_env" "$f"; then
    ohne_env="$ohne_env $(basename "$f")"
  fi
done
is "every script with suite_detect_runtime loads the .env" "${ohne_env# }" ""

echo "== $PASS/$TOTAL Prüfungen bestanden =="
[[ "$PASS" -eq "$TOTAL" ]]
