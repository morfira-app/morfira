#!/usr/bin/env bash
# Guard for scripts/lib/health-gate.sh: healthy means Apps AND Core healthy — and upgrade.sh like
# restore.sh wait via this function, not via a loop of their own on Apps only.
#
#   Usage: scripts/__tests__/health-gate.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()   { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()   { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

# shellcheck disable=SC1091
. scripts/lib/health-gate.sh

echo "== health-gate =="

SUITE_APPS_URL="http://apps.test"
SUITE_CORE_URL="http://core.test/core"
SUITE_CURL_OPTS=()
CORE_KRANK_BIS=0     # this many Core queries fail, then healthy (-1 = never healthy)
CORE_FRAGEN=0
APPS_FRAGEN=0
# Imitation of curl: Apps is healthy immediately, Core only after CORE_KRANK_BIS queries.
curl() {
  local url="${*: -1}"
  case "$url" in
    "$SUITE_APPS_URL/api/health") APPS_FRAGEN=$((APPS_FRAGEN+1)); return 0 ;;
    "$SUITE_CORE_URL/health")
      CORE_FRAGEN=$((CORE_FRAGEN+1))
      if [[ "$CORE_KRANK_BIS" == "-1" ]] || (( CORE_FRAGEN <= CORE_KRANK_BIS )); then return 22; fi
      return 0 ;;
  esac
  return 7
}
sleep() { :; }

# --- Core starts later: wait until it answers too (the case of 2026-10-06) ---
CORE_KRANK_BIS=3; CORE_FRAGEN=0
suite_wait_healthy 10 0 >/dev/null; rc=$?
is "wartet auf einen spät startenden Core" "$rc" "0"
is "fragt den Core, bis er antwortet"      "$CORE_FRAGEN" "4"

# --- Core never comes: not healthy, although Apps answers ---
CORE_KRANK_BIS=-1; CORE_FRAGEN=0
suite_wait_healthy 5 0 >/dev/null; rc=$?
is "Apps allein ist nicht gesund"          "$rc" "1"
is "gibt nach den erlaubten Versuchen auf" "$CORE_FRAGEN" "5"

# --- Both healthy immediately: one attempt ---
CORE_KRANK_BIS=0; CORE_FRAGEN=0; APPS_FRAGEN=0
suite_wait_healthy 5 0 >/dev/null; rc=$?
is "beide gesund → sofort fertig"          "$rc" "0"
is "ein Versuch genügt"                    "$APPS_FRAGEN/$CORE_FRAGEN" "1/1"

# --- The operations scripts use the function, no loop of their own on Apps ---
# upgrade.sh: health gate AND rollback check; restore.sh: its final check.
is "upgrade.sh wartet zweimal über suite_wait_healthy" \
  "$(grep -c '^[[:space:]]*if suite_wait_healthy' scripts/upgrade.sh)" "2"
is "restore.sh wartet über suite_wait_healthy" \
  "$(grep -c '^[[:space:]]*if suite_wait_healthy' scripts/restore.sh)" "1"
# A loop of its own that queries only /api/health was exactly the error. The only exception: the
# restart of the Apps backend alone after a key exchange — there Apps is the only thing that waits.
for f in scripts/upgrade.sh scripts/restore.sh; do
  is "$f fragt /api/health nicht für das ganze Bündel ab" \
    "$(grep 'curl[^|]*SUITE_APPS_URL/api/health' "$f" | grep -vc 'only Apps restarted')" "0"
done

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
