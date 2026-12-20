#!/usr/bin/env bash
# Morfira — complete backup of the on-prem bundle (ROADMAP block 3.4).
#
# Backs up the FOUR things that make up a tenant — all from the running Compose stack:
#   1. the ONE Postgres DB (schemas `app` + `core`)            → db.dump  (pg_dump custom format)
#   2. the on-disk resources (Apps uploads, no DB cascade)     → apps_resources.tgz
#   3. Core's files (note attachments, optional vault mirror)  → core_data.tgz
#   4. the `.env` (secrets — without them encrypted app/Core secrets cannot be decrypted)
#   5. the certificate authority of the HTTPS proxy (only with BACKUP_GPG_RECIPIENT, only encrypted)
#                                                              → tls_ca.tgz.gpg
#
# On (5), Apps ADR 0586: without a domain name Caddy issues the server certificate from a CA of its own,
# whose root is installed on every device. If the volume `caddy_data` is lost, a new CA is silently
# created, and all devices are locked out. Its private key, however, issues certificates for
# ANY address that these devices trust. Hence only encrypted, otherwise not at all.
# Restoring: scripts/restore-ca.sh.
#
# On (3): the database holds only the metadata of an attachment. Without the bytes every note comes
# back and every embedded image becomes a 404 — a backup that you recognize as
# incomplete only at restore.
#
# Result: backups/morfira-<timestamp>/ + a MANIFEST. Restoring: scripts/restore.sh.
#
# Protection of the backup (finding 2026-09): a backup contains the whole database and — in
# `env.backup` — every key of the instance. Until then it lay with 664/644 in the repo tree, the
# archives belonged to root, and it grew without limit. Since then:
#   • `umask 077`: every file is created readable only by the owner, `backups/` itself is 700 — that
#     also locks older, more widely readable backups in it, without touching them.
#   • The archives are created on the host (data stream from the container) instead of in the container as
#     root: they belong to the operator and are subject to the same umask.
#   • Retention: the newest BACKUP_KEEP backups (default 14, 0 = keep all). Deleting happens
#     only AFTER a complete new backup and only what matches the name pattern
#     `morfira-YYYYMMDD-HHMMSS` — renamed backups stay untouched. The one just
#     written always counts; upgrade.sh thus never loses its rollback point.
#   • Optional (BACKUP_GPG_RECIPIENT): store `env.backup` only encrypted (`env.backup.gpg`).
#     Deliberately only this file — dump and archives are needed by the auto-rollback of upgrade.sh without
#     any action, and the secrets IN the database are encrypted with keys from the .env.
#
#   Usage: scripts/backup.sh            (stack must be running)
set -euo pipefail
umask 077

cd "$(dirname "$0")/.."
COMPOSE="docker-compose.morfira.yml"
ENV_FILE=".env"

# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
[[ -f "$ENV_FILE" ]] || { t backup.env_fehlt "$ENV_FILE"; exit 1; }
# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
DB_USER="${DB_USER:-morfira}"
DB_NAME="${DB_NAME:-morfira}"

dc() { docker compose -f "$COMPOSE" --env-file "$ENV_FILE" "$@"; }

# Check before the first byte what could not be saved later — loudly, instead of leaving half a backup
# or an endlessly growing one behind.
BACKUP_KEEP="${BACKUP_KEEP:-14}"
[[ "$BACKUP_KEEP" =~ ^[0-9]+$ ]] || { t backup.keep_ungueltig "$BACKUP_KEEP"; exit 1; }
GPG_RECIPIENT="${BACKUP_GPG_RECIPIENT:-}"
if [[ -n "$GPG_RECIPIENT" ]]; then
  command -v gpg >/dev/null || { t backup.gpg_fehlt; exit 1; }
  gpg --batch --list-keys "$GPG_RECIPIENT" >/dev/null 2>&1 \
    || { t backup.gpg_schluessel_fehlt "$GPG_RECIPIENT"; exit 1; }
fi

DB_CT="$(dc ps -q db)"
APPS_CT="$(dc ps -q apps-backend)"
CORE_CT="$(dc ps -q core-backend)"
[[ -n "$DB_CT" ]] || { t backup.db_laeuft_nicht; exit 1; }
# The image of the running database also serves as a tool for the archives: it is guaranteed
# to be present (no pull, also offline) and, since pinning, exactly one version.
TOOL_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$DB_CT")"

mkdir -p backups
chmod 700 backups
TS="$(date +%Y%m%d-%H%M%S)"
OUT="backups/morfira-${TS}"
mkdir -p "$OUT"
t backup.titel "$OUT"

# 1) Database (both schemas in one dump, compressed custom format → selectively restorable).
t backup.datenbank "$DB_NAME"
docker exec "$DB_CT" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc -Z6 > "$OUT/db.dump"

