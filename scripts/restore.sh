#!/usr/bin/env bash
# Morfira — restore from a scripts/backup.sh backup (ROADMAP block 3.4).
#
# DESTRUCTIVE: overwrites the running DB (schemas app+core), the on-disk resources and Core's
# files (note attachments, vault mirror). Metadata and bytes belong together — if only the
# database came back, every embedded image would be a 404. The
# writing backends are stopped in the meantime; the DB stays up (for pg_restore).
#
#   Usage: scripts/restore.sh backups/morfira-<timestamp> [--yes]
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=".env"

# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

[[ -n "${1:-}" ]] || { t restore.aufruf >&2; exit 1; }
SRC="$1"
ASSUME_YES="${2:-}"
[[ -f "$SRC/db.dump" ]] || { t restore.dump_fehlt "$SRC"; exit 1; }
[[ -f "$ENV_FILE" ]] || { t restore.env_fehlt "$ENV_FILE" "$SRC" "$SRC"; exit 1; }

# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
DB_USER="${DB_USER:-morfira}"
DB_NAME="${DB_NAME:-morfira}"

# READ the build form of the running bundle, do not set it — as in upgrade.sh. Here the
# base Compose including `http://localhost:8081` was hard-wired: on an HTTPS instance the restore would thus bring up the
# wrong build form and afterwards check a port that the TLS overlay deliberately closes. That
# hits precisely the rescue path that the auto-rollback of upgrade.sh calls.
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
dc() { docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" "$@"; }
DB_CT="$(dc ps -q db)"
APPS_CT="$(dc ps -q apps-backend)"
CORE_CT="$(dc ps -q core-backend)"
[[ -n "$DB_CT" ]] || { t restore.db_laeuft_nicht; exit 1; }
# Tool for the archives: the image of the running database — present, even offline. A fixed
# tag would, since the pinning (docker-compose.morfira.yml), first have had to be pulled in the
# rescue path.
TOOL_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$DB_CT")"

if [[ "$ASSUME_YES" != "--yes" ]]; then
  t restore.warnung "$DB_NAME" "$SRC"
  read -r -p "$(t restore.frage) " ans
  [[ "$ans" == "restore" ]] || { t restore.abgebrochen; exit 1; }
fi

t restore.backends_stoppen
dc stop apps-backend core-backend >/dev/null 2>&1 || true

t restore.datenbank
# shellcheck disable=SC1091
. scripts/lib/db-rollen.sh
if suite_db_rollen_aktiv; then
  # Separate roles: roles are cluster objects and are not in the
  # dump — they must exist BEFORE the restore (on a fresh server they otherwise do not
  # exist). It is restored WITH owners: `--no-owner` would give everything to the superuser, and the
  # migration roles could not change anything afterwards. Then rollen.sql again — it catches up
  # database privileges and search paths that only a `pg_dump --create` would contain, and also
  # switches a backup from before the separation (owner DB_USER) over to the roles.
  suite_db_rollen_anwenden "$DB_CT" "$DB_USER" "$DB_NAME"
  suite_db_app_rollen_vorab "$DB_CT" "$DB_USER" "$DB_NAME" "$SRC/db.dump"
  docker exec -i "$DB_CT" pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists < "$SRC/db.dump"
  suite_db_rollen_anwenden "$DB_CT" "$DB_USER" "$DB_NAME"
else
  # --clean --if-exists: drop existing objects + recreate; --no-owner: role-agnostic.
  suite_db_app_rollen_vorab "$DB_CT" "$DB_USER" "$DB_NAME" "$SRC/db.dump"
  docker exec -i "$DB_CT" pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner < "$SRC/db.dump"
fi

# The archives travel into the container as a data stream, not as a bind mount: since 2026-09 they belong
# to the operator and are readable only by them (backup.sh, umask 077) — whether root in the container
# may read them would otherwise depend on the Docker setup (user namespaces).
if [[ -f "$SRC/apps_resources.tgz" && -n "$APPS_CT" ]]; then
  t restore.ressourcen
  docker run --rm -i --volumes-from "$APPS_CT" "$TOOL_IMAGE" \
    sh -c 'rm -rf /data/resources/* && tar xzf - -C /data/resources' < "$SRC/apps_resources.tgz"
fi

if [[ -f "$SRC/core_data.tgz" && -n "$CORE_CT" ]]; then
  t restore.core_dateien
  docker run --rm -i --volumes-from "$CORE_CT" "$TOOL_IMAGE" \
    sh -c 'rm -rf /app/data/* && tar xzf - -C /app/data' < "$SRC/core_data.tgz"
fi

t restore.backends_starten
dc up -d apps-backend core-backend >/dev/null
suite_frontends_neu_aufloesen "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"

t restore.gesundheit
# Both halves — a restore that asks only Apps reports "healthy" with a dead Core
# (scripts/lib/health-gate.sh).
# shellcheck disable=SC1091
. scripts/lib/health-gate.sh
if suite_wait_healthy 30 3; then
  t restore.fertig
  # restore.sh deliberately does not restore the CA of the HTTPS proxy: the auto-rollback of upgrade.sh
  # never needs it (the volume stays), and decrypting needs a human (Apps ADR 0586).
  if [[ -f "$SRC/tls_ca.tgz.gpg" ]]; then
    t restore.ca_hinweis "$SRC"
  fi
  exit 0
fi
t restore.nicht_gesund
exit 1
