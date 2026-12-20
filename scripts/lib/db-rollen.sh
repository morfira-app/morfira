#!/usr/bin/env bash
# Morfira — apply separate database roles (scripts/db/rollen.sql).
#
# Shared by scripts/db-rollen-umstellen.sh and scripts/restore.sh. The roles themselves, their
# owners, permissions and search paths are in scripts/db/rollen.sql (idempotent, no secret);
# the passwords from the .env are added here.
#
# Passwords travel to psql via **stdin**, never as an argument: every process on the host can see
# the arguments of `docker exec` in `ps` (the same lesson as ADR 0174 for the pg_dump of the
# backup).

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

# Role → variable prefix in the .env (…_DB_USER / …_DB_PASSWORD).
SUITE_DB_ROLLEN=(
  "app_owner:APPS_MIGRATE"
  "app_rt:APPS"
  "app_reader:APPS_READER"
  "core_owner:CORE_MIGRATE"
  "core_rt:CORE"
  "morfira_backup:BACKUP"
)

# suite_db_rollen_aktiv — 0 if the loaded .env carries the separate roles.
suite_db_rollen_aktiv() {
  [[ -n "${APPS_DB_USER:-}" && "${APPS_DB_USER:-}" != "${DB_USER:-morfira}" ]]
}

# suite_db_sicherung_ueber_zeilenregeln CONTAINER SUPERUSER DATENBANK — the backup login reads past
# row rules (Apps ADR 0625). rollen.sql grants it on a new installation, on the changeover and after a
# restore; an upgrade does not run rollen.sql, so it pulls up this one attribute. Idempotent. Without
# separate roles there is nothing to do: then the superuser makes the backup.
suite_db_sicherung_ueber_zeilenregeln() {
  local ct="$1" su="$2" db="$3"
  docker exec -i "$ct" psql -U "$su" -d "$db" -v ON_ERROR_STOP=1 -qAt >/dev/null <<'SQL'
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'morfira_backup' AND NOT rolbypassrls) THEN
    ALTER ROLE morfira_backup BYPASSRLS;
  END IF;
END $$;
SQL
}

# suite_db_rollen_sql — rollen.sql plus the password assignments from the environment on stdout.
# Aborts if a password is missing or contains a character that cannot be quoted safely.
suite_db_rollen_sql() {
  local here; here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  cat "$here/db/rollen.sql"
  local paar rolle praefix var pw
  for paar in "${SUITE_DB_ROLLEN[@]}"; do
    rolle="${paar%%:*}"; praefix="${paar#*:}"; var="${praefix}_DB_PASSWORD"; pw="${!var:-}"
    if [[ -z "$pw" ]]; then
      t db_rollen.passwort_fehlt "$var" >&2; return 1
    fi
    if [[ ! "$pw" =~ ^[A-Za-z0-9._~-]+$ ]]; then
      t db_rollen.passwort_zeichen "$var" >&2; return 1
    fi
    printf "ALTER ROLE %s PASSWORD '%s';\n" "$rolle" "$pw"
  done
}

# suite_db_rollen_anwenden CONTAINER SUPERUSER DATENBANK — applies everything in one transaction.
suite_db_rollen_anwenden() {
  local ct="$1" su="$2" db="$3" sql
  sql="$(suite_db_rollen_sql)" || return 1
  { echo 'BEGIN;'; printf '%s\n' "$sql"; echo 'COMMIT;'; } |
    docker exec -i "$ct" psql -U "$su" -d "$db" -v ON_ERROR_STOP=1 -q -f - >/dev/null
}

