#!/usr/bin/env bash
# Guard for the outgoing proxy (Apps ADR 0516).
#
# Three things must never break silently:
#   1. Without a proxy setting nothing changes: all proxy variables are empty, the CA points to /dev/null.
#   2. With a proxy, the Apps AND Core backend get the same variables, `NODE_USE_ENV_PROXY=1` (otherwise
#      Node ignores the proxy, spike V5) and a NO_PROXY list that names EVERY service of the bundle
#      — also those of the overlays. A new service that is missing there would be addressed via the proxy.
#   3. `scripts/enable-proxy.sh` writes what it should, rejects credentials in the address and
#      switches off again with --aus.
#
#   Usage: scripts/__tests__/proxy.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

echo "== proxy =="
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
GEHEIM="JWT_SECRET=x COOKIE_SECRET=x CORE_ENCRYPTION_KEY=x CORE_API_KEY=x CORE_ADMIN_KEY=x DB_PASSWORD=x"

# The resolved environment of both backends, as NAME=VALUE per line.
umgebung() { # [VAR=VALUE …]
  env $GEHEIM "$@" docker compose -f docker-compose.morfira.yml --env-file /dev/null config --format json 2>/dev/null \
    | python3 -c '
import json, sys
d = json.load(sys.stdin)["services"]
for dienst in ("apps-backend", "core-backend"):
    e = d[dienst].get("environment") or {}
    for k in ("HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY", "NODE_EXTRA_CA_CERTS"):
        print(dienst + ":" + k + "=" + str(e.get(k, "<fehlt>")))
quelle = [v["source"] for v in d["apps-backend"].get("volumes", []) if v.get("target") == "/etc/morfira/proxy-ca.pem"]
print("ca-quelle=" + (quelle[0] if quelle else "<fehlt>"))
'
}

if ! docker compose version >/dev/null 2>&1; then
  echo "  (docker compose fehlt — Compose-Teil übersprungen)"
else
  OHNE="$(umgebung)"
  is "ohne Proxy: HTTPS_PROXY leer (Apps)" "$(grep '^apps-backend:HTTPS_PROXY=' <<<"$OHNE")" "apps-backend:HTTPS_PROXY="
  is "ohne Proxy: NODE_USE_ENV_PROXY leer (Core)" "$(grep '^core-backend:NODE_USE_ENV_PROXY=' <<<"$OHNE")" "core-backend:NODE_USE_ENV_PROXY="
  is "ohne Proxy: keine CA" "$(grep '^apps-backend:NODE_EXTRA_CA_CERTS=' <<<"$OHNE")" "apps-backend:NODE_EXTRA_CA_CERTS="
  is "ohne Proxy: CA-Mount zeigt auf /dev/null" "$(grep '^ca-quelle=' <<<"$OHNE")" "ca-quelle=/dev/null"

  echo "-----BEGIN CERTIFICATE-----" > "$TMP/ca.pem"
  MIT="$(umgebung MORFIRA_HTTPS_PROXY=http://proxy.kunde:3128 MORFIRA_NO_PROXY=intranet.kunde MORFIRA_PROXY_CA="$TMP/ca.pem")"
  for d in apps-backend core-backend; do
    is "mit Proxy: HTTPS_PROXY ($d)" "$(grep "^$d:HTTPS_PROXY=" <<<"$MIT")" "$d:HTTPS_PROXY=http://proxy.kunde:3128"
    is "mit Proxy: HTTP_PROXY folgt ($d)" "$(grep "^$d:HTTP_PROXY=" <<<"$MIT")" "$d:HTTP_PROXY=http://proxy.kunde:3128"
    is "mit Proxy: NODE_USE_ENV_PROXY=1 ($d)" "$(grep "^$d:NODE_USE_ENV_PROXY=" <<<"$MIT")" "$d:NODE_USE_ENV_PROXY=1"
  done
  is "mit CA: Node liest sie" "$(grep '^apps-backend:NODE_EXTRA_CA_CERTS=' <<<"$MIT")" "apps-backend:NODE_EXTRA_CA_CERTS=/etc/morfira/proxy-ca.pem"
  is "mit CA: Mount auf die Datei" "$(grep '^ca-quelle=' <<<"$MIT")" "ca-quelle=$TMP/ca.pem"
  NO_PROXY_LISTE="$(grep '^apps-backend:NO_PROXY=' <<<"$MIT" | cut -d= -f2-)"
  [[ ",$NO_PROXY_LISTE," == *",intranet.kunde,"* ]] && ok "zusätzlicher Name in NO_PROXY" || bad "zusätzlicher Name in NO_PROXY" "intranet.kunde" "$NO_PROXY_LISTE"

  # Every long-running service of every Compose file stands in NO_PROXY — also future overlays. One-off services
