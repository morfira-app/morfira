#!/usr/bin/env bash
# Morfira — host reports to the product (Apps ADR 0377, extended in 0378).
#
# What runs outside the containers (the off-site copy, the update status of the host) stores its
# result as a small JSON file `<BACKUP_DIR>/meldungen/<job>.json` in the backup volume of the
# Apps backend; the operations check reads it. It is written through `docker exec -i` as the
# runtime user of the service — without root and without an additional interface — and atomically (first
# `.tmp`, then `mv`), so that the check never reads half a file.
#
# Guard: scripts/__tests__/backup-db-synology.test.sh, scripts/__tests__/meldung-updates.test.sh.

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

# host_meldung_container — name of the running apps-backend (APPS_CONTAINER wins); empty if there is none.
host_meldung_container() {
  if [[ -n "${APPS_CONTAINER:-}" ]]; then
    printf '%s' "$APPS_CONTAINER"
    return 0
  fi
  docker ps --filter label=com.docker.compose.service=apps-backend --format '{{.Names}}' 2>/dev/null | head -n1
}

# host_meldung_text VALUE — as a JSON string: `\` and `"` escaped, control characters removed.
host_meldung_text() {
  local s
  s="$(printf '%s' "$1" | tr -d '\000-\037')"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  printf '"%s"' "$s"
}

# host_meldung_schreiben CONTAINER JOB JSON — stores the report; returns ≠ 0 if that fails.
host_meldung_schreiben() {
  local ziel="$1" job="$2" json="$3"
  # The job name becomes part of a path in the container — simple names only (like `JOB_RE` in the backend).
  [[ "$job" =~ ^[a-z][a-z0-9-]{0,40}$ ]] || { t host_meldung.job_ungueltig "$job" >&2; return 1; }
  printf '%s\n' "$json" | docker exec -i "$ziel" sh -c \
    'd="${BACKUP_DIR:-/data/backups}/meldungen"; mkdir -p "$d" && cat > "$d/'"$job"'.json.tmp" && mv "$d/'"$job"'.json.tmp" "$d/'"$job"'.json"'
}
