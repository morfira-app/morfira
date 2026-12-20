#!/usr/bin/env bash
# Morfira — set up or catch up the monitoring of the database on an EXISTING instance
# (Apps ADR 0239). New installations, the switch to separated roles and every restore
# get it with scripts/db/rollen.sql; this script applies only its section “ueberwachung”
# — idempotent, as superuser, in one transaction. It needs the separated roles (app_rt).
#
#   scripts/db-ueberwachung.sh            # set up / catch up
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=".env"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
[[ -f "$ENV_FILE" ]] || { t db_ueberwachung.env_fehlt "$ENV_FILE" >&2; exit 1; }
# Load the .env as data, do not execute it as shell code (like restore.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
DB_USER="${DB_USER:-morfira}"
DB_NAME="${DB_NAME:-morfira}"
# shellcheck disable=SC1091
. scripts/lib/db-rollen.sh
if ! suite_db_rollen_aktiv; then
  t db_ueberwachung.keine_rollen >&2
  exit 1
fi
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
DB_CT="$(docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" ps -q db)"
[[ -n "$DB_CT" ]] || { t db_ueberwachung.db_laeuft_nicht >&2; exit 1; }
abschnitt="$(sed -n '/^-- >>> ueberwachung$/,/^-- <<< ueberwachung$/p' scripts/db/rollen.sql)"
if [[ -z "$abschnitt" ]]; then
  t db_ueberwachung.abschnitt_fehlt >&2
  exit 1
fi
{ echo 'SET client_min_messages = warning;'; echo 'BEGIN;'; printf '%s\n' "$abschnitt"; echo 'COMMIT;'; } |
  docker exec -i "$DB_CT" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -q -f - >/dev/null
t db_ueberwachung.eingerichtet
