#!/usr/bin/env bash
# Guard: a fresh installation does not switch off SSRF protection globally.
#
# `APPS_HTTP_STEP_ALLOW_PRIVATE=true` lifts the range check for EVERY `http_request` step of EVERY
# app — an off switch for a protection feature, and from the factory, on every instance. It was needed
# as long as the 90 write steps of the Core Console carried their `core-backend` address themselves.
# Since PR #288 they run via the connectors `core-admin`/`core-gateway`, and those bring their
# allowlist per connector (`allowPrivateHosts`, ADR 0039).
#
# Why a second guard here next to the Apps test: the CI chooses its jobs by path. Whoever
# touches `scripts/bootstrap.sh` triggers the job `bundle`, not `apps` —
# `bundles-ohne-globalen-optout.test.ts` would not run at all. A guard that its trigger does not
# reach is none.
#
#   Usage: scripts/__tests__/ssrf-optout.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      $2"; }

echo "Die Installationspfade setzen keinen globalen Opt-out"

# --- The .env templates of the two installation paths ---
for skript in scripts/bootstrap.sh scripts/install.sh; do
  if [[ ! -f "$skript" ]]; then
    bad "$skript vorhanden" "Datei fehlt — Wächter zeigt ins Leere"
    continue
  fi

  # What is searched for is the written assignment, not every mention: an explanatory comment
  # ("whoever runs their own apps sets it to true") must not trigger the guard.
  treffer="$(grep -nE '^[[:space:]]*APPS_HTTP_STEP_ALLOW_PRIVATE=true' "$skript" || true)"
  if [[ -n "$treffer" ]]; then
    bad "$skript schreibt den Schalter nicht auf true" "$treffer"
  else
    ok "$skript schreibt den Schalter nicht auf true"
  fi

  # Counter-check: the variable MUST be in the template. If it dropped out without replacement, the
  # check above would be silently green — and an operator would no longer find the switch when they need it for
  # their own apps.
  if grep -qE '^[[:space:]]*APPS_HTTP_STEP_ALLOW_PRIVATE=' "$skript"; then
    ok "$skript führt die Variable weiterhin (mit Begründung)"
  else
    bad "$skript führt die Variable weiterhin" "Zuweisung fehlt ganz"
  fi
done

# --- The Compose default, in case the .env does not know the variable (existing data) ---
compose=docker-compose.morfira.yml
default="$(grep -oE 'HTTP_STEP_ALLOW_PRIVATE: \$\{APPS_HTTP_STEP_ALLOW_PRIVATE:-[a-z]+\}' "$compose" || true)"
if [[ "$default" == *":-false}" ]]; then
  ok "$compose fällt ohne .env-Eintrag auf false zurück"
else
  bad "$compose fällt ohne .env-Eintrag auf false zurück" "gefunden: ${default:-(nichts)}"
fi

echo
echo "  $PASS/$TOTAL bestanden"
[[ "$PASS" == "$TOTAL" ]]
