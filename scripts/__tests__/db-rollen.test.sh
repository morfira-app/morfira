#!/usr/bin/env bash
# Guard for the wiring of the separated database roles.
#
# What the roles themselves may do is checked by test_db_rollen_postgres.py in Core against a real Postgres.
# Here: that every service gets the right login — and that an installation from BEFORE the
# separation continues unchanged as DB_USER (otherwise the next upgrade would break every existing
# instance before anyone has run scripts/db-rollen-umstellen.sh).
#
#   Usage: scripts/__tests__/db-rollen.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PFLICHT='JWT_SECRET=j
COOKIE_SECRET=c
CORE_ENCRYPTION_KEY=e
CORE_API_KEY=a
CORE_ADMIN_KEY=k
DB_USER=morfira
DB_PASSWORD=altpw'

# url SERVICE VARIABLE ENVFILE — the user in the connection URL after `docker compose config`.
url_user() {
  docker compose -f docker-compose.morfira.yml --env-file "$3" config --format json 2>/dev/null |
    python3 -c "
import json,sys,re
d=json.load(sys.stdin)['services'].get('$1',{}).get('environment',{})
m=re.match(r'postgresql(\+asyncpg)?://([^:]+):', d.get('$2',''))
print(m.group(2) if m else 'FEHLT')"
}

echo "== db-rollen: Verdrahtung =="