# suite_db_rollen_pruefen CONTAINER DATENBANK — logs in as each role and tries what is allowed
# and what is forbidden. Output per line "✓ …" / "✗ …"; returns 1 on an error.
suite_db_rollen_pruefen() {
  local ct="$1" db="$2" fehler=0
  _als() { # ROLLE PRAEFIX SQL → output of psql (first line), exit code of psql
    local var="${2}_DB_PASSWORD"
    docker exec -i -e PGPASSWORD="${!var}" "$ct" \
      psql -h 127.0.0.1 -U "$1" -d "$db" -Atq -v ON_ERROR_STOP=1 -c "$3" 2>&1 | head -1
    return "${PIPESTATUS[0]}"
  }
  _soll() { # EXPECTATION(ok|verboten) DESCRIPTION ROLE PREFIX SQL
    local erwartet="$1" text="$2" out rc wort
    out="$(_als "$3" "$4" "$5")"; rc=$?
    if [[ "$erwartet" == ok && $rc -eq 0 ]] || [[ "$erwartet" == verboten && $rc -ne 0 && "$out" == *"permission denied"* ]]; then
      t db_rollen.ok "$text"
    else
      if [[ "$erwartet" == ok ]]; then wort="$(t db_rollen.erwartet_ok)"; else wort="$(t db_rollen.erwartet_verboten)"; fi
      t db_rollen.nicht_ok "$text" "$wort" "$out"; fehler=1
    fi
  }
  _soll ok       "$(t db_rollen.app_rt_liest_app)"               app_rt     APPS        "SELECT count(*) FROM app.application"
  _soll verboten "$(t db_rollen.app_rt_kein_core)"               app_rt     APPS        "SELECT 1 FROM core.settings LIMIT 1"
  _soll verboten "$(t db_rollen.app_rt_keine_struktur)"          app_rt     APPS        "CREATE TABLE app.rollen_probe (a int)"
  _soll ok       "$(t db_rollen.app_reader_liest_app)"           app_reader APPS_READER "SELECT count(*) FROM app.application"
  _soll verboten "$(t db_rollen.app_reader_keine_geheimnisse)"   app_reader APPS_READER "SELECT 1 FROM app.application_secret LIMIT 1"
  _soll verboten "$(t db_rollen.app_reader_kein_core)"           app_reader APPS_READER "SELECT 1 FROM core.settings LIMIT 1"
  _soll verboten "$(t db_rollen.app_reader_keine_dateien)"       app_reader APPS_READER "SELECT pg_read_file('/etc/hostname')"
  _soll verboten "$(t db_rollen.app_reader_kein_rollenwechsel)"  app_reader APPS_READER "SELECT set_config('role','app_rt',false)"
  _soll ok       "$(t db_rollen.core_rt_liest_core)"             core_rt    CORE        "SELECT count(*) FROM core.settings"
  _soll verboten "$(t db_rollen.core_rt_kein_app)"               core_rt    CORE        "SELECT 1 FROM app.application LIMIT 1"
  _soll ok       "$(t db_rollen.sicherung_liest_beide)"          morfira_backup BACKUP  "SELECT (SELECT count(*) FROM app.application) + (SELECT count(*) FROM core.settings)"
  return "$fehler"
}

# suite_db_app_rollen_vorab CONTAINER SUPERUSER DATENBANK DUMP — before `pg_restore`: creates the
# per-app roles to which the dump grants permissions (Apps ADR 0216). They are cluster objects and
# are not in the dump; on a fresh server every `GRANT … TO <schema>__lesen` would otherwise fail,
# and pg_restore would end with errors. Created **as app_owner** (if it exists) — then it holds
# ADMIN on them, as when the backend creates them, and can set the derived password at the next
# start. Until then nobody can log in as these roles.
suite_db_app_rollen_vorab() {
  local ct="$1" su="$2" db="$3" dump="$4" rollen als=""
  rollen="$(docker exec -i "$ct" pg_restore -s -f - < "$dump" |
    grep -E '^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES)' |
    grep -oE '\b[a-z][a-z0-9_]{0,47}__(lesen|schreiben)\b' | sort -u)" || true
  [[ -n "$rollen" ]] || return 0
  if [[ "$(docker exec "$ct" psql -U "$su" -d "$db" -Atc "SELECT 1 FROM pg_roles WHERE rolname = 'app_owner'")" == "1" ]]; then
    als="SET ROLE app_owner;"
  fi
  { echo "$als"
    local r
    for r in $rollen; do
      printf "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '%s') THEN CREATE ROLE %s LOGIN NOINHERIT; END IF; END \$\$;\n" "$r" "$r"
    done; } |
    docker exec -i "$ct" psql -U "$su" -d "$db" -v ON_ERROR_STOP=1 -q -f - >/dev/null
  t db_rollen.app_rollen_vorab "$(wc -w <<<"$rollen")"
}

