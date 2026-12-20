#!/usr/bin/env bash
# Guard for scripts/lib/bestandteile.sh and its callers (Apps ADR 0451): the Core administration and
# Knowledge come with the version — the operations scripts only wait for the reconciliation and NAME its
# result. A failed reconciliation must never send an upgrade into the return path: the bundle is
# healthy, the app stays at its state.
#
#   Usage: scripts/__tests__/bestandteile.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()   { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()   { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
has()  { [[ "$2" == *"$3"* ]] && ok "$1" || bad "$1" "enthält: $3" "$2"; }
hasnt() { [[ "$2" != *"$3"* ]] && ok "$1" || bad "$1" "enthält nicht: $3" "$2"; }

# The assertions read the German texts; without an .env the scripts would speak English.
export MORFIRA_LANG=de
# shellcheck disable=SC1091
. scripts/lib/bestandteile.sh

echo "== bestandteile =="

# Imitation of `docker exec … psql`: returns the next answer from ANTWORTEN on each call. Runs in
# `$(…)` — counter and arguments therefore travel via files, not via variables.
SPUR="$(mktemp -d)"; trap 'rm -rf "$SPUR"' EXIT
ANTWORTEN=()
docker() {
  printf '%s' "$*" > "$SPUR/args"
  local n; n="$(cat "$SPUR/n" 2>/dev/null || echo 0)"
  echo $((n+1)) > "$SPUR/n"
  local a="${ANTWORTEN[$n]:-${ANTWORTEN[-1]}}"
  [[ "$a" == "FEHLT" ]] && return 1
  printf '%s\n' "$a"
}
fragen() { cat "$SPUR/n" 2>/dev/null || echo 0; }
sleep() { :; }

# --- both reconciled (after the start) ---
ANTWORTEN=($'core-verwaltung|3|v1|||1700000100\nwissen|2|v1|||1700000100'); echo 0 > "$SPUR/n"
suite_bestandteile_abwarten ct 1700000000 3 0; rc=$?
is  "beide abgeglichen → 0"                   "$rc" "0"
has "nennt die Fassungen"                     "$SUITE_BESTANDTEILE_ERGEBNIS" "core-verwaltung Fassung 3 wissen Fassung 2"
has "fragt die Datenbank des Bündels"         "$(cat "$SPUR/args")" "exec ct psql"
has "liest den Zustand, schreibt nichts"      "$(cat "$SPUR/args")" "SELECT system_key"
hasnt "kein Admin-Token, keine API"           "$(cat "$SPUR/args")" "Authorization"

# --- first an old state (before the restart), then the new one ---
ANTWORTEN=($'core-verwaltung|3|v0|||1600000000\nwissen|2|v0|||1600000000' \
           $'core-verwaltung|4|v1|||1700000100\nwissen|2|v1|||1700000100'); echo 0 > "$SPUR/n"
suite_bestandteile_abwarten ct 1700000000 5 0; rc=$?
is "ein Stand von vor dem Start zählt nicht" "$rc/$(fragen)" "0/2"

# --- not run yet (row before listen with -infinity → 0) ---
ANTWORTEN=($'core-verwaltung||||CORE_ADMIN_KEY|0\nwissen|||||0'); echo 0 > "$SPUR/n"
suite_bestandteile_abwarten ct 1 4 0; rc=$?
is  "ohne Ergebnis in der Frist → 2"          "$rc/$(fragen)" "2/4"
has "sagt, wo es weitergeht"                  "$SUITE_BESTANDTEILE_ERGEBNIS" "Betriebs-Check"

# --- table missing (upgrade in the middle of the migration) ---
ANTWORTEN=("FEHLT"); echo 0 > "$SPUR/n"
suite_bestandteile_abwarten ct 1 2 0; rc=$?
is "fehlende Tabelle ist kein Absturz"        "$rc" "2"

# --- an error ---
ANTWORTEN=($'core-verwaltung|3|v1|kaputt: pages||1700000100\nwissen|2|v1|||1700000100'); echo 0 > "$SPUR/n"
suite_bestandteile_abwarten ct 1 3 0; rc=$?
is  "Fehler → 1"                              "$rc" "1"
has "nennt den Grund"                         "$SUITE_BESTANDTEILE_ERGEBNIS" "core-verwaltung: kaputt: pages"

# --- a missing key is a hint, not an error ---
ANTWORTEN=($'core-verwaltung|3|v1||CORE_ADMIN_KEY|1700000100\nwissen|2|v1|||1700000100'); echo 0 > "$SPUR/n"
suite_bestandteile_abwarten ct 1 3 0; rc=$?
is  "ohne Schlüssel → 0"                      "$rc" "0"
has "nennt den fehlenden Schlüssel"           "$SUITE_BESTANDTEILE_ERGEBNIS" "core-verwaltung ohne CORE_ADMIN_KEY"

# --- an English instance gets the result in English ---
en="$(suite_sprache_setzen en
  ANTWORTEN=($'core-verwaltung|3|v1|||1700000100\nwissen|2|v1|||1700000100'); echo 0 > "$SPUR/n"
  suite_bestandteile_abwarten ct 1 3 0; printf '%s' "$SUITE_BESTANDTEILE_ERGEBNIS")"
has "in English under an English instance"    "$en" "Built-in parts: core-verwaltung version 3 wissen version 2"

# --- the callers ---
up="$(cat scripts/upgrade.sh)"
gate="$(sed '/post-upgrade-smoke.sh; then/q' scripts/upgrade.sh)"
hasnt "das Health-Gate wartet nicht auf den Abgleich" "$gate" "suite_bestandteile_abwarten"
has   "upgrade.sh wartet nach dem Gate"              "$up" "suite_bestandteile_abwarten"
has   "… und nennt das Ergebnis in der Schlusszeile" "$up" 't upgrade.fertig "$NEW_SUITE_VERSION" "$SUITE_BESTANDTEILE_ERGEBNIS"'
has   "… ohne dass ein Fehler das Skript beendet"    "$up" "suite_bestandteile_abwarten \"\$DB_CT\" \"\$UPGRADE_START\" 24 5 || true"
has   "install.sh richtet Core selbst ein"           "$(cat scripts/install.sh)" "scripts/core-einrichten.sh"
hasnt "install.sh verlangt kein Admin-Token mehr"    "$(cat scripts/install.sh)" "APPS_JWT"
hasnt "core-einrichten.sh braucht kein Admin-Token"  "$(cat scripts/core-einrichten.sh)" "APPS_JWT"
hasnt "… und importiert nichts"                      "$(cat scripts/core-einrichten.sh)" "/api/admin/apps/import"
has   "die alten Seeds sind Wegweiser"               "$(cat scripts/seed-core-console.sh)" "exec scripts/core-einrichten.sh"
hasnt "… und tun nicht still etwas anderes"          "$(cat scripts/seed-wissen.sh)" "curl"

echo "== $PASS/$TOTAL bestanden =="
[[ "$PASS" == "$TOTAL" ]]
