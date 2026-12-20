#!/usr/bin/env bash
# Formerly: seed of the "Wissen" (Knowledge) app (import with admin token, self-test with a sample note).
#
# Since Apps ADR 0451 Knowledge comes with the version: the Apps backend creates the app at startup, lifts it
# and writes its Core key (the one with act_as) as an app secret. Whether Core takes over the identity of the
# users is reported by the setup status (Apps ADR 0155); whether the reconciliation succeeded, by the
# operations check. This script remains as a signpost, so that an old call does not silently do nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
t seed_wissen.wegweiser
exit 0
