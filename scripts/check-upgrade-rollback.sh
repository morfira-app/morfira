#!/usr/bin/env bash
# Guard: the built-in return path of scripts/upgrade.sh stays reachable.
#
# On 2026-08-10 it did not kick in when it was needed. `upgrade.sh` runs with `set -e`; the
# bringing-up stood as a bare call (`dc up -d`) in the script. When the migration container aborted,
# `set -e` ended the script **immediately** — health gate and auto-rollback were never reached, and
# the bundle stayed half down. The error was not the rollback itself, but that it was
# unreachable.
#
# This guard checks two invariants, both statically (no Docker, no start — it runs in the
# root CI in the job `bundle`):
#
#   1. Failures on the way forward are **passed on**, not led into the abort:
#      `dc build` and `dc up -d` never stand there as a bare call.
#   2. The rollback block runs **without** `set -e` — the rescue path must not fail on the same
#      mechanics as the way forward, and an abort halfway is worse than a
#      named failure.
#
# An execution test would be more honest, but is not to be had here: it would need a running
# bundle that one wilfully breaks. This check catches exactly the regression that
# actually happened.
set -euo pipefail

cd "$(dirname "$0")/.."
FILE="scripts/upgrade.sh"
[[ -f "$FILE" ]] || { echo "✗ $FILE is missing."; exit 1; }

fail=0

# ── 1) No bare `dc build` / `dc up -d` on the way forward ─────────────────────
# Every form that evaluates the return value is allowed: `if ! dc …`, `dc … || …`, `dc … && …`.
# The rollback block may contain `dc up -d --no-build` bare — there `set -e` is already off;
# it begins at the `set +e` line.
rollback_start="$(grep -n '^set +e$' "$FILE" | head -1 | cut -d: -f1 || true)"
if [[ -z "$rollback_start" ]]; then
  echo "✗ No 'set +e' found — the rollback block runs under 'set -e' and can abort halfway."
  fail=1
  rollback_start=999999
fi

while IFS=: read -r lineno line; do
  [[ -z "$lineno" ]] && continue
  (( lineno >= rollback_start )) && continue          # rollback block: there set -e is off
  stripped="${line#"${line%%[![:space:]]*}"}"          # strip leading whitespace
  # Recognize evaluation of the return value: a preceding `if !` or a trailing || / &&
  if [[ "$stripped" =~ ^(if[[:space:]]+!|!)[[:space:]] ]] || [[ "$stripped" == *"||"* ]] || [[ "$stripped" == *"&&"* ]]; then
    continue
  fi
  echo "✗ $FILE:$lineno — '$stripped' does not evaluate its return value."
  echo "    Under 'set -e' a failure here ends the script before the auto-rollback kicks in."
  fail=1
done < <(grep -nE '^[[:space:]]*dc[[:space:]]+(build|up)([[:space:]]|$)' "$FILE" || true)

# ── 2) The rollback block really stands behind the `set +e` ───────────────────
if (( rollback_start != 999999 )); then
  # The heading of the rollback block is a catalog text (scripts/lib/texte/upgrade.sh): find its lookup.
  rollback_marker="$(grep -n 't upgrade.auto_rollback' "$FILE" | head -1 | cut -d: -f1 || true)"
  if [[ -n "$rollback_marker" ]] && (( rollback_start < rollback_marker )); then
    echo "✗ 'set +e' stands BEFORE the AUTO-ROLLBACK heading — then the way forward runs unprotected too."
    fail=1
  fi
fi

if (( fail )); then
  echo "✗ upgrade.sh: the auto-rollback is not reliably reachable."
  exit 1
fi
echo "✓ upgrade.sh — failures on the way forward lead into the rollback, the rollback itself runs without set -e."