# (`restart: "no"`: migrations, permission handover) listen nowhere and are never addressed.
  DIENSTE="$(python3 - <<'PY'
import glob, yaml
class L(yaml.SafeLoader): pass
L.add_multi_constructor('!', lambda loader, suffix, node: None)
namen = set()
for f in glob.glob('docker-compose.morfira*.yml'):
    for name, dienst in ((yaml.load(open(f), Loader=L) or {}).get('services') or {}).items():
        if str((dienst or {}).get('restart', '')) != 'no':
            namen.add(name)
print(' '.join(sorted(namen)))
PY
)"
  FEHLT=""
  for d in $DIENSTE; do [[ ",$NO_PROXY_LISTE," == *",$d,"* ]] || FEHLT+="$d "; done
  is "jeder Dauer-Dienst steht in NO_PROXY ($(wc -w <<<"$DIENSTE") Dienste)" "${FEHLT:-keiner fehlt}" "keiner fehlt"
fi

# ── enable-proxy.sh ────────────────────────────────────────────────────────────────────────────
printf 'DB_PASSWORD=x\n' > "$TMP/.env"
ENV_FILE="$TMP/.env" scripts/enable-proxy.sh --proxy http://proxy.kunde:3128 --no-proxy intranet.kunde --no-up >/dev/null 2>&1
is "Skript schreibt den Proxy" "$(grep '^MORFIRA_HTTPS_PROXY=' "$TMP/.env")" "MORFIRA_HTTPS_PROXY=http://proxy.kunde:3128"
is "Skript schreibt NO_PROXY-Zusatz" "$(grep '^MORFIRA_NO_PROXY=' "$TMP/.env")" "MORFIRA_NO_PROXY=intranet.kunde"

ENV_FILE="$TMP/.env" scripts/enable-proxy.sh --proxy http://nutzer:geheim@proxy.kunde:3128 --no-up >"$TMP/out" 2>&1
is "Zugangsdaten in der Adresse abgelehnt" "$?" "1"
grep -q "geheim" "$TMP/.env" && bad "Passwort nicht in der .env" "nicht enthalten" "enthalten" || ok "Passwort nicht in der .env"
# The script speaks the language of the instance: German for an .env without the key (grandfathering),
# English where the .env says so.
grep -q "Proxy-Adresse nicht erkannt" "$TMP/out" && ok "message in German for an .env without a language" \
  || bad "message in German for an .env without a language" "Proxy-Adresse nicht erkannt" "$(cat "$TMP/out")"
printf 'DB_PASSWORD=x\nMORFIRA_DEFAULT_LOCALE=en\n' > "$TMP/en.env"
env -u MORFIRA_LANG -u MORFIRA_DEFAULT_LOCALE ENV_FILE="$TMP/en.env" \
  scripts/enable-proxy.sh --proxy http://nutzer:geheim@proxy.kunde:3128 --no-up >"$TMP/out-en" 2>&1
grep -q "Proxy address not recognized" "$TMP/out-en" && ok "message in English for an English instance" \
  || bad "message in English for an English instance" "Proxy address not recognized" "$(cat "$TMP/out-en")"

ENV_FILE="$TMP/.env" scripts/enable-proxy.sh --proxy http://proxy.kunde:3128 --ca "$TMP/gibt-es-nicht.pem" --no-up >/dev/null 2>&1
is "fehlende CA-Datei abgelehnt" "$?" "1"

ENV_FILE="$TMP/.env" scripts/enable-proxy.sh --aus --no-up >/dev/null 2>&1
is "--aus leert den Proxy" "$(grep '^MORFIRA_HTTPS_PROXY=' "$TMP/.env")" "MORFIRA_HTTPS_PROXY="

# ── Backend reads it ───────────────────────────────────────────────────────────────────────────
grep -q "env\['NODE_USE_ENV_PROXY'\] === '1'" morfira-apps/apps/backend/src/config.ts \
  && ok "config.ts kennt NODE_USE_ENV_PROXY" || bad "config.ts kennt NODE_USE_ENV_PROXY" "Zeile vorhanden" "fehlt"

echo ""
echo "$PASS/$TOTAL bestanden"
[[ $PASS -eq $TOTAL ]]
