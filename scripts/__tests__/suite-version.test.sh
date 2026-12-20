#!/usr/bin/env bash
# Guard for scripts/lib/suite-version.sh.
#
# The stamp must set .env AND the process environment: Compose prefers the environment over
# --env-file, and upgrade.sh exports the OLD .env at startup — without the export,
# /api/session-info would always show the state of the previous upgrade.
#
#   Usage: scripts/__tests__/suite-version.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()   { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()   { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

# shellcheck disable=SC1091
. scripts/lib/suite-version.sh

echo "== suite-version =="

TMP_ENV="$(mktemp)"
trap 'rm -f "$TMP_ENV"' EXIT

# --- An existing entry is replaced, AND the exported old environment is overwritten ---
printf 'FOO=bar\nSUITE_VERSION=alt\n' > "$TMP_ENV"
export SUITE_VERSION="alt"   # like upgrade.sh after `set -a; . ./.env`
suite_stamp_version "$TMP_ENV" "neu"
is "Datei trägt den neuen Stempel"        "$(grep '^SUITE_VERSION=' "$TMP_ENV")" "SUITE_VERSION=neu"
is "Prozess-Umgebung trägt den neuen Stempel (Compose-Interpolation!)" "$SUITE_VERSION" "neu"
is "übrige .env-Zeilen bleiben unberührt" "$(grep '^FOO=' "$TMP_ENV")" "FOO=bar"

# --- A missing entry is appended ---
printf 'FOO=bar\n' > "$TMP_ENV"
suite_stamp_version "$TMP_ENV" "erststand"
is "fehlender Eintrag wird angehängt"     "$(grep '^SUITE_VERSION=' "$TMP_ENV")" "SUITE_VERSION=erststand"
is "Export auch beim Anhängen"            "$SUITE_VERSION" "erststand"

# --- Rollback direction: stamping back takes effect in file AND environment ---
suite_stamp_version "$TMP_ENV" "alt"
is "Rollback stempelt zurück"             "$(grep '^SUITE_VERSION=' "$TMP_ENV")" "SUITE_VERSION=alt"
is "Rollback-Export"                      "$SUITE_VERSION" "alt"

echo "== $PASS/$TOTAL bestanden =="
[[ "$PASS" == "$TOTAL" ]] || exit 1
