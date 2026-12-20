#!/usr/bin/env bash
# Morfira — create a local user account (Apps ADR 0280), without the interface.
#
# Needed for the FIRST account: in production the dev login is blocked, and without an account nobody gets
# to the administration in which accounts are created. Further accounts are created there
# (Settings → Accounts).
#
#   Usage: scripts/konto-anlegen.sh <login> [--admin] [--superadmin] [--name "display name"]
#
# The password is asked for covertly (twice) and passed to the container via standard input
# — never as an argument, otherwise it would appear in the process list and the shell history. The
# owner must change it at the first sign-in. For anyone to be able to sign in,
# AUTH_PROVIDER (or APPS_AUTH_PROVIDER) must contain `konten`.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
[[ $# -ge 1 && "$1" != --* ]] || {
  t konto_anlegen.aufruf
  exit 1
}

# The bundle of THIS checkout: its .env names the Compose project (COMPOSE_PROJECT_NAME). Without it
# the detection falls back to the default project — on a host with a second instance the account
# was created in the other one (found 2026-12-18 on the test VM). Loaded as data, not executed.
if [[ -f .env ]]; then
  # shellcheck disable=SC1091
  . scripts/lib/env-file.sh
  suite_load_env ./.env
fi

# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime

read -r -s -p "$(t konto_anlegen.passwort "$1")" pw1; echo
read -r -s -p "$(t konto_anlegen.passwort_wiederholen)" pw2; echo
[[ "$pw1" == "$pw2" ]] || { t konto_anlegen.ungleich; exit 1; }

printf '%s\n' "$pw1" | docker compose "${SUITE_COMPOSE_ARGS[@]}" exec -T apps-backend \
  node dist/cli/konto-anlegen.js "$@"
