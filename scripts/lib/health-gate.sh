#!/usr/bin/env bash
# Wait for the health of the bundle — **both** halves (Apps and Core).
#
# Until 2026-10-06 upgrade.sh and restore.sh waited only for Apps (`/api/health`); Core was asked
# only by the self-test, and exactly once. If the Core backend starts later than Apps — it waits
# for its migration —, the self-test hit it in the middle of starting up: the upgrade to fd7f12b7 ran
# into the auto-rollback including the database restore although nothing was broken. And the
# rollback path itself (restore.sh) reported "healthy" without ever having asked Core.
#
#   . scripts/lib/compose-runtime.sh   # sets SUITE_APPS_URL, SUITE_CORE_URL, SUITE_CURL_OPTS
#   . scripts/lib/health-gate.sh
#   suite_wait_healthy 40 5            # up to 40 attempts, 5 s pause; 0 = both healthy
#
# Guard: scripts/__tests__/health-gate.test.sh

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

suite_wait_healthy() {
  local tries="${1:-40}" pause="${2:-5}" i
  for ((i = 1; i <= tries; i++)); do
    if curl -fsS "${SUITE_CURL_OPTS[@]}" "$SUITE_APPS_URL/api/health" >/dev/null 2>&1 \
      && curl -fsS "${SUITE_CURL_OPTS[@]}" "$SUITE_CORE_URL/health" >/dev/null 2>&1; then
      return 0
    fi
    t health_gate.warte "$i" "$tries"
    sleep "$pause"
  done
  return 1
}
