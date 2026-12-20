#!/usr/bin/env bash
# Guard for scripts/lib/dev-login.sh: the sign-in body of the scripts names the sign-in path.
#
# What relies on it:
#   • Every shell script that signs in takes suite_dev_login_body (until Apps ADR 0451 the seeds;
#     today none). Since local user accounts can run alongside the dev login
#     (`APPS_AUTH_PROVIDER=local,konten`, Apps ADR 0280), `POST /api/auth/login` rejects a body
#     without `provider` with 400 — found on 2026-10-17 on a production instance, both seeds would have
#     failed.
#   • The Node scripts (test bench, MCP probe, validation/) build the body themselves; part 3 checks
#     that none of them leaves out the sign-in path.
#
#   Usage: scripts/__tests__/dev-login.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

# shellcheck disable=SC1091
. scripts/lib/dev-login.sh

echo "== dev-login =="

# --- 1. The body names the dev login as the sign-in path ---
koerper="$(DEV_LOGIN_PASSWORD='ein-langes-passwort' suite_dev_login_body)"
feld() { python3 -c 'import json, sys; print(json.loads(sys.argv[1]).get(sys.argv[2], "<fehlt>"))' "$koerper" "$1"; }
is "provider = local"          "$(feld provider)" "local"
is "username = admin"          "$(feld username)" "admin"
is "password aus der Umgebung" "$(feld password)" "ein-langes-passwort"

# --- 2. Special characters in the password do not break the JSON ---
koerper="$(DEV_LOGIN_PASSWORD='a"b\c$(x)'"'"'d' suite_dev_login_body)"
is "Sonderzeichen bleiben wörtlich" "$(feld password)" 'a"b\c$(x)'"'"'d'
is "provider auch dann gesetzt"     "$(feld provider)" "local"

# --- 3. No script signs in without a sign-in path ---
# Every file that calls /api/auth/login names `provider` or uses suite_dev_login_body.
ohne=""
while IFS= read -r datei; do
  grep -qE 'provider|suite_dev_login_body' "$datei" || ohne+="$datei "
done < <(grep -rlE '/api/auth/login' scripts morfira-apps/scripts validation \
  --include='*.sh' --include='*.mjs' --include='*.js' --include='*.ts' 2>/dev/null \
  | grep -v '/__tests__/' | grep -v '/node_modules/')
is "jeder Skript-Login nennt den Anmeldeweg" "$ohne" ""

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
