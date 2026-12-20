#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Morfira — database backup → Synology (host variant, runs nightly via a systemd user timer)
#
# Creates a consistent logical dump of the database (`DB_NAME`, contains BOTH schemas: app + core)
# in custom format (compressed, selectively restorable) and stores it in the backup target (Synology mount).
# With integrity check and rotation. Runs without a password via the local socket in the container.
#
# Delimitation: `scripts/backup.sh` backs up the complete on-prem bundle (DB + resources + .env)
# from the Compose stack. THIS script is the lean nightly DB backup of the running
# DB container to the Synology. Docs/restore/timer setup: docs/BACKUP-SYNOLOGY.md.
#
# Configuration via env (defaults in parentheses):
#   BACKUP_DIR     target directory       (/mnt/synology-backup/morfira)  ← Synology mount
#   RETENTION_DAYS retention in days      (14)
#   KEEP_MIN       this many newest dumps always stay, however old (7)
#   DB_CONTAINER   container name         (the one running container of the Compose service `db`)
#   DB_NAME/DB_USER                       (morfira/morfira)
#
# Usage:    scripts/backup-db-synology.sh            (one-off backup)
#           BACKUP_DIR=/path scripts/backup-db-synology.sh
# ---------------------------------------------------------------------------
set -uo pipefail

DB_CONTAINER="${DB_CONTAINER:-}"
DB_NAME="${DB_NAME:-morfira}"
DB_USER="${DB_USER:-morfira}"
BACKUP_DIR="${BACKUP_DIR:-/mnt/synology-backup/morfira}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
KEEP_MIN="${KEEP_MIN:-7}"
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/morfira-$TS.dump"

log() { echo "[$(date '+%F %T')] $*"; }

# Texts in the language of the instance: its .env sits next to this script's directory (the timer runs it
# from the repo); ENV_FILE overrides it (scripts/lib/texte.sh).
# shellcheck source=lib/texte.sh
. "$(dirname "$0")/lib/texte.sh"
suite_sprache_bestimmen "${ENV_FILE:-$(dirname "$0")/../.env}"

# Report back to the product (Apps ADR 0377): the result lands as a host report in the backup volume
# of the Apps backend, so that the operations check sees the off-site copy — and its failure. From
# 10.08. to 01.11.2026 this script failed every night, and nothing in the product knew about it.
# It is written as the runtime user of the service (`docker exec -i`), without root. If no
# apps-backend is running (or MELDEN=0), the report is skipped; the backup itself never depends on it.
MELDEN="${MELDEN:-1}"
# shellcheck source=lib/host-meldung.sh
. "$(dirname "$0")/lib/host-meldung.sh"
melde() {  # melde <true|false> <text>
  [[ "$MELDEN" == 1 ]] || return 0
  local ziel; ziel="$(host_meldung_container)"
  if [[ -z "$ziel" ]]; then
    log "$(t backup_db_synology.kein_apps_backend)"; return 0
  fi
  host_meldung_schreiben "$ziel" sicherung-extern \
    "{\"job\":\"sicherung-extern\",\"ok\":$1,\"at\":\"$(date -u +%FT%TZ)\",\"detail\":$(host_meldung_text "$2")}" \
    || log "$(t backup_db_synology.melden_gescheitert)"
}
fehler() { log "$(t backup_db_synology.fehler "$1")"; melde false "$1"; exit 1; }

# 1) Backup target reachable/writable? (catches an unmounted Synology)
mkdir -p "$BACKUP_DIR" 2>/dev/null
if ! touch "$BACKUP_DIR/.writetest" 2>/dev/null; then
  fehler "$(t backup_db_synology.ziel_nicht_beschreibbar "$BACKUP_DIR")"
fi
rm -f "$BACKUP_DIR/.writetest"

# 2) Which container? Hard-wired (`morfira-db-dev`), the backup ran into the void every night for almost
#    three months after 2026-08-10, because the instance had meanwhile become `morfira-db`. What is searched for is therefore
#    the Compose service `db`; with several, nothing is guessed.
if [[ -z "$DB_CONTAINER" ]]; then
  KANDIDATEN="$(docker ps --filter label=com.docker.compose.service=db --format '{{.Names}}' 2>/dev/null)"
  ANZAHL="$(grep -c . <<<"$KANDIDATEN")"
  if [[ "$ANZAHL" -eq 0 ]]; then
    fehler "$(t backup_db_synology.kein_container)"
  elif [[ "$ANZAHL" -gt 1 ]]; then
    fehler "$(t backup_db_synology.mehrere_container "$(paste -sd, <<<"$KANDIDATEN")")"
  fi
  DB_CONTAINER="$KANDIDATEN"
fi

# 3) DB ready?
if ! docker exec "$DB_CONTAINER" pg_isready -U "$DB_USER" >/dev/null 2>&1; then
  fehler "$(t backup_db_synology.nicht_bereit "$DB_CONTAINER")"
fi

# 4) Dump (custom format) — stream from the container directly into the target file
log "Dump '$DB_NAME' → $OUT"
if ! docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -Fc "$DB_NAME" >"$OUT"; then
  rm -f "$OUT"; fehler "$(t backup_db_synology.pg_dump_fehlgeschlagen)"
fi

# 5) Integrity check — is the table of contents of the dump readable?
if docker exec -i "$DB_CONTAINER" pg_restore --list </"$OUT" >/dev/null 2>&1; then
  log "$(t backup_db_synology.ok "$(du -h "$OUT" | cut -f1)" "$(stat -c%s "$OUT")")"
  ERGEBNIS_OK=true; ERGEBNIS="$(t backup_db_synology.ergebnis_ok "$(basename "$OUT")" "$(du -h "$OUT" | cut -f1)")"
else
  log "$(t backup_db_synology.liste_fehlgeschlagen)"
  # A dump whose table of contents cannot be read is not a backup you can build on.
  ERGEBNIS_OK=false; ERGEBNIS="$(t backup_db_synology.ergebnis_liste_fehlgeschlagen "$(basename "$OUT")")"
fi

# 6) Rotation — the newest KEEP_MIN always stay. Deleted by age only, a backup that
#    fails for weeks would have taken all older backups along on its first successful run.
ls -1t "$BACKUP_DIR"/morfira-*.dump 2>/dev/null | tail -n +"$((KEEP_MIN + 1))" | while read -r f; do
  [[ -n "$(find "$f" -maxdepth 0 -type f -mtime +"$RETENTION_DAYS" 2>/dev/null)" ]] && rm -f "$f"
done
log "$(t backup_db_synology.bestand "$(ls -1 "$BACKUP_DIR"/morfira-*.dump 2>/dev/null | wc -l)" "$RETENTION_DAYS" "$KEEP_MIN")"
melde "$ERGEBNIS_OK" "$ERGEBNIS"