# Stream a volume as an archive to the host. If it fails (e.g. empty volume without a path),
# no half archive stays behind that restore.sh would later take for real.
archiv() { # archiv <container> <path-in-container> <target-file>
  if ! docker run --rm --volumes-from "$1" "$TOOL_IMAGE" tar czf - -C "$2" . > "$3" 2>/dev/null; then
    rm -f "$3"
    return 1
  fi
}

# 2) On-disk resources (Apps uploads).
if [[ -n "$APPS_CT" ]]; then
  t backup.ressourcen
  archiv "$APPS_CT" /data/resources "$OUT/apps_resources.tgz" \
    || t backup.ressourcen_leer
else
  t backup.ressourcen_uebersprungen
fi

# 3) Core's files: note attachments (`attachment_dir`) and the optional vault mirror.
if [[ -n "$CORE_CT" ]]; then
  t backup.core_dateien
  archiv "$CORE_CT" /app/data "$OUT/core_data.tgz" \
    || t backup.core_dateien_leer
else
  t backup.core_dateien_uebersprungen
fi

# 4) Secrets — needed to decrypt stored secrets at restore.
if [[ -n "$GPG_RECIPIENT" ]]; then
  t backup.env_verschluesselt "$GPG_RECIPIENT"
  gpg --batch --yes --trust-model always --recipient "$GPG_RECIPIENT" \
    --output "$OUT/env.backup.gpg" --encrypt "$ENV_FILE"
else
  t backup.env
  cp "$ENV_FILE" "$OUT/env.backup"
  chmod 600 "$OUT/env.backup"
fi

# 5) The certificate authority of the HTTPS proxy — only if it runs, only encrypted. Looked up
# via the Compose project of the database: the proxy is in the TLS overlay, not in the base Compose.
PROJEKT="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$DB_CT" 2>/dev/null || true)"
TLS_CT=""
if [[ -n "$PROJEKT" ]]; then
  TLS_CT="$(docker ps -q --filter "label=com.docker.compose.project=$PROJEKT" \
    --filter "label=com.docker.compose.service=tls-proxy" 2>/dev/null | head -n1 || true)"
fi
if [[ -n "$TLS_CT" ]]; then
  if [[ -n "$GPG_RECIPIENT" ]]; then
    t backup.ca_verschluesselt "$GPG_RECIPIENT"
    # Data stream from the container directly into gpg: the private key never touches the disk in
    # plaintext. If the CA is missing (domain name with Let's Encrypt), tar fails, and nothing stays behind.
    if ! docker run --rm --volumes-from "$TLS_CT" "$TOOL_IMAGE" tar czf - -C /data/caddy/pki authorities 2>/dev/null \
      | gpg --batch --yes --trust-model always --recipient "$GPG_RECIPIENT" \
          --output "$OUT/tls_ca.tgz.gpg" --encrypt; then
      rm -f "$OUT/tls_ca.tgz.gpg"
      t backup.ca_keine
    fi
  else
    t backup.ca_nicht_gesichert
  fi
fi

# Manifest: time + running images (reproducibility at restore/upgrade).
{
  t backup.manifest_titel
  t backup.manifest_erstellt "$(date -Is)"
  t backup.manifest_db "$DB_NAME"
  echo "pg_dump:    custom format (-Fc), restore via pg_restore"
  [[ -n "$GPG_RECIPIENT" ]] && t backup.manifest_env "$GPG_RECIPIENT"
  [[ -f "$OUT/tls_ca.tgz.gpg" ]] && t backup.manifest_ca
  echo ""
  t backup.manifest_images
  dc images 2>/dev/null || true
} > "$OUT/MANIFEST.txt"

SIZE="$(du -sh "$OUT" | cut -f1)"
t backup.fertig "$SIZE" "$OUT"

# Retention — only now, since the new backup is complete.
if [[ "$BACKUP_KEEP" -gt 0 ]]; then
  # shellcheck disable=SC1091
  . scripts/lib/sicherungen.sh
  mapfile -t ALLE < <(suite_sicherungen_nach_zeit backups)
  ALT=$(( ${#ALLE[@]} - BACKUP_KEEP ))
  for (( i = 0; i < ALT; i++ )); do
    [[ "${ALLE[$i]}" == "$OUT" ]] && continue
    if rm -rf -- "${ALLE[$i]}"; then
      t backup.aufbewahrung_entfernt "$BACKUP_KEEP" "${ALLE[$i]}"
    else
      t backup.aufbewahrung_fehler "${ALLE[$i]}"
    fi
  done
fi
t backup.wiederherstellen "$OUT"
