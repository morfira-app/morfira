#!/usr/bin/env bash
# Morfira — upgrade of the running on-prem bundle (ROADMAP block 3.4 + block 5 stage 2).
#
# Sequence (low-downtime): backup → rollback point (image tags) → fetch or build new images (no stop) →
# start up (migrations run automatically: apps-migrate one-shot before apps-backend, core-migrate
# one-shot before core-backend) → health gate + post-upgrade self-test.
#
# The Core administration and Knowledge are lifted by the Apps backend itself at startup (Apps ADR 0451): the bundles
# are in the new image, the reconciliation runs in the background after the start. This script waits for it after
# the gate and names the result in the final line — a failed reconciliation is NOT a
# reason for the rollback: the bundle is healthy, the app stays at its state, the operations check
# reports the reason.
#
# If the gate fails, the script rolls back AUTOMATICALLY ("Updates have a built-in way back"):
# tag old images back + restore DB/resources from the step 1 backup. `--no-rollback` keeps the
# old behavior (only warn).
#
# After a SUCCESSFUL upgrade it cleans up: unnamed images of this project and build cache above
# `UPGRADE_CACHE_MAX` (default 6GB; scripts/lib/aufraeumen.sh). Volumes and the rollback point (`:pre-upgrade`)
# stay untouched; `--no-prune` skips the cleanup.
#
#   Usage: scripts/upgrade.sh [--skip-backup] [--no-rollback] [--no-prune]
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=".env"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
[[ -f "$ENV_FILE" ]] || { t upgrade.env_fehlt "$ENV_FILE"; exit 1; }
# Load the .env as data, do not execute it as shell code (scripts/lib/env-file.sh).
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
# Grandfathering of the language: an instance from before the choice was German. Writing it down keeps it
# German when the default of a later version changes, and shows the operator where to change it.
if suite_env_nachtragen "$ENV_FILE" MORFIRA_DEFAULT_LOCALE de "$(t upgrade.sprache_kommentar)"; then
  export MORFIRA_DEFAULT_LOCALE=de
  t upgrade.sprache_nachgetragen "$ENV_FILE"
fi

# READ the build form of the running bundle, do not set it. Before, the base Compose was hard-wired here —
# an upgrade thus took the TLS proxy out and silently reset an HTTPS instance to HTTP.
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
t upgrade.bauform "${SUITE_COMPOSE_FILES[*]}"
[[ "$SUITE_TLS_ACTIVE" == "true" ]] && t upgrade.https_aktiv "$SUITE_APPS_URL"

SKIP_BACKUP=false
NO_ROLLBACK=false
NO_PRUNE=false
for arg in "$@"; do
  case "$arg" in
    --skip-backup) SKIP_BACKUP=true ;;
    --no-rollback) NO_ROLLBACK=true ;;
    --no-prune) NO_PRUNE=true ;;
    *) t upgrade.argument_unbekannt "$arg"; exit 1 ;;
  esac
done

# Check the limit for the build cache BEFORE the backup: a typo should not only be noticed after ten
# minutes of building (like BACKUP_KEEP in backup.sh).
# shellcheck disable=SC1091
. scripts/lib/aufraeumen.sh
UPGRADE_CACHE_MAX="${UPGRADE_CACHE_MAX:-$SUITE_CACHE_MAX_VORGABE}"
if [[ "$NO_PRUNE" == "false" ]] && ! suite_cache_max_gueltig "$UPGRADE_CACHE_MAX"; then
  t upgrade.cache_max_ungueltig "$UPGRADE_CACHE_MAX"
  exit 1
fi

