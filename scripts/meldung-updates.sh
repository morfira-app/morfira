#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Morfira — report the update status of the host to the product (Apps ADR 0378)
#
# The operations check in the product is supposed to say whether Morfira, the operating system and Docker are up to date.
# That cannot be seen from inside the container: the update source is a private Git repository (the
# release feed answers with 404), and the host's packages and need for a restart are known only to the host. This
# script asks for both **on the host** and stores the result as the host report `updates`
# (`scripts/lib/host-meldung.sh`). It changes nothing: no upgrade, no `apt upgrade` — only a
# `git fetch`, which refreshes the remote references, never the working state.
#
# Runs daily through a systemd user timer (set up with: scripts/enable-update-meldung.sh) and after every
# successful scripts/upgrade.sh — otherwise “3 Änderungen verfügbar” (3 changes available) would sit next to the freshly installed
# state until the next morning.
#
# Parts that fail report their error; the others are reported anyway. A fetch that
# does not get through does not make the operating system status unknown.
#
# Configuration through env (defaults in parentheses):
#   UPDATE_ZWEIG      branch of the update source (master)
#   APPS_CONTAINER    target of the report (the running container of the service apps-backend)
#   FETCH_TIMEOUT     seconds for `git fetch` (60)
# ---------------------------------------------------------------------------
set -uo pipefail
cd "$(dirname "$0")/.."

# shellcheck source=lib/host-meldung.sh
. scripts/lib/host-meldung.sh
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

ZWEIG="${UPDATE_ZWEIG:-master}"
FETCH_TIMEOUT="${FETCH_TIMEOUT:-60}"
# Replaceable for the test; on a real host the defaults apply.
REBOOT_DATEI="${REBOOT_DATEI:-/var/run/reboot-required}"
APT_STEMPEL="${APT_STEMPEL:-/var/lib/apt/periodic/update-success-stamp}"
OS_RELEASE="${OS_RELEASE:-/etc/os-release}"

log() { echo "[$(date '+%F %T')] $*"; }
jt() { host_meldung_text "$1"; } # JSON string; `t` is the text catalog

ZIEL="$(host_meldung_container)"
if [[ -z "$ZIEL" ]]; then
  log "$(t meldung_updates.kein_container)"
  exit 0
fi

# --- Morfira: installed state against the update source -----------------------------------------
# What is installed is what is **running** — not what is in the working directory. The stamp comes from
# `upgrade.sh` (`git describe --tags --always`), a SHA today, a version with the first tag.
morfira_teil() {
  local installiert fetch_fehler datum verfuegbar neu betreffe="" zeile
  installiert="$(docker exec "$ZIEL" printenv SUITE_VERSION 2>/dev/null | tr -d '[:space:]')"
  if [[ -z "$installiert" || "$installiert" == dev ]]; then
    printf '{"fehler":%s}' "$(jt "$(t meldung_updates.version_unbekannt)")"
    return
  fi
  if ! fetch_fehler="$(GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}" \
    timeout "$FETCH_TIMEOUT" git fetch --quiet origin "$ZWEIG" 2>&1)"; then
    printf '{"installiert":%s,"fehler":%s}' "$(jt "$installiert")" \
      "$(jt "$(t meldung_updates.fetch_gescheitert "${fetch_fehler:0:200}")")"
    return
  fi
  if ! git rev-parse --verify --quiet "${installiert}^{commit}" >/dev/null; then
    printf '{"installiert":%s,"fehler":%s}' "$(jt "$installiert")" \
      "$(jt "$(t meldung_updates.stand_unbekannt "$installiert")")"
    return
  fi
  datum="$(git log -1 --format=%cs "$installiert")"
  verfuegbar="$(git rev-parse --short=8 "origin/$ZWEIG")"
  neu="$(git rev-list --count "$installiert..origin/$ZWEIG")"
  while IFS= read -r zeile; do
    [[ -n "$zeile" ]] && betreffe+="${betreffe:+,}$(jt "${zeile:0:120}")"
  done < <(git log --format=%s -n 5 "$installiert..origin/$ZWEIG")
  printf '{"installiert":%s,"datum":%s,"verfuegbar":%s,"neu":%s,"betreffe":[%s]}' \
    "$(jt "$installiert")" "$(jt "$datum")" "$(jt "$verfuegbar")" "$neu" "$betreffe"
}

# --- Operating system: packages, security updates, restart --------------------------------------
system_teil() {
  local name="" liste updates sicherheit neustart=false auto=false stand=""
  # shellcheck disable=SC1090
  [[ -r "$OS_RELEASE" ]] && name="$(. "$OS_RELEASE" && printf '%s' "${PRETTY_NAME:-}")"
  if ! command -v apt >/dev/null 2>&1; then
    printf '{"name":%s,"fehler":%s}' "$(jt "$name")" "$(jt "$(t meldung_updates.kein_apt)")"
    return
  fi
  # Without LC_ALL=C the list is translated (“aktualisierbar von”, upgradable from); counting happens at the source `name/…`.
  liste="$(LC_ALL=C apt list --upgradable 2>/dev/null | grep '/' || true)"
  updates="$(grep -c . <<<"$liste" || true)"
  sicherheit="$(grep -c -- '-security' <<<"$liste" || true)"
  [[ -e "$REBOOT_DATEI" ]] && neustart=true
  # Automatic security updates: package installed AND the schedule switches it on.
  if dpkg-query -W -f='${Status}' unattended-upgrades 2>/dev/null | grep -q 'install ok installed' \
    && apt-config dump APT::Periodic::Unattended-Upgrade 2>/dev/null | grep -q '"1"'; then
    auto=true
  fi
  [[ -e "$APT_STEMPEL" ]] && stand="$(date -u -r "$APT_STEMPEL" +%FT%TZ)"
  printf '{"name":%s,"updates":%s,"sicherheit":%s,"neustart":%s,"autoupdates":%s,"listenStand":%s}' \
    "$(jt "$name")" "${updates:-0}" "${sicherheit:-0}" "$neustart" "$auto" \
    "$( [[ -n "$stand" ]] && jt "$stand" || printf null)"
}

DOCKER_VERSION="$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)"
JSON="$(printf '{"job":"updates","ok":true,"at":"%s","detail":null,"werte":{"morfira":%s,"system":%s,"docker":%s}}' \
  "$(date -u +%FT%TZ)" "$(morfira_teil)" "$(system_teil)" \
  "$( [[ -n "$DOCKER_VERSION" ]] && jt "$DOCKER_VERSION" || printf null)")"

if host_meldung_schreiben "$ZIEL" updates "$JSON"; then
  log "$(t meldung_updates.gemeldet)"
else
  log "$(t meldung_updates.nicht_gemeldet)"
  exit 1
fi
