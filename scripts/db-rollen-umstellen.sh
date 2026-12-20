#!/usr/bin/env bash
# Morfira — switch an EXISTING installation to separated database roles
# (a script of its own with backup and test run, not upgrade.sh).
#
#   scripts/db-rollen-umstellen.sh --probelauf   # on a throwaway copy of the last backup
#   scripts/db-rollen-umstellen.sh               # on the running instance (asks first)
#   scripts/db-rollen-umstellen.sh --yes         # without confirmation
#
# Sequence (real): generate passwords (missing ones) → backup (scripts/backup.sh) → apply scripts/db/rollen.sql
# as superuser → try the permitted and the forbidden as each role → extend .env
# (copy beforehand) → restart services with the new logins → check health. If something fails
# afterwards, the old .env comes back and the services sign in as DB_USER again — the
# roles in the database do not interfere (they are merely unused).
#
# The test run does not touch the instance: its own container from the same image, its own anonymous
# volume, restored from the most recent backup, afterwards removed together with the volume. Never two
# Postgres instances on one data directory (suite CLAUDE.md, incident 2026-08-10).
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=".env"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
MODUS="echt"
ASSUME_YES=""
for arg in "$@"; do
  case "$arg" in
    --probelauf) MODUS="probe" ;;
    --yes) ASSUME_YES="1" ;;
    *) t db_rollen_umstellen.option_unbekannt "$arg"; exit 2 ;;
  esac
done

[[ -f "$ENV_FILE" ]] || { t db_rollen_umstellen.env_fehlt "$ENV_FILE"; exit 1; }
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
# shellcheck disable=SC1091
. scripts/lib/db-rollen.sh
DB_USER="${DB_USER:-morfira}"
DB_NAME="${DB_NAME:-morfira}"

# ── Passwords: keep existing ones, generate missing ones (in memory only, until everything is checked) ──
NEUE_ZEILEN=()
for paar in "${SUITE_DB_ROLLEN[@]}"; do
  rolle="${paar%%:*}"; praefix="${paar#*:}"
  uvar="${praefix}_DB_USER"; pvar="${praefix}_DB_PASSWORD"
  if [[ -z "${!pvar:-}" ]]; then
    printf -v "$pvar" '%s' "$(openssl rand -hex 24)"; export "${pvar?}"
    NEUE_ZEILEN+=("$pvar=${!pvar}")
  fi
  if [[ "${!uvar:-}" != "$rolle" ]]; then
    printf -v "$uvar" '%s' "$rolle"; export "${uvar?}"
    NEUE_ZEILEN+=("$uvar=$rolle")
  fi
done

# Roles per app (Apps ADR 0216): the secret from which the backend derives their passwords.
if [[ -z "${APP_DB_ROLE_SECRET:-}" ]]; then
  APP_DB_ROLE_SECRET="$(openssl rand -hex 32)"; export APP_DB_ROLE_SECRET
  NEUE_ZEILEN+=("APP_DB_ROLE_SECRET=$APP_DB_ROLE_SECRET")
fi

if [[ "$MODUS" == "probe" ]]; then
  # The image comes from the running DB service of the bundle — found via the Compose labels, so that the
  # test run also takes the same database version from another checkout (worktree).
  # shellcheck disable=SC1091
  . scripts/lib/compose-runtime.sh
  DB_CT="$(docker ps -q --filter "label=com.docker.compose.project=$SUITE_PROJECT" \
    --filter "label=com.docker.compose.service=db" | head -1)"
  [[ -n "$DB_CT" ]] || { t db_rollen_umstellen.probe_db_laeuft_nicht; exit 1; }
  IMAGE="$(docker inspect --format '{{.Config.Image}}' "$DB_CT")"
  . scripts/lib/sicherungen.sh
  LETZTE="$(suite_sicherungen_nach_zeit backups | tail -1)"
  LETZTE="${LETZTE:+$LETZTE/}"
  [[ -n "$LETZTE" && -f "${LETZTE}db.dump" ]] || { t db_rollen_umstellen.keine_sicherung; exit 1; }
  PROBE="morfira-rollen-probe-$$"
  PW="$(openssl rand -hex 16)"
  aufraeumen() { docker rm -fv "$PROBE" >/dev/null 2>&1 || true; }
  trap aufraeumen EXIT

  t db_rollen_umstellen.probe_titel "${LETZTE%/}" "$PROBE"
  docker run -d --name "$PROBE" -e POSTGRES_USER="$DB_USER" -e POSTGRES_DB="$DB_NAME" \
    -e POSTGRES_PASSWORD="$PW" "$IMAGE" >/dev/null
  for _ in $(seq 1 60); do docker exec "$PROBE" pg_isready -U "$DB_USER" -q 2>/dev/null && break; sleep 1; done
  # The image restarts briefly once for initialization — only after that is it really ready.
  sleep 3
  for _ in $(seq 1 30); do docker exec "$PROBE" pg_isready -U "$DB_USER" -q 2>/dev/null && break; sleep 1; done
  # Like scripts/restore.sh: a backup from AFTER the separation carries owner and permissions of the
  # roles — those are cluster objects and are not in the dump. So first the roles (platform and
  # per app from the dump), then restore with owners (`--clean`, because rollen.sql has already
  # created the schemas), afterwards rollen.sql again. With `--no-owner` and without roles the
  # test run failed on every backup after the switch (“role app_rt does not exist”).
  t db_rollen_umstellen.probe_rollen_anlegen
  suite_db_rollen_anwenden "$PROBE" "$DB_USER" "$DB_NAME"
  suite_db_app_rollen_vorab "$PROBE" "$DB_USER" "$DB_NAME" "${LETZTE}db.dump"
  t db_rollen_umstellen.probe_einspielen
  docker exec -i "$PROBE" pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists < "${LETZTE}db.dump"
  t db_rollen_umstellen.probe_rollen_anwenden
  suite_db_rollen_anwenden "$PROBE" "$DB_USER" "$DB_NAME"
  t db_rollen_umstellen.probe_pruefen
  apps_ok=0
  suite_db_app_rollen_probe "$PROBE" "$DB_NAME" || apps_ok=1
  if suite_db_rollen_pruefen "$PROBE" "$DB_NAME" && [[ $apps_ok -eq 0 ]]; then
    t db_rollen_umstellen.probe_bestanden
  else
    t db_rollen_umstellen.probe_gescheitert; exit 1
  fi
  exit 0
