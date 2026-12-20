#!/usr/bin/env bash
# Guard: every script test under scripts/__tests__/ runs in the bundle job of the CI.
#
# A test that no job calls is green without ever running. That is how aufbewahrung-aufheben.test.sh
# stood next to the others until 2026-12, and nobody noticed that it did not run along.
# This check compares the directory with the calls in ci.yml.
#
#   Usage: scripts/__tests__/ci-vollstaendig.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

CI=".github/workflows/ci.yml"
fehlend=()
for t in scripts/__tests__/*.test.sh; do
  grep -qE "^[[:space:]]*run:[[:space:]]+$t\$" "$CI" || fehlend+=("$t")
done
anzahl=$(ls scripts/__tests__/*.test.sh | wc -l)

echo "== Skripttests in der CI =="
if (( ${#fehlend[@]} == 0 )); then
  echo "  ✓ alle $anzahl Skripttests stehen als eigener Schritt in $CI"
  echo "ci-vollstaendig: 1/1"
else
  echo "  ✗ ohne Schritt in $CI:"
  printf '      %s\n' "${fehlend[@]}"
  echo "ci-vollstaendig: 0/1"
  exit 1
fi
