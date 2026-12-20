#!/usr/bin/env bash
# Morfira — the dated backups under `backups/`, sorted by their timestamp (oldest first).
#
# They are called `morfira-YYYYMMDD-HHMMSS` and count for retention (`backup.sh`), the rollback point
# (`upgrade.sh`) and the test run (`db-rollen-umstellen.sh`). Folders named by hand
# (`morfira-vor-migration`) never count: by name they would sort after every dated one.
#
# Guard: scripts/__tests__/backup.test.sh

# suite_sicherungen_nach_zeit [DIRECTORY]   (default: backups)
suite_sicherungen_nach_zeit() {
  local dir="${1:-backups}"
  find "$dir" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
    -regex '.*/morfira-[0-9]{8}-[0-9]{6}' 2>/dev/null | sort
}
