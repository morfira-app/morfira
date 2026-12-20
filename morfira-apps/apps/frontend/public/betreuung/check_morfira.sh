#!/usr/bin/env bash
# check_morfira.sh — state of a Morfira instance for RMM and monitoring tools (ADR 0514).
#
# Queries the instance's status report and prints it as the line of a monitoring plugin:
#   MORFIRA CRITICAL - offen: sicherungExtern, alarmEmpfaenger | 'offen_muss'=2;;;0 …
# Exit code following the monitoring plugin convention: 0 OK · 1 WARNING · 2 CRITICAL · 3 UNKNOWN.
# With --datto in the format of a Datto RMM component monitor (exit 0 = fine, 1 = alarm).
#
# Aufruf:
#   MORFIRA_URL=https://morfira.kunde.local MORFIRA_TOKEN=mfb_… ./check_morfira.sh
#   ./check_morfira.sh -u https://morfira.kunde.local [-t mfb_…] [--cacert ca.pem] [--datto]
#
# Better to pass the token via MORFIRA_TOKEN: an argument shows up in the process list. Create it under
# Administration › Operations › "What does my caretaker see?". Only bash and curl are required.
set -uo pipefail

URL="${MORFIRA_URL:-}"
TOKEN="${MORFIRA_TOKEN:-}"
CACERT="${MORFIRA_CACERT:-}"
DATTO=false
TIMEOUT=20

while [[ $# -gt 0 ]]; do
  case "$1" in
    -u|--url) URL="${2:-}"; shift 2 ;;
    -t|--token) TOKEN="${2:-}"; shift 2 ;;
    --cacert) CACERT="${2:-}"; shift 2 ;;
    --datto) DATTO=true; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 3 ;;
    *) echo "MORFIRA UNKNOWN - unbekanntes Argument: $1"; exit 3 ;;
  esac
done

ausgabe() { # status text
  local status="$1" text="$2" code
  case "$status" in
    OK) code=0 ;;
    WARNING) code=1 ;;
    CRITICAL) code=2 ;;
    *) code=3 ;;
  esac
  if $DATTO; then
    echo "<-Start Result->"
    echo "STATUS=${text}"
    echo "<-End Result->"
    [[ $code -eq 0 ]] && exit 0 || exit 1
  fi
  echo "$text"
  exit "$code"
}

[[ -n "$URL" ]] || ausgabe UNKNOWN "MORFIRA UNKNOWN - keine Adresse (MORFIRA_URL oder -u)"
[[ -n "$TOKEN" ]] || ausgabe UNKNOWN "MORFIRA UNKNOWN - kein Token (MORFIRA_TOKEN oder -t)"
command -v curl >/dev/null 2>&1 || ausgabe UNKNOWN "MORFIRA UNKNOWN - curl fehlt"

curl_args=(-sS --max-time "$TIMEOUT" -H "Authorization: Bearer ${TOKEN}" -w '\n%{http_code}')
# The script checks the CA file itself: newer curl versions report a missing file with 2
# ("init failed") instead of 77 — then "unreachable" would be shown, and people would search the network.
if [[ -n "$CACERT" ]]; then
  [[ -r "$CACERT" ]] || ausgabe UNKNOWN "MORFIRA UNKNOWN - CA-Datei nicht lesbar (curl 77): ${CACERT}"
  curl_args+=(--cacert "$CACERT")
fi

antwort="$(curl "${curl_args[@]}" "${URL%/}/api/betreuung/status?format=plugin" 2>&1)"
rc=$?
http="${antwort##*$'\n'}"
text="${antwort%$'\n'*}"

# An untrusted certificate is not a network problem — an instance on the internal network often has one from its
# own certificate authority (Caddy). The message says what to do instead of sending people to search the network.
# curl: 35 handshake failed, 51/60 certificate cannot be verified, 77 CA file not readable.
case $rc in
  0) ;;
  60|51|35) ausgabe UNKNOWN "MORFIRA UNKNOWN - Zertifikat nicht vertraut (curl ${rc}) - CA der Instanz mit --cacert angeben" ;;
  77) ausgabe UNKNOWN "MORFIRA UNKNOWN - CA-Datei nicht lesbar (curl 77): ${CACERT}" ;;
  *) ausgabe UNKNOWN "MORFIRA UNKNOWN - nicht erreichbar (curl ${rc})" ;;
esac
case "$http" in
  200) ;;
  401) ausgabe UNKNOWN "MORFIRA UNKNOWN - Token ungültig, abgelaufen oder widerrufen (HTTP 401)" ;;
  403) ausgabe UNKNOWN "MORFIRA UNKNOWN - Fernbetreuung abgeschaltet oder Berechtigung fehlt (HTTP 403)" ;;
  *) ausgabe UNKNOWN "MORFIRA UNKNOWN - unerwartete Antwort (HTTP ${http})" ;;
esac

zeile="${text%%$'\n'*}"
status="$(printf '%s' "$zeile" | awk '{print $2}')"
case "$status" in
  OK|WARNING|CRITICAL|UNKNOWN) ausgabe "$status" "$zeile" ;;
  *) ausgabe UNKNOWN "MORFIRA UNKNOWN - Antwort nicht lesbar" ;;
esac