dc() { docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" "$@"; }

# The services with their own build (= their own images, which a rollback has to turn back).
BUILD_SERVICES=(apps-migrate apps-backend apps-frontend core-migrate core-backend core-frontend)

BACKUP_PATH=""
if [[ "$SKIP_BACKUP" == "false" ]]; then
  t upgrade.schritt_backup
  scripts/backup.sh
  # Only dated backups: a folder named by hand (`morfira-vor-migration`) sorts after
  # every digit and would otherwise be the rollback point. backup.sh always keeps the just-written one
  # (retention BACKUP_KEEP, guard scripts/__tests__/backup.test.sh).
  . scripts/lib/sicherungen.sh
  BACKUP_PATH="$(suite_sicherungen_nach_zeit backups | tail -1 || true)"
  [[ -n "$BACKUP_PATH" ]] && t upgrade.rollback_backup "$BACKUP_PATH"
else
  t upgrade.backup_uebersprungen
fi

t upgrade.schritt_tags
declare -A PRE_IMAGE # service → base image name (compose-generated, e.g. morfira-apps-backend)
for svc in "${BUILD_SERVICES[@]}"; do
  ct="$(dc ps -aq "$svc" 2>/dev/null | head -1 || true)"
  if [[ -z "$ct" ]]; then
    t upgrade.kein_container "$svc"
    continue
  fi
  img="$(docker inspect --format '{{.Config.Image}}' "$ct")"
  base="${img%%:*}"
  if docker tag "$img" "${base}:pre-upgrade" 2>/dev/null; then
    PRE_IMAGE["$svc"]="$base"
    t upgrade.getaggt "$svc" "${base}:pre-upgrade"
  else
    t upgrade.tag_fehlgeschlagen "$svc"
  fi
done

# Version stamp for the update display in the admin (SUITE_VERSION travels as an env var into the Apps backend).
# suite_stamp_version writes .env AND exports — Compose prefers the process environment, and
# that has carried the OLD state since the .env was loaded above (otherwise the display lags one upgrade behind).
# shellcheck disable=SC1091
. scripts/lib/suite-version.sh
# Without an entry the services ran with Compose's default `dev` — that is what a return has to put
# back. Until 2026-12 the stamp of a FAILED first upgrade stayed (spike V4: install.sh wrote none, the
# rolled-back services reported the version that had just been rolled back).
PREV_SUITE_VERSION="${SUITE_VERSION:-dev}"
NEW_SUITE_VERSION="$(git describe --tags --always 2>/dev/null || t upgrade.version_unbekannt)"
suite_stamp_version "$ENV_FILE" "$NEW_SUITE_VERSION"

t upgrade.schritt_bauen
# If the build fails, NOTHING has been swapped yet — the old bundle keeps running unchanged. A
# rollback would be pointless here; all that has to be undone is the version stamp that step 2 already
# wrote (otherwise the admin panel would show a version that is not running at all).
#
# A released version is fetched instead of built (scripts/lib/images.sh, MORFIRA_IMAGES): the signed
# images get the names Compose gives its own builds, so everything below — `up`, the return path via
# `:pre-upgrade`, the cleanup — is the same for both. Without a release tag on this commit, or if an
# image does not arrive with a valid signature, it builds as before.
# shellcheck disable=SC1091
. scripts/lib/images.sh
IMAGES_RC=0
suite_images_fetch_or_build "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" || IMAGES_RC=$?
if (( IMAGES_RC != 0 )); then
  (( IMAGES_RC == 1 )) && t upgrade.build_fehlgeschlagen
  [[ -n "$PREV_SUITE_VERSION" ]] && suite_stamp_version "$ENV_FILE" "$PREV_SUITE_VERSION"
  exit 1
fi

t upgrade.schritt_hochfahren
# `|| UP_FAILED=true` instead of a bare call: under `set -e` a failed
# `up` ended the script **immediately** — health gate and auto-rollback were never reached. Exactly this case
# occurred on 2026-08-10 (migration container aborted): the bundle stayed half down, and
# the built-in rollback, on which everything here is based, never kicked in. The failure must therefore be
# **passed on**, not abort the script.
UP_FAILED=false
UPGRADE_START="$(date +%s)" # from here on a reconciliation of the built-in parts counts as one of this upgrade
dc up -d || UP_FAILED=true

# The nginx frontends resolve their upstreams (`apps-backend`, `backend`) ONCE at start and
# remember the IP. If a backend is recreated — and that happens on every upgrade with a new
# image —, it gets a new one; the unchanged frontend keeps proxying to the dead one and answers
# with 502. The health gate asks exactly this path (`$SUITE_APPS_URL/api/health`), and so fails
# although every container reports "healthy".
#
# That it went fine so far was luck: Docker often hands out the same IP again. On 2026-09-20 it did not —
# an upgrade ran into the rollback, and the rollback then did not become healthy either,
# because the frontend took its dead address along there too. The instance had to be
# touched by hand; that is exactly what the built-in rollback is supposed to avoid.
#
# Restarting the two static nginx containers costs milliseconds and resolves anew
# (`suite_frontends_neu_aufloesen`, scripts/lib/compose-runtime.sh — the same trap hits every
# script that recreates a backend).
frontends_neu_aufloesen() { suite_frontends_neu_aufloesen "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"; }
[[ "$UP_FAILED" == "false" ]] && frontends_neu_aufloesen

# The proxy reads its configuration ONLY at start — and `up -d` does not restart it.
# The directory `./caddy` is a bind mount in the container, so the file there is long since
# the new one; in memory, however, the old one keeps running. For Compose nothing changed about the service
# (same image, same environment), the container simply stays "Running".
# A proxy change thus **never** took effect.
#
# (Until 2026-09-20 the Caddyfile hung in the mount as a SINGLE file — and so was bound to its inode,
# which `git checkout` pulls away when replacing. Then even a reload did not help: it read the old
# file and reported success. That is why the TLS overlay now mounts the directory.)
#
# Noticed on 2026-09-20: the Core frontend moved to `/core/`, the proxy kept cutting off the
# prefix — redirect loop, and the self-test triggered the auto-rollback.
#
# `caddy reload` instead of a restart, because it keeps the running connections **and** with a
# faulty configuration keeps the old one instead of running into a restart loop. A
# failure is reported but does not abort: the health gate afterwards judges.
if [[ "$UP_FAILED" == "false" && "$SUITE_TLS_ACTIVE" == "true" ]]; then
  if dc exec -T tls-proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    t upgrade.proxy_neu
  else
    t upgrade.proxy_alt
  fi
fi

t upgrade.schritt_gate
HEALTHY=false
if [[ "$UP_FAILED" == "true" ]]; then
  t upgrade.hochfahren_fehlgeschlagen_kurz
else
  # Both halves, not just Apps — Core starts after its migration, so often later
  # (scripts/lib/health-gate.sh).
  # shellcheck disable=SC1091
  . scripts/lib/health-gate.sh
  if suite_wait_healthy 40 5; then HEALTHY=true; fi
fi
if [[ "$HEALTHY" == "true" ]] && scripts/post-upgrade-smoke.sh; then
  # Follow-up: Apps→Core identity. An existing bundle whose Apps still address Core
  # with the bootstrap key (only `api`, every user anonymous) gets the
  # key with act_as here. Deliberately AFTER the gate and without influence on its outcome: if the
  # follow-up fails, the upgrade is still valid — the setup status reports the open item.
  # Into the built-in parts the Apps backend writes the new key itself on restart, BEFORE listen
  # (Apps ADR 0451) — which is why the old one may be revoked afterwards.
  t upgrade.nachgang_identitaet
  # shellcheck disable=SC1091
  . scripts/lib/core-provision.sh
  suite_ensure_apps_core_key "$ENV_FILE" || true
  # The daily note in people's time (Core ADR-043) — only while Core is still on UTC.
  suite_ensure_daily_timezone || true
  if [[ "${SUITE_APPS_KEY_CHANGED:-false}" == "true" ]]; then
    if dc up -d apps-backend; then
      for _ in $(seq 1 30); do
        curl -fsS "${SUITE_CURL_OPTS[@]}" "$SUITE_APPS_URL/api/health" >/dev/null 2>&1 && break # only Apps restarted
        sleep 2
      done
      suite_revoke_old_apps_keys || true
    else
      t upgrade.apps_nicht_neu
    fi
  fi
  # The update report (Apps ADR 0378) knows the new state only after a run — otherwise “3 Änderungen verfügbar” (3 changes available)
  # would sit next to the freshly installed one until the next morning. Only where it is set up
  # (scripts/enable-update-meldung.sh); an error here changes nothing about the valid upgrade.
  if systemctl --user is-enabled --quiet morfira-update-meldung.timer 2>/dev/null; then
    t upgrade.nachgang_meldung
    scripts/meldung-updates.sh || t upgrade.meldung_gescheitert
  fi
  # The built-in parts (Apps ADR 0451): wait and report, never decide — the rollback hangs on the gate.
  t upgrade.nachgang_bestandteile
  # shellcheck disable=SC1091
  . scripts/lib/bestandteile.sh
  SUITE_BESTANDTEILE_ERGEBNIS="$(t upgrade.bestandteile_ergebnis_offen)"
  DB_CT="$(dc ps -q db 2>/dev/null || true)"
  if [[ -n "$DB_CT" ]]; then
    suite_bestandteile_abwarten "$DB_CT" "$UPGRADE_START" 24 5 || true
  fi
  # Only after the gate: if an upgrade fails, the rollback needs every image, and the cache makes
  # the next attempt fast. The cleanup itself decides nothing (scripts/lib/aufraeumen.sh).
  if [[ "$NO_PRUNE" == "false" ]]; then
    t upgrade.nachgang_aufraeumen "$UPGRADE_CACHE_MAX"
    suite_nach_upgrade_aufraeumen "${SUITE_PROJECT:-}" "$UPGRADE_CACHE_MAX"
  fi
  t upgrade.fertig "$NEW_SUITE_VERSION" "$SUITE_BESTANDTEILE_ERGEBNIS"
  # upgrade.sh does NOT switch over itself, it only says that it is pending.
  # shellcheck disable=SC1091
  . scripts/lib/db-rollen.sh
  if ! suite_db_rollen_aktiv; then
    t upgrade.rollen_superuser "$DB_USER"
  elif [[ -n "$DB_CT" ]]; then
    # Row rules (Apps ADR 0625): the backup has to read past them — before the first rule exists.
    suite_db_sicherung_ueber_zeilenregeln "$DB_CT" "$DB_USER" "${DB_NAME:-morfira}" ||
      t upgrade.sicherung_zeilenregeln_gescheitert
  fi
  exit 0
fi

if [[ "$UP_FAILED" == "true" ]]; then
  t upgrade.hochfahren_fehlgeschlagen
else
  t upgrade.gate_fehlgeschlagen
fi
t upgrade.logs "docker compose ${SUITE_COMPOSE_ARGS[*]} --env-file $ENV_FILE logs --tail 200"

if [[ "$NO_ROLLBACK" == "true" ]]; then
  t upgrade.rollback_uebersprungen "${BACKUP_PATH:-$(t upgrade.juengstes)}"
  exit 1
fi
if [[ ${#PRE_IMAGE[@]} -eq 0 ]]; then
  t upgrade.kein_rollback_punkt
  exit 1
fi

t upgrade.auto_rollback
# From here on without `set -e`: the **rescue path** must not fail on the same mechanics as the
# way forward. Every step is evaluated and reported individually — an aborted rollback that silently
# bails out halfway is worse than a failed one that gets named.
set +e
[[ -n "$PREV_SUITE_VERSION" ]] && suite_stamp_version "$ENV_FILE" "$PREV_SUITE_VERSION"
for svc in "${!PRE_IMAGE[@]}"; do
  base="${PRE_IMAGE[$svc]}"
  if docker tag "${base}:pre-upgrade" "${base}:latest"; then
    t upgrade.zurueckgetaggt "$svc" "${base}:pre-upgrade"
  else
    t upgrade.zuruecktaggen_fehlgeschlagen "$svc"
  fi
done
dc up -d --no-build || t upgrade.alte_images_fehler
# Here too: the reset backends are new containers with new addresses. Without this
# step the rescue path would hit the same 502 wall as the way forward.
frontends_neu_aufloesen

if [[ -n "$BACKUP_PATH" ]]; then
  t upgrade.daten_wiederherstellen "$BACKUP_PATH"
  if ! scripts/restore.sh "$BACKUP_PATH" --yes; then
    # The case of 2026-08-10: `pg_restore --clean` failed on a damaged catalog because
    # even its `DROP TABLE` did not get through. Whoever reads this needs the next step,
    # not just the statement that it did not work.
    t upgrade.restore_fehlgeschlagen "$BACKUP_PATH"
    echo "       docker exec <db> psql -U \$DB_USER -d postgres -c 'DROP DATABASE \$DB_NAME;'"
    echo "       docker exec <db> psql -U \$DB_USER -d postgres -c 'CREATE DATABASE \$DB_NAME OWNER \$DB_USER;'"
    echo "       docker exec -i <db> pg_restore -U \$DB_USER -d \$DB_NAME --no-owner < $BACKUP_PATH/db.dump"
    t upgrade.restore_rollen
  fi
else
  t upgrade.kein_backup_rollback
fi

# The rollback, too, counts as successful only when both halves answer (scripts/lib/health-gate.sh).
# shellcheck disable=SC1091
. scripts/lib/health-gate.sh
if suite_wait_healthy 40 5; then
  t upgrade.rollback_erfolgreich
  exit 1
fi
t upgrade.rollback_nicht_gesund
exit 1
