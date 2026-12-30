#!/usr/bin/env bash
# Guard for the overlay of the “Blick” service (docker-compose.morfira.blick.yml, Apps ADR 0396).
#
# The service opens Morfira pages in a headless browser. Two things must never break silently:
#   1. The connection Apps backend → service (overlay sets the address, Dockerfile the port,
#      base Compose passes it through, config.ts reads it). If one breaks, `look_at_page` only reports
#      “nicht verfügbar” (not available), and the assistant builds blind again.
#   2. The network without egress. The browser may load only Morfira pages; a network with egress would make
#      it a browser onto the internet with the token of a human.
#
#   Usage: scripts/__tests__/blick-overlay.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

OVERLAY="docker-compose.morfira.blick.yml"
DOCKERFILE="morfira-apps/apps/blick/Dockerfile"
SERVER="morfira-apps/apps/blick/src/server.ts"
BASE="docker-compose.morfira.yml"
CONFIG="morfira-apps/apps/backend/src/config.ts"

echo "== blick-overlay =="
for f in "$OVERLAY" "$DOCKERFILE" "$SERVER" "$BASE" "$CONFIG"; do
  [[ -f "$f" ]] || { echo "  ✗ $f fehlt"; exit 1; }
done

FACTS="$(python3 - <<'PY' 2>&1
import yaml
d = yaml.safe_load(open('docker-compose.morfira.blick.yml'))
o = d['services']
v = o['blick']
url = (o.get('apps-backend', {}).get('environment') or {}).get('BLICK_URL', '')
base = yaml.safe_load(open('docker-compose.morfira.yml'))['services']['apps-backend']['environment']
netz = (d.get('networks') or {}).get('blick-net') or {}
print(f"url={url}")
print(f"netze={','.join(sorted(v.get('networks') or []))}")
print(f"intern={netz.get('internal')}")
print(f"frontend_im_netz={'ja' if 'blick-net' in (o.get('apps-frontend', {}).get('networks') or {}) else 'nein'}")
print(f"backend_im_netz={'ja' if 'blick-net' in (o.get('apps-backend', {}).get('networks') or {}) else 'nein'}")
print(f"ziel={(v.get('environment') or {}).get('BLICK_ZIEL', '')}")
print(f"ports={'ja' if v.get('ports') else 'nein'}")
print(f"mem_limit={'ja' if v.get('mem_limit') else 'nein'}")
print(f"restart={v.get('restart')}")
print(f"logging={'ja' if (v.get('logging') or {}).get('options', {}).get('max-size') else 'nein'}")
print(f"read_only={v.get('read_only')}")
print(f"cap_drop={','.join(v.get('cap_drop') or [])}")
print(f"init={v.get('init')}")
print(f"basis_reicht_durch={'ja' if 'BLICK_URL' in base else 'nein'}")
PY
)"
fact() { grep -oP "^$1=\K.*" <<< "$FACTS"; }

PORT_DF="$(grep -oP '^EXPOSE\s+\K[0-9]+' "$DOCKERFILE" | head -1)"
PORT_SRV="$(grep -oP "BLICK_PORT'\] \?\? \K[0-9]+" "$SERVER" | head -1)"
is "Overlay-Adresse zeigt auf Dienst und Port aus dem Dockerfile" "$(fact url)" "http://blick:${PORT_DF:-?}"
is "Dockerfile und Server nennen denselben Port" "$PORT_SRV" "$PORT_DF"
is "Dienst nur im Netz blick-net" "$(fact netze)" "blick-net"
is "blick-net hat keinen Ausgang (internal)" "$(fact intern)" "True"
is "Apps-Frontend hängt im blick-net (die Seiten)" "$(fact frontend_im_netz)" "ja"
is "Apps-Backend hängt im blick-net (der Aufrufer)" "$(fact backend_im_netz)" "ja"
is "Ziel ist das Apps-Frontend" "$(fact ziel)" "http://apps-frontend:80"
is "kein veröffentlichter Port" "$(fact ports)" "nein"
is "Speichergrenze" "$(fact mem_limit)" "ja"
is "startet nach Neustart wieder" "$(fact restart)" "unless-stopped"
is "Logs gedeckelt" "$(fact logging)" "ja"
is "schreibgeschütztes Dateisystem" "$(fact read_only)" "True"
is "gibt alle Capabilities ab" "$(fact cap_drop)" "ALL"
# Without an init process the dead browser processes pile up until none starts any more (ADR 0641).
is "ein Init-Prozess räumt beendete Browser ab" "$(fact init)" "True"
is "Basis-Compose reicht BLICK_URL ans Backend" "$(fact basis_reicht_durch)" "ja"
if grep -q "env\['BLICK_URL'\]" "$CONFIG"; then ok "config.ts liest BLICK_URL"
else bad "config.ts liest BLICK_URL" "env['BLICK_URL']" "nicht gefunden"; fi
# Only the headless shell, no full Chromium and no other browsers (spike V1).
is "nur die Headless-Shell" "$(grep -oE 'cli\.js install [a-z -]+' "$DOCKERFILE" | sed 's/ *$//')" \
  "cli.js install chromium-headless-shell"
# Without --with-deps (ADR 0397): that pulled in Xvfb/Mesa and foreign fonts, and “WenQuanYi Zen Hei”
# became the sans-serif — measuring was done in the wrong font. The font rule must go into the image.
if grep -v '^\s*#' "$DOCKERFILE" | grep -q -- '--with-deps'; then bad "ohne --with-deps" "nicht vorhanden" "--with-deps"
else ok "ohne --with-deps"; fi
if grep -q 'COPY apps/blick/fonts-local.conf /etc/fonts/local.conf' "$DOCKERFILE" \
  && grep -q "fc-match" "$DOCKERFILE"; then ok "Schrift-Regel im Abbild und beim Bau geprüft"
else bad "Schrift-Regel im Abbild und beim Bau geprüft" "COPY fonts-local.conf + fc-match" "fehlt"; fi
# The browser does not run as root.
is "läuft als node" "$(grep -oP '^USER\s+\K\S+' "$DOCKERFILE" | tail -1)" "node"

echo "== $PASS/$TOTAL =="
[[ $PASS -eq $TOTAL ]]