fi

# ── Real ──────────────────────────────────────────────────────────────────────
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
dc() { docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" "$@"; }
DB_CT="$(dc ps -q db)"
[[ -n "$DB_CT" ]] || { t db_rollen_umstellen.db_laeuft_nicht; exit 1; }

if [[ -z "$ASSUME_YES" ]]; then
  t db_rollen_umstellen.hinweis
  read -r -p "$(t db_rollen_umstellen.frage "$(t db_rollen_umstellen.wort)") " ans
  suite_bestaetigt "$ans" db_rollen_umstellen.wort || { t db_rollen_umstellen.abgebrochen; exit 1; }
fi

t db_rollen_umstellen.schritt_sicherung
scripts/backup.sh

t db_rollen_umstellen.schritt_anwenden
suite_db_rollen_anwenden "$DB_CT" "$DB_USER" "$DB_NAME"

t db_rollen_umstellen.schritt_pruefen
suite_db_rollen_pruefen "$DB_CT" "$DB_NAME" || { t db_rollen_umstellen.pruefung_gescheitert "$DB_USER"; exit 1; }

ENV_KOPIE="$ENV_FILE.vor-rollen" # copy of the .env from before the switch (file name, not a message)
t db_rollen_umstellen.schritt_env "$ENV_KOPIE"
cp -p "$ENV_FILE" "$ENV_KOPIE"
{
  echo ""
  t db_rollen_umstellen.env_kommentar "$(date -I)"
  for zeile in "${NEUE_ZEILEN[@]}"; do
    echo "${zeile%%=*}=$(suite_env_value "${zeile#*=}")"
  done
} >> "$ENV_FILE"

t db_rollen_umstellen.schritt_starten
zurueck() {
  t db_rollen_umstellen.zurueck "$1" "$DB_USER"
  cp -p "$ENV_KOPIE" "$ENV_FILE"
  dc up -d apps-migrate apps-backend core-migrate core-backend >/dev/null 2>&1 || true
  suite_frontends_neu_aufloesen "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"
  exit 1
}
dc up -d apps-migrate core-migrate >/dev/null || zurueck "$(t db_rollen_umstellen.grund_migration)"
dc up -d --force-recreate apps-backend core-backend >/dev/null || zurueck "$(t db_rollen_umstellen.grund_backends)"
suite_frontends_neu_aufloesen "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"
for _ in $(seq 1 40); do
  if curl -fsS "${SUITE_CURL_OPTS[@]}" "$SUITE_APPS_URL/api/health" >/dev/null 2>&1; then
    # The backend creates roles per app at startup (ensureAllAppSchemas) — recount briefly.
    for _ in $(seq 1 20); do
      n_apps="$(docker exec "$DB_CT" psql -U "$DB_USER" -d "$DB_NAME" -Atc "SELECT count(*) FROM app.application" 2>/dev/null || echo 0)"
      n_rollen="$(docker exec "$DB_CT" psql -U "$DB_USER" -d "$DB_NAME" -Atc "SELECT count(*) FROM pg_roles r JOIN app.application a ON r.rolname IN (a.db_schema || '__lesen', a.db_schema || '__schreiben')" 2>/dev/null || echo 0)"
      [[ "$n_rollen" == "$((n_apps * 2))" ]] && break
      sleep 2
    done
    t db_rollen_umstellen.rollen_je_app "$n_rollen" "$n_apps" "$((n_apps * 2))"
    t db_rollen_umstellen.fertig "$ENV_KOPIE"
    exit 0
  fi
  sleep 3
done
zurueck "$(t db_rollen_umstellen.grund_nicht_gesund)"
