#!/usr/bin/env bash
# Version stamp for the update display (SUITE_VERSION travels as an env var into the Apps backend and
# appears in /api/session-info and in the operations panel).
#
# The stamp must hit TWO places: the .env (the lasting state for future `docker
# compose` calls) AND the process environment of the running script. For the
# ${SUITE_VERSION} interpolation Compose prefers the process environment over --env-file — and upgrade.sh
# exports the OLD .env at the start (suite_load_env). Writing only the file meant: every `up`
# stamped the state of the PREVIOUS upgrade into the containers, and the version display lagged
# one deployment behind permanently (observed until 2026-08-21).
#
# Guard: scripts/__tests__/suite-version.test.sh (root CI job `bundle`).

suite_stamp_version() {
  local env_file="$1" value="$2"
  if grep -q '^SUITE_VERSION=' "$env_file"; then
    sed -i "s|^SUITE_VERSION=.*|SUITE_VERSION=$value|" "$env_file"
  else
    printf '\nSUITE_VERSION=%s\n' "$value" >> "$env_file"
  fi
  export SUITE_VERSION="$value"
}