# --- 1. Without roles in the .env: everything as before as DB_USER ---
printf '%s\n' "$PFLICHT" > "$TMP/alt.env"
for paar in apps-migrate:DATABASE_URL apps-backend:DATABASE_URL apps-backend:READ_DATABASE_URL \
            apps-backend:BACKUP_DATABASE_URL apps-backend:DDL_DATABASE_URL core-migrate:DATABASE_URL \
            core-backend:DATABASE_URL; do
  is "ohne Rollen: ${paar/:/ } meldet sich als DB_USER an" "$(url_user "${paar%%:*}" "${paar#*:}" "$TMP/alt.env")" "morfira"
done

# --- 2. With roles: every service its role ---
{ printf '%s\n' "$PFLICHT"
  printf '%s\n' APPS_MIGRATE_DB_USER=app_owner APPS_MIGRATE_DB_PASSWORD=p1 APPS_DB_USER=app_rt \
    APPS_DB_PASSWORD=p2 APPS_READER_DB_USER=app_reader APPS_READER_DB_PASSWORD=p3 \
    CORE_MIGRATE_DB_USER=core_owner CORE_MIGRATE_DB_PASSWORD=p4 CORE_DB_USER=core_rt \
    CORE_DB_PASSWORD=p5 BACKUP_DB_USER=morfira_backup BACKUP_DB_PASSWORD=p6; } > "$TMP/neu.env"
is "mit Rollen: apps-migrate → app_owner"            "$(url_user apps-migrate DATABASE_URL "$TMP/neu.env")" app_owner
is "mit Rollen: apps-backend → app_rt"               "$(url_user apps-backend DATABASE_URL "$TMP/neu.env")" app_rt
is "mit Rollen: verfasstes SQL → app_reader"         "$(url_user apps-backend READ_DATABASE_URL "$TMP/neu.env")" app_reader
is "mit Rollen: Sicherung → morfira_backup"          "$(url_user apps-backend BACKUP_DATABASE_URL "$TMP/neu.env")" morfira_backup
is "mit Rollen: Schemata je App → app_owner"         "$(url_user apps-backend DDL_DATABASE_URL "$TMP/neu.env")" app_owner
is "mit Rollen: core-migrate → core_owner"           "$(url_user core-migrate DATABASE_URL "$TMP/neu.env")" core_owner
is "mit Rollen: core-backend → core_rt"              "$(url_user core-backend DATABASE_URL "$TMP/neu.env")" core_rt

# --- 3. Core no longer migrates itself; core-backend waits for core-migrate ---
cfg="$(docker compose -f docker-compose.morfira.yml --env-file "$TMP/alt.env" config --format json 2>/dev/null)"
is "core-backend: AUTO_MIGRATE=false" \
  "$(printf '%s' "$cfg" | python3 -c "import json,sys;print(json.load(sys.stdin)['services']['core-backend']['environment']['AUTO_MIGRATE'])")" "false"
is "core-backend wartet auf core-migrate" \
  "$(printf '%s' "$cfg" | python3 -c "import json,sys;print(json.load(sys.stdin)['services']['core-backend']['depends_on']['core-migrate']['condition'])")" \
  "service_completed_successfully"
is "db bindet das Init-Skript ein" \
  "$(printf '%s' "$cfg" | python3 -c "import json,sys;v=json.load(sys.stdin)['services']['db']['volumes'];print(any(x.get('target')=='/docker-entrypoint-initdb.d/50-rollen.sh' for x in v))")" "True"

# --- 3b. Roles per app (Apps ADR 0216): the secret travels into the backend, empty without an entry ---
env_wert() { docker compose -f docker-compose.morfira.yml --env-file "$2" config --format json 2>/dev/null |
  python3 -c "import json,sys;print(json.load(sys.stdin)['services']['apps-backend']['environment'].get('$1','FEHLT'))"; }
is "ohne Eintrag: APP_DB_ROLE_SECRET leer (keine Rollen je App)" "$(env_wert APP_DB_ROLE_SECRET "$TMP/alt.env")" ""
{ cat "$TMP/neu.env"; echo "APP_DB_ROLE_SECRET=geheim-geheim-geheim-geheim-geheim"; } > "$TMP/app.env"
is "mit Eintrag: APP_DB_ROLE_SECRET im Backend" "$(env_wert APP_DB_ROLE_SECRET "$TMP/app.env")" "geheim-geheim-geheim-geheim-geheim"

# --- 4. Passwords: missing or insecure → abort instead of broken SQL ---
# shellcheck disable=SC1091
. scripts/lib/db-rollen.sh
for v in APPS_MIGRATE APPS APPS_READER CORE_MIGRATE CORE BACKUP; do export "${v}_DB_PASSWORD=gut123"; done
suite_db_rollen_sql > "$TMP/out.sql" 2>/dev/null; is "vollständige Passwörter: SQL entsteht" "$?" "0"
is "SQL setzt sechs Passwörter" "$(grep -c "^ALTER ROLE .* PASSWORD 'gut123';$" "$TMP/out.sql")" "6"
export CORE_DB_PASSWORD="a'b"
suite_db_rollen_sql >/dev/null 2>&1; is "Passwort mit Anführungszeichen: abgewiesen" "$?" "1"
unset CORE_DB_PASSWORD
suite_db_rollen_sql >/dev/null 2>&1; is "fehlendes Passwort: abgewiesen" "$?" "1"
export CORE_DB_PASSWORD=gut123
APPS_DB_USER=morfira DB_USER=morfira suite_db_rollen_aktiv; is "Rollen inaktiv, wenn APPS_DB_USER = DB_USER" "$?" "1"
APPS_DB_USER=app_rt DB_USER=morfira suite_db_rollen_aktiv; is "Rollen aktiv mit app_rt" "$?" "0"

# --- 5. New installations create all six logins ---
for f in scripts/bootstrap.sh scripts/install.sh; do
  n=0
  for v in APPS_MIGRATE APPS APPS_READER CORE_MIGRATE CORE BACKUP; do
    grep -q "^${v}_DB_USER=" "$f" && grep -q "^${v}_DB_PASSWORD=\$(rnd)$" "$f" && n=$((n+1))
  done
  is "$f erzeugt sechs Rollen-Anmeldungen" "$n" "6"
  grep -q '^APP_DB_ROLE_SECRET=$(rnd)$' "$f"; is "$f erzeugt APP_DB_ROLE_SECRET" "$?" "0"
done

# --- 6. Restore creates the roles per app before every pg_restore (Apps ADR 0216) ---
# They are not in the dump; without them pg_restore ends with errors on a fresh server
# (measured: 164 “role … does not exist”, exit 1 — and restore.sh aborts under `set -e`).
n_restore="$(grep -c 'pg_restore -U' scripts/restore.sh)"
n_vorab="$(grep -B1 'pg_restore -U' scripts/restore.sh | grep -c 'suite_db_app_rollen_vorab')"
is "restore.sh: vor jedem pg_restore die Rollen je App" "$n_vorab" "$n_restore"

# --- Check of the roles per app under `pipefail` (test run 2026-10-03) ---
# psql ends with an error code on a refused query. The check must still count the expected refusal
# as success — before, under `pipefail` it reported “liest app.*” (reads app.*) and “Rollenwechsel
# möglich” (role switch possible), although the database had refused exactly that.
(
  set -o pipefail
  docker() {
    local sql="${*: -1}"
    case "$sql" in
      *to_regprocedure*) echo t ;;
      *string_agg*) echo "aaa bbb" ;;
      *app_rollen_anlegen*) return 0 ;;
      *"count(*) FROM pg_tables"*) echo 3 ;;
      *) echo "ERROR:  permission denied for schema app"; return 1 ;;
    esac
  }
  export APPS_MIGRATE_DB_PASSWORD=x
  suite_db_app_rollen_probe probe morfira > "$TMP/probe.out" 2>&1
  echo "rc=$?" >> "$TMP/probe.out"
)
is "Rollen-je-App-Prüfung wertet Absagen unter pipefail als Erfolg" "$(grep -c '✓' "$TMP/probe.out")" "4"
is "… und meldet keinen Fehler" "$(grep -c '✗' "$TMP/probe.out")" "0"

echo "== $PASS/$TOTAL bestanden =="
[[ "$PASS" -eq "$TOTAL" ]]
