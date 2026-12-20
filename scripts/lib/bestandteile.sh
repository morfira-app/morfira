#!/usr/bin/env bash
# Wait for the reconciliation of the built-in parts and name its result (Apps ADR 0451).
#
# The Core administration and Knowledge come with the version: the Apps backend reconciles them at startup in the
# background with the bundles in the image and writes the result per built-in part into
# `app.bestandteil_abgleich`. An operations script needs no admin token for this — it READS this row
# via the database of the running bundle, like backup.sh and db-rollen-umstellen.sh.
#
# The reconciliation NEVER decides on success or return path of an upgrade: a failed reconciliation
# leaves the app at its state, the bundle is healthy. Whoever waits here only reports.
#
#   . scripts/lib/bestandteile.sh
#   suite_bestandteile_abwarten <db-container> <since-epoch> [tries] [pause]
#     0 = all reconciled · 1 = at least one with an error · 2 = no result within the deadline
#     sets SUITE_BESTANDTEILE_ERGEBNIS (one line for the caller's final line)
#
# Guard: scripts/__tests__/bestandteile.test.sh (root CI job `bundle`); the list of keys
# is checked by bestandteile-auslieferung.test.ts against `BESTANDTEILE` in @morfira/zod-schemas.

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

SUITE_BESTANDTEILE="core-verwaltung wissen"

# One line per built-in part: schluessel|fassung|software|fehler|geheimnisse|geprueft_epoch
# (geprueft_epoch 0 = no run of this process yet). Empty if the table is (still) missing.
suite_bestandteile_zeilen() {
  local ct="$1"
  docker exec "$ct" psql -U "${DB_USER:-morfira}" -d "${DB_NAME:-morfira}" -AtqF '|' -c \
    "SELECT system_key, coalesce(fassung::text, ''), coalesce(software, ''),
            replace(coalesce(letzter_fehler, ''), '|', '/'), coalesce(geheimnisse, ''),
            CASE WHEN isfinite(geprueft_am) THEN extract(epoch FROM geprueft_am)::bigint ELSE 0 END
       FROM app.bestandteil_abgleich ORDER BY system_key" 2>/dev/null || true
}

suite_bestandteile_abwarten() {
  local ct="$1" seit="${2:-0}" versuche="${3:-24}" pause="${4:-5}" i zeilen key teile fertig fehler hinweise
  SUITE_BESTANDTEILE_ERGEBNIS="$(t bestandteile.kein_ergebnis)"
  for ((i = 1; i <= versuche; i++)); do
    zeilen="$(suite_bestandteile_zeilen "$ct")"
    fertig=0; fehler=(); hinweise=(); teile=()
    for key in $SUITE_BESTANDTEILE; do
      local z f s err geh ep
      z="$(grep "^${key}|" <<<"$zeilen" | head -1)"
      [[ -n "$z" ]] || continue
      IFS='|' read -r _ f s err geh ep <<<"$z"
      ((ep > 0 && ep >= seit)) || continue
      fertig=$((fertig + 1))
      if [[ -n "$err" ]]; then
        fehler+=("$key: $err")
      else
        teile+=("$(t bestandteile.fassung "$key" "${f:-?}")")
        [[ -n "$geh" ]] && hinweise+=("$(t bestandteile.hinweis_ohne "$key" "$geh")")
      fi
    done
    if ((fertig == $(wc -w <<<"$SUITE_BESTANDTEILE"))); then
      if ((${#fehler[@]} > 0)); then
        SUITE_BESTANDTEILE_ERGEBNIS="$(t bestandteile.abgleich_gescheitert "${fehler[*]}")"
        return 1
      fi
      SUITE_BESTANDTEILE_ERGEBNIS="$(t bestandteile.ergebnis "${teile[*]}")"
      ((${#hinweise[@]} > 0)) && SUITE_BESTANDTEILE_ERGEBNIS+=" — ${hinweise[*]}"
      return 0
    fi
    ((i < versuche)) && sleep "$pause"
  done
  SUITE_BESTANDTEILE_ERGEBNIS="$(t bestandteile.offen)"
  return 2
}
