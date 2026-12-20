#!/usr/bin/env bash
# Morfira — separated database roles at the FIRST initialization of the database.
#
# Runs exactly once: the Postgres image runs /docker-entrypoint-initdb.d/* only if the
# data directory is empty (docker-compose.morfira.yml mounts this file there). For an
# existing installation scripts/db-rollen-umstellen.sh is the way — both apply the same
# scripts/db/rollen.sql.
#
# Without the passwords in the environment (an .env from before the separated roles) it does nothing: the
# services then sign in with DB_USER as before (fallback in docker-compose.morfira.yml).
#
# Messages in English only: the script runs inside the Postgres container and cannot reach the text
# catalog of the operations scripts (scripts/lib/texte.sh); its output lands in the container log.
set -euo pipefail

if [[ -z "${APPS_DB_PASSWORD:-}" ]]; then
  echo "init-rollen: no role passwords in the environment — services use DB_USER (fallback)."
  exit 0
fi

{
  echo 'BEGIN;'
  cat /morfira-db/rollen.sql
  for paar in app_owner:APPS_MIGRATE app_rt:APPS app_reader:APPS_READER core_owner:CORE_MIGRATE core_rt:CORE morfira_backup:BACKUP; do
    rolle="${paar%%:*}"; var="${paar#*:}_DB_PASSWORD"; pw="${!var:-}"
    [[ -n "$pw" && "$pw" =~ ^[A-Za-z0-9._~-]+$ ]] || { echo "init-rollen: $var is missing or invalid" >&2; exit 1; }
    printf "ALTER ROLE %s PASSWORD '%s';\n" "$rolle" "$pw"
  done
  echo 'COMMIT;'
} | psql -v ON_ERROR_STOP=1 -q --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f -
echo "init-rollen: separate roles created (app_owner, app_rt, app_reader, core_owner, core_rt, morfira_backup)."
