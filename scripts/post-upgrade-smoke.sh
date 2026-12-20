#!/usr/bin/env bash
# Morfira — post-upgrade self-test (ROADMAP block 5.9).
#
# Slimmed-down smoke AFTER an upgrade: turns "hopefully everything runs" into a traffic light
# ("N/N checks passed"). Deliberately WITHOUT login (production has no dev login) and without an
# LLM key — only deterministic, unauthenticated endpoints of both halves. The full
# seam smoke remains validation/smoke.mjs (needs dev login, eval environment).
#
#   Usage: scripts/post-upgrade-smoke.sh   (uses APPS_HTTP_PORT/CORE_HTTP_PORT from .env, default 8081/8091)
set -uo pipefail

cd "$(dirname "$0")/.."
# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
if [[ -f .env ]]; then suite_load_env ./.env || exit 1; fi
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

# Addresses from the RUNNING state, not hard-wired: under TLS 8081/8091 are closed
# (the overlay deliberately no longer publishes them). Hard-wired, all checks failed here
# — and `upgrade.sh` then triggered its auto-rollback, including the database restore. A
# healthy upgrade would thus have turned the data back to the state of the backup.
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime

APPS="$SUITE_APPS_URL"
CORE="$SUITE_CORE_URL"
CURL_OPTS=("${SUITE_CURL_OPTS[@]}")
PASS=0
TOTAL=0

check() { # check <description> <curl-args...>  — success = HTTP 2xx
  local desc="$1"; shift
  TOTAL=$((TOTAL + 1))
  if curl -fsS --max-time 10 "${CURL_OPTS[@]}" "$@" >/dev/null 2>&1; then
    echo "  ✓ $desc"; PASS=$((PASS + 1))
  else
    echo "  ✗ $desc"
  fi
}

check_contains() { # check_contains <description> <url> <pattern>
  local desc="$1" url="$2" pattern="$3" body
  TOTAL=$((TOTAL + 1))
  # Read first, then search: `curl | grep -q` fails under `pipefail` as soon as `grep -q` closes the pipe
  # before the end of the response — a failure here triggers the auto-rollback.
  if body="$(curl -fsS --max-time 10 "${CURL_OPTS[@]}" "$url" 2>/dev/null)" && grep -q "$pattern" <<<"$body"; then
    echo "  ✓ $desc"; PASS=$((PASS + 1))
  else
    echo "  ✗ $desc"
  fi
}

t post_upgrade_smoke.titel "$APPS" "$CORE"

# Morfira (half A): frontend, backend health (through the nginx proxy = whole chain), auth chain.
check          "$(t post_upgrade_smoke.apps_frontend)" "$APPS/"
check          "$(t post_upgrade_smoke.apps_backend)"  "$APPS/api/health"
check_contains "$(t post_upgrade_smoke.apps_auth)"     "$APPS/api/auth/providers" '"data"'

# Morfira Core (half B): frontend + backend health (nginx proxies /health → backend:8000).
check          "$(t post_upgrade_smoke.core_frontend)" "$CORE/"
check          "$(t post_upgrade_smoke.core_backend)"  "$CORE/health"

# And really USABLE: the HTML shell alone proves nothing. From 2026-08-13 to
# 2026-09-19 this address delivered its HTML just fine, while the script linked in it was looked up at
# the root — where Morfira answers, so 404, so a white page. The
# smoke reported "reachable" the whole time. That is why the script is fetched from the HTML here
# and loaded: if JavaScript comes back, the interface runs; if HTML comes back, it is dead.
TOTAL=$((TOTAL + 1))
CORE_HTML=$(curl -fsSL --max-time 10 "${CURL_OPTS[@]}" "$CORE/" 2>/dev/null || true)
CORE_SCRIPT=$(printf '%s' "$CORE_HTML" | grep -oE '<script[^>]+src="[^"]+"' | grep -oE 'src="[^"]+"' | cut -d'"' -f2 | head -1)
if [[ -z "$CORE_SCRIPT" ]]; then
  t post_upgrade_smoke.kein_skript
else
  # Resolve like the browser: an absolute path hangs off the host, a relative one off the directory.
  case "$CORE_SCRIPT" in
    http*) SCRIPT_URL="$CORE_SCRIPT" ;;
    /*)    SCRIPT_URL="${CORE%/core}${CORE_SCRIPT}" ;;
    *)     SCRIPT_URL="$CORE/${CORE_SCRIPT#./}" ;;
  esac
  CTYPE=$(curl -fsS --max-time 10 "${CURL_OPTS[@]}" -o /dev/null -w '%{content_type}' "$SCRIPT_URL" 2>/dev/null) || CTYPE="$(t post_upgrade_smoke.nicht_abrufbar "${CTYPE:-$(t post_upgrade_smoke.kein_typ)}")"
  if [[ "$CTYPE" == *javascript* ]]; then
    t post_upgrade_smoke.skript_ok "$CORE_SCRIPT"; PASS=$((PASS + 1))
  else
    t post_upgrade_smoke.skript_falsch "$CORE_SCRIPT" "$CTYPE"
  fi
fi

# API protection holds: the admin endpoint rejects unauthenticated access (401/403, never 2xx/5xx).
TOTAL=$((TOTAL + 1))
STATUS=$(curl -s --max-time 10 "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' "$APPS/api/admin/apps" 2>/dev/null || echo 000)
if [[ "$STATUS" == "401" || "$STATUS" == "403" ]]; then
  t post_upgrade_smoke.admin_ok "$STATUS"; PASS=$((PASS + 1))
else
  t post_upgrade_smoke.admin_falsch "$STATUS"
fi

t post_upgrade_smoke.ergebnis "$PASS" "$TOTAL"
[[ "$PASS" -eq "$TOTAL" ]]