# suite_db_app_rollen_probe CONTAINER DATENBANK — ONLY in a test run (throwaway copy): creates the
# per-app roles for two apps on a trial basis (Apps ADR 0216, function from migration 172) and
# checks the boundary between them. With throwaway passwords — on the real instance the backend
# creates them with the derived passwords. If the function is missing (state before migration 172),
# nothing is checked.
suite_db_app_rollen_probe() {
  local ct="$1" db="$2" fehler=0 a b
  if [[ "$(docker exec "$ct" psql -U "${DB_USER:-morfira}" -d "$db" -Atc "SELECT to_regprocedure('app.app_rollen_anlegen(text,text,text)') IS NOT NULL")" != "t" ]]; then
    t db_rollen.probe_ohne_migration; return 0
  fi
  read -r a b < <(docker exec "$ct" psql -U "${DB_USER:-morfira}" -d "$db" -Atc "SELECT string_agg(db_schema, ' ' ORDER BY id) FROM (SELECT id, db_schema FROM app.application ORDER BY id LIMIT 2) x")
  if [[ -z "$b" ]]; then t db_rollen.probe_zu_wenig_apps; return 0; fi
  docker exec -i -e PGPASSWORD="$APPS_MIGRATE_DB_PASSWORD" "$ct" psql -h 127.0.0.1 -U app_owner -d "$db" -Atq -v ON_ERROR_STOP=1 \
    -c "SELECT app.app_rollen_anlegen('$a', 'probe-l', 'probe-s'); SELECT app.app_rollen_anlegen('$b', 'probe-l2', 'probe-s2');" >/dev/null || {
    t db_rollen.probe_anlegen_gescheitert; return 1; }
  # Capture the output first, then evaluate it: the switchover script runs with `pipefail`, and psql
  # exits with an error code on a denied query — a `_probe … | grep -q` then counted as failed,
  # although exactly the expected denial came (noticed in the test run on 2026-10-03).
  _probe() { docker exec -i -e PGPASSWORD="$2" "$ct" psql -h 127.0.0.1 -U "$1" -d "$db" -Atq -c "$3" 2>&1 | head -1 || true; }
  local out
  out="$(_probe "${a}__lesen" probe-l "SELECT count(*) FROM pg_tables WHERE schemaname = '$a'")"
  if [[ "$out" =~ ^[0-9]+$ ]]; then
    t db_rollen.probe_meldet_an "${a}__lesen"; else t db_rollen.probe_meldet_nicht_an "${a}__lesen" "$out"; fehler=1; fi
  out="$(_probe "${a}__lesen" probe-l "SELECT 1 FROM app.application LIMIT 1")"
  if [[ "$out" == *"permission denied"* ]]; then
    t db_rollen.probe_kein_app "${a}__lesen"; else t db_rollen.probe_liest_app "${a}__lesen" "$out"; fehler=1; fi
  out="$(_probe "${a}__lesen" probe-l "SELECT 1 FROM ${b}.pg_class_gibt_es_nicht LIMIT 1")"
  if [[ "$out" == *"permission denied"* ]]; then
    t db_rollen.probe_fremdes_schema_nein "${a}__lesen" "$b"; else t db_rollen.probe_fremdes_schema_ja "${a}__lesen" "$b" "$out"; fehler=1; fi
  out="$(_probe "${a}__lesen" probe-l "SELECT set_config('role', '${b}__lesen', false)")"
  if [[ "$out" == *"permission denied"* ]]; then
    t db_rollen.probe_kein_rollenwechsel "${a}__lesen" "$b"; else t db_rollen.probe_rollenwechsel "$out"; fehler=1; fi
  return "$fehler"
}
