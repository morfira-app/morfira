#!/usr/bin/env bash
# Formerly: seed of the Core console (import with admin token, `--update` lifted the bundle).
#
# Since Apps ADR 0451 the Core administration and Knowledge come with the version: the Apps backend creates them
# at startup and lifts them when the bundle in the image has changed — without an admin token. What is left of the
# seed (Core key with act_as, knowledge base, time zone) is done by scripts/core-einrichten.sh.
# This script remains as a signpost, so that an old call does not silently do something else.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
t seed_core_console.wegweiser
for arg in "$@"; do
  [[ "$arg" == "--update" ]] && t seed_core_console.update_unnoetig
done
t seed_core_console.weiter
echo ""
exec scripts/core-einrichten.sh
